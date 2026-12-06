#!/usr/bin/env node
/**
 * selfcheck.mjs — 拿样本跑一遍体检，和基线比对，专门盯**噪声回归**。
 *
 * 为什么要它：单元测试用合成夹具，造不出“注释里的 emoji”“Vue 插值留下的空格”
 * “getElementById 绑定”这类真实形态；这一轮清掉的 60 多条假报全是拿真实项目跑出来的。
 *
 *   npm run selfcheck              # 和基线比，有新增 error/warn 命中（含图标体检）就非零退出
 *   npm run selfcheck -- --update   # 有意改了判据，刷新基线
 *   npm run selfcheck -- --verbose  # 打印每个目标的全部命中
 *   npm run selfcheck -- --allow-missing-local   # 换机器/临时清理磁盘时，忽略本机覆盖的空路径
 *
 * **样本从哪来**：一律走 `tools/corpus.mjs`（清单 `corpus/manifest.json`，说明见 docs/corpus.md）。
 *   - 仓库内合成样本（`corpus/`）必须存在，缺了直接判错——CI 靠它；
 *   - 本机真实项目只是加法覆盖（环境变量或 `.selfcheck.local.json`，均不入库）；
 *   - 未配置的目标会列出来，不会假装跑过。
 *
 * 基线文件：`.selfcheck-baseline.json`（入库，键 = manifest 里的 id，不要改键）。
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { auditSource } from "../lib/layouts/source.js";
import { taste } from "../lib/taste.js";
import { REPO as CORPUS_REPO, resolveTargets } from "./corpus.mjs";

const REPO = CORPUS_REPO;
const BASELINE = join(REPO, ".selfcheck-baseline.json");
const args = new Set(process.argv.slice(2));
const UPDATE = args.has("--update");
const VERBOSE = args.has("--verbose");

/**
 * 样本一律走 tools/corpus.mjs 的解析结果（清单在 corpus/manifest.json）：
 *   - 仓库内样本必须存在，缺了直接判错（旧设计在这里静默跳过 → exit 0，等于防线消失）；
 *   - 本机真实项目只是加法覆盖，配了却不在也判错，除非 --allow-missing-local；
 *   - 没配置的目标列出来，不假装跑过。
 */
const resolved = resolveTargets({ repo: REPO, allowMissingLocal: args.has("--allow-missing-local") });
const warnings = [...resolved.warnings];
if (resolved.errors.length > 0) {
	console.error("selfcheck：样本契约有问题，先修好再跑（`npm run corpus:doctor` 看详情）：");
	for (const line of resolved.errors) console.error(`  ✗ ${line}`);
	process.exit(1);
}
const CORPUS = resolved.targets
	.filter((target) => target.state === "repo-ok" || target.state === "local-ok")
	// 位图语料喂给 test/taste-image-corpus.test.mjs，不是源码体检的输入
	.filter((target) => target.kind !== "image-dir")
	.map((target) => ({ id: target.id, label: target.label, tasteRoot: target.taste, layoutRoot: target.layout }));
const unconfigured = resolved.targets.filter((target) => target.state === "unconfigured").map((target) => `${target.label}（${target.id}）`);

/**
 * 图标体检：把目标目录交给 icon action=emit，取它附带的 audit（项目有 .icon-language.json 就用它）。
 * 扫不到图标不是错误——大多数样本是单文件 HTML，本来就没有图标模块。
 * 这里存的是「edo 默认口径下的告警分布」，用来盯「以前不报、现在报」。
 */
let iconDef = null;
async function iconTool() {
	if (iconDef !== null) return iconDef;
	const mod = await import("../lib/index.js");
	const defs = new Map();
	mod.apply(
		{
			tools: { register: (def) => defs.set(def.name, def), get: (name) => defs.get(name) },
			systemPrompt: { section: () => {} },
			effect: () => () => {},
			get: (name) => (name === "workingDirectory" ? { ensure: async () => REPO } : undefined),
			logger: { warn() {} }
		},
		mod.Config({})
	);
	iconDef = defs.get("icon");
	return iconDef;
}

async function sampleIcons(root) {
	const def = await iconTool();
	let value;
	try {
		const emitted = await def.execute({ action: "emit", path: root }, { agent: { id: "selfcheck" }, signal: undefined });
		value = emitted.audit;
	} catch {
		return { glyphs: 0, failing: 0, codes: {} };
	}
	if (value === undefined) return { glyphs: 0, failing: 0, codes: {} };
	const codes = {};
	for (const item of value.items ?? []) {
		for (const finding of item.findings ?? []) {
			if (finding.severity === "error" || finding.severity === "warn") codes[finding.code] = (codes[finding.code] ?? 0) + 1;
		}
	}
	return { glyphs: value.count ?? 0, failing: value.failing ?? 0, codes };
}

/** 收集一个目标的「分数 + 每条规则命中次数」。 */
async function sample(target) {
	const t = await taste(target.tasteRoot, {});
	const l = await auditSource(target.layoutRoot);
	const rules = {};
	// 只有 error/warn 算“报警”；info 是参考（比如“有 3 处颜色解析不了，已跳过”）——
	// 它描述的是**覆盖面**而不是缺陷，拿它判回归会让每次新增文件都误报。
	const blocking = {};
	for (const f of l.findings) {
		rules[f.rule] = (rules[f.rule] ?? 0) + 1;
		if (f.severity === "error" || f.severity === "warn") blocking[f.rule] = (blocking[f.rule] ?? 0) + 1;
	}
	const tasteRules = {};
	for (const m of t.metrics) tasteRules[m.id] = m.score;
	const icons = await sampleIcons(target.layoutRoot);
	return { taste: t.score, tasteGrade: t.grade, layout: l.score, rules, blocking, tasteRules, icons };
}

const baseline = existsSync(BASELINE) ? JSON.parse(readFileSync(BASELINE, "utf8")) : null;
const next = {};
const problems = [];
const improvements = [];
const notes = [];
let checked = 0;

for (const target of CORPUS) {
	if (existsSync(target.tasteRoot) === false || existsSync(target.layoutRoot) === false) {
		// resolver 已经查过一遍；走到这里说明两次检查之间有文件被删（或大小写/权限差异），
		// 这属于契约被破坏，不能再"跳过"。
		console.error(`selfcheck：${target.label} 的样本刚刚消失了：${existsSync(target.tasteRoot) === false ? target.tasteRoot : target.layoutRoot}`);
		process.exit(1);
	}
	checked += 1;
	const now = await sample(target);
	next[target.id] = now;
	const before = baseline?.[target.id];
	if (before === undefined) continue;

	// ① 新增**告警**命中 = 最典型的噪声回归（以前不报的现在报了）。info 级只记一笔。
	const nowBlocking = now.blocking ?? {};
	const beforeBlocking = before.blocking ?? {};
	for (const [rule, count] of Object.entries(nowBlocking)) {
		if ((beforeBlocking[rule] ?? 0) === 0) problems.push(`${target.label}: 新出现 ${rule}×${count}（以前 0）`);
	}
	for (const [rule, count] of Object.entries(now.rules)) {
		if ((nowBlocking[rule] ?? 0) === 0 && (before.rules[rule] ?? 0) === 0) {
			notes.push(`${target.label}: 新增 info 级 ${rule}×${count}（不拦，看一眼即可）`);
		}
	}
	// 图标体检：新出现的 finding 类别、或越界枚数变多，都算噪声回归
	const nowIcons = now.icons ?? { glyphs: 0, failing: 0, codes: {} };
	const beforeIcons = before.icons;
	if (beforeIcons !== undefined) {
		for (const [code, count] of Object.entries(nowIcons.codes ?? {})) {
			if ((beforeIcons.codes?.[code] ?? 0) === 0) problems.push(`${target.label}: 图标新出现 ${code}×${count}（以前 0）`);
		}
		if (nowIcons.failing > (beforeIcons.failing ?? 0)) {
			problems.push(`${target.label}: 图标越界从 ${beforeIcons.failing ?? 0} 枚变成 ${nowIcons.failing} 枚`);
		}
	}

	for (const [rule, score] of Object.entries(now.tasteRules)) {
		const prev = before.tasteRules[rule] ?? 0;
		if (prev === 0 && score > 0) problems.push(`${target.label}: AI 味新命中 ${rule}=${score}（以前 0）`);
	}
	// ② 规则消失 = 可能是改好了，也可能是判据被改坏了，都要人看一眼（不算失败）
	for (const [rule, count] of Object.entries(before.rules)) {
		if ((now.rules[rule] ?? 0) === 0) improvements.push(`${target.label}: ${rule} 从 ×${count} 降为 0`);
	}
	for (const [rule, score] of Object.entries(before.tasteRules)) {
		if ((now.tasteRules[rule] ?? 0) === 0) improvements.push(`${target.label}: ${rule} 从 ${score} 降为 0`);
	}
}

if (checked === 0) {
	console.error("selfcheck：一个目标都没跑成——仓库内样本缺失或全部不可读，这不是「跳过」而是防线没了。");
	console.error("  先跑 `npm run corpus:doctor` 看哪个目标出了问题；仓库内样本在 corpus/ 下，应随仓库存在。");
	process.exit(1);
}

if (UPDATE) {
	// 只把本次真正跑到的目标写回；没跑到的（本机未配置）保留旧键，不会因为换机器被抹掉。
	// manifest 里已不存在的 id 才是真过期——显式删掉并说出来，避免基线里留死键。
	const known = new Set(CORPUS.map((target) => target.id));
	const stale = Object.keys(baseline ?? {}).filter((id) => known.has(id) === false);
	const kept = Object.fromEntries(Object.entries(baseline ?? {}).filter(([id]) => known.has(id)));
	const merged = { ...kept, ...next };
	writeFileSync(BASELINE, `${JSON.stringify(merged, null, 2)}\n`, "utf8");
	console.log(`selfcheck：基线已刷新（${checked} 个目标）→ ${BASELINE}`);
	if (stale.length > 0) console.log(`  已移除 manifest 里不存在的键：${stale.join(", ")}`);
	process.exit(0);
}

if (baseline === null) {
	console.log("selfcheck：还没有基线，先跑一次 `npm run selfcheck -- --update`。");
	process.exit(1);
}

console.log(`selfcheck：${checked} 个目标${unconfigured.length > 0 ? `（未配置：${unconfigured.join("、")}）` : ""}\n`);
if (warnings.length > 0) {
	// 旧格式配置、manifest 里不存在的 id、被 --allow-missing-local 降级的空路径都在这里
	for (const warning of warnings) console.log(`  ! ${warning}`);
	if (unconfigured.length > 0 || warnings.length > 0) console.log("");
}
for (const target of CORPUS) {
	const now = next[target.id];
	if (now === undefined) continue;
	const before = baseline[target.id];
	const delta = before === undefined ? "" : `（AI 味 ${before.taste} → ${now.taste}，排版 ${before.layout} → ${now.layout}）`;
	const hits = Object.entries(now.rules).map(([k, n]) => `${k}×${n}`).join(" ") || "无";
	console.log(`  ${target.label.padEnd(28)} ${String(now.taste).padStart(3)} / ${String(now.layout).padStart(3)} ${delta}`);
	if (VERBOSE) console.log(`      命中：${hits}`);
	if (VERBOSE) console.log(`      图标：${now.icons.glyphs} 枚 / 越界 ${now.icons.failing} 枚`);
}

if (notes.length > 0) {
	console.log("\ninfo 级新增（不拦，看一眼即可）：");
	for (const line of notes) console.log(`  · ${line}`);
}

if (improvements.length > 0) {
	console.log("\n判据命中减少（确认是修好了，不是判据被改坏）：");
	for (const line of improvements) console.log(`  · ${line}`);
}

if (problems.length > 0) {
	console.log("\n⚠ 噪声回归：");
	for (const line of problems) console.log(`  · ${line}`);
	console.log("\n要么修判据，要么（确认是真问题后）`npm run selfcheck -- --update` 刷新基线。");
	process.exit(1);
}

console.log("\n✅ 无误报回归：没有出现以前不报、现在报的规则。");
