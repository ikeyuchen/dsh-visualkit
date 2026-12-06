/**
 * review 的实现本体：源码 / 截图 / SVG 三条输入的口径都在这里。
 *
 * 从 lib/index.js 抽出来是为了让 CLI（bin/dsh-visualkit.mjs）与工具走同一份代码——
 * 若 CLI 另写一套判据，CI 跑出来的分数会和模型看到的不一致，这类分叉比没有 CLI 更糟。
 *
 * 不依赖宿主：路径解析由调用方给（工具用会话目录，CLI 用 process.cwd()）。
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";

import { auditImage, auditRustSource, auditSource, auditSvg, rustUiTarget } from "./layouts/index.js";
import { WEIGHTS, gradeOf } from "./layouts/common.js";
import { taste } from "./taste.js";
import { RULE_BY_ID } from "./rules.js";
import { MAX_BATCH, batchSummary, imagesInDir } from "./image-batch.js";
import { readAsPng } from "./image-normalize.js";
import { measureRenderedContrast } from "./contrast-render.js";

/** review 的四种输入口径（auto 按后缀判）。 */
export const REVIEW_MEDIA = ["auto", "source", "image", "svg"];

/** 审美侧的空报告：没有可扫文件、或明确不跑审美时用，字段与 taste() 的返回保持同构。 */
const emptyAesthetic = (text) => ({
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
	coOccurrence: { level: "none", text }
});

/** 排版体检三条路径：ui / svg / image。共享 0–100 分与统一报告结构（lib/layouts/common.js）。 */
export const LAYOUT_ACTIONS = ["ui", "svg", "image"];

/**
 * 重算一份排版报告：扣分制的分数是「保留 finding 的权重和」，
 * 增删一条就必须同步 score / grade / counts，否则分数和清单对不上。
 */
export function refinalizeLayout(report, findings, exempted = []) {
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

/** 按 allow（声明豁免 → 记进 exempted）与 ignore（直接跳过）过滤掉 finding 并重算分数。 */
export function applyVerdictFilters(report, args) {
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

/**
 * 排版体检本体（ui / svg / image）。
 * @param args action / root / input / render / width / height / allow / ignore
 * @param deps resolve（路径解析）与 browserPath（render=true 时量真实像素用的浏览器）
 */
export async function layoutCheck(args, { resolve, browserPath } = {}) {
	if (args.action === "ui") {
		if (typeof args.root !== "string" || args.root.trim() === "") throw new Error("review action=source 需要 root（HTML/CSS 文件或目录）");
		const target = await resolve(args.root);
		if (!existsSync(target)) throw new Error(`path not found: ${target}`);
		const report = await auditSource(target, { changed: args.changed });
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
			const measured = measureRenderedContrast({ htmlPath: entry, outDir: scratch, width: args.width, height: args.height, browserPath });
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
		const file = await resolve(input);
		if (!existsSync(file)) throw new Error(`SVG 文件读不到：${input}（解析为 ${file}；相对路径按会话目录）`);
		return applyVerdictFilters(auditSvg(readFileSync(file, "utf8"), { name: basename(file), intentDir: dirname(file) }), args);
	}
	// image：PNG / JPEG / WebP（SVG 先用 render action=svg 出 PNG）
	const file = await resolve(input);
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

/** auto 模式按扩展名猜输入类型（目录/不存在都当源码）。 */
export function guessMedia(target) {
	if (!existsSync(target) || statSync(target).isDirectory()) return "source";
	const ext = (target.match(/\.[a-z0-9]+$/i)?.[0] ?? "").toLowerCase();
	return ext === ".png" || ext === ".jpg" || ext === ".jpeg" || ext === ".webp" ? "image" : ext === ".svg" ? "svg" : "source";
}

/**
 * review 主入口：解析路径 → 判类型 → 出报告。
 * 返回结构与 review 工具的 value 完全一致（可读性在顶层，审美挂在 aesthetic 下）。
 */
export async function reviewTarget({ root, action = "auto", allow, ignore, profile, render, changed, width, height, browserPath, resolve }) {
	const rootArg = typeof root === "string" ? root.trim() : "";
	if (rootArg === "") throw new Error("review 需要 root（源码文件/目录、截图或 SVG；相对路径按会话目录）");
	if (REVIEW_MEDIA.includes(action) === false) throw new Error(`unknown action "${action}"（可用：${REVIEW_MEDIA.join(", ")}）`);
	const target = await resolve(rootArg);
	const media = action === "auto" ? guessMedia(target) : action;
	// allow/ignore 里可能混着排版侧的 S/G/P 码（模型会照抄 findings 的 rule 字段）。
	// 审美侧只认自己的 21 条规则 id：把 S2 之类原样传进去会出现在「已声明豁免」里，
	// 让模型以为审美也认这个码。这里按规则表分拣，两边各拿自己认得的。
	const tasteIdsOnly = (list) => (Array.isArray(list) ? list.filter((id) => RULE_BY_ID.has(String(id).trim())) : list);
	const aestheticOpts = { ignore: tasteIdsOnly(ignore), allow: tasteIdsOnly(allow), profile };
	const verdictOpts = { allow, ignore };
	if (media === "svg") return { ...(await layoutCheck({ action: "svg", input: target, ...verdictOpts }, { resolve })), action: "svg" };
	if (media === "image") {
		// 截图两条线：构图几何（列栅格/留白/离群）与 AI 味（配色/套路/字号）。
		const isDir = existsSync(target) && statSync(target).isDirectory();
		if (isDir === false || (await imagesInDir(target)) !== null) {
			const [composition, aesthetic] = await Promise.all([
				layoutCheck({ action: "image", input: target, ...verdictOpts }, { resolve }),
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
	// Rust 界面（gpui-kit / NSH）：没有 HTML/CSS 可扫，但源码里有能可靠读出的
	// 事实（颜色字面量 / 字号档位 / 间距网格 / 字形图标 / 文案）。单独一条 lane，
	// 认不出框架就落回下面的 HTML 路径 → 如实报「未审查」。
	if (media === "source") {
		const rust = await rustUiTarget(target).catch(() => null);
		if (rust !== null) {
			return {
				...applyVerdictFilters(await auditRustSource(rust, { changed }), verdictOpts),
				action: "source",
				target: basename(target),
				aesthetic: emptyAesthetic("Rust UI 没有 CSS 审美规则")
			};
		}
	}
	// 可读性是主报告（扁平返回，字段与原可读性检查一致）；审美挂在 aesthetic 下。
	// 空目录/仅二进制目录：布局侧给出 S0「没有样本」，审美降级为空报告——
	// review 的职责是报告现状，不是拿「没样本」当失败；路径写错时 S0 与 filesScanned=0 已经很清楚。
	const [aestheticOrEmpty, readability] = await Promise.all([
		taste(target, aestheticOpts).catch(() => null),
		layoutCheck({ action: "ui", root: rootArg, render, changed, width, height, allow, ignore }, { resolve, browserPath })
	]);
	// 单文件不是 UI 源码时，审美侧的结果不能要：审美规则按源码文本扫「文案 / 箭头」，
	// Rust / Go 的格式化字符串会被当成界面文案报出来（实测 RepoDeck 的 mod.rs 因此
	// 多出 2 条 ai-copy）。目录保持原样——审美侧自己会跳过不支持的文件，空目录本来
	// 就是 filesScanned=0 的空报告。
	const noUiFile =
		readability.metrics?.filesScanned === 0 && existsSync(target) && statSync(target).isFile();
	const aesthetic = noUiFile
		? emptyAesthetic("没有 UI 源码，审美规则未运行")
		: (aestheticOrEmpty ?? emptyAesthetic("没有可扫的源码文件"));
	return { ...readability, action: "source", target: basename(target), aesthetic };
}
