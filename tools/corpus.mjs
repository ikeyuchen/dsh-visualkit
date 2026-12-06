/**
 * corpus.mjs — 样本（语料）契约：一份 manifest 声明目标，两种来源（仓库内 / 本机覆盖）。
 *
 * **要解决的问题**（2026-11-28 实测）：样本目录消失时，selfcheck 打印「跳过」后 exit 0、
 * 两条旧版基线用例自标 skip，于是整条防线静默失效而 CI 依旧全绿；配置还散在
 * `corpus` / `legacyBaseline` / `imageCorpus` 三个形状里，缺一个也没人知道。
 *
 * 现在的规则：
 *   1. 仓库内样本（`corpus/` 下，合成、脱敏、可入库）**必须存在**，缺了就是错——CI 才有基线；
 *   2. 本机真实项目只作为**加法覆盖**（环境变量或 `.selfcheck.local.json`），
 *      配了但目录不在 = 错（除非显式 --allow-missing-local），没配 = 跳过但会列出来；
 *   3. 所有消费方（selfcheck、两条回归测试、doctor）共用 resolveTargets()，不再各读一份配置。
 *
 * manifest 只写相对路径与逻辑 id，不出现任何本机绝对路径（发布包里也一样）。
 *
 * 用法：
 *   node tools/corpus.mjs doctor            # 列出每个目标的状态，有错则非零退出
 *   import { resolveTargets } from "./corpus.mjs"
 *
 * manifest 字段（`corpus/manifest.json`）：
 *   id          唯一键，同时也是 .selfcheck-baseline.json 的键
 *   label       给人看的名字
 *   kind        "source"（要 taste+layout 两个根）| "html"（单文件，带 expect 期望值）
 *               | "image-dir"（位图样本目录）
 *   taste/layout  kind=source 时的仓库相对路径（"lib" / "." / 文件路径）
 *   file        kind=html 时的仓库相对路径
 *   expect      kind=html 的期望 { taste, layout, fontSizes, body }
 *   env         本机覆盖用的环境变量名（优先于 local 配置）
 *   localKey    `.selfcheck.local.json` 里的键（旧格式兼容用；新格式用 overrides[id]）
 *   optional    允许「未配置」（例如位图样本），未配置时只提示不报错
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const MANIFEST_PATH = join(REPO, "corpus", "manifest.json");
export const LOCK_PATH = join(REPO, "corpus", "lock.json");
export const LOCAL_CONFIG = join(REPO, ".selfcheck.local.json");

/** 状态 → 是否算错。`unconfigured` 只有 optional=false 且声明了 env 时才提示，不算错。 */
const STATES = {
	"repo-ok": { ok: true, mark: "✓" },
	"local-ok": { ok: true, mark: "✓" },
	"repo-missing": { ok: false, mark: "✗" },
	"local-missing": { ok: false, mark: "✗" },
	unconfigured: { ok: true, mark: "-" }
};

function readJson(file, label) {
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch (error) {
		throw new Error(`${label} 读取失败（${file}）：${error instanceof Error ? error.message : String(error)}`);
	}
}

/** 读 manifest；坏文件直接抛（不静默退回空清单——那正是旧设计的老毛病）。 */
export function loadManifest({ repo = REPO } = {}) {
	const file = join(repo, "corpus", "manifest.json");
	if (existsSync(file) === false) throw new Error(`缺少样本清单：${file}（corpus 契约要求它入库）`);
	const manifest = readJson(file, "样本清单");
	const targets = Array.isArray(manifest?.targets) ? manifest.targets : null;
	if (targets === null) throw new Error(`样本清单缺少 targets 数组：${file}`);
	const ids = new Set();
	for (const target of targets) {
		if (typeof target?.id !== "string" || target.id === "") throw new Error(`样本清单里有目标缺 id：${JSON.stringify(target)}`);
		if (ids.has(target.id)) throw new Error(`样本清单里 id 重复：${target.id}`);
		ids.add(target.id);
		if (!["source", "html", "image-dir"].includes(target.kind)) throw new Error(`目标 ${target.id} 的 kind 不认识：${target.kind}`);
	}
	return { version: manifest.version ?? 1, targets };
}

/**
 * 本机覆盖。同时认新格式与旧格式（旧格式用来迁移，不静默丢配置）：
 *   新：{ "overrides": { "flow-pilot": "D:/AI/Flow-Pilot/..." }, "imageCorpus": "..." }
 *   旧：{ "corpus": { "flow-pilot": { "tasteRoot": ..., "layoutRoot": ... } }, "imageCorpus": ... }
 * 返回值：{ overrides: Map<id, path>, imageCorpus?: string, legacy: Map<id, path>, warnings: string[] }
 */
export function loadLocalConfig({ repo = REPO, env = process.env } = {}) {
	const custom = env.VISUALKIT_SELFCHECK_CORPUS;
	const file = custom ? resolve(repo, custom) : LOCAL_CONFIG;
	const result = { overrides: new Map(), legacy: new Map(), imageCorpus: undefined, warnings: [], file: existsSync(file) ? file : null };
	if (existsSync(file) === false) return result;
	let parsed;
	try {
		parsed = JSON.parse(readFileSync(file, "utf8"));
	} catch (error) {
		result.warnings.push(`${file} 解析失败（${error instanceof Error ? error.message : String(error)}），本机覆盖全部忽略`);
		return result;
	}
	if (parsed?.overrides !== null && typeof parsed?.overrides === "object" && !Array.isArray(parsed.overrides)) {
		for (const [id, path] of Object.entries(parsed.overrides)) if (typeof path === "string" && path !== "") result.overrides.set(id, path);
	}
	// 旧格式：corpus[id].tasteRoot（README/代码头部一直这么写）
	if (parsed?.corpus !== null && typeof parsed?.corpus === "object" && !Array.isArray(parsed.corpus)) {
		for (const [id, entry] of Object.entries(parsed.corpus)) {
			const path = entry?.layoutRoot ?? entry?.tasteRoot;
			if (typeof path === "string" && path !== "" && result.overrides.has(id) === false) {
				result.overrides.set(id, path);
				result.warnings.push(`本机配置里的 corpus.${id} 是旧格式，已兼容读取；建议改成 { "overrides": { "${id}": "…" } }`);
			}
		}
	}
	// 旧格式：legacyBaseline.dir（单文件语料都在这一个目录里）
	if (typeof parsed?.legacyBaseline?.dir === "string" && parsed.legacyBaseline.dir !== "") {
		result.legacy.set("legacy", parsed.legacyBaseline.dir);
		result.warnings.push(`本机配置里的 legacyBaseline.dir 是旧格式（旧版基线已改为仓库内合成样本），该键现在只影响 optional 覆盖，可删除`);
	}
	if (typeof parsed?.imageCorpus === "string" && parsed.imageCorpus !== "") result.imageCorpus = parsed.imageCorpus;
	return result;
}

/** 目标 → 实际路径与状态（唯一真源，selfcheck / 测试 / doctor 都走这里）。 */
export function resolveTargets({ repo = REPO, env = process.env, allowMissingLocal = false } = {}) {
	const manifest = loadManifest({ repo });
	const local = loadLocalConfig({ repo, env });
	const targets = manifest.targets.map((target) => {
		const base = { id: target.id, label: target.label ?? target.id, kind: target.kind, optional: target.optional === true, expect: target.expect, env: target.env, localKey: target.localKey, provenance: target.provenance };
		const abs = (rel) => (isAbsolute(rel) ? rel : resolve(repo, rel));
		if (target.kind === "source") {
			const override = (target.env ? env[target.env] : undefined) ?? local.overrides.get(target.id) ?? (target.localKey ? local.overrides.get(target.localKey) : undefined);
			if (typeof override === "string" && override !== "") {
				const path = abs(override);
				return { ...base, path, layout: path, taste: path, source: "local", state: existsSync(path) ? "local-ok" : "local-missing" };
			}
			// 本机专用目标（声明了 env、仓库里没有路径）：没配置就是「未配置」。
			// 不能退回仓库根——那会把插件自己当成 Flow-Pilot 扫，selfcheck 报整屏假回归。
			if (target.taste === undefined && target.layout === undefined) {
				return { ...base, path: null, source: null, state: "unconfigured" };
			}
			const taste = abs(target.taste ?? ".");
			const layout = abs(target.layout ?? target.taste ?? ".");
			const missing = existsSync(taste) === false || existsSync(layout) === false;
			return { ...base, path: layout, taste, layout, source: "repo", state: missing ? "repo-missing" : "repo-ok" };
		}
		if (target.kind === "html") {
			const path = abs(target.file ?? "");
			// 单文件样本同时充当 taste 与 layout 输入：消费方按统一字段取值，不用按 kind 分叉
			return { ...base, path, taste: path, layout: path, source: "repo", state: existsSync(path) ? "repo-ok" : "repo-missing" };
		}
		// image-dir：仓库里没有合成位图样本，只能本机给
		const override = target.kind === "image-dir" ? ((target.env ? env[target.env] : undefined) ?? local.imageCorpus) : undefined;
		if (typeof override === "string" && override !== "") {
			const path = abs(override);
			return { ...base, path, source: "local", state: existsSync(path) ? "local-ok" : "local-missing" };
		}
		return { ...base, path: null, source: null, state: "unconfigured" };
	});
	// 配了却不在 = 错；没配 = 跳过。--allow-missing-local 只降级 local-missing（换机器/清理磁盘时用）
	const errors = [];
	const warnings = [...local.warnings];
	const known = new Set(targets.map((one) => one.id));
	for (const id of local.overrides.keys()) {
		if (known.has(id) === false) warnings.push(`本机配置里的 ${id} 在 manifest 里没有对应目标（已忽略）——要么改 id，要么删掉这条`);
	}
	for (const target of targets) {
		if (target.state === "repo-missing") errors.push(`${target.label}（${target.id}）：仓库内样本不存在 → ${target.path}`);
		if (target.state === "local-missing" && allowMissingLocal === false) errors.push(`${target.label}（${target.id}）：本机覆盖指向的路径不存在 → ${target.path}（换机器时加 --allow-missing-local，或改 .selfcheck.local.json）`);
		if (target.state === "local-missing" && allowMissingLocal) warnings.push(`${target.label}（${target.id}）：本机覆盖路径不存在，已按 --allow-missing-local 跳过`);
		if (target.state === "unconfigured" && target.optional === false && typeof target.env === "string") {
			warnings.push(`${target.label}（${target.id}）：未配置本机样本（${target.env}），本机不会跑这一项`);
		}
	}
	return { manifest, local, targets, errors, warnings };
}

/** 样本文件的 sha256：样本被悄悄改掉/删掉时，CI 与 lock 的 diff 会立刻露出来。 */
function hashOf(file) {
	return createHash("sha256").update(readFileSync(file)).digest("hex");
}

/** 仓库内样本清单（rel → sha256）。生成物入库，用 `npm run corpus:lock` 刷新。 */
export function computeLock({ repo = REPO } = {}) {
	const { targets } = resolveTargets({ repo, allowMissingLocal: true });
	const files = {};
	for (const target of targets) {
		if (target.state !== "repo-ok" || target.kind === "image-dir") continue;
		// 只锁「单文件样本」：目录型目标（self → lib/）随代码整体变化，锁它只会让每次提交都刷 lock
		if (statSync(target.path).isFile() === false) continue;
		const rel = relative(repo, target.path).split("\\").join("/");
		files[rel] = hashOf(target.path);
	}
	return { version: 1, files };
}

/** 校验 lock：样本改了没刷 lock、lock 里有已删文件、样本没登记，三种都算错。 */
export function verifyLock({ repo = REPO } = {}) {
	const errors = [];
	const lockFile = join(repo, "corpus", "lock.json");
	if (existsSync(lockFile) === false) return [`corpus/lock.json 不存在：跑 npm run corpus:lock 生成`];
	let lock;
	try {
		lock = JSON.parse(readFileSync(lockFile, "utf8"));
	} catch (error) {
		return [`corpus/lock.json 解析失败：${error instanceof Error ? error.message : String(error)}`];
	}
	const expected = computeLock({ repo });
	for (const [rel, hash] of Object.entries(expected.files)) {
		const recorded = lock?.files?.[rel];
		if (recorded === undefined) errors.push(`样本没登记进 lock：${rel}（跑 npm run corpus:lock）`);
		else if (recorded !== hash) errors.push(`样本内容变了但 lock 没更新：${rel}（确认是有意修改后跑 npm run corpus:lock）`);
	}
	for (const rel of Object.keys(lock?.files ?? {})) {
		if (expected.files[rel] === undefined) errors.push(`lock 里的样本已不存在：${rel}`);
	}
	// 游离文件：corpus/ 下除 manifest/lock 之外的每个文件都必须被 manifest 引用（rust tidy 的「游离 .stderr」同理）
	const referenced = new Set(Object.keys(expected.files));
	const orphans = [];
	const walk = (dir) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const full = join(dir, entry.name);
			if (entry.isDirectory()) walk(full);
			else {
				const rel = relative(repo, full).split("\\").join("/");
				if (rel === "corpus/manifest.json" || rel === "corpus/lock.json") continue;
				if (referenced.has(rel) === false) orphans.push(rel);
			}
		}
	};
	const corpusDir = join(repo, "corpus");
	if (existsSync(corpusDir)) walk(corpusDir);
	for (const rel of orphans) errors.push(`游离样本（没在 manifest 里登记）：${rel}`);
	return errors;
}

/** doctor：把解析结果打成一张能直接看懂的表；有错返回 1。 */
export function doctor({ repo = REPO, env = process.env, allowMissingLocal = false } = {}) {
	const { targets, errors, warnings, local } = resolveTargets({ repo, env, allowMissingLocal });
	const lockErrors = verifyLock({ repo });
	errors.push(...lockErrors);
	const lines = [];
	const repoCount = targets.filter((one) => one.state === "repo-ok").length;
	const localCount = targets.filter((one) => one.state === "local-ok").length;
	lines.push(`corpus：${targets.length} 个目标（仓库内 ${repoCount} / 本机 ${localCount} / 未配置 ${targets.filter((one) => one.state === "unconfigured").length}）`);
	for (const target of targets) {
		const mark = STATES[target.state]?.mark ?? "?";
		const where = target.path === null ? "（未配置）" : target.path.replace(repo, ".");
		const provenance = typeof target.provenance === "string" ? `  [${target.provenance}]` : "";
		lines.push(`  ${mark} ${target.id.padEnd(16)} ${String(target.kind).padEnd(10)} ${String(target.state).padEnd(13)} ${where}${provenance}`);
	}
	if (local.file !== null) lines.push(`  本机配置：${local.file}`);
	for (const warning of warnings) lines.push(`  ! ${warning}`);
	for (const error of errors) lines.push(`  ✗ ${error}`);
	lines.push(errors.length === 0 ? "\n✅ 样本契约完整：仓库内样本齐、lock 一致、没有游离文件、本机覆盖没有指向空路径。" : "\n✗ 样本契约有问题：修好上面带 ✗ 的项（或加 --allow-missing-local），不要让回归测试静默跳过。");
	return { code: errors.length === 0 ? 0 : 1, text: lines.join("\n"), targets, errors, warnings };
}
if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
	const args = new Set(process.argv.slice(2));
	if (args.has("lock")) {
		const lock = computeLock();
		writeFileSync(LOCK_PATH, `${JSON.stringify(lock, null, 2)}\n`, "utf8");
		console.log(`corpus：样本锁已刷新（${Object.keys(lock.files).length} 个文件）→ corpus/lock.json`);
		process.exit(0);
	}
	const result = doctor({ allowMissingLocal: args.has("--allow-missing-local") });
	console.log(result.text);
	process.exit(result.code);
}
