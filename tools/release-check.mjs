#!/usr/bin/env node
/**
 * release-check.mjs — 发布前静态检查（不改任何文件，只判定）。
 *
 * 为什么不用人记清单：这里的每一项都是**机器能判的**，而人最容易漏的恰恰是它们
 * （版本号三处不一致、CHANGELOG 没写或日期乱序、常驻预算爆了、依赖被偷偷加上、
 * 文档链接指着已改名的文件）。动态那部分（测试、真实语料回归、真打包）明确列成
 * “必须另跑”，不在这里悄悄跳过。
 *
 *   npm run release:check      # 全过 exit 0；任一不过 exit 1
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(REPO, p), "utf8");
const fail = [];
const warn = [];
const pass = [];

const ok = (msg) => pass.push(msg);
const bad = (msg) => fail.push(msg);
const soft = (msg) => warn.push(msg);

/* 1) 版本号：package.json / package-lock.json / CHANGELOG 三处一致 */
const pkg = JSON.parse(read("package.json"));
const VERSION = pkg.version;
if (/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(VERSION) === false) bad(`package.json 版本号不是 x.y.z 或 x.y.z-<预发布>：${VERSION}`);
else ok(`版本号 ${VERSION}`);

const lock = JSON.parse(read("package-lock.json"));
const lockVersions = [lock.version, lock.packages?.[""]?.version];
if (lockVersions.every((v) => v === VERSION)) ok("package-lock.json 版本一致");
else bad(`package-lock.json 版本不一致（顶层 ${lockVersions[0]} / 包内 ${lockVersions[1]}）—— 跑 npm install 同步`);

const changelog = read("CHANGELOG.md");
if (changelog.includes(`## [${VERSION}]`)) ok(`CHANGELOG 有 [${VERSION}] 段落`);
else bad(`CHANGELOG.md 缺 ## [${VERSION}] —— 发布前把 Unreleased 的内容落到版本号下`);

/* 2) 版本策略：pre-1.0 期间契约变更必须是 0.x.0，不允许停在 0.0.x 里改契约 */
const [major, minor] = VERSION.split(".").map(Number);
if (major === 0 && minor === 0) {
	soft("当前处于 0.0.x：只允许“不改变模型契约”的修复；动工具名/参数/枚举/分数口径要升 0.x.0");
}

/* 2.5) 版本阶梯：beta 序号不回退、不跳号（本地 tag 是事实源；取不到 tag 就明说跳过，不假装通过） */
const betaMatch = /^\d+\.\d+\.\d+-beta\.(\d+)$/.exec(VERSION);
if (betaMatch === null) {
	soft(`非 -beta.N 版本（${VERSION}）：跳过序号阶梯校验，发布前自己确认没有重复发布`);
} else {
	let tags = null;
	try {
		tags = execFileSync("git", ["tag", "--list", "v*"], { cwd: REPO, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
			.split(/\r?\n/)
			.filter(Boolean);
	} catch {
		tags = null;
	}
	if (tags === null || tags.length === 0) {
		soft("取不到本地 tag：跳过 beta 阶梯校验（npm pack 的干净副本里正常；CI 需要 fetch-depth: 0）");
	} else {
		const base = VERSION.slice(0, VERSION.indexOf("-beta."));
		const pattern = new RegExp(`^v${base.replace(/\./g, "\\.")}-beta\\.(\\d+)$`);
		const numbers = tags.map((tag) => pattern.exec(tag)?.[1]).filter((n) => n !== undefined).map(Number);
		const current = Number(betaMatch[1]);
		const highest = numbers.length === 0 ? 0 : Math.max(...numbers);
		if (current < highest) bad(`beta.${current} 低于已存在的最高 tag beta.${highest}：版本号只能往前走`);
		else if (current > 1 && tags.includes(`v${base}-beta.${current - 1}`) === false) bad(`缺 v${base}-beta.${current - 1} 的 tag：序号必须连续，跳号说明有一版没落地`);
		else ok(`beta 阶梯：beta.${current} 连续且未回退（本地 tag 最高 ${highest}）`);
	}
}

/* 2.6) 转正提醒：这一 train 连续多个 beta 却没发过正式版——`npm i` 装的是 latest（老版本） */
if (betaMatch !== null && Number(betaMatch[1]) >= 3) {
	const [trainMajor, trainMinor] = VERSION.split(".");
	let trainTags = null;
	try {
		trainTags = execFileSync("git", ["tag", "--list", "v*"], { cwd: REPO, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
			.split(/\r?\n/)
			.filter(Boolean);
	} catch {
		trainTags = null;
	}
	const stable = new RegExp("^v" + trainMajor + "\\." + trainMinor + "\\.\\d+$");
	if (trainTags !== null && trainTags.length > 0 && trainTags.some((tag) => stable.test(tag)) === false) {
		soft(
			trainMajor + "." + trainMinor + ".0 只发过 -beta.N、从未转正：不指定 tag 安装拿到的是 latest（老版本）。契约定型后按 docs/RELEASING.md 转正，并 npm dist-tag add 挪 latest"
		);
	}
}

/* 3) 零运行时依赖（硬规矩：pnpm 会删 link 包主包，实测过） */
if (Object.keys(pkg.dependencies ?? {}).length === 0) ok("无运行时依赖");
else bad(`package.json 出现了 dependencies：${Object.keys(pkg.dependencies).join(", ")}——需要的能力应 vendored 到 vendor/`);

/* 4) 外部进程只用在该用的地方（render-html.js 允许调浏览器，其余不允许） */
// 递归遍历 lib/，与 test/contract.test.mjs 的独立性守卫同口径：
// 手写文件清单会随新增模块而漏项（漏掉的文件等于没检查）。
const LIB_FILES = (() => {
	const out = [];
	const walk = (dir) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const full = join(dir, entry.name);
			if (entry.isDirectory()) walk(full);
			else if (entry.name.endsWith(".js") && entry.name !== "render-html.js") out.push(relative(REPO, full).split("\\").join("/"));
		}
	};
	walk(join(REPO, "lib"));
	return out.sort();
})();
// 必须先剥注释：header 里写着“不需要 Python / Krita / Playwright”是**声明**，不是依赖。
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
const offenders = LIB_FILES.filter((f) => {
	if (existsSync(join(REPO, f)) === false) return false;
	return /child_process|\bspawn\w*\(|execSync|\bpython\b|playwright/i.test(stripComments(read(f)));
});
if (offenders.length === 0) ok("除 render-html.js 外无外部进程");
else bad(`这些文件引入了外部进程：${offenders.join(", ")}`);

/* 5) 常驻预算：工具面固定 5 个、不再分档，单档 ≤3100 */const mod = await import("../lib/index.js");
const measure = () => {
	const defs = new Map();
	let section = null;
	mod.apply(
		{
			tools: { register: (d) => defs.set(d.name, d), get: (n) => defs.get(n) },
			systemPrompt: { section: (s) => (section = s) },
			// apply() 末尾会 ctx.effect(...) 注册清理，桩里必须给上，否则一调就抛
			effect: () => () => {}
		},
		mod.Config({})
	);
	// **数组项的嵌套属性说明也会发给模型**——漏算它会让这个检查比契约测试宽松，
	// 两个尺子量出两个数（实测 3352 vs 3612），那这个检查就成了安慰剂。
	const nested = (prop) => {
		const props = prop?.items?.properties;
		return props === undefined ? 0 : Object.values(props).reduce((sum, p) => sum + (p.description ?? "").length, 0);
	};
	let chars = 0;
	for (const d of defs.values()) {
		chars += d.description.length;
		for (const p of Object.values(d.parameters.properties ?? {})) chars += (p.description ?? "").length + nested(p);
	}
	const text = typeof section?.text === "function" ? section.text({ scope: {} }) : "";
	return { chars: chars + (text?.length ?? 0), tools: defs.size };
};
const budget = measure();
if (budget.chars <= 3100) ok(`常驻 ${budget.chars}/3100（${budget.tools} 工具，不分档）`);
else bad(`常驻 ${budget.chars} 超过 3100 —— 精简描述，别让每个请求都背说明`);

/* 5.5) 样本契约：仓库内样本必须齐（本机覆盖是否可用不参与发版判断） */
const { resolveTargets } = await import("./corpus.mjs");
const corpus = resolveTargets({ allowMissingLocal: true });
const brokenRepo = corpus.targets.filter((one) => one.state === "repo-missing");
if (brokenRepo.length > 0) bad(`仓库内样本缺失：${brokenRepo.map((one) => `${one.id}（${one.path}）`).join("、")}`);
else ok(`样本契约：${corpus.targets.filter((one) => one.state === "repo-ok").length} 个仓库内样本齐备（本机覆盖不计）`);

/* 6) 包清单：必需文件在、开发期文件不在 */const REQUIRED = ["lib/index.js", "lib/html-context.js", "lib/css-rewrite.js", "lib/image-normalize.js",
	"lib/icon-grid.js", "lib/image-batch.js", "lib/review.js", "bin/dsh-visualkit.mjs",
	"data/lucide-icons.json", "data/packs/tabler.icons.json", "vendor/resvg", "cordis.patch.yml", "icon.svg",
	"locale/zh.json", "locale/en.json", "README.md", "LICENSE", "CHANGELOG.md", "THIRD_PARTY.md"];
const missing = REQUIRED.filter((f) => existsSync(join(REPO, f)) === false);
if (missing.length === 0) ok("必需文件齐备");
else bad(`缺必需文件：${missing.join(", ")}`);
const filesField = pkg.files ?? [];
if (filesField.some((f) => f.startsWith("test") || f.startsWith("docs") || f.includes(".test-out"))) {
	bad("package.json 的 files 里混进了 test/ 或 docs/（开发期文件不该进包）");
} else ok("files 白名单不含开发期文件");

/* 6.5) 发布钩子：tag 触发的发布会跳过一切本地自检，只靠 prepublishOnly 兜底 */
const prepublish = pkg.scripts?.prepublishOnly ?? "";
if (prepublish.includes("release:check") && prepublish.includes("npm test")) ok(`prepublishOnly = ${prepublish}`);
else bad("prepublishOnly 必须同时跑 release:check 与 npm test，否则推送 tag 就绕过了全部门禁");

/* 7) 文档：登记 / 链接 / 命令 / 措辞 / CHANGELOG 结构，判据在 check-docs.mjs（单独跑用 npm run check:docs） */
const { checkDocs } = await import("./check-docs.mjs");
const docs = checkDocs();
docs.pass.forEach(ok);
docs.warn.forEach(soft);
docs.fail.forEach(bad);

/* 输出 */
console.log("release-check");
for (const line of pass) console.log(`  ✓ ${line}`);
for (const line of warn) console.log(`  ⚠ ${line}`);
for (const line of fail) console.log(`  ✗ ${line}`);

console.log("\n还必须另跑（本脚本不代替）：");
console.log("  npm test               # 全套功能测试，含发布边界");
console.log("  npm run selfcheck      # 真实项目误报回归");
console.log("  npm run test:pack      # 真 npm pack → 解包 → 拆包副本跑一次");

if (fail.length > 0) {
	console.log(`\n${fail.length} 项不过，不能发。`);
	process.exit(1);
}
console.log("\n静态检查全过。");
