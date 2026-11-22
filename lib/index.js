/**
 * dsh-visualkit — 视觉设计工具箱（Visual Design Toolkit，独立插件）。
 *
 * 定位：AI 做 UI 时只缺三件事——**看见**（把页面渲染成图）、**判**（指出哪里不对）、
 * **改**（把手调的数值收敛）。只给可量的视觉能力，不给风格目录；风格由使用者组合
 * （见 docs/positioning.md）。
 *
 * 5 个网关工具：
 *   icon    action=find|emit                        图标检索 / 按项目约定出码
 *   render  action=html|svg                         HTML→PNG 截图 / SVG→PNG（可出多尺寸与 .ico）
 *   review  action=auto|source|image|svg            源码审美+可读性审查 / 截图构图 / SVG 文字几何
 *   tidy    action=scan|spacing|font|leading|radius|text  机械收敛（默认干跑）/ 上下文安全改写
 *   style   format=css|json|tailwind|motion         风格 token + 结构配方 / 交互原语层
 *
 * **独立性**：零运行时依赖，resvg 以 vendored 形式放在 vendor/（见 THIRD_PARTY.md）。
 * 除 render action=html 调用本机浏览器外不启动外部进程，不需要 Python、Krita 或 PSD 工具链。
 *
 * @module dsh-visualkit
 */
import { mkdir, writeFile } from "node:fs/promises";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";

import { defineTool } from "@deepseek-ai/dsh-tools";
import Schema from "@deepseek-ai/schemastery";

import { meta as iconDbMeta, registerPack, search as searchIcons } from "./icondb.js";
import { STYLES, TARGETS, emit as emitIcon } from "./emit.js";
import { checkGlyph, describeViolations } from "./icon-grid.js";
import { auditImage, auditSource, auditSvg } from "./layouts/index.js";
import { taste } from "./taste.js";
import { WEIGHTS, gradeOf } from "./layouts/common.js";
import { RULE_BY_ID } from "./rules.js";
import { SKELETONS, SKINS, renderStyle } from "./style.js";
import { locate, locateClass, rewriteByContext } from "./html-context.js";
import { readAsPng } from "./image-normalize.js";
import { MAX_BATCH, batchSummary, imagesInDir } from "./image-batch.js";
import { inspectCss, inspectRadius, mapFontSizes, mapTailwindFontSizes, normalizeLeading, normalizeRadius, snapSpacing } from "./css-rewrite.js";
import { TEST_FILE_RE, isSkippableDir } from "./skip.js";
import { renderSvg } from "./render.js";
import { renderHtml } from "./render-html.js";
import { measureRenderedContrast } from "./contrast-render.js";

/** Cordis 插件名（loader 诊断用）。 */
const name = "tool-visualkit";
/** 依赖的宿主服务：工具注册器与系统提示组装。 */
const inject = ["tools", "systemPrompt"];

/**
 * 官方配置契约：导出 Standard Schema（Schemastery）的 Config。
 * 只保留运行期用得到的 3 项：检索条数、图标包、浏览器路径。
 */
const Config = Schema.object({
	findLimit: Schema.number().default(12).min(1).description("icon find 默认返回条数"),
	iconPacks: Schema.array(Schema.string()).default(["tabler"]).description("装载的图标包（默认 tabler；simple-icons 需手动指定）"),
	// HTML 渲染需要本机浏览器；留空则自动探测 Edge / Chrome / Chromium。
	browserPath: Schema.string().default("").description("render action=html 用的浏览器路径（留空自动探测）"),
});

/** 工具名，顺序即注册顺序，也是提示段里的顺序。工具面固定 5 个，不做档位。 */
const TOOL_NAMES = ["icon", "render", "review", "tidy", "style"];

/** 去掉 undefined 键：工具返回值必须能 JSON 无损往返（宿主会校验）。 */
const plain = (value) => JSON.parse(JSON.stringify(value));

/**
 * `tidy` 一个样式文件都没收上来时的报错。
 *
 * 实测（Flow-Pilot，2026-11-10）：`action=scale root=.../src/components`（只有 .tsx）
 * 只回一句「没有可处理的 CSS/HTML 文件」，模型于是原地重试同一个调用。这里向上找
 * 最多 3 层，把样式文件到底在哪、有没有 :root 令牌写进错误里，让下一次调用有落点。
 */
function describeEmptyRoot(dir) {
	const styleRe = /\.(?:css|scss|less)$/i;
	const componentRe = /\.(?:tsx?|jsx?|vue|svelte)$/i;
	let probe = dir;
	for (let hop = 0; hop < 3 && typeof probe === "string" && probe !== ""; hop += 1) {
		const styleFiles = [];
		const componentFiles = [];
		let hasRoot = false;
		const scan = (current, depth) => {
			for (const entry of readdirSync(current, { withFileTypes: true })) {
				if (entry.name.startsWith(".")) continue;
				const full = join(current, entry.name);
				if (entry.isDirectory()) {
					if (depth < 2 && isSkippableDir(entry.name) === false) scan(full, depth + 1);
					continue;
				}
				if (styleRe.test(entry.name)) {
					styleFiles.push(full);
					if (hasRoot === false && readFileSync(full, "utf8").includes(":root")) hasRoot = true;
				} else if (componentRe.test(entry.name)) componentFiles.push(full);
			}
		};
		try {
			scan(probe, 0);
		} catch {
			// 目录不可读就继续往上找，报错本身不能因此变成另一个错
		}
		if (styleFiles.length > 0) {
			const shown = styleFiles.slice(0, 3).map((f) => basename(f)).join("、");
			return (
				`没有可处理的 CSS/HTML 文件：${dir}（该目录只有 ${componentFiles.length} 个组件文件）—— ` +
				`样式在 ${dirname(styleFiles[0])}${hasRoot ? "（含 :root 令牌）" : ""}：${shown}` +
				`${styleFiles.length > 3 ? ` 等 ${styleFiles.length} 个` : ""}；把 root 指到该目录重试`
			);
		}
		if (componentFiles.length === 0) break;
		probe = dirname(probe);
	}
	return `没有可处理的 CSS/HTML 文件：${dir}（只收 .css / .html（含内联 <style>）；若样式写在组件内联 style 或工具类里，请把 root 指到含 CSS 或 <style> 的目录/文件）`;
}

/**
 * 提示段：合并原两条（UI 规范 + 平面设计分工），只留「工具分工 + 质量底线 + 风格可协商」。
 * 图标版本、包清单、出码 target、渲染引擎细节都在工具定义里，不重复。
 */
// 提示段只放**工具描述里没有**的东西：
//   ① 工具清单——只列名字（每个工具的能力在它自己的 description 里，不重复）；
//   ② 质量底线——任何风格都不能碎的硬约束；
//   ③ 反同质化立场——风格是选择，有意偏离写声明而不是不调工具；
//   ④ 反向说明——静态 HTML 出图别去拼 `msedge --headless`（实测两天 67 次自建截图，
//      39 次是手写循环批拍；本工具会建父目录、等落盘、路径错直接报错）。
/** 提示段后缀：与工具清单无关的恒定内容。 */
const SYSTEM_SECTION_TAIL =
	"Supplement the host, never replace it: edits and image reads stay there; icons, pixels, visual judgement and CSS values are ours. Static HTML→PNG: render, not hand-rolled msedge --headless (mkdirs, waits for the file, clear path errors); shell stays for the rest. Quality floor (non-negotiable): no emoji icons, ≥1.6× title/body type jump (app shells may run tighter — declare it), 4px grid, full interaction states. Style is a choice — deliberate exceptions go in .design-intent.json, not the call.";

/** 注册全部工具与系统提示。 */
function apply(ctx, config) {
	const iconPacks = Array.isArray(config.iconPacks) ? config.iconPacks : [];
	/** 官方 seam：相对路径先落会话当前目录（exec.agent），缺失才回退 cwd。 */
	async function sessionCwd(exec) {
		try {
			const wd = ctx?.get?.("workingDirectory");
			if (wd !== null && wd !== undefined && exec?.agent) {
				if (typeof wd.ensure === "function") return await wd.ensure(exec.agent, exec.signal);
				if (typeof wd.get === "function" && exec.agent.session) return wd.get(exec.agent.session);
			}
		} catch (error) {
			try {
				ctx?.logger?.warn?.(`[artkit] workingDirectory 读取失败，回退默认目录：${String(error?.message ?? error)}`);
			} catch {
				/* logger 不可用 */
			}
		}
		return undefined;
	}
	/**
	 * 相对路径 → 绝对路径（工具参数统一走会话目录）；**不碰内联标记**。
	 * 2026-11-07 实测 bug：svg 参数可以传 `<svg …>` 内联字符串，早期实现
	 * 会把它当相对路径 join，结果路径里带 `<` → resvg 报 “unknown token at 1:1”。
	 */
	async function resolveArg(value, exec) {
		if (typeof value !== "string" || value.trim() === "") return value;
		if (value.includes("<")) return value;
		if (isAbsolute(value)) return value;
		const cwd = await sessionCwd(exec);
		return join(cwd ?? process.cwd(), value);
	}

	for (const packName of iconPacks) {
		try {
			registerPack(packName);
		} catch {
			// 配置的包不存在：静默跳过（meta().packs 反映实际装载结果）
		}
	}
	const dbMeta = iconDbMeta();

	// 提示段只列**当前 scope 真的看得到**的工具：宿主侧工具限制后，
	// 这段文字自动跟着变，不会指向不存在的工具。
	// 0.2.2 起装配上下文带 toolSet（本步准入），工具声明也按它生成；提示段跟它取同一来源
	// 才不会出现「文字里有、模型调用不了」。旧宿主没有该字段，退回按 scope 查注册表。
	const sectionDisposer = ctx.systemPrompt.section({
		name: "tool:artkit",
		order: 2050,
		text: ({ scope, toolSet }) => {
			const admitted = typeof toolSet?.view === "function" ? toolSet.view(scope) : undefined;
			// 空 Map 只可能来自已释放或 scope 不匹配的工具集（上游此时返回空），
			// 不能据此把提示段清空；非空才视为本步的权威名单。
			const byToolSet = admitted instanceof Map && admitted.size > 0 ? admitted : undefined;
			const visible = TOOL_NAMES.filter((n) =>
				byToolSet === undefined ? ctx.tools.get(n, scope) !== undefined : byToolSet.has(n)
			);
			if (visible.length === 0) return "";
			return `Art toolkit: ${visible.join(", ")}. ${SYSTEM_SECTION_TAIL}`;
		}
	});
	ctx.effect(() => sectionDisposer);

	/* ---------------------------- icon ---------------------------- */
	/** 解析图标集 JSON 文本：数组，或 { icons: [...] }；每项取 name/id 与 d/path。 */
	function parseIconSetText(text, source) {
		let data;
		try {
			data = JSON.parse(text);
		} catch (error) {
			throw new Error(`图标集不是合法 JSON（${source}）：${error.message}`);
		}
		const list = Array.isArray(data) ? data : Array.isArray(data?.icons) ? data.icons : null;
		if (list === null) throw new Error(`图标集格式不对（${source}）：需要数组，或 { "icons": [...] }`);
		return list
			.map((entry) => ({
				name: String(entry?.name ?? entry?.id ?? ""),
				d: typeof entry?.d === "string" ? entry.d : typeof entry?.path === "string" ? entry.path : null,
				keywords: [entry?.keywords, entry?.aliases, entry?.tags].flat().filter((one) => typeof one === "string")
			}))
			.filter((entry) => entry.name !== "");
	}

	/** 读 .json 图标集文件。 */
	function loadIconSet(file) {
		return parseIconSetText(readFileSync(file, "utf8"), file);
	}

	/** 读 .svg：取里面所有 <path d>，名字用文件名（多路径算一枚字形）。 */
	function readSvgGlyph(file) {
		const text = readFileSync(file, "utf8");
		const paths = [...text.matchAll(/<path\b[^>]*?\bd\s*=\s*"([^"]+)"/gi)].map((m) => m[1]);
		if (paths.length === 0) throw new Error(`SVG 里没有 <path d>：${file}`);
		return { name: basename(file).replace(/\.svg$/i, ""), d: paths.join(" "), keywords: [] };
	}

	/**
	 * 读一个 .svg 目录当图标集（iconoir、Feather 这类包就是「一枚一文件」）。
	 * 文件名即图标名；按文件名排序保证多次调用顺序稳定。
	 */
	function readSvgDir(dir) {
		const files = readdirSync(dir)
			.filter((name) => /\.svg$/i.test(name))
			.sort((a, b) => a.localeCompare(b));
		if (files.length === 0) throw new Error(`目录里没有 .svg 图标文件：${dir}`);
		if (files.length > MAX_BATCH) {
			throw new Error(`一次最多 ${MAX_BATCH} 枚图标（这个目录有 ${files.length} 个 .svg）：先挑出要用的那几枚`);
		}
		return files.map((name) => readSvgGlyph(join(dir, name)));
	}

	/** 图标集来源：目录 → 逐文件 .svg；.json → 图标集 JSON。 */
	function loadGlyphSet(file) {
		return statSync(file).isDirectory() ? readSvgDir(file) : loadIconSet(file);
	}

	/**
	 * emit 的 path 入参收四种写法：单条 d / 内联 JSON 数组 / .json 图标集 / .svg 文件或目录。
	 * 批量时返回多枚字形，由上层逐个出码（模型一次能给一整套项目图标）。
	 */
	async function parseGlyphInput(value, exec) {
		const raw = String(value).trim();
		if (raw.startsWith("[") || raw.startsWith("{")) return parseIconSetText(raw, "内联 JSON");
		if (/\.(?:json|svg)$/i.test(raw) || /[\\/]/.test(raw)) {
			const file = await resolveArg(raw, exec);
			if (!existsSync(file)) throw new Error(`图标集文件不存在：${raw}（解析为 ${file}）`);
			if (statSync(file).isDirectory()) return readSvgDir(file);
			return /\.svg$/i.test(file) ? [readSvgGlyph(file)] : loadIconSet(file);
		}
		return [{ name: "(custom path)", d: raw, keywords: [] }];
	}

	async function runIconFind(args, exec) {
		const limit = args.limit ?? config.findLimit;
		const results = searchIcons(args.query, limit);
		if (args.set === undefined || String(args.set).trim() === "") {
			return { query: args.query, count: results.length, results };
		}
		// 项目自带图标集优先：先查自己的词库，再用通用图标集补齐
		const file = await resolveArg(String(args.set), exec);
		if (!existsSync(file)) throw new Error(`图标集文件不存在：${args.set}（解析为 ${file}）`);
		const terms = String(args.query).toLowerCase().split(/\s+/).filter(Boolean);
		const mine = loadGlyphSet(file)
			.filter((entry) => {
				if (terms.length === 0) return true;
				const hay = [entry.name, ...entry.keywords].join(" ").toLowerCase();
				return terms.every((term) => hay.includes(term));
			})
			.slice(0, limit)
			.map((entry) => ({ name: entry.name, pack: "set", hasPath: entry.d !== null }));
		const rest = results.slice(0, Math.max(0, limit - mine.length)).map((entry) => ({ ...entry, pack: entry.pack ?? "lucide" }));
		return { query: args.query, count: mine.length + rest.length, set: basename(file), results: [...mine, ...rest] };
	}

	/** 单枚字形出码（path 已确定）。 */
	function emitGlyph(args, grid) {
		const isCustom = args.path !== undefined && String(args.path).trim() !== "";
		const out = emitIcon(args.name, args.target, {
			style: args.style,
			size: args.size,
			strokeWidth: args.strokeWidth,
			color: args.color,
			color2: args.color2,
			// 正交维度：覆盖 style 预设（传了就以参数为准）
			paint: args.paint,
			caps: args.caps,
			join: args.join,
			container: args.container,
			radius: args.radius,
			inset: args.inset,
			gradient: args.gradient,
			gradientAngle: args.gradientAngle,
			stops: args.stops,
			duoOpacity: args.duoOpacity,
			shadow: args.shadow,
			dash: args.dash,
			fillRule: args.fillRule,
			shapes: args.shapes,
			text: args.text,
			textSize: args.textSize,
			path: args.path
		});
		// 16 网格手绘：坐标本来就是 0..16，把 viewBox 换成 16 才不会被缩到 2/3 大
		const code = grid === 16 && isCustom ? out.code.replace('viewBox="0 0 24 24"', 'viewBox="0 0 16 16"') : out.code;
		const notes = [...out.notes];
		if (grid === 16 && !isCustom) {
			notes.unshift("grid=16 只对手绘 path 生效：库图标是 24 网格，改成 16 会落在半像素，本次仍按 24 网格出码");
		}
		if (grid === 16 && isCustom) notes.unshift("grid=16：viewBox 已改成 0 0 16 16（坐标不缩放）");
		return { ...out, code, notes, ...(grid === 16 ? { grid } : {}) };
	}

	/**
	 * TS 模块的一行条目：`name: tui('M2 4h12')`。
	 * 项目里的 `tui(d)` 是「一段 d 出一枚图标」的包装函数；名字不是合法标识符就换下划线，
	 * 反斜杠与单引号转义（d 里本不该有引号，但不能因为一个坏输入产出语法错的 TS）。
	 */
	function tsEntry(helper, name, d) {
		const id = String(name).trim().replace(/[^\w$]/g, "_").replace(/^(\d)/, "_$1") || "icon";
		const value = String(d).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
		return `${id}: ${helper}('${value}')`;
	}

	/** 库图标没有原始 d：从 raw svg 里取回所有 path d（多路径用空格拼，与 readSvgGlyph 一致）。 */
	function svgPathData(code) {
		const parts = [...String(code).matchAll(/\sd\s*=\s*"([^"]+)"/g)].map((m) => m[1]);
		return parts.length === 0 ? null : parts.join(" ");
	}

	/** 把结果里的 code/items.code 换成 TS 条目（保留其余字段与提示）。 */
	function toTsEntries(result, entries, helper) {
		const lines = entries.map((one) => tsEntry(helper, one.name, one.d));
		const wrapped = { ...result, ts: helper, count: lines.length, code: lines.map((line) => `${line},`).join("\n") };
		if (Array.isArray(result.items)) {
			wrapped.items = result.items.map((item, index) => ({ ...item, code: `${lines[index]},` }));
		}
		return { ...wrapped, notes: [...result.notes, `ts=${helper}：已包成 ${helper}('…') 条目（直接粘进 ICONS 字典）`] };
	}

	async function runIconEmit(args, exec) {
		const grid = args.grid === "16" ? 16 : 24;
		const glyphs = args.path === undefined || String(args.path).trim() === "" ? null : await parseGlyphInput(args.path, exec);
		const linesOnly = args.linesOnly === true;
		const tsHelper = args.ts === undefined || String(args.ts).trim() === "" ? null : String(args.ts).trim();
		if (tsHelper !== null && !/^[A-Za-z_$][\w$]*$/.test(tsHelper)) {
			throw new Error(`ts 给的是包装函数名（如 tui）：只能字母/数字/下划线，收到 ${tsHelper}`);
		}

		// 直线约束先判：不合规直接报错，不产出半成品（16 网格手绘的硬门禁）
		if (glyphs !== null && linesOnly) {
			const problems = [];
			for (const glyph of glyphs) {
				if (glyph.d === null) {
					problems.push({ name: glyph.name, violations: [{ code: "nopath", message: "图标集里这一项没有 d / path 字段" }] });
					continue;
				}
				const check = checkGlyph(glyph.d, grid);
				if (!check.ok) problems.push({ name: glyph.name, violations: check.violations });
			}
			if (problems.length > 0) {
				throw new Error(problems.map((one) => `${one.name}：\n${describeViolations(one.violations, grid)}`).join("\n\n"));
			}
		}

		let result;
		if (glyphs === null) {
			result = emitGlyph(args, grid);
			if (tsHelper !== null) {
				const d = svgPathData(result.code);
				if (d === null) throw new Error(`这枚图标取不到 path d，ts 包不出来：给 path 或用手绘字形`);
				result = toTsEntries(result, [{ name: args.name ?? "icon", d }], tsHelper);
			}
		} else if (glyphs.length === 1) {
			result = emitGlyph({ ...args, path: glyphs[0].d }, grid);
			if (glyphs[0].name !== "(custom path)") result = { ...result, name: glyphs[0].name };
			if (tsHelper !== null) {
				result = toTsEntries(result, [{ name: glyphs[0].name === "(custom path)" ? (args.name ?? "icon") : glyphs[0].name, d: glyphs[0].d }], tsHelper);
			}
		} else {
			// 批量：逐个出码，code 之间空一行；outPath 会互相覆盖，明确拒绝
			if (args.outPath !== undefined && String(args.outPath).trim() !== "") {
				throw new Error(`批量出码（${glyphs.length} 枚）不接受 outPath——逐个写盘会互相覆盖。先用 code 自行落盘，或一次只 emit 一枚。`);
			}
			const items = glyphs.map((glyph) => {
				const out = emitGlyph({ ...args, path: glyph.d }, grid);
				return { name: glyph.name, code: out.code, ...(out.filename !== null && out.filename !== undefined ? { filename: out.filename } : {}) };
			});
			result = {
				target: args.target,
				grid,
				count: items.length,
				...(args.style !== undefined ? { style: args.style } : {}),
				items,
				code: items.map((one) => one.code).join("\n\n"),
				notes: [grid === 16 ? "grid=16：viewBox 已改成 0 0 16 16（坐标不缩放）" : "24 网格出码", ...(linesOnly ? [`已按 grid=${grid} 的直线约束校验通过`] : [])]
			};
			if (tsHelper !== null) result = toTsEntries(result, glyphs.map((glyph) => ({ name: glyph.name, d: glyph.d })), tsHelper);
		}

		let writtenTo;
		if (args.outPath !== undefined && String(args.outPath).trim() !== "") {
			const target = await resolveArg(args.outPath, exec);
			await mkdir(dirname(target), { recursive: true });
			await writeFile(target, result.code, "utf8");
			writtenTo = target;
		}
		return { ...result, ...(writtenTo === undefined ? {} : { writtenTo }) };
	}

	ctx.tools.register(
		defineTool({
			name: "icon",
			// 版本号不进常驻描述（模型不需要知道 1.70.0）；图标总数保留，它能帮模型判断该搜还是该手写
			description: `Icon toolbox (${dbMeta.iconCount} lucide${dbMeta.packs.length > 0 ? ` + ${dbMeta.packs.map((p) => p.iconCount).join(" + ")} ${dbMeta.packs.map((p) => p.name).join("/")}` : ""}): zh/en search, or emit code.`,
			parameters: {
				action: { type: "string", enum: ["find", "emit"], description: "find | emit.", required: true },
				query: { type: "string", description: "zh/en keywords; aliases match." },
				limit: { type: "number", description: `find: max results (default ${config.findLimit}).` },
				name: { type: "string", description: "name; omit when path/text given." },
				path: { type: "string", description: "raw d, or .json set / .svg dir batch." },
				grid: { type: "string", enum: ["16", "24"], description: "16 = TUI hand-drawn grid." },
				linesOnly: { type: "boolean", description: "reject curves / non-45° (16-grid gate)." },
				set: { type: "string", description: "find: project set JSON/dir first." },
				ts: { type: "string", description: "wrap as TS entries `<name>: fn('d')`; value = fn." },
				text: { type: "string", description: "glyph text (1-4 chars) replaces glyph." },
				textSize: { type: "number", description: "text size in 24-grid units." },
				target: { type: "string", enum: TARGETS, description: "output convention." },
				style: { type: "string", enum: STYLES, description: "preset start; params below override it." },
				paint: { type: "string", enum: ["stroke", "fill", "both"], description: "both = fill + stroke." },
				caps: { type: "string", enum: ["round", "butt", "square"], description: "join follows automatically." },
				join: { type: "string", enum: ["round", "miter", "bevel"], description: "default follows caps." },
				container: { type: "string", enum: ["none", "rounded", "circle", "squircle"], description: "chip behind glyph; none = no chip." },
				radius: { type: "number", description: "chip corner 0-12." },
				inset: { type: "number", description: "glyph padding 0-0.45." },
				gradient: { type: "string", enum: ["none", "linear", "radial"], description: "gradient type." },
				gradientAngle: { type: "number", description: "angle 0-360." },
				stops: { type: "array", items: { type: "string" }, description: "color or color@0-1; overrides color2." },
				duoOpacity: { type: "number", description: "base layer opacity 0-1." },
				shadow: { type: "string", description: "box-shadow; comma = multi; inset ok." },
				dash: { type: "array", items: { type: "number" }, description: "stroke-dasharray, e.g. [4,2]." },
				fillRule: { type: "string", enum: ["nonzero", "evenodd"], description: "evenodd = multi-subpath holes." },
				shapes: {
					type: "array",
					description: "extra layers on top of the glyph.",
					items: {
						type: "object",
						additionalProperties: false,
						properties: {
							name: { type: "string", description: "icon name or path." },
							path: { type: "string", description: "raw path d." },
							scale: { type: "number", description: "0.02-4." },
							dx: { type: "number", description: "x, grid units." },
							dy: { type: "number", description: "y (up = negative)." },
							rotate: { type: "number", description: "degrees about center." },
							color: { type: "string", description: "own color." },
							stops: { type: "array", items: { type: "string" }, description: "own gradient: color or color@0-1." },
							gradient: { type: "string", enum: ["linear", "radial"], description: "own gradient type." },
							angle: { type: "number", description: "own gradient angle." },
							fillRule: { type: "string", enum: ["nonzero", "evenodd"], description: "own fill-rule." },
							weight: { type: "number", description: "stroke width 0.1-12." },
							subtract: { type: "boolean", description: "true = punch a hole." }
						}
					}
				},
				size: { type: "number", description: "24 svg / 16 whale." },
				strokeWidth: { type: "number", description: "weight 0-64." },
				color: { type: "string", description: "any color; both = fill color." },
				color2: { type: "string", description: "gradient end, or glyph color." },
				outPath: { type: "string", description: "also write the file here." }
			},
			output: {
				schema: { type: "object", additionalProperties: true },
				render: (args, value) => {
					const notes = value.notes?.length > 0 ? `\n${value.notes.map((n) => `· ${n}`).join("\n")}` : "";
					if (args.action === "find") {
						return [
							{
								type: "text",
								text:
									`icon library: ${value.count} match(es) for "${value.query}"` +
									(value.count === 0 ? " — try broader or split keywords." : "") +
									(value.set !== undefined ? `（先查项目图标集 ${value.set}）` : "") +
									"\n" +
									value.results
										.map((r) => {
											const pack = r.pack === undefined || r.pack === "lucide" ? "" : `[${r.pack}] `;
											const pascal =
												r.pascal !== undefined
													? ` (Pascal ${r.pascal}${r.aliases?.length > 0 ? `; aliases: ${r.aliases.join(", ")}` : ""})`
													: r.hasPath === true
														? "（项目图标集，自带 path）"
														: "";
											const detail = r.shapes !== undefined ? ` — ${r.shapes}` : "";
											const variants = r.variants?.length > 0 ? ` · 可选 ${r.variants.join("/")} 版` : "";
											return `- ${pack}${r.name}${pascal}${detail}${variants}`;
										})
										.join("\n")
							}
						];
					}
					if (value.count > 1) {
						return [
							{
								type: "text",
								text:
									`icon (emit) [${value.target}${value.style !== undefined ? `:${value.style}` : ""}] ${value.count} 枚（grid ${value.grid}）\n\n` +
									value.items.map((one) => `【${one.name}】\n${one.code}`).join("\n\n") +
									"\n" +
									notes
							}
						];
					}
					return [
						{
							type: "text",
							text:
								`icon (emit) [${value.target}${value.style !== undefined ? `:${value.style}` : ""}] ` +
								(value.icon.text !== undefined ? `text "${value.icon.text}"` : `${value.icon.name} (${value.icon.nodeCount} nodes)`) +
								(value.grid === 16 ? " · 16 网格" : "") +
								(value.writtenTo !== undefined
									? ` → written: ${value.writtenTo}`
									: value.filename !== undefined
										? ` — 建议文件名：${value.filename}`
										: "") +
								`\n\n${value.code}\n` +
								notes
						}
					];
				}
			},
			isConcurrencySafe: (args) => args?.action === "find",
			// 索图很快，但 emit 要读 JSON + 写文件；给个显式上限，别让宿主用默认值
			timeoutMs: 30000,
			async execute(args, exec) {
				if (args.action === "find") {
					if (typeof args.query !== "string" || args.query.trim() === "") throw new Error("action=find requires query");
					return runIconFind(args, exec);
				}
				if (args.action === "emit") {
					// name 与 text 至少有一样：文字标不需要 name（文字会取代字形）
					const hasName = typeof args.name === "string" && args.name.trim() !== "";
					const hasText = typeof args.text === "string" && args.text.trim() !== "";
					const hasPath = typeof args.path === "string" && args.path.trim() !== "";
					if (!hasName && !hasText && !hasPath) throw new Error("action=emit requires name, text or path");
					if (typeof args.target !== "string") throw new Error("action=emit requires target");
					return runIconEmit(args, exec);
				}
				throw new Error(`unknown action: ${args.action}`);
			}
		})
	);

	/* ------------------------ review 的排版判据 ---------------------- */
	// 排版体检三条路径：ui（HTML/CSS 字体系统）/ svg（成品 SVG 的真实文字几何）/
	// image（渲染后 PNG 的构图几何）。共享 0–100 分与统一报告结构（lib/layouts/common.js）。
	const LAYOUT_ACTIONS = ["ui", "svg", "image"];

	/**
	 * 重算一份排版报告：扣分制的分数是「保留 finding 的权重和」，
	 * 增删一条就必须同步 score / grade / counts，否则分数和清单对不上。
	 */
	function refinalizeLayout(report, findings, exempted = []) {
		const kept = [...findings].sort((a, b) => (WEIGHTS[b.severity] ?? WEIGHTS.warn) - (WEIGHTS[a.severity] ?? WEIGHTS.warn));
		const score = Math.min(100, kept.reduce((sum, finding) => sum + (WEIGHTS[finding.severity] ?? WEIGHTS.warn), 0));
		const counts = { error: 0, warn: 0, info: 0 };
		for (const finding of kept) if (counts[finding.severity] !== undefined) counts[finding.severity] += 1;
		return {
			...report,
			score,
			grade: gradeOf(score),
			counts,
			findings: kept,
			findingsTotal: kept.length,
			...(exempted.length === 0 ? {} : { exempted: [...new Set([...(report.exempted ?? []), ...exempted])] })
		};
	}

	function applyVerdictFilters(report, args) {
		if (report === null || typeof report !== "object" || Array.isArray(report.findings) === false) return report;
		const ignore = new Set((Array.isArray(args.ignore) ? args.ignore : []).map((one) => String(one).trim()).filter(Boolean));
		const allow = new Set((Array.isArray(args.allow) ? args.allow : []).map((one) => String(one).trim()).filter(Boolean));
		if (ignore.size === 0 && allow.size === 0) return report;
		const kept = [];
		const exempted = [];
		for (const finding of report.findings) {
			const rule = String(finding.rule ?? "");
			if (ignore.has(rule)) continue;
			if (allow.has(rule)) {
				exempted.push(rule);
				continue;
			}
			kept.push(finding);
		}
		if (kept.length === report.findings.length) return report;
		return refinalizeLayout(report, kept, exempted);
	}

	async function runLayoutCheck(args, exec) {
		const { existsSync, readFileSync } = await import("node:fs");
		if (args.action === "ui") {
			if (typeof args.root !== "string" || args.root.trim() === "") throw new Error("review action=source 需要 root（HTML/CSS 文件或目录）");
			const target = await resolveArg(args.root, exec);
			if (!existsSync(target)) throw new Error(`path not found: ${target}`);
			const report = await auditSource(target);
			if (args.render !== true) return applyVerdictFilters(report, args);
			// render=true：静态解析算不准的（rgba / CSS 变量 / 渐变底）改用**真实渲染像素**量。
			// 找不到 HTML 入口就如实说做不到，不假装算过。
			const entry = (() => {
				if (statSync(target).isFile()) return target.endsWith(".html") ? target : null;
				const names = readdirSync(target).filter((f) => f.endsWith(".html"));
				if (names.includes("index.html")) return join(target, "index.html");
				return names.length > 0 ? join(target, names[0]) : null;
			})();
			if (entry === null) {
				report.metrics.renderedContrast = { rendered: false, reason: "没有找到 .html 入口（render 只对 HTML 页面有效）" };
				return applyVerdictFilters(report, args);
			}
			const scratch = mkdtempSync(join(tmpdir(), "dsh-contrast-"));
			try {
				const measured = measureRenderedContrast({ htmlPath: entry, outDir: scratch, width: args.width, height: args.height, browserPath: config?.browserPath });
				report.metrics.renderedContrast = measured.rendered ? { rendered: true, samples: measured.samples, bands: measured.bands, worst: measured.worst === null ? null : Math.round(measured.worst.ratio * 100) / 100 } : { rendered: false, reason: measured.reason };
				if (measured.rendered && measured.worst !== null) {
					// 逐种文字配色报：同一种字在不同位置背景不同（渐变），要给出最差那处
					const failing = measured.pairs.filter((p) => p.ratio < 4.5);
					for (const pair of failing) {
						const hard = pair.ratio < 3;
						report.findings.push({
							severity: hard ? "error" : "warn",
							rule: "contrast-effective",
							where: `render:${pair.x},${pair.y}`,
							message:
								`实际渲染对比度不足：${pair.ratio}:1（<4.5 WCAG AA）—— 文字 ${pair.fg} 压在真实背景 ${pair.bg} 上` +
								`（${pair.pixels}px 墨迹）。渐变/半透明/图片底都算在内，静态解析算不出这一项`,
							fix: "提高前景与背景的亮度差：加深文字色、给文字下方垫一层实色、或收窄背景渐变跨度——WCAG AA 要求正文 ≥4.5:1、大字号 ≥3:1"
						});
						report.counts[hard ? "error" : "warn"] += 1;
					}
				}
				// 渲染模式下颜色已经按真实像素量过：静态侧那条「N 处颜色无法解析、对比度已跳过」
				// 就不再成立。留着它，模型会以为还有没量到的颜色而不敢改（实测反复出现）。
				let effective = report;
				if (measured.rendered === true) {
					const stale = report.findings.filter((f) => f.rule === "contrast-invalid");
					if (stale.length > 0) effective = refinalizeLayout(report, report.findings.filter((f) => f.rule !== "contrast-invalid"));
				}
				return applyVerdictFilters(effective, args);
			} finally {
				rmSync(scratch, { recursive: true, force: true });
			}
		}
		const input = typeof args.input === "string" ? args.input.trim() : "";
		if (input === "") throw new Error(`action=${args.action} 需要 input（SVG 标记 / .svg 路径 / .png 路径）`);
		if (args.action === "svg") {
			// 内联标记没有目录，读不到 .design-intent.json；文件模式从它所在目录读。
			if (input.includes("<")) return applyVerdictFilters(auditSvg(input, { name: "inline-svg" }), args);
			const file = await resolveArg(input, exec);
			if (!existsSync(file)) throw new Error(`SVG 文件读不到：${input}（解析为 ${file}；相对路径按会话目录）`);
			return applyVerdictFilters(auditSvg(readFileSync(file, "utf8"), { name: basename(file), intentDir: dirname(file) }), args);
		}
		// image：PNG / JPEG / WebP（SVG 先用 render action=svg 出 PNG）
		const file = await resolveArg(input, exec);
		if (!existsSync(file)) throw new Error(`图片文件读不到：${input}（解析为 ${file}；相对路径按会话目录）`);
		// 目录 = 一批截图：逐图体检 + 跨图几何一致性（哪张构图离群、是否同一套栅格）。
		// 审查一轮界面从来不是一张图；单图只能给分数，量不出「第 7 张和第 2 张不一样」。
		if (statSync(file).isDirectory()) {
			const listing = await imagesInDir(file);
			if (listing === null) throw new Error(`目录里没有 PNG/JPEG/WebP：${file}`);
			const entries = [];
			const unreadable = [];
			for (const one of listing.images) {
				// 单张坏图不拖垮整批：记下来点名，其余照常体检。
				try {
					const audit = auditImage(await readAsPng(one), { name: basename(one) });
					entries.push({
						name: basename(one),
						score: audit.score,
						grade: audit.grade,
						size: `${audit.metrics.canvas[0]}×${audit.metrics.canvas[1]}`,
						background: audit.metrics.background,
						cols: audit.metrics.segments.cols,
						margins: audit.metrics.marginsPct,
						// 这张图最严重的一条规则：离群图要能指到具体毛病，而不是只说「它离群」
						top: audit.findings.find((f) => f.severity === "error")?.rule ?? audit.findings[0]?.rule ?? "none"
					});
				} catch (error) {
					unreadable.push({ name: basename(one), reason: error instanceof Error ? error.message : String(error) });
				}
			}
			if (entries.length === 0) {
				throw new Error(`目录里的图都读不出来：${file}（${unreadable[0]?.reason ?? "未知原因"}）`);
			}
			return {
				mode: "image-batch",
				target: basename(file),
				...batchSummary(entries, { truncated: listing.truncated, total: listing.total }),
				...(unreadable.length === 0 ? {} : { unreadable })
			};
		}
		if (/\.(?:jpe?g|webp|png)$/i.test(file) === false) {
			throw new Error("action=image 支持 PNG/JPEG/WebP：SVG 先用 render action=svg 出 PNG，再体检");
		}
		// JPEG/WebP 先转成同尺寸 PNG（与审美审查共用 readAsPng，避免两边行为分叉）
		return applyVerdictFilters(auditImage(await readAsPng(file), { name: basename(file) }), args);
	}
		// text 模式：回答「这段文本在 HTML 的哪个位置」——位置决定能不能改、改了会不会翻车。
	// 实测过的两种翻车：① 把 emoji 换成 <svg> 时它在属性值里 → 标记被当成文本显示在页面上；
	// ② 属性值的结束引号换成 “ → 属性撑破、后半页错位。所以上下文分类是能力，不是语法糖。
	async function runEditText(args, exec, raw) {
		if (raw.trim() === "") throw new Error("action=text 需要 root（HTML 文件路径或内联标记）");
		const looksLikePath = /[\\/]|\.html?$/i.test(raw) && !/[<>]/.test(raw);
		const file = looksLikePath ? await resolveArg(raw, exec) : undefined;
		// 看着像路径就必须存在：否则 readFileSync 抛的是裸 ENOENT（只给 errno 与路径），
		// 模型看不出是「路径写错」还是「文件被删」。这里换成能照着改的提示。
		if (looksLikePath && existsSync(file) === false) {
			throw new Error(`HTML 文件不存在：${raw}（解析为 ${file}；相对路径按会话目录）。要处理内联标记请直接传带标签的 HTML`);
		}
		const source = looksLikePath ? readFileSync(file, "utf8") : raw;
		const target = looksLikePath ? raw : "(inline)";
		const find = String(args.find ?? "");
		const pairs = String(args.pairs ?? "")
			.split(/\r?\n/)
			.map((line) => line.trim())
			.filter((line) => line !== "" && line.includes("=>"))
			.map((line) => {
				const at = line.indexOf("=>");
				const replacement = line.slice(at + 2).trim();
				// `原文=>(del)` = 显式删除；`原文=>`（空）= 映射缺失，默认会被拒绝
				return { find: line.slice(0, at).trim(), replace: replacement === "(del)" ? null : replacement };
			});
		if (find === "" && pairs.length === 0) {
			// 定位模式：先看清出现在哪些上下文里，再决定能不能换
			const probe = String(args.probe ?? "");
			const kind = String(args.kind ?? "");
			if (probe === "" && kind === "") throw new Error("action=text 需要 probe / kind（定位）或 find / pairs（替换）");
			if (probe === "") {
				const result = locateClass(source, kind);
				// 文本节点数单独给：属性值与脚本里的引号/emoji 改了要么无效、要么把页面弄坏，
				// 以前把两类加在一起报「52 处」，模型会去改一个根本不存在的批量问题。
				const textTotal = result.chars.reduce((sum, c) => sum + (c.counts?.text ?? 0), 0);
				return plain({
					action: "text:scan",
					target,
					kind,
					total: result.total,
					textTotal,
					chars: result.chars.map((c) => ({ char: c.char, total: c.total, text: c.counts?.text ?? 0, counts: c.counts })),
					unconvertible: result.unconvertible.map((c) => c.char)
				});
			}
			const { found, counts, total } = locate(source, probe);
			return plain({ action: "text:scan", target, probe, total, counts, found: found.slice(0, 40) });
		}
		const result = rewriteByContext({
			source,
			...(pairs.length > 0 ? { pairs } : { find, replace: String(args.replace ?? "") }),
			scope: args.scope ?? "text"
		});
		// 一条都没匹配上 ≠ 改完了：scan 的提示写着「缺映射会当场报出来」，
		// 但以前 pairs 里的原文根本不在页面上时，返回的是「改 0 处」的成功结果。
		// 映射表是从别处抄来的（换页/换语言后很常见），静默 0 处会让模型以为已经处理过。
		const unmatched =
			pairs.length > 0
				? pairs.map((p) => p.find).filter((one) => one !== "" && source.includes(one) === false)
				: find !== "" && source.includes(find) === false
					? [find]
					: [];
		if (result.changes.length === 0 && unmatched.length > 0) {
			throw new Error(
				`映射一条都没匹配上：原文里找不到 ${unmatched.slice(0, 8).map((one) => `「${one}」`).join("、")}` +
					`${unmatched.length > 8 ? ` 等 ${unmatched.length} 条` : ""}。\n` +
					"  先跑 action=text kind=… 或 probe=… 看实际存在什么，再补映射；" +
					"如果确实要删除，写成 `原文=>(del)`。"
			);
		}
		// 写回：显式 out 优先；只给 write=true 时原地写（inline 输入无处可写，明确报错）
		const outArg = typeof args.out === "string" && args.out !== "" ? args.out : args.write === true ? (looksLikePath ? raw : undefined) : undefined;
		if (args.write === true && looksLikePath === false && (args.out === undefined || args.out === "")) {
			throw new Error("action=text 的 inline 输入没有落盘位置：要么给 out，要么传 HTML 文件路径");
		}
		let out;
		if (outArg !== undefined) {
			const outAbs = await resolveArg(outArg, exec);
			await mkdir(dirname(outAbs), { recursive: true });
			await writeFile(outAbs, result.output, "utf8");
			out = outAbs;
		}
		return plain({
			action: "text:rewrite",
			target,
			...(out === undefined ? {} : { out }),
			changes: result.changes,
			refused: result.refused,
			unmapped: result.unmapped,
			unmatched,
			bytes: Buffer.byteLength(result.output, "utf8")
		});
	}

	/* ----------------------------- render --------------------------- */
	ctx.tools.register(
		defineTool({
			name: "render",
			description: "Render SVG→PNG (offline resvg) or HTML→PNG (Edge/Chrome); html takes a dir/array.",
			parameters: {
				action: { type: "string", enum: ["html", "svg"], description: "html = 页面截图；svg = SVG 出 PNG。", required: true },
				html: { oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "html: HTML 文件路径、内联标记、目录或数组（一次出多张）。" },
				svg: { type: "string", description: "svg: SVG 文件路径或内联标记。" },
				out: { oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "输出 .png 路径或目录（多张按输入名命名）。" },
				width: { type: "number", description: "宽 px；html 视口宽，svg 等比。" },
				height: { type: "number", description: "html: 视口高 px（默认 800）。" },
				fullPage: { type: "boolean", description: "html: 量内容高后截整页。" },
				pageScale: { type: "number", description: "html: 设备像素比 0.5-4。" },
				sizes: { type: "array", items: { type: "number" }, description: "svg: 额外写这些宽度。" },
				ico: { type: "boolean", description: "svg: 额外写 .ico（6 帧）。" }
			},
			output: {
				schema: { type: "object", additionalProperties: true },
				render: (_args, value) => {
					// 小图按 KB 四舍五入会报成「0 KB」（实测 252 字节的 24px 图标），
					// 看起来像没写成功。不足 1 KB 的一律按字节报。
					const bytes = Number(value.bytes ?? 0);
					const size = bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
					const extras =
						(value.variants !== undefined ? ` · +${value.variants.length} 个尺寸：${value.variants.map((v) => v.width).join("/")}` : "") +
						(value.ico !== undefined ? " · +.ico" : "");
					if (value.action === "html") {
						// 批量：一张一行（带文件名，模型后面要靠名字选图/贴图），失败的单独列。
						if (Array.isArray(value.paths)) {
							const lines = value.items.map((one) => {
								const bytes = Number(one.bytes ?? 0);
								return `- ${basename(one.path)} ${one.width}×${one.height}${one.fullPage === true ? " 整页" : ""}, ${bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`}, ${one.scale}×`;
							});
							const failedLines = (value.failed ?? []).map((one) => `- ${basename(one.html)}：${one.message.split("\n")[0]}`);
							return [
								{
									type: "text",
									text:
										`render [html] ${value.count} 张 → ${dirname(value.paths[0])} — 浏览器引擎渲染：${value.browser}\n` +
										lines.join("\n") +
										(failedLines.length === 0 ? "" : `\n失败 ${failedLines.length} 张：\n${failedLines.join("\n")}`)
								}
							];
						}
						return [
							{
								type: "text",
								text:
									`render [html] ${value.path} (${value.width}×${value.height}` +
									(value.fullPage === true ? "，整页" : "") +
									`, ${size}, ${value.scale}× 像素比) — 浏览器引擎渲染：${value.browser}`
							}
						];
					}
					return [{ type: "text", text: `render [svg] ${value.path} (${value.width}×${value.height}, ${size}) — 透明底 RGBA 已保留${extras}` }];
				}
			},
			isConcurrencySafe: () => true,
			timeoutMs: 120000,
			async execute(args, exec) {
				if (args.action === "svg") {
					const outArg = args.out ?? args.png;
					if (typeof outArg !== "string" || outArg.trim() === "") {
						throw new Error("action=svg 需要 out（输出 .png 路径，例：out=build/icon.png）");
					}
					if (typeof args.svg !== "string" || args.svg.trim() === "") throw new Error("action=svg 需要 svg（SVG 文件路径或内联标记）");
					const svg = await resolveArg(args.svg, exec);
					const png = await resolveArg(outArg, exec);
					await mkdir(dirname(png), { recursive: true });
					return { action: "svg", ...(await renderSvg({ svg, png, width: args.width, sizes: args.sizes, ico: args.ico })) };
				}
				if (args.action === "html") {
					// HTML → PNG：需要本机 Chromium 系浏览器。为什么不能自己做：
					// 自写布局引擎去「验证」用户界面的布局，等于用可能错的尺子量东西；
					// 真实浏览器引擎才是可信参照。探测不到时明确报错，不静默假渲染。
					//
					// **批量**：实测（Flow-Pilot，11-20～11-22）67 次截图里有 39 次是自己写
					// `foreach (… msedge --headless --screenshot …)` 一条命令出 4–8 张——
					// 单张接口再准，也赢不了「一次调用出整套」。所以 html 收数组与目录，
					// out 收目录：批量语义由**已有参数**表达，不新增参数（常驻预算满档）。
					const rawList = Array.isArray(args.html) ? args.html : [args.html];
					if (rawList.length === 0) throw new Error("action=html 的 html 数组是空的");
					/** 展开成具体的页面清单：数组项逐个过，目录项取里面的 .html（按名排序）。 */
					const pages = [];
					for (const rawOne of rawList) {
						if (typeof rawOne !== "string" || rawOne.trim() === "") {
							throw new Error(`action=html 的 html 里有空项：${JSON.stringify(rawOne)}`);
						}
						const resolved = await resolveArg(rawOne, exec);
						const isDir = resolved.includes("<") === false && existsSync(resolved) === true && statSync(resolved).isDirectory();
						if (isDir === false) {
							pages.push(resolved);
							continue;
						}
						const names = readdirSync(resolved).filter((one) => /\.html?$/i.test(one)).sort();
						if (names.length === 0) throw new Error(`目录里没有 .html 文件：${resolved}`);
						for (const one of names) pages.push(join(resolved, one));
					}
					if (pages.length > MAX_BATCH) {
						throw new Error(`一次最多 ${MAX_BATCH} 张（这次 ${pages.length} 张）：拆成几次调用，或先删掉不需要的页面`);
					}
					const rawOut = args.out ?? args.png;
					if (rawOut === undefined || rawOut === "" || (Array.isArray(rawOut) && rawOut.length === 0)) {
						throw new Error("action=html 需要 out（输出 .png 路径或目录，例：out=.tmp/shot.png）；不会替你选默认路径");
					}
					const isDirPath = (raw) => /\.[a-z0-9]{1,5}$/i.test(raw) === false || /[\\/]$/.test(raw);
					/** 多张时的文件名：按输入名取，重名加 -2（两个目录里都有 index.html 很常见）。 */
					const usedNames = new Map();
					const nameFor = (html) => {
						const base = basename(html).replace(/\.html?$/i, "");
						const seen = (usedNames.get(base) ?? 0) + 1;
						usedNames.set(base, seen);
						return `${base}${seen > 1 ? `-${seen}` : ""}.png`;
					};
					const targets = [];
					if (pages.length === 1) {
						const one = Array.isArray(rawOut) ? rawOut[0] : rawOut;
						if (typeof one !== "string" || one.trim() === "") throw new Error("action=html 的 out 里有空项");
						const resolvedOut = await resolveArg(one, exec);
						const asDir = isDirPath(one) || (existsSync(resolvedOut) === true && statSync(resolvedOut).isDirectory());
						targets.push({ html: pages[0], out: asDir ? join(resolvedOut, nameFor(pages[0])) : resolvedOut });
					} else if (Array.isArray(rawOut)) {
						// 逐项对照：out 数组与展开后的页面数必须一致，错位会把 A 的图写成 B 的名字
						if (rawOut.length !== pages.length) {
							throw new Error(`out 数组有 ${rawOut.length} 项，但 html 展开成 ${pages.length} 张：数量必须一致，或把 out 给成目录`);
						}
						for (let i = 0; i < pages.length; i += 1) {
							const one = rawOut[i];
							if (typeof one !== "string" || one.trim() === "") throw new Error(`action=html 的 out[${i}] 是空的`);
							targets.push({ html: pages[i], out: await resolveArg(one, exec) });
						}
					} else {
						// 多张 + 单个 out：只可能是目录。给成 .png 文件路径时不能"顺手建个同名目录"，
						// 那会在磁盘上留下一个叫 shots.png 的文件夹，比报错更难查。
						if (isDirPath(rawOut) === false) {
							throw new Error(`出 ${pages.length} 张时 out 要给目录（例：out=.tmp/shots/），或给等长数组；收到的是文件路径：${rawOut}`);
						}
						const dir = await resolveArg(rawOut, exec);
						for (const one of pages) targets.push({ html: one, out: join(dir, nameFor(one)) });
					}
					const shots = [];
					const failed = [];
					for (const target of targets) {
						// 输出目录不存在时浏览器会静默失败（它自己创建目录不可靠），先建好。
						await mkdir(dirname(target.out), { recursive: true });
						try {
							const page = renderHtml({
								html: target.html,
								out: target.out,
								width: args.width,
								height: args.height,
								scale: args.pageScale,
								fullPage: args.fullPage,
								browserPath: config?.browserPath
							});
							shots.push({ ...page, source: target.html });
						} catch (error) {
							// 单张时原样抛出（错误文案本来就是给「这一张」写的）；批量时先跑完其余，
							// 让模型知道哪张坏了、哪张好了，而不是整批重来。
							if (targets.length === 1) throw error;
							failed.push({ html: target.html, message: String(error?.message ?? error) });
						}
					}
					if (shots.length === 0) {
						throw new Error(`action=html 的 ${failed.length} 张全部失败：\n${failed.map((one) => `- ${one.html}：${one.message.split("\n")[0]}`).join("\n")}`);
					}
					if (targets.length === 1) {
						const { source: _source, ...only } = shots[0];
						return { action: "html", ...only };
					}
					const first = shots[0];
					return {
						action: "html",
						count: shots.length,
						paths: shots.map((one) => one.path),
						items: shots.map((one) => ({
							path: one.path,
							source: one.source,
							width: one.width,
							height: one.height,
							bytes: one.bytes,
							scale: one.scale,
							fullPage: one.fullPage
						})),
						...(failed.length === 0 ? {} : { failed }),
						browser: first.browser
					};
				}
				throw new Error(`unknown action: ${args.action}（可用：html, svg）`);
			}
		})
	);

	/* ----------------------------- review --------------------------- */
	// 「判」只有一件事：拿到证据（源码 / 截图 / SVG），回答哪里不对、为什么、怎么改。
	// 介质不同所以判据不同，但输出同构——模型学一次 findings 结构就够，不必记三个工具三套口径。
	// 源码是两种病、两种分，分开报：可读性（客观，能被 CI 挡）与审美（主观，只给参考）。
	// 以前审美与可读性各报一次字号塌缩、口径还不一致；现在 S1 是唯一口径。
	const REVIEW_MEDIA = ["auto", "source", "image", "svg"];
	async function guessMedia(target) {
		const { existsSync, statSync } = await import("node:fs");
		if (!existsSync(target) || statSync(target).isDirectory()) return "source";
		const ext = (target.match(/\.[a-z0-9]+$/i)?.[0] ?? "").toLowerCase();
		return ext === ".png" || ext === ".jpg" || ext === ".jpeg" || ext === ".webp" ? "image" : ext === ".svg" ? "svg" : "source";
	}
	async function runReview(args, exec) {
		const rootArg = typeof args.root === "string" ? args.root.trim() : "";
		if (rootArg === "") throw new Error("review 需要 root（源码文件/目录、截图或 SVG；相对路径按会话目录）");
		const action = args.action ?? "auto";
		if (REVIEW_MEDIA.includes(action) === false) throw new Error(`unknown action "${action}"（可用：${REVIEW_MEDIA.join(", ")}）`);
		const target = await resolveArg(rootArg, exec);
		const media = action === "auto" ? await guessMedia(target) : action;
		// allow/ignore 里可能混着排版侧的 S/G/P 码（模型会照抄 findings 的 rule 字段）。
		// 审美侧只认自己的 21 条规则 id：把 S2 之类原样传进去会出现在「已声明豁免」里，
		// 让模型以为审美也认这个码。这里按规则表分拣，两边各拿自己认得的。
		const tasteIdsOnly = (list) => (Array.isArray(list) ? list.filter((id) => RULE_BY_ID.has(String(id).trim())) : list);
		const aestheticOpts = { ignore: tasteIdsOnly(args.ignore), allow: tasteIdsOnly(args.allow), profile: args.profile };
		const verdictOpts = { allow: args.allow, ignore: args.ignore };
		if (media === "svg") return { ...(await runLayoutCheck({ action: "svg", input: target, ...verdictOpts }, exec)), action: "svg" };
		if (media === "image") {
			// 截图两条线：构图几何（列栅格/留白/离群）与 AI 味（配色/套路/字号）。
			const isDir = existsSync(target) && statSync(target).isDirectory();
			if (isDir === false || (await imagesInDir(target)) !== null) {
				const [composition, aesthetic] = await Promise.all([
					runLayoutCheck({ action: "image", input: target, ...verdictOpts }, exec),
					taste(target, aestheticOpts)
				]);
				return { ...composition, action: "image", target: basename(target), aesthetic };
			}
			// 目录里没有图：只有「能扫到源码」才退回源码报告（批量只接管纯截图目录），
			// 否则按位图口径明确报错——静默给 0 分比报错更误导。
			try {
				await taste(target, aestheticOpts);
			} catch {
				throw new Error("目录里没有 PNG/JPEG/WebP（位图体检按截图口径）；源码请用 action=source");
			}
		}
		// 可读性是主报告（扁平返回，字段与原可读性检查一致）；审美挂在 aesthetic 下。
		// 空目录/仅二进制目录：布局侧给出 S0「没有样本」，审美降级为空报告——
		// review 的职责是报告现状，不是拿「没样本」当失败；路径写错时 S0 与 filesScanned=0 已经很清楚。
		const [aestheticOrEmpty, readability] = await Promise.all([
			taste(target, aestheticOpts).catch(() => null),
			runLayoutCheck(
				{ action: "ui", root: rootArg, render: args.render, width: args.width, height: args.height, allow: args.allow, ignore: args.ignore },
				exec
			)
		]);
		const aesthetic =
			aestheticOrEmpty ??
			({
				score: 0,
				grade: "clean",
				counts: { error: 0, warn: 0, info: 0 },
				findings: [],
				findingsTotal: 0,
				findingsTruncated: false,
				actions: [],
				advisories: [],
				exempted: [],
				metrics: [],
				filesScanned: 0,
				coOccurrence: { level: "none", text: "没有可扫的源码文件" }
			});
		return { ...readability, action: "source", target: basename(target), aesthetic };
	}
	ctx.tools.register(
		defineTool({
			name: "review",
				description:
					"Visual review of source/screenshot/SVG: findings with severity + fix, two 0-100 scores (readability, aesthetic; lower better).",
				parameters: {
					action: { type: "string", enum: REVIEW_MEDIA, description: "auto = 按后缀判（png→image、svg→svg、其余 source）。" },
					root: { type: "string", description: "File, dir, .png/.jpg/.webp shot, or .svg; abs or session-relative.", required: true },
					profile: { type: "string", enum: ["balanced", "strict", "structure"], description: "审美严格度（source/image 生效）。" },
					allow: { type: "array", items: { type: "string" }, description: "deliberate rule ids（写进 .design-intent.json 更好）。" },
					ignore: { type: "array", items: { type: "string" }, description: "rule ids to skip entirely." },
					render: { type: "boolean", description: "source: 真渲染量对比度（渐变/图片底才准）。" },
					width: { type: "number", description: "render: 视口宽 px。" },
					height: { type: "number", description: "render: 视口高 px。" }
				},
				output: {
					schema: { type: "object", additionalProperties: true },
					render: (args, value) => {
						const block = (label, report, limit = 6) => {
							const items = (report.findings ?? []).slice(0, limit).map((f) => {
								// 两份报告同构渲染，但字段不同：排版判据带 severity/where/message，
								// 审美判据带 file/line/evidence（21 条规则没有 error/warn 分级）。
								// 以前统一按前者读，审美每条都打成「[undefined] … undefined」。
								const where =
									f.where !== undefined
										? ` @${f.where}`
										: f.file === undefined
											? ""
											: ` @${f.file}${f.line === undefined ? "" : `:${f.line}`}`;
								const detail = f.message ?? f.evidence ?? f.label ?? "";
								// 每条都给「改完能到几分」：实测模型会连跑 4 次体检却不动手，
								// 因为它无法判断哪条值得改、改完有什么变化。权重是确定量，直接算给它。
								// 审美分是加权比值，不是逐条扣分，算不出单条影响，就不编。
								const weight = WEIGHTS[f.severity];
								const after = weight === undefined ? null : Math.max(0, (report.score ?? 0) - weight);
								const cheat = weight === undefined || f.fix === "" || f.fix === undefined ? "" : `（修完这条 ${report.score}→${after}）`;
								const head =
									`  - [${f.severity ?? "taste"}] ${f.by === "taste" ? "taste/" : ""}${f.rule}${where} ${detail}\n` +
									(f.fix === "" || f.fix === undefined ? "" : `    → ${f.fix}${cheat}`);
								// 有可执行模板时把代码块打出来：粘贴即可，不必再从建议里推断 token。
								if (f.patch === undefined || f.patch === null) return head;
								const css = String(f.patch.css)
									.split("\n")
									.map((line) => `      ${line}`)
									.join("\n");
								return `${head}\n    修复模板（可直接粘贴）：\n\`\`\`css\n${css}\n    \`\`\`\n    套用：${f.patch.apply}`;
							});
							const more = (report.findings ?? []).length > limit ? `\n  …还有 ${report.findings.length - limit} 条（只显示前 ${limit}）` : "";
							const advisory =
								Array.isArray(report.advisories) && report.advisories.length > 0
									? `\n  style advisories（不计分，自行取舍）:\n${report.advisories.slice(0, 3).map((a) => `  - ${a.label} — ${a.note}`).join("\n")}`
									: "";
							return (
								`  ${label} ${report.score}/100 (${report.grade}，扣分制越低越好) — ${report.findings?.length ?? 0} finding(s)` +
								(items.length === 0 ? "\n  no issues（没有判出问题）" : `\n${items.join("\n")}${more}`) +
								advisory +
								(report.exempted === undefined || report.exempted.length === 0 ? "" : `\n  已声明豁免（exempted by declaration）：${report.exempted.join(", ")}`) +
								(report.scopeNote === undefined ? "" : `\n  边界：${report.scopeNote}`)
							);
						};
						const head = `review [${value.action}] ${value.target ?? args.root}`;
						const intentNote = value.aesthetic?.intent?.note;
						if (value.action === "source") {
							return [
								{
									type: "text",
									text:
										`${head} — 可读性（客观，能被 CI 挡）:\n` +
										block("可读性", value, 10) +
										`\n审美（主观，只给参考）:\n` +
										block("审美", value.aesthetic) +
										(intentNote === undefined ? "" : `\n  ⚠ ${intentNote}`) +
										"\n  → 先修 error（影响可用性），再看 warn；要保留的写法写进 .design-intent.json 的 allow，别为了分数改设计"
								}
							];
						}
						if (value.mode === "image-batch") {
							const c = value.consistency;
							const spread =
								value.min.score === value.max.score
									? `（每张都 ${value.min.score}）`
									: `（最低 ${value.min.name} ${value.min.score} · 最高 ${value.max.name} ${value.max.score}）`;
							const text = [
								`review [image] ${value.count} 张 — 均分 ${value.avg}/100${spread}` +
									(value.truncated === true ? `（共 ${value.total} 张，只算了前 ${value.count}）` : ""),
								`  跨图一致性：背景 ${c.backgrounds.map((b) => `${b.color}×${b.count}`).join(" / ")} · 列栅格 ${c.columns.map((x) => `${x.cols}列×${x.count}`).join(" / ")} · 同源 ${c.sameOriginPct}%` +
									(c.sizes.length > 1 ? ` · 尺寸 ${c.sizes.length} 档（视口/局部截图天然不同，仅参考）` : ""),
								(value.outliers ?? []).length === 0
									? "  离群：无（分数都在均分 ±15 内）"
									: `  离群：${value.outliers.map((o) => `${o.name} ${o.score}/100（${o.delta > 0 ? "+" : ""}${o.delta} vs 均分）`).join(" · ")}`,
								value.unreadable === undefined
									? ""
									: `  跳过 ${value.unreadable.length} 张读不了的图：${value.unreadable.slice(0, 3).map((u) => `${u.name}（${u.reason}）`).join(" · ")}`,
								"  边界：批量仍是位图口径：只量像素事实与构图几何，字号体系/间距网格/图标成套性要看源码（review action=source）"
							]
								.filter((line) => line !== "")
								.join("\n");
							return [{ type: "text", text }];
						}
						if (value.action === "image") {
							return [
								{
									type: "text",
									text: `${head} — 构图（几何，量得准）:\n` + block("构图", value) + `\n审美（taste:image，只给参考）:\n` + block("审美", value.aesthetic)
								}
							];
						}
						return [{ type: "text", text: `${head}\n` + block("SVG 文字几何", value) }];
					}
				},
				isConcurrencySafe: () => true,
				timeoutMs: 120000,
				async execute(args, exec) {
					return runReview(args, exec);
				}
			})
	);

	/* ------------------------------ tidy ---------------------------- */
	// 「改」只有一件事：把手调的数值收敛到一套规范，或把文本安全换掉。
	// 取值收敛（CSS 数值）与位置改写（HTML 文本）合成一个——都是机械改写，
	// 安全默认也该一致：**默认不写盘**，先给清单，确认真要改再落盘。
	ctx.tools.register(
		defineTool({
			name: "tidy",
				description:
					"Mechanical edits, dry-run default: snap spacing/font/leading/radius (incl. Tailwind arbitrary px), or safe HTML rewrite.",
				parameters: {
					action: {
						type: "string",
						enum: ["scan", "spacing", "font", "leading", "radius", "text"],
						description: "scan=看现状；spacing/font/leading/radius=收敛；text=定位/替换 HTML 文本。",
						required: true
					},
					root: { type: "string", description: "CSS/HTML 文件或目录；text 可传内联 HTML。" },
					write: { type: "boolean", description: "写回文件（默认只看清单）。text 模式 out 指定写回路径。" },
					grid: { type: "number", description: "spacing/scan: 网格 px（默认 4）。" },
					scale: { type: "string", description: "font: 目标阶梯，如 12,14,16,20" },
					probe: { type: "string", description: "text: 要定位的文本（如 emoji）。" },
					kind: { type: "string", enum: ["emoji", "straight-quote", "cjk-punct"], description: "text: 整类扫描，批量替换前摸底用。" },
					find: { type: "string", description: "text: 原文（字面量）。" },
					replace: { type: "string", description: "text: 替换内容；含 <> 时只允许进文本节点。" },
					pairs: { type: "string", description: "text 批量: 每行 `原文=>替换`，批量改。" },
					scope: { type: "string", enum: ["text", "text+attr", "all"], description: "text: 允许改动的上下文，默认 text。" },
					out: { type: "string", description: "text: 写回路径；省略时用 write=true 原地写。" }
				},
				output: {
					schema: { type: "object", additionalProperties: true },
					render: (args, value) => {
						if (value.action === "text:scan") {
							if (value.kind !== undefined) {
								const textTotal = value.textTotal ?? value.total;
								const outside = Math.max(0, value.total - textTotal);
								const list = (value.chars ?? []).map((c) => `${c.char}×${c.text ?? c.total}`).join(" ") || "无";
								const dead = value.unconvertible ?? [];
								const head =
									`tidy [text:scan] ${value.target}: 文本节点里 ${textTotal} 处、${(value.chars ?? []).length} 种 —— ${list}` +
									(outside === 0 ? "" : `\n  另有 ${outside} 处在属性值/脚本/注释里（改了无效或会翻车，不在上面计数）`);
								return [
									{
										type: "text",
										text:
											`${head}\n` +
											(dead.length === 0 ? "  文本里出现的都能直接换标记" : `  ${dead.length} 种只出现在属性/脚本/注释里（换了也没用）：${dead.join(" ")}`) +
											`\n  下一步：把要改的写成 pairs（每行 \`原文=>替换\`）；一条都不匹配会直接报错，不会静默 0 处`
									}
								];
							}
							const groups = Object.entries(value.counts ?? {}).map(([k, n]) => `${k}×${n}`).join("、") || "无";
							const spots = (value.found ?? []).slice(0, 6).map((f) => `    ${f.line}行 ${f.kind}${f.attr === undefined ? "" : `(${f.attr})`}`).join("\n");
							return [
								{
									type: "text",
									text:
										`tidy [text:scan] ${value.target}: 「${value.probe}」共 ${value.total} 处 —— ${groups}\n` +
										`  可安全插入标记的只有 text 那部分；attr 里放标记一定会被当文本显示` +
										(spots === "" ? "" : `\n${spots}`)
								}
							];
						}
						if (value.action === "text:rewrite") {
							const byKind = {};
							for (const c of value.changes) byKind[c.kind] = (byKind[c.kind] ?? 0) + 1;
							const refused = value.refused ?? [];
							const detail = refused.slice(0, 5).map((r) => `    ${r.kind}${r.attr === undefined ? "" : `(${r.attr})`}：${r.reason}`).join("\n");
							return [
								{
									type: "text",
									text:
										`tidy [text:rewrite] ${value.target}: 改 ${value.changes.length} 处（${Object.entries(byKind).map(([k, n]) => `${k}×${n}`).join("、") || "—"}），拒绝 ${refused.length} 处` +
										(value.out === undefined ? "（未写盘）" : ` → ${value.out}`) +
										(refused.length === 0 ? "" : `\n  被拒绝（这些位置改了会翻车）：\n${detail}`) +
										(value.unmapped.length === 0 ? "" : `\n  ⚠ 映射为空（未改动）：${value.unmapped.slice(0, 8).join(" ")}——要删除请写 \`原文=>(del)\``) +
										((value.unmatched ?? []).length === 0 ? "" : `\n  ⚠ 这些原文在文件里没找到（未改动）：${value.unmatched.slice(0, 8).map((one) => `「${one}」`).join("、")}`)
								}
							];
						}
						if (value.action === "scan") {
							const grid = Number.isFinite(value.grid) && value.grid > 0 ? value.grid : 4;
							const targetOf = (px) => {
								const lo = Math.floor(px / grid) * grid;
								return px % grid === 0 ? `${px}` : `${lo}/${lo + grid}`;
							};
							const off = value.offGrid.slice(0, 8).map((v) => `${v.px}px×${v.count}→${targetOf(v.px)}`).join(" ") || "无";
							const sizes = value.fontSizes.map((s) => s.px).join(" / ") || "无";
							const radius = value.radius;
							const radiusLine =
								radius === undefined || radius.total === 0
									? "  圆角：没有声明"
									: radius.tokenizedRatio >= 0.5
										? `  圆角：已令牌化 ${Math.round(radius.tokenizedRatio * 100)}%（${radius.tokenized}/${radius.total} 用 var()）—— 要改就改 :root 的 --radius-* 值，不是改散落 px`
										: `  圆角：**未令牌化**（只有 ${radius.tokenized}/${radius.total} 用 var()）—— 散落值 ${radius.loosePx.slice(0, 8).map((v) => `${v.px}px×${v.count}`).join(" ") || "无"}，可跑 action=radius 收敛`;
							const tailwind =
								Array.isArray(value.tailwindFontSizes) && value.tailwindFontSizes.length > 0
									? `  组件 text-[…px]：${value.tailwindFontSizes.length} 档（扫了 ${value.componentFiles ?? 0} 个组件：${value.tailwindFontSizes
											.slice(0, 8)
											.map((s) => `${s.px}px×${s.count}`)
											.join(" ")}${value.tailwindFontSizes.length > 8 ? " …" : ""}）—— action=font 会一并收敛\n`
									: "";
							return [
								{
									type: "text",
									text:
										`tidy [scan] ${value.files} 个 CSS/HTML 文件` +
										(value.componentFiles > 0 ? ` + ${value.componentFiles} 个组件` : "") +
										` —— 间距 ${value.spacingTotal} 处，不在 ${value.grid}px 网格的 ${value.offGridCount} 处（${Math.round((value.offGridCount / Math.max(1, value.spacingTotal)) * 100)}%）\n` +
										`  不在网格：${off}\n  字号 ${value.fontSizes.length} 档：${sizes}\n` +
										tailwind +
										radiusLine
								}
							];
						}
						// 机械改写的结果清单：每个文件给了几处、改了什么
						const rows = value.perFile.map((f) => `  ${f.file}  ${f.changes} 处${f.changed ? "" : "（未写盘）"}: ${f.sample.join(" · ")}`);
						const cssCount = value.action === "font" ? value.files - value.componentFiles : value.files;
						const scope =
							`${value.files} 个文件（CSS/HTML ${cssCount}` + (value.action === "font" ? ` + 组件 ${value.componentFiles}` : "") + "）";
						return [
							{
								type: "text",
								text:
									`tidy [${value.action}] 检查 ${scope} —— 共 ${value.totalChanges} 处改动，涉及 ${value.perFile.length} 个文件` +
									`，写盘 ${value.written ? "已写" : "未写（加 write=true）"}` +
									(value.skipped > 0 ? `，跳过 ${value.skipped}` : "") +
									(rows.length === 0 ? "\n  没有需要改的值" : `\n${rows.join("\n")}`)
							}
						];
					}
				},
				// 只有纯读的 scan / 不带 out 的 text 扫描可以并发；写回会踩同一个文件。
				isConcurrencySafe: (args) => args.action === "scan" || (args.action === "text" && args.out === undefined && args.write !== true),
				timeoutMs: 60000,
				async execute(args, exec) {
					const raw = String(args.root ?? "");
					if (args.action === "text") return runEditText(args, exec, raw);
					if (raw.trim() === "") throw new Error(`action=${args.action} 需要 root（CSS/HTML 文件或目录）`);
					const input = await resolveArg(raw, exec);
					// statSync 对不存在的路径抛的是裸 ENOENT（只有 errno 与路径），
					// 模型常把它当成插件崩了。路径写错是最高频的用法错误，给能照着改的话。
					if (existsSync(input) === false) {
						throw new Error(`root 不存在：${raw}（解析为 ${input}；相对路径按会话目录）。先确认路径，或用 action=scan 试一个已知目录`);
					}
					// 组件文件（.tsx/.jsx/.vue/.svelte）单独收：Tailwind 任意值字号
					// （text-[11.5px]）只能在那里，action=font 会一并收敛。
					const filesToScan = [];
					const componentFiles = [];
					const isStyleFile = (name) => /\.(?:css|html?)$/i.test(name);
					// 测试文件是样本数据，改它等于篡改 fixture（与体检的跳过口径保持一致）。
					const isComponentFile = (name) => /\.(?:tsx?|jsx?|vue|svelte)$/i.test(name) && !TEST_FILE_RE.test(name) && !/\.d\.ts$/i.test(name);
					if (statSync(input).isFile()) {
						if (isComponentFile(input)) componentFiles.push(input);
						else filesToScan.push(input);
					} else {
						const walk = (dir) => {
							for (const entry of readdirSync(dir, { withFileTypes: true })) {
								if (entry.name.startsWith(".")) continue;
								const full = join(dir, entry.name);
								if (entry.isDirectory()) {
									if (isSkippableDir(entry.name) === false) walk(full);
									continue;
								}
								if (isStyleFile(entry.name)) filesToScan.push(full);
								else if (isComponentFile(entry.name)) componentFiles.push(full);
							}
						};
						walk(input);
					}
					if (filesToScan.length === 0 && componentFiles.length === 0) throw new Error(describeEmptyRoot(input));

					if (args.action === "scan") {
						const grid = Number.isFinite(args.grid) ? args.grid : 4;
						const merged = { grid, spacingTotal: 0, offGridCount: 0, offGrid: [], fontSizes: [] };
						const sizes = new Map();
						const offMap = new Map();
						for (const file of filesToScan) {
							const info = inspectCss(readFileSync(file, "utf8"), { grid });
							merged.spacingTotal += info.spacingTotal;
							merged.offGridCount += info.offGridCount;
							for (const v of info.offGrid) offMap.set(v.px, (offMap.get(v.px) ?? 0) + v.count);
							for (const s of info.fontSizes) sizes.set(s.px, (sizes.get(s.px) ?? 0) + s.count);
						}
						merged.offGrid = [...offMap.entries()].map(([px, count]) => ({ px, count, onGrid: false })).sort((a, b) => b.count - a.count);
						merged.fontSizes = [...sizes.entries()].sort((a, b) => a[0] - b[0]).map(([px, count]) => ({ px, count }));
						// 组件里的 Tailwind 任意值字号：CSS 里看不到，但 review 会数进档位。
						const tailMap = new Map();
						for (const file of componentFiles) {
							for (const m of readFileSync(file, "utf8").matchAll(/text-\[(\d*\.?\d+)px\]/g)) {
								const px = Number(m[1]);
								tailMap.set(px, (tailMap.get(px) ?? 0) + 1);
							}
						}
						merged.componentFiles = componentFiles.length;
						merged.tailwindFontSizes = [...tailMap.entries()].sort((a, b) => a[0] - b[0]).map(([px, count]) => ({ px, count }));
						// 圆角：跨文件汇总（令牌化率要按整个项目算，单文件看不出）
						const radius = { total: 0, tokenized: 0, values: new Map() };
						for (const file of filesToScan) {
							const info = inspectRadius(readFileSync(file, "utf8"));
							radius.total += info.total;
							radius.tokenized += info.tokenized;
							for (const n of info.px) radius.values.set(n, (radius.values.get(n) ?? 0) + 1);
						}
						merged.radius = {
							total: radius.total,
							tokenized: radius.tokenized,
							// 令牌化率：≥0.5 就该去改 --radius-* 值，而不是改散落 px
							tokenizedRatio: radius.total === 0 ? 0 : Math.round((radius.tokenized / radius.total) * 100) / 100,
							loosePx: [...radius.values.entries()].sort((a, b) => b[1] - a[1]).map(([px, count]) => ({ px, count }))
						};
						return plain({ action: "scan", files: filesToScan.length, ...merged });
					}

					const scale = String(args.scale ?? "")
						.split(/[,\s]+/)
						.map(Number)
						.filter((n) => Number.isFinite(n) && n > 0);
					if (args.action === "font" && scale.length < 2) throw new Error("action=font 需要 scale，至少两档（如 12,14,16,20,28）");
					if (args.action !== "font" && filesToScan.length === 0) {
						throw new Error(`action=${args.action} 只处理 CSS/HTML，root 下没有这些文件（组件里的 Tailwind 字号请用 action=font）：${input}`);
					}
					const perFile = [];
					let totalChanges = 0;
					let skipped = 0;
					for (const file of filesToScan) {
						const source = readFileSync(file, "utf8");
						const result =
							args.action === "spacing"
								? snapSpacing(source, { grid: args.grid })
								: args.action === "leading"
									? normalizeLeading(source)
									: args.action === "radius"
										? normalizeRadius(source)
										: mapFontSizes(source, { scale });
						totalChanges += result.changes.length;
						skipped += result.skipped;
						if (result.changes.length === 0) continue;
						perFile.push({
							file: basename(file),
							changes: result.changes.length,
							changed: args.write === true,
							sample: result.changes.slice(0, 4).map((c) => `${c.prop} ${c.from} → ${c.to}`)
						});
						if (args.write === true) await writeFile(file, result.output, "utf8");
					}
					// 组件里的 Tailwind 任意值字号：只有 action=font 会动（其他动作是纯 CSS 变换）。
					if (args.action === "font") {
						for (const file of componentFiles) {
							const result = mapTailwindFontSizes(readFileSync(file, "utf8"), { scale });
							totalChanges += result.changes.length;
							if (result.changes.length === 0) continue;
							perFile.push({
								file: basename(file),
								changes: result.changes.length,
								changed: args.write === true,
								sample: result.changes.slice(0, 4).map((c) => `text-[${c.from}] → text-[${c.to}]`)
							});
							if (args.write === true) await writeFile(file, result.output, "utf8");
						}
					}
					return plain({
						action: args.action,
						files: filesToScan.length + (args.action === "font" ? componentFiles.length : 0),
						componentFiles: componentFiles.length,
						totalChanges,
						skipped,
						written: args.write === true,
						perFile
					});
				}
			})
		);
	/* ----------------------------- style ---------------------------- */
	ctx.tools.register(
		defineTool({
			name: "style",
				description: "Style tokens (skin) + skeleton recipe + ban list (8×6); format=motion = interaction primitives.",
				parameters: {
					skin: { type: "string", enum: SKINS.map((s) => s.id), description: "visual language (base).", required: true },
					// 说明保持短：完整键表在 README，用错 key 时抛错也会列全（自文档化），
					// 不必把 20 个键名塞进每请求常驻的 schema 里。
					tokens: { type: "string", description: "k=v: fill/radius/border/shadow/font + mech(pattern/clip/dur/press…)" },
					skeleton: { type: "string", enum: SKELETONS.map((s) => s.id), description: "info structure; mixes with any skin." },
					format: { type: "string", enum: ["css", "json", "tailwind", "motion"], description: "default css; motion = 交互原语层" }
				},
				output: {
					schema: {
						type: "object",
						additionalProperties: true,
						properties: {
							skin: { type: "string" },
							skeleton: { type: "string" },
							label: { type: "string" },
							useWhen: { type: "string" },
							tone: { type: "string" },
							density: { type: "string" },
							code: { type: "string" },
							steps: { type: "array", items: { type: "string" } },
							bans: { type: "array", items: { type: "object", additionalProperties: true } },
							exempt: { type: "array", items: { type: "string" } }
						}
					},
					render: (_args, value) => {
						const groups = { quality: [], style: [], content: [] };
						for (const ban of value.bans) groups[ban.scope]?.push(ban.text);
						const banLines =
							`quality floor（不可协商）:\n${groups.quality.map((t) => `- ${t}`).join("\n")}\n\n` +
							`style advice（可声明豁免）:\n${groups.style.map((t) => `- ${t}`).join("\n")}\n\n` +
							`content:\n${groups.content.map((t) => `- ${t}`).join("\n")}`;
						return [
							{
								type: "text",
								text:
									`style [${value.skin} × ${value.skeleton}] ${value.label} (${value.density}) — ${value.tone}\n` +
									`适用：${value.useWhen}\n\n${value.code}\n\n` +
									`结构配方：\n${value.steps.map((line, i) => `${i + 1}. ${line}`).join("\n")}\n\n` +
									banLines +
									(value.exempt.length === 0 ? "" : `\n\n本皮肤有意偏离：${value.exempt.join(", ")}——写进 .design-intent.json 的 allow 即可不被计分`)
							}
						];
					}
				},
				isConcurrencySafe: () => true,
				timeoutMs: 30000,
				async execute(args) {
					return renderStyle({ skin: args.skin, skeleton: args.skeleton, format: args.format ?? "css", tokens: args.tokens });
				}
			})
		);
}

export { Config, apply, inject, name };
