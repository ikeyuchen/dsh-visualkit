#!/usr/bin/env node
/**
 * dsh-visualkit CLI —— 目前只暴露 review：让 CI 能拿退出码当门禁。
 *
 *   dsh-visualkit review src/ --json
 *   dsh-visualkit review shot.png --profile strict
 *
 * 退出码：0 = 没有 error 级 finding（warn/info 不影响，别把门禁做成噪声源）；
 *         1 = 有 error 级 finding，或有读不出来的图；2 = 用法错误 / 执行异常。
 *
 * 判据不在这里：走 lib/review.js，与 review 工具同一份代码——两套判据的分叉比没有 CLI 更糟。
 */
import { isAbsolute, join } from "node:path";

import { reviewTarget } from "../lib/review.js";

const USAGE = `用法：dsh-visualkit review <路径> [选项]

路径   源码文件/目录、截图（.png/.jpg/.jpeg/.webp）或 .svg；相对路径按当前目录

选项
  --json                 输出完整报告 JSON（CI 里自己算门禁用）
  --action <类型>        auto（默认，按后缀判）| source | image | svg
  --changed [分钟]       只审最近改动过的源码文件（默认 60 分钟，按 mtime；不走 git）
  --profile <档位>       balanced（默认）| strict | structure
  --allow <id,id>        声明为有意为之的规则（不计分，记进 exempted）
  --ignore <id,id>       完全跳过这些规则
  --render               源码模式下真渲染量对比度（需要本机浏览器）
  --width / --height     渲染视口尺寸
  --browser <路径>       指定 Edge/Chrome 可执行文件
  --limit <n>            文本输出里每条报告最多列多少条 finding（默认 10）
  -h, --help             显示本说明

退出码：0 无 error 级问题；1 有 error 级问题或读不出的图；2 用法错误或执行异常
`;

/** 解析 argv：只认长选项，值紧跟其后。 */
function parseArgs(argv) {
	const options = { json: false, action: "auto", profile: undefined, allow: undefined, ignore: undefined, render: false, changed: undefined, width: undefined, height: undefined, browser: undefined, limit: 10, target: undefined, help: false };
	const list = (value) => value.split(",").map((one) => one.trim()).filter(Boolean);
	const number = (name, value) => {
		const parsed = Number(value);
		if (Number.isFinite(parsed) === false) throw new Error(`${name} 需要一个数字，收到 ${value}`);
		return parsed;
	};
	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		const next = () => {
			if (i + 1 >= argv.length) throw new Error(`${arg} 需要一个值`);
			i += 1;
			return argv[i];
		};
		if (arg === "-h" || arg === "--help") options.help = true;
		else if (arg === "--json") options.json = true;
		else if (arg === "--render") options.render = true;
		else if (arg === "--changed") {
			// 值是可选的：`--changed 30` 收分钟数，`--changed` 单独出现就是默认 60 分钟
			const peek = argv[i + 1];
			if (peek !== undefined && /^\d+$/.test(peek)) {
				i += 1;
				options.changed = number("--changed", peek);
			} else options.changed = true;
		}
		else if (arg.startsWith("--changed=")) options.changed = number("--changed", arg.slice("--changed=".length));
		else if (arg === "--action") options.action = next();
		else if (arg === "--profile") options.profile = next();
		else if (arg === "--allow") options.allow = list(next());
		else if (arg === "--ignore") options.ignore = list(next());
		else if (arg === "--width") options.width = number("--width", next());
		else if (arg === "--height") options.height = number("--height", next());
		else if (arg === "--browser") options.browser = next();
		else if (arg === "--limit") options.limit = number("--limit", next());
		else if (arg.startsWith("-")) throw new Error(`未知选项：${arg}`);
		else if (options.target === undefined) options.target = arg;
		else throw new Error(`只接受一个路径，多出来的是：${arg}`);
	}
	return options;
}

/** 报告里的 error 数：可读性/审美/构图各自带 counts。 */
function errorCount(value) {
	const reports = [value, value?.aesthetic].filter((one) => one !== null && typeof one === "object");
	const fromCounts = reports.reduce((sum, one) => sum + (one.counts?.error ?? 0), 0);
	// 批量截图没有 counts：读不出来的图直接算失败（审查不了就不能放行）
	const unreadable = Array.isArray(value?.unreadable) ? value.unreadable.length : 0;
	return fromCounts > 0 || unreadable > 0 ? 1 : 0;
}

/** 一行分数：可读性/构图 + 审美（有才写）。Rust 源码与「没扫到」不给分数。 */
function headline(value) {
	if (value.mode === "image-batch") {
		const spread = value.min === undefined ? "" : value.min.score === value.max.score ? `（每张都 ${value.min.score}）` : `（最低 ${value.min.name} ${value.min.score} · 最高 ${value.max.name} ${value.max.score}）`;
		const same = value.consistency?.sameOriginPct === undefined ? "" : ` · 同源 ${value.consistency.sameOriginPct}%`;
		const truncated = value.truncated === true ? `（共 ${value.total} 张，只算了前 ${value.count}）` : "";
		return `${value.count} 张，均分 ${value.avg}/100${spread}${same}${truncated}`;
	}
	if (value.mode === "rust") {
		const m = value.metrics ?? {};
		const who = (m.frameworks ?? []).length > 0 ? `（${m.frameworks.join(" / ")}）` : "";
		return `Rust UI 源码${who}：${m.filesScanned} 个 .rs`;
	}
	if (value.action === "source" && (value.metrics?.filesScanned ?? 0) === 0) return "未审查：没有可检查的 UI 源码（0 个文件）";
	const score = value.score === undefined ? "" : `${value.score}/100 (${value.grade ?? "?"})`;
	const grade = value.aesthetic === undefined ? "" : ` · 审美 ${value.aesthetic.score}/100 (${value.aesthetic.grade ?? "?"})`;
	return `${score}${grade}`;
}

/** Rust 源码的事实摘要：分数之外，模型真正要照着改的是这些分布。 */
function rustFacts(value) {
	const m = value.metrics ?? {};
	const sizes = Array.isArray(m.fontSizes) ? m.fontSizes : [];
	const parts = [`字号 ${m.fontLiterals ?? 0} 处${sizes.length > 0 ? ` / ${sizes.length} 档（${sizes.slice(0, 8).map((one) => `${one.size}×${one.count}`).join(" ")}${sizes.length > 8 ? " …" : ""}）` : ""}`];
	if ((m.spacing?.total ?? 0) > 0) parts.push(`px() ${m.spacing.total} 处（${m.spacing.offGrid} 处不在 4 点档位）`);
	parts.push(`raw 颜色 ${m.rawColors?.count ?? 0} 处`);
	if ((m.glyphs ?? []).length > 0) parts.push(`字形图标 ${m.glyphs.map((one) => `${one.char}×${one.count}`).join(" ")}`);
	if ((m.themeFiles ?? []).length > 0) parts.push(`主题在 ${m.themeFiles.join(", ")}`);
	return `源码事实：${parts.join(" · ")}`;
}

/** 一条 finding：不同判据字段不同，这里取能抄进代码的那几个。 */
function findingLine(finding) {
	const where = finding.where !== undefined ? ` @${finding.where}` : finding.file === undefined ? "" : ` @${finding.file}${finding.line === undefined ? "" : `:${finding.line}`}`;
	const tag = finding.severity === undefined ? "taste" : finding.severity.toUpperCase();
	const rule = finding.by === "taste" ? `taste/${finding.rule}` : String(finding.rule ?? "?");
	const detail = finding.message ?? [finding.what, finding.evidence].filter(Boolean).join(" — ") ?? "";
	const snippet = typeof finding.snippet === "string" ? `\n    │ ${finding.snippet}` : "";
	// 行级补丁：一行改完，from → to 直接抄
	const patch =
		typeof finding.patch?.from === "string"
			? `\n    改这一行 ${finding.patch.file}:${finding.patch.line}：${finding.patch.from} → ${finding.patch.to}`
			: "";
	return `  [${tag}] ${rule}${where} — ${detail}` + (finding.fix === undefined ? "" : `\n    fix: ${finding.fix}`) + snippet + patch;
}

/** 人读输出：分数 + findings（按报告分段），够照着改就行，细节走 --json。 */
function renderText(value, limit) {
	const lines = [];
	const action = value.action ?? value.mode ?? "review";
	const target = value.target ?? "";
	lines.push(`review [${action}] ${target} — ${headline(value)}`);
	const unscanned = value.action === "source" && value.mode !== "rust" && (value.metrics?.filesScanned ?? 0) === 0;
	if (value.mode === "rust") lines.push(rustFacts(value));
	// changed 模式要把范围说清楚：分数低可能是没改对，也可能这段窗口里只扫到 2 个文件
	if (value.metrics?.changed !== undefined) {
		const c = value.metrics.changed;
		lines.push(`范围：最近 ${c.windowMinutes} 分钟内改过的 ${c.kept}/${c.total} 个源码文件（按 mtime，不走 git）`);
	}
	const blocks = [];
	if (Array.isArray(value.findings) && value.findings.length > 0) blocks.push({ label: value.mode === "rust" ? "发现" : "可读性", report: value });
	if (Array.isArray(value.aesthetic?.findings) && value.aesthetic.findings.length > 0) blocks.push({ label: "审美", report: value.aesthetic });
	if (Array.isArray(value.outliers) && value.outliers.length > 0) {
		lines.push("", "离群图：");
		for (const one of value.outliers) lines.push(`  ${one.name} ${one.score}/100（${one.delta > 0 ? "+" : ""}${one.delta} vs 均分，${one.top ?? "?"}）`);
	}
	if (Array.isArray(value.unreadable) && value.unreadable.length > 0) {
		lines.push("", "读不出来的图：");
		for (const one of value.unreadable) lines.push(`  ${one.name} — ${one.reason}`);
	}
	for (const block of blocks) {
		const findings = block.report.findings;
		const total = block.report.findingsTotal ?? findings.length;
		lines.push("", `${block.label}：${findings.length} 条（共 ${total} 条，列出前 ${Math.min(limit, findings.length)} 条）`);
		for (const finding of findings.slice(0, limit)) lines.push(findingLine(finding));
	}
	if (Array.isArray(value.notes) && value.notes.length > 0) {
		lines.push("");
		for (const note of value.notes) lines.push(`· ${note}`);
	}
	if (unscanned) {
		lines.push("", value.findings?.[0]?.message ?? "没有样本可评估", "→ 只审 HTML/CSS/Vue/JSX 与 gpui-kit / NSH 的 Rust 源码；指向前端源码，或发运行截图：review action=image root=shot.png");
	} else if (blocks.length === 0 && !Array.isArray(value.outliers)) {
		lines.push("", value.mode === "rust" ? "没有发现问题（源码事实里没判出问题）。" : "没有发现问题。");
	}
	return lines.join("\n");
}

async function main(raw) {
	// 子命令：目前只有 review。第一个词不是子命令就必须是选项（--help），否则是写错了
	const isOption = (word) => word === undefined || word.startsWith("-");
	if (isOption(raw[0]) === false && raw[0] !== "review") throw Object.assign(new Error(`未知子命令：${raw[0]}（目前只有 review）`), { usage: true });
	const options = parseArgs(raw[0] === "review" ? raw.slice(1) : raw);
	if (options.help) {
		process.stdout.write(USAGE);
		return 0;
	}
	if (options.target === undefined) throw Object.assign(new Error("需要一个路径（或用 --help 看用法）"), { usage: true });
	const value = await reviewTarget({
		root: options.target,
		action: options.action,
		allow: options.allow,
		ignore: options.ignore,
		profile: options.profile,
		render: options.render,
		changed: options.changed,
		width: options.width,
		height: options.height,
		browserPath: options.browser,
		resolve: (value) => (isAbsolute(value) ? value : join(process.cwd(), value))
	});
	process.stdout.write((options.json ? `${JSON.stringify(value, null, 2)}\n` : `${renderText(value, options.limit)}\n`));
	return errorCount(value);
}

try {
	process.exitCode = await main(process.argv.slice(2));
} catch (error) {
	process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
	if (error instanceof Error && error.usage === true) process.stderr.write(`\n${USAGE}`);
	process.exitCode = 2;
}
