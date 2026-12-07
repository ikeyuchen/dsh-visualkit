/**
 * dsh-visualkit — 视觉设计工具箱（Visual Design Toolkit，独立插件）。
 *
 * 定位：AI 做 UI 时只缺三件事——**看见**（把页面渲染成图）、**判**（指出哪里不对）、
 * **改**（给出那一行与补丁）。只给可量的视觉能力，不给风格目录（见 docs/positioning.md）。
 *
 * 3 个网关工具：
 *   icon    action=find|emit                        图标检索 / 按项目约定出码
 *   render  action=html|svg                         HTML→PNG 截图 / SVG→PNG（可出多尺寸与 .ico）
 *   review  action=auto|source|image|svg            源码审美+可读性审查 / 截图构图 / SVG 文字几何
 *
 * **独立性**：零运行时依赖，resvg 以 vendored 形式放在 vendor/（见 THIRD_PARTY.md）。
 * 除 render action=html 调用本机浏览器外不启动外部进程，不需要 Python、Krita 或 PSD 工具链。
 *
 * @module dsh-visualkit
 */
import { mkdir, writeFile } from "node:fs/promises";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { defineTool } from "@deepseek-ai/dsh-tools";
import Schema from "@deepseek-ai/schemastery";

import { registerPack, search as searchIcons } from "./icondb.js";
import { STYLES, TARGETS, emit as emitIcon } from "./emit.js";
import { checkGlyph, describeViolations } from "./icon-grid.js";
import { WEIGHTS } from "./layouts/common.js";
import { MAX_BATCH } from "./image-batch.js";
import { TEST_FILE_RE, isSkippableDir } from "./skip.js";
import { renderSvg } from "./render.js";
import { renderHtml } from "./render-html.js";
import { REVIEW_MEDIA, reviewTarget } from "./review.js";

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
	iconPacks: Schema.array(Schema.string()).default(["tabler"]).description("装载的图标包（默认 tabler；自定义包放 data/packs/<名>.icons.json）"),
	// HTML 渲染需要本机浏览器；留空自动探测，优先 Firefox（Gecko），其次 Chrome / Edge。
	browserPath: Schema.string().default("").description("render action=html 的浏览器路径（留空自动探测，优先 Firefox）"),
});

/** 工具名，顺序即注册顺序，也是提示段里的顺序。工具面固定 3 个，不做档位。 */
const TOOL_NAMES = ["icon", "render", "review"];

/** 去掉 undefined 键：工具返回值必须能 JSON 无损往返（宿主会校验）。 */
const plain = (value) => JSON.parse(JSON.stringify(value));

/**
 * gpui-kit 自带图标名单（`data/gpui-kit-icons.json`，1830 枚，来源见 THIRD_PARTY.md）。
 * 有名单才敢把出码写成 `IconName::Search`——写到不在名单里的变体直接编译不过。
 * 懒加载：只有 `target=gpui` 才读这份数据。
 */
let kitIcons = null;
function gpuiKitVariant(name) {
	const slug = String(name ?? "")
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9-]+/g, "-")
		.replace(/^-+|-+$/g, "");
	if (slug === "") return null;
	if (kitIcons === null) {
		try {
			const file = join(dirname(fileURLToPath(import.meta.url)), "..", "data", "gpui-kit-icons.json");
			const raw = JSON.parse(readFileSync(file, "utf8"));
			kitIcons = { names: new Set(Array.isArray(raw.icons) ? raw.icons : []), version: String(raw.version ?? "") };
		} catch {
			// 数据缺失不该让出码失败：当作「名单为空」，退回自备资源写法并说明
			kitIcons = { names: new Set(), version: "" };
		}
	}
	if (kitIcons.names.has(slug) === false) return null;
	// 与 gpui-kit-assets 的 build.rs 同一规则：按 - _ . 切段，每段首字母大写、其余转小写
	const variant = slug
		.split(/[-_.]/)
		.filter((part) => part !== "")
		.map((part) => part[0].toUpperCase() + part.slice(1).toLowerCase())
		.join("");
	return /^[A-Za-z][A-Za-z0-9]*$/.test(variant) ? variant : null;
}

/**
 * 提示段只放**工具描述里没有**的东西：
 *   ① 这组工具覆盖什么——不列工具名（工具本身就在 tools 清单里，再写一遍只是常驻成本）；
 *   ② 质量底线——任何风格都不能碎的硬约束；
 *   ③ 反同质化立场——风格是选择，有意偏离写声明而不是不调工具。
 * 不写「别去手拼 msedge --headless」这类否定式：能不能替代由 render 自己的描述与结果说话，
 * 官方插件的提示段也只写「什么时候该想到我」。
 */
const SYSTEM_SECTION_TAIL =
	"Visual design toolkit: rendering, icon sets, and review for UI work (source, screenshots, SVG). Edits and image reads stay with the host's own tools. Quality floor: no emoji icons, ≥1.6× title/body type jump (declare tighter app shells), 4px grid, full interaction states. Style is a choice — deliberate exceptions go in .design-intent.json.";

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
	// 提示段只在**当前 scope 至少看得到一个工具**时出现，不再逐个列名字（工具在 tools 清单里）。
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
			return SYSTEM_SECTION_TAIL;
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

	/**
	 * 从「项目自己的图标模块」里扫出成对的 name → d。
	 *
	 * 为什么需要：项目里最常见的不是 .json 图标集，而是一个 `icons.tsx` 里的字典
	 * （`"panel-left": "M3 5h…"`，或 `panelLeft: tui('M3 5h…')`）。实测两轮盲测里
	 * 模型第一反应都是把 `set` 指向那个 .tsx，然后拿到「不是合法 JSON」。
	 * 这里按「键 : 字符串字面量」扫，只要值的字面量像路径数据（以 M/m 开头）就收。
	 */
	/**
	 * 一条字符串是不是真的路径数据。
	 * 为什么要判：扫源码时「键 : 字符串」满地都是，`ambience: "master"`、`value: 'mac 快捷键'`
	 * 都以 m 开头。只按首字母收会让整套体检变成噪声——实测扫 Flow-Pilot 的 components 目录，
	 * 45 枚「图标」里 45 枚都是代码里的普通字符串。所以这里要求：只含 path 命令与数字、
	 * 至少 4 个数字、不能出现中文或其它字母。
	 */
	function looksLikePathData(value) {
		if (typeof value !== "string" || /^[Mm]/.test(value) === false) return false;
		if (/^[MmLlHhVvCcSsQqTtAaZz0-9.,\s+-]+$/.test(value) === false) return false;
		return (value.match(/-?\d*\.?\d+/g) ?? []).length >= 4;
	}

	/** 结构键不是图标名：`tui({ stroke: ['M…'] })` 里的 stroke 只是字段。 */
	const STRUCTURAL_KEYS = new Set(["stroke", "fill", "paths", "path", "d", "items", "nodes", "shapes", "draw", "small", "large"]);
	const KEY_AT = /["']?([A-Za-z_$][\w$.-]*)["']?\s*[:=]/g;

	/**
	 * 一条路径字面量属于哪个图标。
	 * 真实项目三种写法都要认：字典条目（`"panel-left": "M…"`）、键调助手（`close: tui('M…')`）、
	 * 常量 + 数组（`const plus = tui({ stroke: ['M…', 'M…'] })`）。最后一种是 Flow-Pilot
	 * 的 `icons-tui.tsx` 的形态——只认字典会让整套图标一枚都扫不到。
	 */
	function glyphNameFor(text, index) {
		const lines = text.slice(0, index).split("\n");
		const here = lines[lines.length - 1] ?? "";
		const constAt = here.match(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)/);
		// 同一行里、const 之后的条目键优先（`const G = { "box": "M…" }` 的名字是 box，
		// 不是 G）；结构键（stroke/fill）跳过，这时才用 const 名（`const plus = tui({ stroke: [...] })`）。
		const keys = [...here.matchAll(KEY_AT)].filter((one) => one.index > (constAt?.index ?? -1));
		for (let i = keys.length - 1; i >= 0; i -= 1) {
			if (STRUCTURAL_KEYS.has(keys[i][1]) === false) return keys[i][1];
		}
		if (constAt !== null) return constAt[1];
		// 条目键可能在字面量上一行甚至更上（`task: tui(` + 换行后的 `{ stroke: [...] }`）。
		for (let i = lines.length - 2; i >= Math.max(0, lines.length - 30); i -= 1) {
			const entry = (lines[i] ?? "").match(/^\s*["']?([A-Za-z_$][\w$.-]*)["']?\s*:\s*(?:["'[]|\{|[\w$]+\()?/);
			if (entry === null) continue;
			if (STRUCTURAL_KEYS.has(entry[1])) continue;
			return entry[1];
		}
		return null;
	}

	/**
	 * 从「项目自己的图标模块」里扫出图标 → 路径。
	 *
	 * 先按字面量找路径数据，再回看上下文取名字；同一个名字下的多条路径合成一枚字形
	 * （与 readSvgGlyph 处理多 `<path>` 的口径一致）。
	 */
	function scanTextGlyphs(text, file) {
		const found = new Map();
		let anonymous = 0;
		for (const match of text.matchAll(/(["'])([Mm][^"'\n]{3,})\1/g)) {
			const d = match[2];
			if (looksLikePathData(d) === false) continue;
			const name = glyphNameFor(text, match.index) ?? `glyph-${(anonymous += 1)}`;
			const line = text.slice(0, match.index).split("\n").length;
			const prev = found.get(name);
			found.set(name, prev === undefined ? { d, line } : { d: `${prev.d} ${d}`, line: prev.line });
		}
		return [...found.entries()].map(([name, one]) => ({ name, d: one.d, line: one.line, keywords: [] }));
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

	/** 图标集来源：目录 → 逐文件 .svg；.json → 图标集 JSON；其他文本（.tsx/.ts/.js）→ 扫 name: d 字典。 */
	function loadGlyphSet(file) {
		if (statSync(file).isDirectory()) return readSvgDir(file);
		if (/\.json$/i.test(file)) return loadIconSet(file);
		// 只扫模块：HTML 里的内联 <svg> 也是「M…」字面量，但它的名字会取到 stroke-width
		// 这种属性名（实测把 corpus 的 HTML 样本扫出两枚假图标），所以其它类型直接说不认。
		if (/\.(?:tsx?|jsx?|mjs|cjs|js)$/i.test(file) === false) {
			throw new Error(`不认这种文件做图标集（${file}）：给 .json 图标集、.svg 文件/目录，或图标模块（.ts / .tsx / .js）`);
		}
		const glyphs = scanTextGlyphs(readFileSync(file, "utf8"), file);
		if (glyphs.length === 0) {
			throw new Error(
				`没从这个文件里扫到图标（${file}）：需要 "name": "M…" 这样的字典条目；也可以给 .json 图标集、.svg 目录，或直接用 name / path`
			);
		}
		return glyphs;
	}

	/**
	 * path 的两种含义：图标集（文件 / 目录）还是一条内联 d。
	 * 判据与 parseGlyphInput 的入口分支必须同源，否则「带 .tsx 的名字」会被当成 d 去解析。
	 */
	function looksLikeIconSet(raw) {
		return /[\\/]/.test(raw) || /\.(?:json|svg|tsx?|jsx?|mjs|cjs|js|txt)$/i.test(raw);
	}

	/**
	 * emit 的 path 入参收四种写法：单条 d / 内联 JSON 数组 / .json 图标集 / .svg 文件或目录。
	 * 批量时返回多枚字形，由上层逐个出码（模型一次能给一整套项目图标）。
	 */
	async function parseGlyphInput(value, exec) {
		const raw = String(value).trim();
		if (raw.startsWith("[") || raw.startsWith("{")) return parseIconSetText(raw, "内联 JSON");
		if (looksLikeIconSet(raw)) {
			const file = await resolveArg(raw, exec);
			if (!existsSync(file)) throw new Error(`图标集文件不存在：${raw}（解析为 ${file}）`);
			if (statSync(file).isDirectory()) return readSvgDir(file);
			if (/\.svg$/i.test(file)) return [readSvgGlyph(file)];
			return loadGlyphSet(file);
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

	/**
	 * 声明的图标语言 → 判据口径。
	 * 为什么必须分档：`offgrid`（x.5 落点）是 16 网格手绘的规矩，套到 24 栅格会把库自身判成
	 * 大面积违规（实测 lucide 2029 枚：16 口径严格合规 8.4%，只看拓扑 20.8%）。
	 * 所以 24 栅格只查拓扑（曲线 / 非 45°），16 栅格才查落点；`linesOnly` 显式给值优先。
	 */
	function resolveIconLang(raw) {
		const grid = raw?.grid === "16" || raw?.grid === 16 ? 16 : 24;
		return {
			grid,
			linesOnly: raw?.linesOnly === true || (raw?.linesOnly === undefined && grid === 16),
			stroke: Number.isFinite(raw?.stroke) ? raw.stroke : null,
			caps: typeof raw?.caps === "string" ? raw.caps : null,
			join: typeof raw?.join === "string" ? raw.join : null
		};
	}

	/** 严重度只按「声明了什么」判：没声明 45° 约束时，曲线与斜线不算错。 */
	function severityOf(code, lang) {
		// 解析失败与空字形永远算错：这不是风格偏好，是数据本身坏了。
		// 早先把它们和曲线一起按 linesOnly 过滤，结果是「语法错的 d」在 24 栅格下静默通过。
		if (code === "syntax" || code === "command" || code === "empty") return "error";
		if (code === "offgrid") return lang.grid === 16 ? "error" : "skip";
		if (code === "curve" || code === "diagonal") return lang.linesOnly ? "error" : "skip";
		return "warn";
	}

	/** allow 的三种粒度：整枚、单条判据、整类规则。 */
	function allowMatcher(allow) {
		return (name, code) => (allow.has(name) ? name : allow.has(`${name}:${code}`) ? `${name}:${code}` : allow.has(code) ? code : null);
	}

	/**
	 * 读源码里「自己声明的语言」：检查的前提是它真的写过这些属性。
	 * 连行号与行原文一起带出来——不一致时要能说「改这一行：from → to」，
	 * 只报个文件名等于让调用方自己去找。
	 */
	function declaredLangOf(text) {
		const lines = text.split("\n");
		const pick = (pattern) => {
			const match = pattern.exec(text);
			if (match === null) return null;
			const line = text.slice(0, match.index).split("\n").length;
			return { value: match[1], line, text: (lines[line - 1] ?? "").trim() };
		};
		const stroke = pick(/(?:stroke-width|strokeWidth)[=:]\s*\{?\s*"?([\d.]+)/);
		const caps = pick(/(?:stroke-linecap|strokeLinecap)[=:]\s*\{?\s*"?(\w+)/);
		const join = pick(/(?:stroke-linejoin|strokeLinejoin)[=:]\s*\{?\s*"?(\w+)/);
		return {
			values: {
				stroke: stroke === null ? null : Number(stroke.value),
				caps: caps?.value ?? null,
				join: join?.value ?? null
			},
			where: { stroke, caps, join }
		};
	}

	// check 只回 finding、不回字形代码，所以能一次看整套；emit 的 24 枚上限是 token 成本。
	const CHECK_MAX_GLYPHS = 200;

	/**
	 * check 专用：目录模式的扫描范围。
	 *
	 * 为什么收得这么紧：实测扫真实仓库的 `src/` 会把图表路径（`path: 'M 10 80 C …'`）、
	 * 测试夹具里的大矩形当成图标——45 枚「图标」里 45 枚是普通代码字符串，报告直接变成噪声。
	 * 所以目录模式只认两种来源：`.svg` 文件，和文件名里带 icon 的模块（icons.tsx / kind-icons.ts），
	 * 并跳过测试文件。要扫别的，直接把那个文件指给 `path`，或者给一条 d。
	 */
	function readIconTree(dir) {
		const SKIP_DIR = new Set(["node_modules", ".git", "dist", "out", "build", "coverage", ".tmp", "test", "tests", "__tests__", "fixtures"]);
		const iconModule = /icon/i;
		const files = [];
		const walk = (current, depth) => {
			if (depth > 4 || files.length > 400) return;
			for (const entry of readdirSync(current, { withFileTypes: true })) {
				if (entry.isDirectory()) {
					if (SKIP_DIR.has(entry.name)) continue;
					walk(join(current, entry.name), depth + 1);
					continue;
				}
				if (/\.(?:test|spec)\.[a-z]+$/i.test(entry.name)) continue;
				if (/\.svg$/i.test(entry.name) || (iconModule.test(entry.name) && /\.(?:tsx?|jsx?|mjs|cjs|js)$/i.test(entry.name))) {
					files.push(join(current, entry.name));
				}
			}
		};
		walk(dir, 0);
		const glyphs = [];
		for (const file of files.sort()) {
			const isSvg = /\.svg$/i.test(file);
			let found;
			try {
				found = isSvg ? [readSvgGlyph(file)] : scanTextGlyphs(readFileSync(file, "utf8"), file);
			} catch {
				continue;
			}
			for (const one of found) glyphs.push({ ...one, file });
			if (glyphs.length > CHECK_MAX_GLYPHS) {
				throw new Error(`这个目录扫出超过 ${CHECK_MAX_GLYPHS} 枚图标：缩小到某个子目录，或直接指到那个图标文件`);
			}
		}
		if (glyphs.length === 0) {
			throw new Error(
				`这个目录里没扫到图标（${dir}）：目录模式只认 .svg 与文件名带 icon 的模块，且要求 "name": "M…" 这类字典条目。` +
					`项目若用常量 / 函数拼字形（const FILE_PAGE = 'M…'），直接把那个文件指给 path，或给一条 d`
			);
		}
		return { glyphs, files: files.length };
	}

	/**
	 * 项目级语言声明：`.icon-language.json`（放在项目根或图标目录旁都行）。
	 * 为什么要有它：`lang` / `allow` 每次调用都要重写一遍，实际项目里它们是**项目事实**，
	 * 不该由模型在参数里现编。文件从 `path` 所在目录往上找，最多 6 层，第一个命中为准。
	 */
	function findLanguageFile(start) {
		let dir = statSync(start).isDirectory() ? start : dirname(start);
		for (let depth = 0; depth < 6; depth += 1) {
			const file = join(dir, ".icon-language.json");
			if (existsSync(file)) return file;
			const up = dirname(dir);
			if (up === dir) break;
			dir = up;
		}
		return null;
	}

	function readLanguageFile(file) {
		let data;
		try {
			data = JSON.parse(readFileSync(file, "utf8"));
		} catch (error) {
			throw new Error(`.icon-language.json 不是合法 JSON（${file}）：${error?.message ?? error}`);
		}
		const unknown = Object.keys(data ?? {}).filter((key) => key !== "lang" && key !== "allow");
		const allow = Array.isArray(data?.allow) ? data.allow.filter((one) => typeof one === "string") : [];
		return { lang: data?.lang ?? {}, allow, unknown };
	}

	/**
	 * 图标语言体检：把项目里的整套字形按它自己声明的语言过一遍。
	 * 只读、不改码——几何类问题（曲线、非 45°）改不动参数，报告给到「哪一行、哪一枚」；
	 * 声明类问题（描边/端点/拐角与 lang 不一致）能给出可机械替换的 from → to。
	 */
	async function runIconCheck(args, exec) {
		const raw = String(args.path ?? "").trim();
		const isSet = looksLikeIconSet(raw);
		const resolved = isSet ? await resolveArg(raw, exec) : null;
		const isDir = resolved !== null && existsSync(resolved) && statSync(resolved).isDirectory();
		// 项目声明打底、调用参数覆盖：项目事实进文件，临时口径进参数
		const languageFile = resolved !== null && existsSync(resolved) ? findLanguageFile(resolved) : null;
		const project = languageFile === null ? null : readLanguageFile(languageFile);
		const lang = resolveIconLang({ ...(project?.lang ?? {}), ...(args.lang ?? {}) });
		const tree = isDir ? readIconTree(resolved) : null;
		const glyphs = tree === null ? await parseGlyphInput(raw, exec) : tree.glyphs;
		const textFile = isSet === true && isDir === false && /\.(?:tsx?|jsx?|mjs|cjs|js)$/i.test(raw) ? resolved : null;
		const source = textFile !== null && existsSync(textFile) ? readFileSync(textFile, "utf8") : null;
		const sourceLines = source === null ? null : source.split("\n");
		const sourceCache = new Map();
		const linesOf = (file) => {
			if (file === undefined) return sourceLines;
			if (sourceCache.has(file) === false) sourceCache.set(file, readFileSync(file, "utf8").split("\n"));
			return sourceCache.get(file);
		};
		const declared = source === null ? undefined : declaredLangOf(source);
		const snippetAt = (lines, line) => (lines === null || line === undefined ? undefined : (lines[line - 1] ?? "").trim().slice(0, 140));
		const allow = new Set([...(project?.allow ?? []), ...(Array.isArray(args.allow) ? args.allow : [])].map(String));
		const forgivenBy = allowMatcher(allow);
		const allowed = [];
		const items = glyphs.map((glyph) => {
			const verdict = checkGlyph(glyph.d, lang.grid);
			const findings = verdict.violations
				.map((one) => ({ code: one.code, message: one.message, severity: severityOf(one.code, lang) }))
				.map((one) => {
					const tag = one.severity === "skip" ? null : forgivenBy(glyph.name, one.code);
					if (tag === null) return one;
					allowed.push({ name: glyph.name, code: one.code, by: tag });
					return { ...one, severity: "skip" };
				})
				.filter((one) => one.severity !== "skip");
			const file = isDir === false || glyph.file === undefined ? undefined : relative(resolved, glyph.file).split("\\").join("/");
			const snippet = findings.length === 0 ? undefined : snippetAt(linesOf(glyph.file), glyph.line);
			return {
				name: glyph.name,
				...(file === undefined ? {} : { file }),
				...(glyph.line === undefined ? {} : { line: glyph.line }),
				...(snippet === undefined ? {} : { snippet }),
				ok: findings.every((one) => one.severity !== "error"),
				findings
			};
		});
		const mismatch = [];
		const patches = [];
		if (declared !== undefined) {
			for (const key of ["stroke", "caps", "join"]) {
				const present = declared.values[key];
				if (lang[key] !== null && present !== null && String(lang[key]) !== String(present)) {
					mismatch.push({ key, expected: lang[key], declared: present });
					const where = declared.where[key];
					if (where === null) continue;
					const from = String(present);
					const to = String(lang[key]);
					const occurrences = where.text.split(from).length - 1;
					patches.push({
						file: basename(raw),
						line: where.line,
						from,
						to,
						text: where.text,
						unique: occurrences === 1,
						...(occurrences === 1 ? {} : { reason: `该行里「${from}」出现 ${occurrences} 次，替换点不唯一` })
					});
				}
			}
		}
		const errors = items.reduce((sum, one) => sum + one.findings.filter((v) => v.severity === "error").length, 0);
		const warns = items.reduce((sum, one) => sum + one.findings.filter((v) => v.severity === "warn").length, 0);
		return {
			action: "audit",
			lang,
			source: isDir ? `${basename(resolved)}/` : isSet ? basename(raw) : "(inline d)",
			...(tree === null ? {} : { scanned: { files: tree.files } }),
			...(declared === undefined ? {} : { declared: declared.values }),
			mismatch,
			patches,
			allowed,
			...(project === null ? {} : { language: { file: languageFile, ...(project.unknown.length === 0 ? {} : { unknown: project.unknown }) } }),
			count: items.length,
			failing: items.filter((one) => one.ok === false).length,
			counts: { error: errors, warn: warns },
			ok: errors === 0 && mismatch.length === 0,
			items
		};
	}

	/** 单枚字形出码（path 已确定）。 */
	function emitGlyph(args, grid) {
		const isCustom = args.path !== undefined && String(args.path).trim() !== "";
		// gpui / nsh：先出标准 SVG，再包成 Rust 片段（引用同路径的 .svg 资源）
		const rustTarget = args.target === "gpui" || args.target === "nsh" ? args.target : null;
		const out = emitIcon(args.name, rustTarget === null ? args.target : "raw", {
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
		const svgCode = grid === 16 && isCustom ? out.code.replace('viewBox="0 0 24 24"', 'viewBox="0 0 16 16"') : out.code;
		const notes = [...out.notes];
		if (grid === 16 && !isCustom) {
			notes.unshift("grid=16 只对手绘 path 生效：库图标是 24 网格，改成 16 会落在半像素，本次仍按 24 网格出码");
		}
		if (grid === 16 && isCustom) notes.unshift("grid=16：viewBox 已改成 0 0 16 16（坐标不缩放）");
		// filename 为 null 时不要带这个键：JSON 里会多出一个 null，文本里会印成「建议文件名：null」
		let { filename } = out;
		const { filename: _filename, ...rest } = out;
		if (rustTarget !== null) {
			const slug = String(filename ?? args.name ?? "icon").replace(/\.svg$/i, "").replace(/[^\w.-]+/g, "-").toLowerCase() || "icon";
			filename = `${slug}.svg`;
			const rawOut = typeof args.outPath === "string" ? args.outPath.trim().replaceAll("\\", "/") : "";
			const ref = rawOut !== "" && /^[^/]/.test(rawOut) && /^[A-Za-z]:/.test(rawOut) === false ? rawOut : `icons/${filename}`;
			const variant = rustTarget === "gpui" ? gpuiKitVariant(slug) : null;
			// 命中 gpui-kit 自带名单时出枚举：不用自己放 SVG、也不用注册 AssetSource。
			// 没命中才退回 `svg().path()`——那时确实要自备资源。
			const code = rustTarget === "nsh" ? `image("${ref}")` : variant === null ? `svg().path("${ref}")` : `IconName::${variant}`;
			if (variant !== null) {
				notes.push(`target=gpui：${slug} 在 gpui-kit 自带图标包里，出 IconName::${variant}（不用自己放 SVG、不用注册资产）；尺寸用 .size() 或 Icon 组件给，别改 viewBox`);
			} else if (rustTarget === "gpui") {
				notes.push(
					`target=gpui：${slug} 不在 gpui-kit 的 ${kitIcons?.names.size ?? 0} 枚名单里，只能出 svg().path("${ref}")——把 SVG 放进自己的 assets 并在 AssetSource 里注册，别占 icons/ 前缀（会遮蔽 kit 自带的图标）`
				);
			} else {
				notes.push(`target=nsh：出 image("${ref}")，属 NSH 的 Rust 元素写法；界面在 TSX 时图标直接用 SVG/组件，这段只适用于 Rust 原生视图`);
			}
			return { ...rest, code, svg: svgCode, notes, ...(filename === null ? {} : { filename }), ...(grid === 16 ? { grid } : {}) };
		}
		return { ...rest, code: svgCode, notes, ...(filename === null || filename === undefined ? {} : { filename }), ...(grid === 16 ? { grid } : {}) };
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
				let out;
				try {
					out = emitGlyph({ ...args, path: glyph.d }, grid);
				} catch (error) {
					throw new Error(`图标集里的 ${glyph.name} 出码失败：${error instanceof Error ? error.message : String(error)}`);
				}
				return {
					name: glyph.name,
					code: out.code,
					...(out.svg === undefined ? {} : { svg: out.svg }),
					...(out.filename !== null && out.filename !== undefined ? { filename: out.filename } : {})
				};
			});
			result = {
				target: args.target,
				grid,
				count: items.length,
				...(args.style !== undefined ? { style: args.style } : {}),
				items,
				code: items.map((one) => one.code).join("\n\n"),
				notes: [
					grid === 16 ? "grid=16：viewBox 已改成 0 0 16 16（坐标不缩放）" : "24 网格出码",
					...(linesOnly ? [`已按 grid=${grid} 的直线约束校验通过`] : [])
				]
			};
			if (tsHelper !== null) result = toTsEntries(result, glyphs.map((glyph) => ({ name: glyph.name, d: glyph.d })), tsHelper);
		}

		let writtenTo;
		if (args.outPath !== undefined && String(args.outPath).trim() !== "") {
			const target = await resolveArg(args.outPath, exec);
			await mkdir(dirname(target), { recursive: true });
			await writeFile(target, result.svg ?? result.code, "utf8");
			writtenTo = target;
		}
		// 原来的 action=check 并到这里：出码顺带按声明语言体检，不再单独一个入口。
		const audit = await auditEmitted(args, result, grid, exec);
		return { ...result, ...(writtenTo === undefined ? {} : { writtenTo }), ...(audit === null ? {} : { audit }) };
	}

	/**
	 * 出码后的语言体检。输入项目图标集时复用原来的 check 实现（含 `.icon-language.json`
	 * 与 allow）；只出一枚库图标时按生成的 path d 现查，够用且不必读文件。
	 */
	async function auditEmitted(args, result, grid, exec) {
		const rawPath = args.path === undefined ? "" : String(args.path).trim();
		if (rawPath !== "") {
			// 只有显式传了 grid / linesOnly 才覆盖项目声明；否则让 .icon-language.json 作数
			const lang = {
				...(args.grid === undefined ? {} : { grid: String(grid) }),
				...(args.linesOnly === undefined ? {} : { linesOnly: args.linesOnly === true }),
				...(args.lang ?? {})
			};
			const audit = await runIconCheck({ path: rawPath, lang, allow: args.allow }, exec);
			return { ...audit, explicit: args.lang !== undefined || args.linesOnly !== undefined || args.grid !== undefined };
		}
		const d = typeof result.code === "string" ? svgPathData(result.code) : null;
		if (d === null) return null;
		const lang = resolveIconLang({ grid: String(grid), ...(args.linesOnly === true ? { linesOnly: true } : {}), ...(args.lang ?? {}) });
		const allow = new Set((Array.isArray(args.allow) ? args.allow : []).map(String));
		const forgivenBy = allowMatcher(allow);
		const allowed = [];
		const findings = checkGlyph(d, lang.grid)
			.violations.map((one) => ({ code: one.code, message: one.message, severity: severityOf(one.code, lang) }))
			.map((one) => {
				const tag = one.severity === "skip" ? null : forgivenBy(args.name ?? "icon", one.code);
				if (tag === null) return one;
				allowed.push({ name: args.name ?? "icon", code: one.code, by: tag });
				return { ...one, severity: "skip" };
			})
			.filter((one) => one.severity !== "skip");
		const errors = findings.filter((one) => one.severity === "error").length;
		const warns = findings.filter((one) => one.severity === "warn").length;
		return {
			action: "audit",
			lang,
			source: "(inline d)",
			count: 1,
			failing: errors > 0 ? 1 : 0,
			counts: { error: errors, warn: warns },
			ok: errors === 0,
			items: [{ name: args.name ?? "icon", ok: errors === 0, findings }],
			allowed,
			mismatch: [],
			patches: [],
			explicit: args.lang !== undefined || args.linesOnly === true || grid === 16
		};
	}

	ctx.tools.register(
		defineTool({
			name: "icon",
			// 描述只讲「能干什么、什么时候值得用」：库的默认外观不是卖点，能改成你的几何才是。
			// 不写精确数量：它随 iconPacks 变，且「有多少枚」不影响模型选型（选型看 query 结果）。
			description:
				"Icons (lucide + packs, offline). find: zh/en search. emit: glyph / .svg dir / project set (.tsx/.json); caps/join/strokeWidth/presets align stroke style; path for custom d; emits are audited.",
			parameters: {
				action: { type: "string", enum: ["find", "emit"], description: "find | emit.", required: true },
				query: { type: "string", description: "zh/en keywords; aliases match." },
				limit: { type: "number", description: `find: max results (default ${config.findLimit}).` },
				name: { type: "string", description: "name; omit when path/text given." },
				path: { type: "string", description: "raw d, or icon set: .json / .svg dir / icons.tsx." },
				grid: { type: "string", enum: ["16", "24"], description: "16 = TUI hand-drawn grid." },
				linesOnly: { type: "boolean", description: "reject curves and non-45° lines." },
				set: { type: "string", description: "find: project icon set (.json / .svg dir / icons.tsx) first." },
				ts: { type: "string", description: "wrap as TS entries `<name>: fn('d')`; value = fn." },
				text: { type: "string", description: "1-4 chars instead of a glyph." },
				textSize: { type: "number", description: "in 24-grid units." },
				target: { type: "string", enum: [...TARGETS, "gpui", "nsh"], description: "output convention; default raw; gpui/nsh = Rust snippet." },
				style: { type: "string", enum: STYLES, description: "preset; params override." },
				paint: { type: "string", enum: ["stroke", "fill", "both"], description: "both = fill + stroke." },
				caps: { type: "string", enum: ["round", "butt", "square"], description: "line cap; join follows." },
				join: { type: "string", enum: ["round", "miter", "bevel"], description: "line join; follows caps." },
				container: { type: "string", enum: ["none", "rounded", "circle", "squircle"], description: "chip behind glyph." },
				radius: { type: "number", description: "chip corner 0-12." },
				inset: { type: "number", description: "glyph padding 0-0.45." },
				gradient: { type: "string", enum: ["none", "linear", "radial"], description: "gradient type." },
				gradientAngle: { type: "number", description: "angle 0-360." },
				stops: { type: "array", items: { type: "string" }, description: "color or color@0-1." },
				duoOpacity: { type: "number", description: "base layer opacity." },
				shadow: { type: "string", description: "box-shadow; comma = multi." },
				dash: { type: "array", items: { type: "number" }, description: "stroke-dasharray." },
				fillRule: { type: "string", enum: ["nonzero", "evenodd"], description: "evenodd = holes." },
				shapes: {
					type: "array",
					description: "extra layers: name/path + transform, color, weight, subtract.",
					items: {
						type: "object",
						additionalProperties: false,
						properties: {
							name: { type: "string", description: "library name or path" },
							path: { type: "string", description: "raw d" },
							scale: { type: "number", description: "0.02-4" },
							dx: { type: "number", description: "x units" },
							dy: { type: "number", description: "y units, up" },
							rotate: { type: "number", description: "deg, center" },
							color: { type: "string", description: "own color" },
							stops: { type: "array", items: { type: "string" }, description: "color@0-1" },
							gradient: { type: "string", enum: ["linear", "radial"], description: "own type" },
							angle: { type: "number", description: "deg" },
							fillRule: { type: "string", enum: ["nonzero", "evenodd"], description: "evenodd = hole" },
							weight: { type: "number", description: "0.1-12" },
							subtract: { type: "boolean", description: "true = hole" }
						}
					}
				},
				size: { type: "number", description: "default 24; whale 16." },
				strokeWidth: { type: "number", description: "weight 0-64." },
				color: { type: "string", description: "any color." },
				color2: { type: "string", description: "gradient end." },
				outPath: { type: "string", description: "also write the file here." },
				allow: { type: "array", items: { type: "string" }, description: "emit: forgive name, name:code, or code." },
				lang: {
					type: "object",
					additionalProperties: false,
					description: "emit audit: grid 16|24, linesOnly, stroke, caps, join.",
					properties: {
						grid: { type: "string", enum: ["16", "24"] },
						linesOnly: { type: "boolean" },
						stroke: { type: "number" },
						caps: { type: "string", enum: ["round", "butt", "square"] },
						join: { type: "string", enum: ["round", "miter", "bevel"] }
					}
				}
			},
			output: {
				schema: { type: "object", additionalProperties: true },
				render: (args, value) => {
					const notes = value.notes?.length > 0 ? `\n${value.notes.map((n) => `· ${n}`).join("\n")}` : "";
					// 体检结果只在该说的时候出现：有越界、显式声明了语言、或批量出码。
					// 单枚库图标默认 clean，不必每次都多一行。
					const audit = value.audit;
					const auditText = (() => {
						if (audit === undefined) return "";
						if (audit.failing === 0 && audit.explicit !== true && audit.count <= 1) return "";
						const lang = audit.lang;
						const out = [
							`· 语言体检：${audit.count} 枚${audit.failing > 0 ? `，${audit.failing} 枚越界` : ""}（error ${audit.counts.error} · warn ${audit.counts.warn}）` +
								` · 语言：${lang.grid} 栅格${lang.linesOnly ? " · 只许直线与 45°" : ""}${lang.stroke === null ? "" : ` · 描边 ${lang.stroke}`}`
						];
						if (audit.language !== undefined) {
							out.push(`· 语言来自 ${basename(audit.language.file)}${audit.allowed.length > 0 ? `（allow 放过 ${audit.allowed.length} 条）` : ""}`);
						}
						if (audit.language?.unknown?.length > 0) out.push(`! .icon-language.json 里的未知键已忽略：${audit.language.unknown.join(", ")}`);
						for (const one of audit.items) {
							if (one.findings.length === 0) continue;
							const at = one.file === undefined ? (audit.source === "(inline d)" ? null : audit.source) : one.file;
							const where = at === null ? one.name : `${at}${one.line === undefined ? "" : `:${one.line}`} ${one.name}`;
							out.push(`${one.ok ? "·" : "✗"} ${where}`);
							for (const one2 of one.findings.slice(0, 3)) out.push(`   ${one2.code}（${one2.severity}）：${one2.message}`);
							if (one.snippet !== undefined) out.push(`   ↳ 原行：${one.snippet}`);
						}
						const passed = audit.items.filter((one) => one.findings.length === 0).length;
						if (audit.failing === 0) {
							out.push(`✓ ${audit.count} 枚均未越界${audit.counts.warn > 0 ? "（上述为 warn 级观感问题）" : ""}`);
						} else if (passed > 0) {
							out.push(`✓ 其余 ${passed} 枚无 finding`);
						}
						for (const one of audit.mismatch) out.push(`! ${audit.source} 里声明 ${one.key}=${one.declared}，与 lang.${one.key}=${one.expected} 不一致`);
						for (const one of audit.patches) {
							out.push(one.unique ? `   → 改这一行 ${one.file}:${one.line}：${one.from} → ${one.to}` : `   ! ${one.file}:${one.line} ${one.reason}`);
						}
						if (audit.allowed.length > 0) out.push(`· 已按 allow 放过 ${audit.allowed.length} 条：${[...new Set(audit.allowed.map((one) => one.by))].join(", ")}`);
						if (audit.failing > 0) out.push("拓扑不合语言的字形改不动参数：给 path 自绘，或换一枚拓扑兼容的字形。");
						return "\n" + out.join("\n");
					})();
					if (args.action === "find") {
						return [
							{
								type: "text",
								text:
									`icon library: ${value.count} match(es) for "${value.query}"` +
									(value.count === 0
										? " — brand/logo glyphs are usually not in the library: point `set` at the project's own icon set, or use `text` for a 1-4 char glyph, or pass `path` with your own d."
										: "") +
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
									notes +
									auditText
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
								notes +
								auditText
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
					// target 缺省走 raw：想先要一枚图标不该先猜目标约定——实测（StateDeck 2026-11-25）
					// 这条硬要求让一次调用白报错、整轮重来。给了值就仍按 enum 校验（schema 层已挡）。
					return runIconEmit(typeof args.target === "string" ? args : { ...args, target: "raw" }, exec);
				}
				throw new Error(`unknown action: ${args.action}`);
			}
		})
	);

	/* ------------------------ review 的排版判据 ---------------------- */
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
			description: "Render SVG→PNG (resvg) or HTML→PNG (browser); html: file/dir/array, selector = element.",
			parameters: {
				action: { type: "string", enum: ["html", "svg"], description: "html | svg", required: true },
				html: { oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "html: path, inline markup, dir, or array" },
				svg: { type: "string", description: "svg: file path or inline markup" },
				out: { oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "png path or dir; one per input" },
				width: { oneOf: [{ type: "number" }, { type: "array", items: { type: "number" } }], description: "px; html viewport (array = one per width), svg scales" },
				height: { type: "number", description: "html: viewport height px" },
				fullPage: { type: "boolean", description: "html: capture whole page" },
				selector: { type: "string", description: "html: element selector, first match" },
				pageScale: { type: "number", description: "html: pixel ratio 0.5-4" },
				sizes: { type: "array", items: { type: "number" }, description: "svg: also write these widths" },
				ico: { type: "boolean", description: "svg: also write .ico (6 frames)" }
			},
			output: {
				schema: { type: "object", additionalProperties: true },
				render: (_args, value) => {
					// 小图按 KB 四舍五入会报成「0 KB」（实测 252 字节的 24px 图标），
					// 看起来像没写成功。不足 1 KB 的一律按字节报。
					const bytes = Number(value.bytes ?? 0);
					const size = bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
					// 引擎与版本：同一页面在 Gecko/Blink 下的度量可能差 1px，图是谁出的一眼能对
					const engineLabel = (v) =>
						`${v.engine === "gecko" ? "Firefox" : v.engine === "chromium" ? "Chromium" : "浏览器"}${v.engineVersion ? ` ${v.engineVersion}` : ""}`;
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
										`render [html] ${value.count} 张 → ${dirname(value.paths[0])} — 渲染引擎：${engineLabel(value)}\n` +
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
									(value.clip === undefined ? "" : `，元素 ${value.clip.selector}${value.clip.matched > 1 ? `（${value.clip.matched} 个命中取第一个）` : ""}`) +
									`, ${size}, ${value.scale}× 像素比) — 渲染引擎：${engineLabel(value)}` +
									(value.clip === undefined ? "" : value.engine === "gecko" ? "（盒子按像素标记量）" : "（盒子按 DOM 量）")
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
					if (Array.isArray(args.width)) throw new Error("svg 的多尺寸用 sizes（例：sizes=[16,32,48]）；width 只收单个数字");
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
					/**
					 * 同页多视口：`width` 给数组 → 一张页面按多档宽度各出一张。
					 * 实测（RepoDeck，47 小时设计会话）：91 次 render 里 23 次是同一页重截，
					 * 而它要验的往往是「1280 和 1024 都不塌」——一次调用出多档比连调三次省，
					 * 文件名带 -1280w 也免得自己拼名字。
					 */
					const widthList = (Array.isArray(args.width) ? args.width : [args.width]).map((one) => {
						if (one === undefined || one === null) return undefined;
						const n = Number(one);
						if (!Number.isFinite(n) || n < 1 || n > 20000) throw new Error(`width 数组里有非法值：${JSON.stringify(one)}（1–20000 的 px）`);
						return Math.round(n);
					});
					if (widthList.length > 1 && pages.length > 1) {
						throw new Error(`width 给了 ${widthList.length} 档，html 又有 ${pages.length} 张：一次只展开一种维度（多页 × 多宽请分两次调用）`);
					}
					/** 多张时的文件名：按输入名取，重名加 -2（两个目录里都有 index.html 很常见）。 */
					const usedNames = new Map();
					/**
					 * 输入名 → 文件主干。内联标记没有文件名：`basename` 会按 `/` 切到 `</div>` 之后，
					 * 得到 `div>`（Windows 非法字符），浏览器退出码 0 但不出图。兜底成 page，并清掉非法字符。
					 */
					const safeStem = (html) => {
						const raw = String(html);
						if (raw.includes("<")) return "page";
						const clean = basename(raw)
							.replace(/\.html?$/i, "")
							.replace(/[\\/:*?"<>|]/g, "-")
							.replace(/^-+|-+$/g, "");
						return clean === "" ? "page" : clean;
					};
					const nameFor = (html) => {
						const base = safeStem(html);
						const seen = (usedNames.get(base) ?? 0) + 1;
						usedNames.set(base, seen);
						return `${base}${seen > 1 ? `-${seen}` : ""}.png`;
					};
					const targets = [];
					if (widthList.length > 1) {
						const stem = safeStem(pages[0]);
						if (Array.isArray(rawOut)) {
							if (rawOut.length !== widthList.length) {
								throw new Error(`out 数组有 ${rawOut.length} 项，但 width 有 ${widthList.length} 档：数量必须一致，或把 out 给成目录`);
							}
							for (let i = 0; i < widthList.length; i += 1) {
								const one = rawOut[i];
								if (typeof one !== "string" || one.trim() === "") throw new Error(`action=html 的 out[${i}] 是空的`);
								targets.push({ html: pages[0], out: await resolveArg(one, exec), viewportWidth: widthList[i] });
							}
						} else if (isDirPath(rawOut) || (existsSync(await resolveArg(rawOut, exec)) === true && statSync(await resolveArg(rawOut, exec)).isDirectory())) {
							const dir = await resolveArg(rawOut, exec);
							for (const one of widthList) targets.push({ html: pages[0], out: join(dir, `${stem}-${one === undefined ? "auto" : `${one}w`}.png`), viewportWidth: one });
						} else {
							throw new Error(`width 给了 ${widthList.length} 档时 out 要给目录（例：out=.tmp/views/），或给等长数组；收到的是文件路径：${rawOut}`);
						}
					} else if (pages.length === 1) {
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
								width: target.viewportWidth ?? args.width,
								height: args.height,
								scale: args.pageScale,
								fullPage: args.fullPage,
								selector: args.selector,
								browserPath: config?.browserPath
							});
							shots.push({ ...page, source: target.html, viewportWidth: target.viewportWidth });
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
						const { source: _source, viewportWidth: _vw, ...only } = shots[0];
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
							fullPage: one.fullPage,
							...(one.viewportWidth === undefined ? {} : { viewportWidth: one.viewportWidth })
						})),
						...(failed.length === 0 ? {} : { failed }),
						browser: first.browser,
						engine: first.engine,
						engineVersion: first.engineVersion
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
	async function runReview(args, exec) {
		return reviewTarget({
			root: typeof args.root === "string" ? args.root.trim() : "",
			action: args.action,
			allow: args.allow,
			ignore: args.ignore,
			profile: args.profile,
			render: args.render,
			changed: args.changed,
			width: args.width,
			height: args.height,
			browserPath: config?.browserPath,
			resolve: (value) => resolveArg(value, exec)
		});
	}
	ctx.tools.register(
		defineTool({
			name: "review",
				description:
					"UI review (source/shot/SVG): findings + fix + the exact location; source/shot: two 0-100 scores (lower better); Rust UI source: facts only, no score.",
				parameters: {
					action: { type: "string", enum: REVIEW_MEDIA, description: "auto by suffix; default source" },
					root: { type: "string", description: "file, dir, shot (png/jpg/webp), or svg; abs or session-relative", required: true },
					profile: { type: "string", enum: ["balanced", "strict", "structure"], description: "source/image: aesthetic strictness" },
					allow: { type: "array", items: { type: "string" }, description: "rule ids declared intentional (prefer .design-intent.json)" },
					ignore: { type: "array", items: { type: "string" }, description: "rule ids to skip entirely" },
					changed: { oneOf: [{ type: "boolean" }, { type: "number" }], description: "source: only files changed in N min (true=60, by mtime)" },
					render: { type: "boolean", description: "source: measure real contrast (needs browser)" },
					width: { type: "number", description: "render: viewport width px" },
					height: { type: "number", description: "render: viewport height px" }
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
									(f.fix === "" || f.fix === undefined ? "" : `    → ${f.fix}${cheat}`) +
									// 指到哪行就把那行贴出来：省掉一次 read + 一次找行，
									// 调用它才比「自己看」更省事（这正是它被选中的理由）。
									(typeof f.snippet === "string" ? `\n    │ ${f.snippet}` : "");
								// 有可执行模板时把代码块打出来：粘贴即可，不必再从建议里推断 token。
								if (f.patch === undefined || f.patch === null) return head;
								// 行级补丁（S2/S3）：一行改完，直接给 from → to
								if (typeof f.patch.from === "string") {
									return `${head}\n    改这一行 ${f.patch.file}:${f.patch.line}：${f.patch.from} → ${f.patch.to}\n    ${f.patch.apply}`;
								}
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
						// changed 模式必须把「范围」说清楚：分数低可能是没改对，也可能是这段窗口里只有 2 个文件
						const changedNote =
							value.metrics?.changed === undefined
								? ""
								: `\n  范围：最近 ${value.metrics.changed.windowMinutes} 分钟内改过的 ${value.metrics.changed.kept}/${value.metrics.changed.total} 个源码文件（按 mtime）`;
						const intentNote = value.aesthetic?.intent?.note;
						// 扫了很多文件却没限定范围时提一句 changed：实测连续长会话（RepoDeck 47 小时）
						// 恰恰最需要它，却一次都没想起来。只在「扫得多」时出现，不打扰单文件体检。
						const changedHint =
							value.metrics?.changed === undefined && (value.metrics?.filesScanned ?? 0) >= 8
								? `\n  → 只关心本次改动时可加 changed=true（按 mtime 只审刚改过的 ${value.metrics.filesScanned} 个文件里的那几个，不用扫全仓）`
								: "";
						if (value.mode === "rust") {
							// Rust 界面源码（gpui-kit / NSH）：只报能从源码可靠读出的事实，
							// 不打「可读性 N/100」——那会把「没量布局」说成「排版没问题」。
							const m = value.metrics ?? {};
							const sizes = Array.isArray(m.fontSizes) ? m.fontSizes : [];
							const facts = [
								`${head} — Rust UI 源码${(m.frameworks ?? []).length > 0 ? `（${m.frameworks.join(" / ")}）` : ""}：${m.filesScanned} 个 .rs`,
								m.fontLiterals > 0
									? `  字号：${m.fontLiterals} 处字面量 / ${sizes.length} 档（${sizes.slice(0, 8).map((one) => `${one.size}×${one.count}`).join(" ")}${sizes.length > 8 ? " …" : ""}）`
									: "  字号：没有 text_size(px()) 一类字面量（走 token 或档位函数）",
								(m.spacing?.total ?? 0) > 0
									? `  间距：${m.spacing.total} 处（步长 ${m.spacing.steps ?? 0} / 字面量 ${m.spacing.literals ?? 0}），不在 4 点档位 ${m.spacing.offGrid} 处`
									: "  间距：没有 px() 字面量或 .p_N() 步长调用",
								(m.sizes?.total ?? 0) > 0 ? `  尺寸：${m.sizes.total} 处宽高/定位 px()（不按 4 点网格判）` : "",
								(m.rawColors?.count ?? 0) > 0
									? `  颜色：raw 字面量 ${m.rawColors.count} 处、散在 ${m.rawColors.files} 个文件（不在 theme/tokens）`
									: `  颜色：调用点没有 raw 颜色字面量${(m.themeFiles ?? []).length > 0 ? `（主题在 ${m.themeFiles.join(", ")}）` : ""}`,
								m.theme === undefined
									? ""
									: `  主题：${m.theme.files.join(", ")} 声明字号 ${m.theme.fontSizes.length > 0 ? m.theme.fontSizes.join("/") : "未声明"}${m.theme.spacing.length > 0 ? ` · 间距 ${m.theme.spacing.join("/")}` : ""}${m.theme.colorCalls > 0 ? ` · theme() 调用 ${m.theme.colorCalls} 处` : ""}`,
								(m.glyphs ?? []).length > 0 ? `  字形当图标：${m.glyphs.map((one) => `${one.char}×${one.count}`).join(" ")}` : "",
								(m.iconFonts ?? []).length > 0 ? `  图标字体码位：${m.iconFonts.length} 种` : "",
								(m.copyHits ?? 0) > 0 ? `  界面文案：命中 AI 套路 ${m.copyHits} 处` : "",
								value.metrics?.changed === undefined
									? ""
									: `  范围：最近 ${m.changed.windowMinutes} 分钟内改过的 ${m.changed.kept}/${m.changed.total} 个 .rs（按 mtime）`
							].filter((line) => line !== "");
							const items = (value.findings ?? []).slice(0, 6).map((f) => `  [${f.severity}] ${f.rule}${f.where === undefined ? "" : ` ${f.where}`}\n    ${f.message}\n    改：${f.fix}`);
							return [
								{
									type: "text",
									text:
										facts.join("\n") +
										"\n" +
										(items.length === 0 ? "  no issues（源码事实里没有判出问题）" : items.join("\n")) +
										"\n  → 这些是源码事实（能定位、能改成 token/档位）；布局、对比度、断点只能看运行截图：review action=image root=shot.png" +
										(m.snapshot === true ? "（仓库里有 snapshot / frame-shot 截图入口，可直接用它出图）" : "")
								}
							];
						}
						if (value.action === "source") {
							/* 没扫到任何 UI 源码（.rs/.go、空目录、路径写错）：不能给「2/100 clean」——
							 * 模型会把它当成「看过了，没问题」。改成明确的「未审查」+ 下一步。
							 * 审美块也不打印：否则会看到「审美 9/100」这种由代码字符串里的箭头算出来的分。 */
							const noUiSource = (value.metrics?.filesScanned ?? 0) === 0;
							if (noUiSource) {
								const why = value.findings?.[0]?.message ?? "没有样本可评估";
								return [
									{
										type: "text",
										text:
											`${head} — 未审查：没有可检查的 UI 源码（0 个文件）\n` +
											`  ${why}` +
											changedNote +
											"\n  → 只审 HTML/CSS/Vue/JSX 与 gpui-kit / NSH 的 Rust 源码；把 root 指向前端源码，或发运行截图：review action=image root=shot.png"
									}
								];
							}
							return [
								{
									type: "text",
									text:
										`${head} — 可读性（客观，能被 CI 挡）:\n` +
										block("可读性", value, 10) +
										changedNote +
										`\n审美（主观，只给参考）:\n` +
										block("审美", value.aesthetic) +
										(intentNote === undefined ? "" : `\n  ⚠ ${intentNote}`) +
										"\n  → 先修 error（影响可用性），再看 warn；要保留的写法写进 .design-intent.json 的 allow，别为了分数改设计" +
										changedHint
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
							// clean 截图只回一行：一张正常的 app 截图不该为「没有发现」付一段
							// 边界说明的成本——真缺的是字号/对比度，本来就该走 source/svg。
							const aes = value.aesthetic ?? { score: 0, grade: "clean", findings: [], advisories: [] };
							const infoOnly = (report) =>
								(report.findings ?? []).every((one) => one.severity === "info") && (report.advisories ?? []).length === 0;
							if (value.grade === "clean" && infoOnly(value) && aes.grade === "clean" && infoOnly(aes)) {
								return [
									{
										type: "text",
										text: `${head} — 构图 ${value.score}/100 clean · 审美 ${aes.score ?? 0}/100 clean；位图层只量像素事实（字号/对比度用 action=source）`
									}
								];
							}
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


}

export { Config, apply, inject, name };
