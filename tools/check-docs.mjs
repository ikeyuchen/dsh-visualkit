#!/usr/bin/env node
/**
 * check-docs.mjs — 文档一致性门禁（零依赖、只读、不联网）。
 *
 * 为什么需要单独一个脚本：AGENTS.md 写着「同一类内容只有一个出处」「未登记的文档视为
 * 没有出处归属」「未实现的能力不许写进文档」，但这三条此前全靠人记。实测最常漂的是
 * 六类：文档改名后链接还指着旧名、文档里写的 npm 脚本被改名或删掉、CHANGELOG 漏空行
 * 或日期乱序、把本机绝对路径写进公开文档、计划态措辞混进现状文档、docs/ 加了文件却
 * 没在 AGENTS.md 登记。这六类机器能判，就在这里判。
 *
 * 判不了的（说法是否准确、数字是否仍有意义）不假装自动，留给评审；本脚本只保证
 * 「文档指的东西都还在」这一层不出错。
 *
 *   npm run check:docs     # 全过 exit 0；任一不过 exit 1
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** 仓库根下的说明性文档；docs/ 下的按目录扫，新增文件不需要改这里。 */
const ROOT_DOCS = ["README.md", "AGENTS.md", "CONTRIBUTING.md", "SECURITY.md", "THIRD_PARTY.md", "CHANGELOG.md"];

/** 指向本仓库的绝对链接也要能落到本地文件上（README 用外链是为了 npm 页面能点开）。 */
const SELF_URL = /(?:^https?:\/\/)?(?:github\.com\/ikeyuchen\/dsh-visualkit\/(?:blob|tree|raw)\/[^/]+\/|raw\.githubusercontent\.com\/ikeyuchen\/dsh-visualkit\/[^/]+\/)(.+)$/;

const read = (p) => readFileSync(join(REPO, p), "utf8");
const rel = (p) => relative(REPO, p).split(sep).join("/");
const toLines = (text) => text.replace(/\r/g, "").split("\n");

/** 文档清单：根目录固定几篇 + docs/ 全量。 */
function docFiles() {
	const docs = readdirSync(join(REPO, "docs"), { withFileTypes: true })
		.filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
		.map((entry) => `docs/${entry.name}`)
		.sort();
	return [...ROOT_DOCS.filter((name) => existsSync(join(REPO, name))), ...docs];
}

/** 一行里的 [文字](目标) 与 ![](目标)；跳过 fenced code 里的示例（那里不构成链接）。 */
function linksIn(file, lines) {
	const found = [];
	let fenced = false;
	lines.forEach((line, index) => {
		if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
		if (fenced) return;
		for (const match of line.matchAll(/!?\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
			found.push({ file, line: index + 1, target: match[1] });
		}
	});
	return found;
}

function resolveTarget(fromFile, target) {
	const bare = target.split("#")[0].split("?")[0].trim();
	if (bare === "") return { kind: "anchor" };
	if (/^(mailto|tel):/i.test(bare)) return { kind: "external" };
	const self = bare.match(SELF_URL);
	if (self !== null) return { kind: "local", path: decodeURIComponent(self[1]) };
	if (/^[a-z]+:/i.test(bare)) return { kind: "external" };
	const absolute = bare.startsWith("/") ? resolve(REPO, bare.slice(1)) : resolve(REPO, dirname(fromFile), bare);
	return { kind: "local", path: rel(absolute), escaped: !absolute.startsWith(REPO) };
}

/**
 * @param {{ repo?: string }} [options]
 * @returns {{ pass: string[], warn: string[], fail: string[] }}
 */
export function checkDocs() {
	const pass = [];
	const warn = [];
	const fail = [];
	const files = docFiles();
	const pkg = JSON.parse(read("package.json"));
	/** 每个检查项自己统计：本项没新增 fail 才记一条通过，避免一项挂了其余项连报告都不出。 */
	const step = () => fail.length;

	/* 1) 登记：docs/ 下的每一篇都要在 AGENTS.md 里有归属，反之 AGENTS 提到的都要在 */
	const agents = read("AGENTS.md");
	const mentioned = new Set([...agents.matchAll(/`((?:docs\/)?[A-Za-z0-9._-]+\.md)`/g)].map((m) => m[1]));
	const unregistered = files.filter((file) => file !== "AGENTS.md" && !mentioned.has(file));
	if (unregistered.length > 0) fail.push(`AGENTS.md 未登记：${unregistered.join("、")}（新增文档先登记到「文档」表）`);
	const dangling = [...mentioned].filter((file) => !existsSync(join(REPO, file)));
	if (dangling.length > 0) fail.push(`AGENTS.md 提到的文档不存在：${dangling.join("、")}`);
	if (step() === 0) pass.push(`文档登记：${files.length} 篇都有归属且都在盘上`);

	/* 2) 链接：相对链接与指向本仓库的绝对链接都必须能落地 */
	const before2 = step();
	let localLinks = 0;
	let externalLinks = 0;
	for (const file of files) {
		for (const link of linksIn(file, toLines(read(file)))) {
			const target = resolveTarget(file, link.target);
			if (target.kind === "anchor") continue;
			if (target.kind === "external") {
				externalLinks += 1;
				continue;
			}
			localLinks += 1;
			if (target.escaped) fail.push(`${file}:${link.line} 链接指向仓库外：${link.target}`);
			else if (!existsSync(join(REPO, target.path))) fail.push(`${file}:${link.line} 链接目标不存在：${link.target}`);
		}
	}
	if (step() === before2) pass.push(`文档链接：${localLinks} 个仓库内链接可达（${externalLinks} 个外链不校验）`);

	/* 3) 命令：文档里写的 npm 脚本与 node 入口必须真的存在 */
	const before3 = step();
	const scripts = new Set(Object.keys(pkg.scripts ?? {}));
	const missingScripts = new Set();
	const missingEntries = new Set();
	let commands = 0;
	for (const file of files) {
		for (const line of toLines(read(file))) {
			for (const match of line.matchAll(/\bnpm run ([a-z0-9:_-]+)/gi)) {
				commands += 1;
				if (!scripts.has(match[1])) missingScripts.add(`npm run ${match[1]}（${file}）`);
			}
			for (const match of line.matchAll(/\bnode ((?:\.\/)?(?:tools|bin|test|lib|scripts|corpus)\/[\w./-]+\.(?:mjs|cjs|js|json))/g)) {
				commands += 1;
				if (!existsSync(join(REPO, match[1]))) missingEntries.add(`${match[1]}（${file}）`);
			}
		}
	}
	if (missingScripts.size > 0) fail.push(`文档写了不存在的脚本：${[...missingScripts].join("、")}`);
	if (missingEntries.size > 0) fail.push(`文档写了不存在的入口：${[...missingEntries].join("、")}`);
	if (step() === before3) pass.push(`文档命令：${commands} 处脚本/入口都存在`);

	/* 4) 本机绝对路径：公开文档里只许出现占位路径 */
	const before4 = step();
	const windowsPath = /(?:^|[^\w])[A-Za-z]:[\\/]/;
	const absoluteHits = [];
	for (const file of files) {
		toLines(read(file)).forEach((line, index) => {
			if (windowsPath.test(line)) absoluteHits.push(`${file}:${index + 1} ${line.trim().slice(0, 60)}`);
		});
	}
	if (absoluteHits.length > 0) fail.push(`出现本机绝对路径（改用占位，如 D:/work/app）：${absoluteHits.join("；")}`);

	/* 5) 计划态措辞：现状文档不写「即将支持」；引号与行内代码里的规则引用不算 */
	const plan = /即将|敬请期待|TODO|TBD|FIXME|待补充|\bWIP\b/;
	const planHits = [];
	for (const file of files) {
		toLines(read(file)).forEach((line, index) => {
			const body = line.replace(/`[^`]*`/g, "``").replace(/「[^」]*」/g, "「」");
			if (plan.test(body)) planHits.push(`${file}:${index + 1} ${body.trim().slice(0, 60)}`);
		});
	}
	if (planHits.length > 0) fail.push(`出现计划态措辞（文档只写当前事实）：${planHits.join("；")}`);
	if (step() === before4) pass.push("文档措辞：无本机绝对路径、无计划态表述");

	/* 6) CHANGELOG：标题格式、日期合法且降序、首条就是当前版本、标题前留空行 */
	const before6 = step();
	const changelog = toLines(read("CHANGELOG.md"));
	const versions = [];
	changelog.forEach((line, index) => {
		const match = line.match(/^## \[([^\]]+)\](.*)$/);
		if (match === null) return;
		const name = match[1];
		const date = match[2].replace(/^[\s—–-]+/, "").trim();
		const previous = changelog[index - 1] ?? "";
		if (previous.trim() !== "") fail.push(`CHANGELOG.md:${index + 1} [${name}] 标题前缺空行`);
		if (name === "Unreleased") {
			if (date !== "") fail.push(`CHANGELOG.md:${index + 1} [Unreleased] 不该带日期`);
			return;
		}
		versions.push({ name, date, line: index + 1 });
		if (/^\d{4}-\d{2}-\d{2}$/.test(date) === false) fail.push(`CHANGELOG.md:${index + 1} [${name}] 日期应为 YYYY-MM-DD，当前「${date}」`);
	});
	const seen = new Set();
	for (const one of versions) {
		if (seen.has(one.name)) fail.push(`CHANGELOG.md:${one.line} [${one.name}] 版本重复`);
		seen.add(one.name);
	}
	for (let i = 1; i < versions.length; i += 1) {
		if (versions[i].date > versions[i - 1].date) fail.push(`CHANGELOG.md:${versions[i].line} [${versions[i].name}] 日期比上一条新（应降序）`);
	}
	if (versions.length === 0) fail.push("CHANGELOG.md 没有任何版本标题");
	else if (versions[0].name !== pkg.version) fail.push(`CHANGELOG.md 首条版本是 ${versions[0].name}，package.json 是 ${pkg.version}`);
	if (step() === before6) pass.push(`CHANGELOG：${versions.length} 条版本标题，格式/降序/首条=版本号都成立`);

	return { pass, warn, fail };
}

const isMain = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
	const { pass, warn, fail } = checkDocs();
	console.log("check-docs");
	for (const line of pass) console.log(`  ✓ ${line}`);
	for (const line of warn) console.log(`  ⚠ ${line}`);
	for (const line of fail) console.log(`  ✗ ${line}`);
	if (fail.length > 0) {
		console.log(`\n${fail.length} 项不过。`);
		process.exit(1);
	}
	console.log("\n文档一致。");
}
