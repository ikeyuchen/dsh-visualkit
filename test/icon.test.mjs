// test/icon.test.mjs — icon 工具（find / emit）与底层 emit / icondb / svg 契约。
//
// 主链路一律走 helpers.call（execute → output.render，已内置输出 schema 与无损 JSON 校验）。
// 只有两处必须下探到 lib 层：
//   · 2029 个 lucide 图标逐个 checkIcon(...).parsed === true（保留原有的全量守卫）；
//   · 几何抽样直接 emit(name, "raw")，用 resvg 真渲染判「合法 SVG」
//     （CAN_RENDER 为 false 的 CI 只保留字符串格式断言）。
import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import { CAN_RENDER, REPO, call, inkBox, opaqueRatio, pngOf, rejects, tempDir, writeTree } from "./helpers.mjs";
import { emit, STYLES as STYLES_LIST, TARGETS } from "../lib/emit.js";
import { renderSvg as renderToPng } from "../lib/render.js";

/** 把一段 SVG 代码落成 PNG（像素断言的跳板）。 */
async function renderFile(code, file, width) {
	return renderToPng({ svg: code, png: file, width });
}
import { checkIcon } from "../lib/svg.js";
import { meta } from "../lib/icondb.js";

const DATA = JSON.parse(readFileSync(new URL("../data/lucide-icons.json", import.meta.url), "utf8"));
const TARGET_LIST = ["colibri", "dsh-plugin", "whale", "raw"];
// 与 helpers.CAN_RENDER 同一份 vendored resvg；直接 new Resvg 渲染（不经 render.js 的字体初始化）

/** action=check 已并入 emit：统一走 emit，然后取 value.audit。 */
async function check(args) {
	const { value, text } = await call("icon", { action: "emit", ...args });
	return { value: value.audit, text };
}

const { Resvg } = CAN_RENDER ? createRequire(join(REPO, "package.json"))(join(REPO, "vendor", "resvg", "index.js")) : {};

/* -------------------------------- find -------------------------------- */

test("find: 中文词 / 英文词 / 类别词 / 别名 / PascalCase 输入都能命中", async () => {
	const zh = await call("icon", { action: "find", query: "菜单" });
	assert.equal(zh.value.results[0]?.name, "menu", "中文「菜单」应命中 menu");
	assert.match(zh.text, /^icon library: \d+ match\(es\)/, "文本应汇报命中条数");

	const en = await call("icon", { action: "find", query: "settings" });
	assert.equal(en.value.results[0]?.name, "settings", "英文 settings 应命中同名图标");

	const category = await call("icon", { action: "find", query: "weather" });
	assert.ok(
		category.value.results.some((r) => ["sun", "cloud", "cloud-sun", "snowflake"].includes(r.name)),
		"类目词 weather 应命中天气类图标"
	);
	const arrows = await call("icon", { action: "find", query: "arrows" });
	assert.ok(arrows.value.results.some((r) => r.name.startsWith("arrow")), "类目词 arrows 应命中箭头图标");

	const alias = await call("icon", { action: "find", query: "alarm-check" });
	assert.equal(alias.value.results[0]?.name, "alarm-clock-check", "别名 alarm-check 应命主名");
	assert.ok(alias.value.results[0]?.aliases.includes("alarm-check"), "结果里应回显命中的别名");

	const pascal = await call("icon", { action: "find", query: "Settings" });
	assert.equal(pascal.value.results[0]?.name, "settings", "单 PascalCase 词应等价于小写检索");
});

test("find: limit 边界（1 / 超大 / 非整数 / 缺省 / 0）", async () => {
	const one = await call("icon", { action: "find", query: "arrow", limit: 1 });
	assert.equal(one.value.count, 1, "limit=1 只返回 1 条");
	const big = await call("icon", { action: "find", query: "arrow", limit: 1000 });
	assert.equal(big.value.count, 50, "超大 limit 应钳到上限 50");
	const frac = await call("icon", { action: "find", query: "arrow", limit: 2.5 });
	assert.equal(frac.value.count, 2, "非整数 limit 按整数截断且不抛");
	const dflt = await call("icon", { action: "find", query: "arrow" });
	assert.equal(dflt.value.count, 12, "未给 limit 应走 Config.findLimit=12");
	const zero = await call("icon", { action: "find", query: "arrow", limit: 0 });
	assert.equal(zero.value.count, 1, "limit=0 应钳到下限 1");
});

test("find: 空 query 报错；无结果返回 count=0 且不抛", async () => {
	await rejects(() => call("icon", { action: "find", query: "" }), /requires query/, "空 query");
	await rejects(() => call("icon", { action: "find", query: "   " }), /requires query/, "纯空白 query");
	await rejects(() => call("icon", { action: "find" }), /requires query/, "缺 query 参数");
	const none = await call("icon", { action: "find", query: "zzzqqqxxx" });
	assert.equal(none.value.count, 0, "无结果时 count 应为 0");
	assert.deepEqual(none.value.results, [], "无结果时 results 应为空数组");
	// 空结果时给的是「下一步动作」，不是「换个词再搜」：实测品牌图标（github / whale）
	// 永远搜不到，模型于是去联网抓；真正的出口是项目图标集、text 字形、自带 d。
	assert.match(none.text, /brand\/logo/, "无结果应说明品牌图标通常不在库里");
	assert.match(none.text, /`set`/, "无结果应指向项目图标集");
	assert.match(none.text, /`text`/, "无结果应提示可用 text 造字形");
});

test("find: camelCase / PascalCase 归一化后等价于 kebab 检索", async () => {
	const camel = await call("icon", { action: "find", query: "chevronDown" });
	assert.equal(camel.value.results[0]?.name, "chevron-down", "camelCase 应命 chevron-down");
	assert.ok(camel.value.count > 0);
	const pascal = await call("icon", { action: "find", query: "ChevronDown" });
	assert.equal(pascal.value.results[0]?.name, "chevron-down", "多词 PascalCase 应命 chevron-down");
});

/* ---------------------------- icondb / svg ---------------------------- */

test("全量扫描: 2029 个 lucide 图标逐个 checkIcon(...).parsed === true", async () => {
	assert.equal(meta().iconCount, 2029, "图标库总量应锁定 2029（数据漂移会让本用例失败）");
	assert.equal(Object.keys(DATA.icons).length, 2029, "JSON 条目数应与 meta 一致");
	const notParsed = [];
	let countMismatch = 0;
	for (const [name, entry] of Object.entries(DATA.icons)) {
		const check = checkIcon(entry.node);
		if (!check.parsed) notParsed.push(name);
		if (check.nodeCount !== entry.node.length) countMismatch += 1;
	}
	assert.deepEqual(notParsed, [], `这些图标无法通过契约层解析：${notParsed.slice(0, 5).join(", ")}`);
	assert.equal(countMismatch, 0, "checkIcon.nodeCount 应等于图标节点数");
});

test("抽样: 40+ 图标覆盖 path/circle/rect/line/polyline/polygon，raw 出码合法", async () => {
	const byTag = new Map();
	for (const [name, entry] of Object.entries(DATA.icons)) {
		for (const [tag] of entry.node) {
			if (!byTag.has(tag)) byTag.set(tag, []);
			byTag.get(tag).push(name);
		}
	}
	const tags = ["path", "circle", "rect", "line", "polyline", "polygon"];
	const sample = new Set();
	for (const tag of tags) for (const name of (byTag.get(tag) ?? []).slice(0, 16)) sample.add(name);
	assert.ok(sample.size >= 40, `抽样应 ≥40 个真实图标（实得 ${sample.size}）`);
	const missing = tags.filter((tag) => ![...sample].some((name) => DATA.icons[name].node.some(([g]) => g === tag)));
	assert.deepEqual(missing, [], `抽样必须覆盖这些几何 primitive：${missing.join(", ")}`);

	const badSyntax = [];
	const renderFail = [];
	let rendered = 0;
	for (const name of sample) {
		const code = emit(name, "raw").code;
		if (!code.startsWith("<svg") || !code.includes('viewBox="0 0 24 24"') || !code.endsWith("</svg>")) badSyntax.push(name);
		if (CAN_RENDER) {
			try {
				// 图标是纯几何，关掉系统字体扫描（否则每次构造 Resvg 要背 ~250ms 字体加载）
				const img = new Resvg(code, { font: { loadSystemFonts: false } }).render();
				if (img.width === 24 && img.height === 24) rendered += 1;
				else renderFail.push(`${name}: ${img.width}x${img.height}`);
			} catch (error) {
				renderFail.push(`${name}: ${error.message}`);
			}
		}
	}
	assert.deepEqual(badSyntax, [], `raw 必须是完整独立 <svg>：${badSyntax.join(", ")}`);
	if (CAN_RENDER) {
		assert.deepEqual(renderFail, [], `resvg 渲染失败：${renderFail.join("；")}`);
		assert.equal(rendered, sample.size, "每个抽样图标都应渲染成 24×24");
	}
});

/* -------------------------------- emit -------------------------------- */

test("emit: 4 个 target × 6 图标都不出现 undefined / NaN / [object Object]", async () => {
	assert.deepEqual(TARGETS, TARGET_LIST, "emit target 列表应锁定为 4 种");
	const names = ["menu", "x", "play", "download", "settings", "heart"];
	const bad = [];
	const renderFail = [];
	for (const target of TARGET_LIST) {
		for (const name of names) {
			const { value } = await call("icon", { action: "emit", name, target });
			const code = String(value.code ?? "");
			if (value.target !== target) bad.push(`${target}:${name}: target 回显错误`);
			if (value.icon?.name !== name) bad.push(`${target}:${name}: icon.name 错误`);
			if (code.trim() === "" || /undefined|NaN|\[object Object\]/.test(code)) bad.push(`${target}:${name}: 代码含占位符垃圾`);
			// 可独立交付的 SVG 产物（raw / dsh-plugin）用 resvg 真渲染判合法
			if (CAN_RENDER && (target === "raw" || target === "dsh-plugin")) {
				try {
					new Resvg(code, { font: { loadSystemFonts: false } }).render();
				} catch (error) {
					renderFail.push(`${target}:${name}: ${error.message}`);
				}
			}
		}
	}
	assert.deepEqual(bad, [], `emit 产物不合法：${bad.slice(0, 5).join("；")}`);
	if (CAN_RENDER) assert.deepEqual(renderFail, [], `raw/dsh-plugin 产物应可被 resvg 渲染：${renderFail.join("；")}`);
});

test("emit: raw 格式与 size / strokeWidth / color 生效", async () => {
	const raw = (await call("icon", { action: "emit", name: "menu", target: "raw" })).value;
	assert.ok(raw.code.startsWith("<svg"), "raw 应以 <svg 开头");
	assert.match(raw.code, /viewBox="0 0 24 24"/, "raw 必须带 24 网格 viewBox");
	for (const size of [16, 20, 24, 32]) {
		const { value } = await call("icon", { action: "emit", name: "menu", target: "raw", size });
		assert.match(value.code, new RegExp(`width="${size}" height="${size}"`), `size=${size} 应真的写进 width/height`);
	}
	const styled = (await call("icon", { action: "emit", name: "menu", target: "raw", size: 20, strokeWidth: 1.5, color: "oklch(0.6 0.2 20)" })).value;
	assert.match(styled.code, /stroke-width="1\.5"/, "strokeWidth 应写进 stroke-width");
	assert.match(styled.code, /stroke="oklch\(0\.6 0\.2 20\)"/, "color 应写进 stroke");
	const whale = (await call("icon", { action: "emit", name: "menu", target: "whale" })).value;
	assert.match(whale.code, /width="16" height="16"/, "whale 缺省尺寸应为 16");
	assert.ok(whale.code.startsWith("el.innerHTML = '"), "whale 应是单行 JS 字符串");
});

test("emit: 省略 target 按 raw 出码（旧实现硬要求 target，实测白报错一轮）", async () => {
	const { value, text } = await call("icon", { action: "emit", name: "menu" });
	assert.equal(value.target, "raw", "缺省 target 应回填 raw 并回显");
	assert.ok(value.code.startsWith("<svg"), "应直接给可用 SVG，而不是要求先猜输出约定");
	assert.match(text, /^icon \(emit\) \[raw/, "首行应回显实际使用的 target");
	// raw 没有建议文件名：旧实现把 filename:null 原样带出，文本里印成「建议文件名：null」
	assert.equal(Object.hasOwn(value, "filename"), false, "没有文件名时不该带 filename 键");
	assert.ok(!/建议文件名：null|undefined/.test(text), "文本不应出现 null/undefined 文件名");
	// 给了非法值仍要在 schema 层被拒（默认值不能顺手放宽枚举）
	await rejects(() => call("icon", { action: "emit", name: "menu", target: "bogus" }), /"target" must be one of/, "非法 target 仍应被拒");
});

test("emit: outPath 按会话目录落盘，内容与返回 code 一致", async (t) => {
	const dir = tempDir(t, "emit-outpath");
	const { value, text } = await call("icon", { action: "emit", name: "menu", target: "raw", outPath: "icons/menu.svg" }, { cwd: dir });
	const file = join(dir, "icons", "menu.svg");
	assert.ok(existsSync(file), "相对 outPath 应落在会话目录（并自动建父目录）");
	assert.equal(readFileSync(file, "utf8"), value.code, "落盘内容必须与返回 code 逐字节一致");
	assert.equal(value.writtenTo, file, "writtenTo 应是会话目录下的绝对路径");
	assert.match(text, /written:/, "文本应汇报落盘位置");
	const abs = join(dir, "abs.svg");
	const { value: absValue } = await call("icon", { action: "emit", name: "x", target: "raw", outPath: abs });
	assert.equal(absValue.writtenTo, abs, "绝对 outPath 应原样使用");
	assert.equal(readFileSync(abs, "utf8"), absValue.code, "绝对路径落盘内容也应一致");
});

test("emit: 错误路径（未知图标 / 非法 target / 注入）清晰可行动", async () => {
	await rejects(() => call("icon", { action: "emit", name: "no-such-icon-xyz", target: "raw" }), /unknown lucide icon "no-such-icon-xyz"/, "未知图标名应带名字报错");
	await rejects(() => call("icon", { action: "emit", name: "menu", target: "bogus" }), /"target" must be one of|unknown emit target/, "非法 target 应报错");
	await rejects(() => call("icon", { action: "emit", name: "menu", target: "raw", color: 'red"/><script>' }), /color/, "color 注入必须被拒");
	await rejects(() => call("icon", { action: "emit", name: "menu", target: "raw", color: "red;background:url(x)" }), /color/, "color 白名单应拒绝分号");
	await rejects(() => call("icon", { action: "emit", name: "menu", target: "raw", size: Number.NaN }), /finite JSON number/, "NaN size 应被参数校验拦住");
	await rejects(() => call("icon", { action: "emit", name: "menu", target: "raw", strokeWidth: Number.NaN }), /finite JSON number/, "NaN strokeWidth 应被参数校验拦住");
	await rejects(() => emit("menu", "raw", { className: 'a" onload="x' }), /className/, "className 注入必须被拒（底层白名单）");
	await rejects(() => emit("menu", "raw", { keyName: "bad key" }), /keyName/, "keyName 必须是合法 JS 标识符");
});

/* ---------------------------- 边界与确定性 ---------------------------- */

test("emit: size / strokeWidth 非法值报错，合法边界产出可渲染 SVG", async () => {
	// 非法值必须响亮失败（size 域 4–4096、strokeWidth 域 0–64）
	await rejects(() => call("icon", { action: "emit", name: "menu", target: "raw", size: 0 }), /size/, "size=0");
	await rejects(() => call("icon", { action: "emit", name: "menu", target: "raw", size: -1 }), /size/, "size=-1");
	await rejects(() => call("icon", { action: "emit", name: "menu", target: "raw", size: 5000 }), /size/, "size 超上限");
	await rejects(() => call("icon", { action: "emit", name: "menu", target: "raw", strokeWidth: -1 }), /strokeWidth/, "strokeWidth=-1");
	await rejects(() => call("icon", { action: "emit", name: "menu", target: "raw", strokeWidth: 65 }), /strokeWidth/, "strokeWidth 超上限");
	// 合法边界：4 / 4096、0 / 64 必须产出格式正确（且 resvg 可渲染）的 SVG
	const low = (await call("icon", { action: "emit", name: "menu", target: "raw", size: 4, strokeWidth: 0 })).value;
	assert.match(low.code, /width="4" height="4"/, "size=4 应写入 width/height");
	assert.match(low.code, /stroke-width="0"/, "strokeWidth=0 是合法取值（无描边）");
	const high = (await call("icon", { action: "emit", name: "menu", target: "raw", size: 4096, strokeWidth: 64 })).value;
	assert.match(high.code, /width="4096" height="4096"/, "size=4096 应写入 width/height");
	assert.match(high.code, /stroke-width="64"/, "strokeWidth=64 应写入 stroke-width");
	if (CAN_RENDER) {
		const render = (code) => new Resvg(code, { font: { loadSystemFonts: false } }).render();
		assert.doesNotThrow(() => render(low.code), "size=4 + strokeWidth=0 应是可渲染 SVG");
		const thick = (await call("icon", { action: "emit", name: "menu", target: "raw", strokeWidth: 64 })).value;
		assert.doesNotThrow(() => render(thick.code), "strokeWidth=64 应是可渲染 SVG");
	}
});
test("风格意图检索：填充/实心 → -filled 变体（tabler 有 1088 个）", async () => {
	for (const query of ["填充", "实心", "filled"]) {
		const { value } = await call("icon", { action: "find", query, limit: 5 });
		assert.ok(value.results.length > 0, `${query}: 应能检索到填充图标（旧实现 0 命中）`);
		assert.ok(
			value.results.filter((r) => r.name.endsWith("-filled")).length >= 3,
			`${query}: 前 5 条应主要是 -filled 变体，实际 ${value.results.map((r) => r.name).join(",")}`
		);
	}
	const heart = await call("icon", { action: "find", query: "填充的心形", limit: 3 });
	assert.ok(heart.value.results.some((r) => r.name === "heart-filled"), `「填充的心形」应命中 heart-filled，实际 ${heart.value.results.map((r) => r.name).join(",")}`);
});

test("风格意图检索：线性/描边 不应把 -filled 放在前面", async () => {
	const { value } = await call("icon", { action: "find", query: "线性 首页", limit: 3 });
	assert.ok(value.results.length > 0, "线性检索应有结果");
	assert.equal(value.results[0].name.endsWith("-filled"), false, `线性意图下首条不应是填充版：${value.results[0].name}`);
	assert.ok(value.results[0].name.includes("home"), `首页 → home 类图标，实际 ${value.results[0].name}`);
});

test("品牌意图检索：微信/品牌 能命中 tabler brand-*（411 个品牌图标）", async () => {
	const wechat = await call("icon", { action: "find", query: "微信", limit: 3 });
	assert.ok(wechat.value.results.some((r) => r.name === "brand-wechat"), `微信应命中 brand-wechat，实际 ${wechat.value.results.map((r) => r.name).join(",")}`);
	const brand = await call("icon", { action: "find", query: "品牌", limit: 5 });
	assert.ok(brand.value.results.length > 0, "「品牌」应能检索");
	assert.ok(brand.value.results.every((r) => r.name.startsWith("brand-")), `品牌意图应返回 brand-*：${brand.value.results.map((r) => r.name).join(",")}`);
	const github = await call("icon", { action: "find", query: "github", limit: 3 });
	assert.equal(github.value.results[0]?.name, "brand-github", "github 首条应是 brand-github");
});

test("style=solid：自动换填充版，输出 fill 而不是 stroke", async () => {
	const { value } = await call("icon", { action: "emit", name: "home", target: "raw", style: "solid", color: "#E4002B" });
	assert.equal(value.style, "solid");
	assert.ok(value.icon.name.endsWith("-filled"), `solid 应用填充版，实际 ${value.icon.name}`);
	assert.match(value.code, /fill="currentColor"/, "solid 应用 fill 渲染");
	assert.equal(/stroke-width="2"/.test(value.code), false, "solid 不应再叠加描边管线");
	assert.ok(value.notes.some((n) => n.includes("填充版")), "notes 应说明换用了填充版");
});

test("style=duotone：双层（填充 20% + 线稿），colibri 的 inner 不能用 <g>", async () => {
	const raw = await call("icon", { action: "emit", name: "heart", target: "raw", style: "duotone", color: "#E4002B" });
	assert.equal(raw.value.style, "duotone");
	assert.match(raw.value.code, /fill-opacity="0\.2"/, "duotone 应有 20% 透明度的填充层");
	assert.equal((raw.value.code.match(/<g /g) ?? []).length, 2, "duotone 应是两个图层");
	assert.match(raw.value.code, /stroke="#E4002B"/, "线稿层用主色描边");
	// colibri 的 inner 会被 parseIconNodes 解析：不能带 <g>，只能把属性下推到元素
	const colibri = await call("icon", { action: "emit", name: "heart", target: "colibri", style: "duotone" });
	assert.equal(colibri.value.code.includes("<g"), false, "colibri inner 不得含 <g>（parseIconNodes 不认分组）");
	assert.match(colibri.value.code, /fill-opacity="0\.2"/, "填充层属性应下推到元素");
	// 填充图标反向：给 heart-filled 也能得到 duotone（自动找线性双胞胎）
	const rev = await call("icon", { action: "emit", name: "heart-filled", target: "raw", style: "duotone" });
	assert.equal(rev.value.style, "duotone");
	assert.equal(rev.value.icon.name, "heart", "反向 duotone 应以线性版为主图标");
});

test("style=sharp：尖角端点（butt/miter）", async () => {
	const { value } = await call("icon", { action: "emit", name: "menu", target: "raw", style: "sharp" });
	assert.match(value.code, /stroke-linecap="butt"/);
	assert.match(value.code, /stroke-linejoin="miter"/);
});

test("style 非法值报错", async () => {
	await rejects(() => call("icon", { action: "emit", name: "menu", target: "raw", style: "glow" }), /style/, "未知 style");
});

test("风格出码都能被 resvg 渲染（不是语法上对、画不出来）", { skip: !CAN_RENDER }, async () => {
	const { createRequire } = await import("node:module");
	const { Resvg } = createRequire(import.meta.url)("../vendor/resvg/index.js");
	for (const style of ["outline", "solid", "duotone", "sharp"]) {
		const { value } = await call("icon", { action: "emit", name: "heart", target: "raw", style, color: "#E4002B" });
		assert.doesNotThrow(() => new Resvg(value.code).render(), `style=${style} 应可渲染`);
	}
});

test("find 结果标注可选版本（filled/duotone），帮助做 active 态", async () => {
	const { value, text } = await call("icon", { action: "find", query: "home", limit: 3 });
	const home = value.results.find((r) => r.name === "home");
	assert.ok(home !== undefined, "应找到 home");
	assert.deepEqual(home.variants, ["filled", "duotone"], `home 应有填充/双色版，实际 ${JSON.stringify(home.variants)}`);
	assert.ok(text.includes("可选 filled/duotone 版"), "物料文本应提示可选版本");
	const filled = await call("icon", { action: "find", query: "heart-filled", limit: 3 });
	assert.ok(filled.value.results[0].variants.includes("outline"), "填充版应反向标注 linear 版");
});

test("确定性: 同一 emit 调用两次 code 逐字节一致", async () => {
	const args = { action: "emit", name: "heart", target: "raw", size: 20, strokeWidth: 1.75, color: "#E4002B" };
	const a = await call("icon", args);
	const b = await call("icon", args);
	assert.equal(a.value.code, b.value.code, "同一输入两次 code 必须一致");
	assert.deepEqual(a.value, b.value, "同一输入两次完整返回值应一致");
	assert.equal(JSON.stringify(emit("heart", "raw", { size: 20 })), JSON.stringify(emit("heart", "raw", { size: 20 })), "底层 emit 也应确定性");
});

/* ------------------------- 九种视觉风格（像素级） ------------------------- */

test("style 枚举：九种风格各自产出不同结构，且都能被 resvg 渲染", { skip: !CAN_RENDER }, async () => {
	const { createRequire } = await import("node:module");
	const { Resvg } = createRequire(import.meta.url)("../vendor/resvg/index.js");
	const seen = new Map();
	for (const style of STYLES_LIST) {
		const { value } = await call("icon", { action: "emit", name: "heart", target: "raw", style, color: "#E4002B" });
		assert.equal(value.style, style, `${style}: 应回填 style`);
		assert.doesNotThrow(() => new Resvg(value.code).render(), `style=${style} 应可渲染`);
		seen.set(style, value.code);
	}
	assert.equal(seen.size, 9, "应有九种风格");
	// 容器型必须带底色块；渐变型必须带 linearGradient
	assert.match(seen.get("badge"), /<rect[^>]*fill="#E4002B"/, "badge 应有圆角底色块");
	assert.match(seen.get("knockout"), /<circle[^>]*fill="#E4002B"/, "knockout 应有正圆底色");
	assert.match(seen.get("gradient"), /<linearGradient/, "gradient 应有渐变定义");
	assert.match(seen.get("duotone"), /fill-opacity/, "duotone 应有半透明填充层");
	// 非容器的纯字形风格之间，字形代码应有差异（hairline/bold/outline 靠 stroke-width 区分）
	assert.notEqual(seen.get("hairline").length, 0);
	assert.match(seen.get("hairline"), /stroke-width="1"/, "hairline 应是 1px");
	assert.match(seen.get("bold"), /stroke-width="2.8"/, "bold 应是 2.8px");
});

test("strokeWidth 必须真的改变渲染（不是只改了字符串属性）", { skip: !CAN_RENDER }, async (t) => {
	const dir = tempDir(t, "icon-stroke-pixel");
	const inkOf = async (name, strokeWidth) => {
		const { value } = await call("icon", { action: "emit", name, target: "raw", strokeWidth, color: "#000000" });
		const file = join(dir, `${name.replace(":", "_")}-${strokeWidth}.png`);
		await renderFile(value.code, file);
		const img = pngOf(file);
		let ink = 0;
		for (let i = 0; i < img.data.length; i += img.channels) if ((img.channels === 4 ? img.data[i + 3] : 255) > 40) ink += 1;
		return ink;
	};
	// tabler 的 path 自带 stroke-width，会覆盖根层设置——这条测的就是「别被覆盖」
	for (const name of ["menu", "tabler:search", "tabler:home"]) {
		const thin = await inkOf(name, 1);
		const thick = await inkOf(name, 4);
		assert.ok(thick / thin > 2, `${name}: 4px 描边墨迹应显著多于 1px（实测 ${thin} → ${thick}，比值 ${(thick / thin).toFixed(2)}）`);
	}
});

test("sharp 必须在直线字形上真的产生差异（butt 端点比 round 短）", { skip: !CAN_RENDER }, async (t) => {
	const dir = tempDir(t, "icon-sharp-pixel");
	const inkOf = async (name, style) => {
		const { value } = await call("icon", { action: "emit", name, target: "raw", style, color: "#000000" });
		const file = join(dir, `${name.replace(":", "_")}-${style}.png`);
		await renderFile(value.code, file);
		const img = pngOf(file);
		let ink = 0;
		for (let i = 0; i < img.data.length; i += img.channels) if ((img.channels === 4 ? img.data[i + 3] : 255) > 40) ink += 1;
		return ink;
	};
	for (const name of ["menu", "x", "tabler:plus"]) {
		const round = await inkOf(name, "outline");
		const butt = await inkOf(name, "sharp");
		assert.ok(butt < round, `${name}: butt 端点墨迹应少于 round（实测 ${round} → ${butt}）`);
	}
});

test("容器型风格：底色用 color，字形反白且缩进安全区", { skip: !CAN_RENDER }, async (t) => {
	const dir = tempDir(t, "icon-chip");
	for (const style of ["badge", "knockout"]) {
		const { value } = await call("icon", { action: "emit", name: "home", target: "raw", style, color: "#0F172A", color2: "#FFE066" });
		assert.match(value.code, /fill="#0F172A"/, `${style}: color 作底色`);
		// 字形色可能落在 fill（填充字形）或 stroke（描边字形）上
		assert.match(value.code, new RegExp(`(fill|stroke)="#FFE066"`), `${style}: color2 作字形色`);
		// container 现在回填「容器形状」（rounded/circle），而不是预设名——
		// 因为 squircle 这类形状没有对应的 style 预设，回填形状名才能覆盖全组合。
		assert.equal(value.container, style === "badge" ? "rounded" : "circle", `${style}: 应回填容器形状`);
		const file = join(dir, `${style}.png`);
		await renderFile(value.code, file, 96);
		const img = pngOf(file);
		// 容器型应是「大面积实心」：不透明像素占比远高于线性图标（后者一般 <30%）。
		// 不能用四角像素判：圆角/圆形本身就让角落透明。
		const ratio = opaqueRatio(img, 200);
		assert.ok(ratio > 0.5, `${style}: 应是实心容器（不透明占比 ${(ratio * 100).toFixed(1)}%，应 >50%）`);
		const box = inkBox(img);
		assert.deepEqual([box.x, box.y], [0, 0], `${style}: 容器应铺满 24 网格`);
	}
});

test("渐变风格：非 hex 颜色回退实色而非产出坏渐变", async () => {
	const hex = await call("icon", { action: "emit", name: "heart", target: "raw", style: "gradient", color: "#E4002B" });
	assert.match(hex.value.code, /<linearGradient/);
	const named = await call("icon", { action: "emit", name: "heart", target: "raw", style: "gradient", color: "red" });
	assert.equal(/<linearGradient/.test(named.value.code), false, "命名色算不出末色，应回退实色描边");
	assert.match(named.value.code, /stroke="red"/, "回退后仍应用用户给的颜色");
});

test("容器/渐变风格在 colibri 上必须明说退化（不能默默无效）", async () => {
	for (const style of ["badge", "knockout", "gradient"]) {
		const colibri = await call("icon", { action: "emit", name: "home", target: "colibri", style });
		assert.ok(
			colibri.value.notes.some((n) => n.includes("不可表达") || n.includes("退化")),
			`colibri ${style}: 应提示不可表达`
		);
		assert.equal(colibri.value.code.includes("<rect"), false, `colibri ${style}: 字典 inner 不能含容器`);
	}
});

/* --------------------- 容器型字形的清晰度（用户反馈：中间图像发糊） --------------------- */

test("容器型：填充字形只能填不能描（又填又描会让字形糊掉）", async () => {
	// home-filled 的 path 自带 fill="currentColor"：外层若再给 stroke，外圈会多糊一层。
	// 实测修复前 24px 下字形糊成色块，修复后房顶/门/齿轮齿都能看清。
	for (const style of ["badge", "knockout"]) {
		const { value } = await call("icon", { action: "emit", name: "home", target: "raw", style, color: "#E4002B", color2: "#FFFFFF" });
		const glyph = value.code.slice(value.code.indexOf("<g transform=\"translate("));
		assert.match(glyph, /fill="#FFFFFF" stroke="none"/, `${style}: 填充字形应是 fill 且 stroke="none"`);
	}
	// 描边字形（无填充双胞胎）反过来：必须有描边、不能填充
	const strokeGlyph = await call("icon", { action: "emit", name: "image", target: "raw", style: "badge", color: "#E4002B", color2: "#FFFFFF" });
	assert.match(strokeGlyph.value.code, /fill="none" stroke="#FFFFFF"/, "描边字形应是 fill=none + stroke");
});

test("容器型：描边宽度必须按 scale 反向补偿（否则 24px 下不到 1 像素）", async () => {
	const { value } = await call("icon", { action: "emit", name: "image", target: "raw", style: "badge", color: "#E4002B" });
	const widths = [...value.code.matchAll(/stroke-width="([\d.]+)"/g)].map((m) => Number(m[1]));
	assert.ok(widths.length > 0, "描边字形应有 stroke-width");
	// 视觉上要 1.8 单位，字形缩放 0.52 → 内部描边应约 3.46
	assert.ok(widths.every((w) => w > 2.5), `补偿后描边应 >2.5（实测 ${widths.join(",")}），不补偿就只有 1.8 左右`);
});

test("容器型：字形真的画出实心像素，而不是一片半透明糊", { skip: !CAN_RENDER }, async (t) => {
	const dir = tempDir(t, "icon-chip-clarity");
	for (const style of ["badge", "knockout"]) {
		const { value } = await call("icon", { action: "emit", name: "home", target: "raw", style, color: "#E4002B", color2: "#FFFFFF" });
		const file = join(dir, `${style}-48.png`);
		await renderFile(value.code, file, 48);
		const img = pngOf(file);
		let pure = 0;
		let blend = 0;
		for (let i = 0; i < img.data.length; i += img.channels) {
			if ((img.channels === 4 ? img.data[i + 3] : 255) < 200) continue;
			const r = img.data[i];
			const g = img.data[i + 1];
			const b = img.data[i + 2];
			if (r > 250 && g > 250 && b > 250) pure += 1;
			else if (g >= 20) blend += 1; // 既不是纯白也不是纯红 = 中间过渡色
		}
		// 修复前 pure≈0（全是过渡色块）；修复后 pure 200+
		assert.ok(pure > 120, `${style}: 字形应有 ${">120"} 个纯白像素（实测 ${pure}）——太少说明糊成过渡色`);
		assert.ok(blend / (pure + blend) < 0.35, `${style}: 过渡色像素占比应 <35%（实测 ${((blend / (pure + blend)) * 100).toFixed(1)}%）`);
	}
});

/* --------------------------- 文字标与渐变尾注 --------------------------- */

test("emit text：标题报 text 文字本身，不把占位字形报成 circle (1 nodes)", async () => {
	const { value, text } = await call("icon", { action: "emit", text: "AI", textSize: 9, size: 24, target: "dsh-plugin" });
	assert.equal(value.icon.text, "AI", "输出要带文字本身，模型才知道这是文字标");
	assert.match(text, /text "AI"/, `标题应说明这是文字标：${text.split("\n")[0]}`);
	assert.equal(text.includes("circle (1 nodes)"), false, "占位 circle 不该出现在对外标题里");
	assert.ok(text.includes("<text"), "代码里仍应是真的 <text> 元素");
});

test("emit 渐变：尾注与渐变一致（不再写 fill=none + currentColor）", async () => {
	const { value, text } = await call("icon", {
		action: "emit",
		name: "chart-bar",
		paint: "stroke",
		gradient: "linear",
		stops: ["#0ea5e9", "#22d3ee"],
		size: 32,
		target: "raw"
	});
	assert.equal(value.style !== undefined, true);
	assert.match(text, /渐变图标/, "渐变要说明是 linearGradient 引用");
	assert.match(text, /url\(#/, "要提到字形走 url(#…)");
	assert.equal(/fill=none \+ currentColor/.test(text), false, "渐变图标不该再说「fill=none + currentColor」");
});
/* --------------------------- TUI 16 网格与项目图标集 --------------------------- */

test("grid=16：手绘 path 用 16 网格出码，库图标仍 24 网格并说明", async () => {
	const hand = await call("icon", { action: "emit", path: "M2 14V2h12v12H2", grid: "16", linesOnly: true, target: "raw" });
	assert.match(hand.value.code, /viewBox="0 0 16 16"/, "手绘 16 网格应换成 16 viewBox");
	assert.equal(hand.value.grid, 16);
	assert.match(hand.text, /16 网格/, `标题应标 16 网格：${hand.text.split("\n")[0]}`);
	// 库图标是 24 网格：不能改 viewBox，否则落在半像素
	const lib = await call("icon", { action: "emit", name: "menu", grid: "16", target: "raw" });
	assert.match(lib.value.code, /viewBox="0 0 24 24"/, "库图标不得被改成 16 网格");
	assert.ok(lib.value.notes.some((n) => n.includes("只对手绘")), "应说明 grid=16 只对手绘生效");
});

test("linesOnly：曲线与非 45° 斜线直接报错，不产出半成品", async () => {
	await rejects(
		() => call("icon", { action: "emit", path: "M2 2a4 4 0 0 1 8 0", grid: "16", linesOnly: true, target: "raw" }),
		/直线约束|曲线|圆弧/,
		"含圆弧应被拒"
	);
	await rejects(
		() => call("icon", { action: "emit", path: "M2 2L8 12", grid: "16", linesOnly: true, target: "raw" }),
		/45°/,
		"6×10 的斜线不是 45°"
	);
});

test("批量出码：path 传 .json 图标集，逐枚出码且不写盘", async (t) => {
	const dir = tempDir(t, "icon-set");
	const set = join(dir, "tui.json");
	writeTree(dir, {
		"tui.json": JSON.stringify([
			{ name: "term", d: "M2.5 4.5 6 8l-3.5 3.5M9 11.5h3.5", keywords: ["终端"] },
			{ name: "power", d: "M3 8h10M8 3v10", keywords: ["电源"] }
		])
	});
	const { value, text } = await call("icon", { action: "emit", path: set, grid: "16", linesOnly: true, target: "raw" });
	assert.equal(value.count, 2, "两枚图标应各出一份码");
	assert.deepEqual(value.items.map((one) => one.name), ["term", "power"]);
	assert.match(text, /【term】/, "批量文本应按名字分节");
	assert.equal((value.code.match(/viewBox="0 0 16 16"/g) ?? []).length, 2, "两枚都应是 16 网格");
	assert.ok(value.audit !== undefined, "批量出码应顺带体检（audit 挂在返回值上）");
	assert.equal(value.audit.count, 2, "体检应覆盖两枚字形");
	await rejects(
		() => call("icon", { action: "emit", path: set, grid: "16", linesOnly: true, target: "raw", outPath: join(dir, "out.svg") }),
		/outPath/,
		"批量不接受 outPath"
	);
});

test("图标集也可以是项目自己的图标模块（.tsx 字典）：path 与 set 都收", async (t) => {
	// 实测两轮盲测里，模型第一反应都是把 set 指向项目里的 icons.tsx，然后拿到「不是合法 JSON」。
	// 项目里最常见的恰恰是这种「键 : 路径字面量」字典，而不是 .json。
	const dir = tempDir(t, "icon-tsx-set");
	writeTree(dir, {
		"icons.tsx": `import type { JSX } from "react";
export const GLYPHS = {
	"panel-left": "M3 5h18v14H3zM9 5v14",
	"refresh-cw": "M20 12a8 8 0 1 1-2.3-5.7M20 4v4h-4",
	bell: tui('M5 7h6l2 3v6H5z')
} as const;
`,
		"empty.tsx": "export const nothing = 1;\n"
	});
	const file = join(dir, "icons.tsx");
	const { value } = await call("icon", { action: "emit", path: file, target: "raw" });
	assert.equal(value.count, 3, `三种写法（双引号键 / 无引号键 / tui('…')）都应扫到：${value.items.map((one) => one.name).join(",")}`);
	assert.deepEqual(value.items.map((one) => one.name), ["panel-left", "refresh-cw", "bell"]);

	const found = await call("icon", { action: "find", query: "bell", set: file, limit: 3 });
	assert.equal(found.value.results[0].name, "bell", "项目图标模块里的条目应排第一");
	assert.equal(found.value.results[0].pack, "set");

	await rejects(
		() => call("icon", { action: "emit", path: join(dir, "empty.tsx"), target: "raw" }),
		/没从这个文件里扫到图标/,
		"扫不到条目时要给可执行错误，而不是 JSON 解析报错"
	);
});

test("find set=：项目图标集排前面，通用图标集补齐", async (t) => {
	const dir = tempDir(t, "icon-find-set");
	const set = join(dir, "mine.json");
	writeTree(dir, {
		"mine.json": JSON.stringify([{ name: "term", d: "M2 2h12v12H2z", keywords: ["终端", "terminal"] }])
	});
	const { value, text } = await call("icon", { action: "find", query: "终端", set, limit: 4 });
	assert.equal(value.results[0].name, "term", `项目图标集应排第一：${value.results.map((r) => r.name).join(",")}`);
	assert.equal(value.results[0].pack, "set");
	assert.equal(value.results[0].hasPath, true);
	assert.equal(value.set, "mine.json");
	assert.match(text, /先查项目图标集 mine\.json/, "文本应说明先查了项目图标集");
});

/* ---------------------------- check：图标语言体检 ---------------------------- */

test("emit 体检：按声明的语言体检项目图标模块，越界的点名到行，合规的不误报", async (t) => {
	const dir = tempDir(t, "icon-check");
	writeTree(dir, {
		"icons.tsx": `export const GLYPHS = {
	"panel-left": "M3 5h18v14H3zM9 5v14",
	"refresh-cw": "M20 12a8 8 0 1 1-2.3-5.7M20 4v4h-4",
	"play": "M8 5l11 7-11 7z"
} as const;
`
	});
	const { value, text } = await check({ path: join(dir, "icons.tsx"), lang: { grid: "24", linesOnly: true } });
	assert.equal(value.count, 3, "三枚都要进报告");
	assert.equal(value.failing, 2, "refresh-cw（曲线）与 play（非 45°）应越界，panel-left 合规");
	assert.ok(value.counts.error >= 2, `应至少有 2 条 error，实际 ${JSON.stringify(value.counts)}`);
	const byName = new Map(value.items.map((one) => [one.name, one]));
	assert.equal(byName.get("panel-left").ok, true, "全直线 45° 兼容的字形不应误报");
	assert.equal(byName.get("panel-left").findings.length, 0, "合规字形不该有任何 finding");
	assert.ok(byName.get("refresh-cw").findings.some((one) => one.code === "curve"), "曲线命令必须报 curve");
	assert.ok(byName.get("play").findings.some((one) => one.code === "diagonal"), "11×7 斜线必须报 diagonal");
	assert.equal(byName.get("refresh-cw").line, 3, "报告要带行号（glyphs 字典第 3 行）");
	assert.match(text, /icons\.tsx:3 refresh-cw/, "文本报告要能直接落到 文件:行 名字");
	assert.match(text, /给 path 自绘/, "越界时要给可执行出口");
});

test("emit 体检：语言里没声明 45° 时，曲线与斜线不算错（只有 warn）", async (t) => {
	const dir = tempDir(t, "icon-check-loose");
	writeTree(dir, { "icons.tsx": 'export const G = { "refresh-cw": "M20 12a8 8 0 1 1-2.3-5.7M20 4v4h-4" };\n' });
	const { value, text } = await check({ path: join(dir, "icons.tsx"), lang: { grid: "24", linesOnly: false } });
	assert.equal(value.failing, 0, "没声明只许直线时不该判越界");
	assert.ok(value.items[0].findings.every((one) => one.severity === "warn"), "曲线降为 warn");
	assert.match(text, /均未越界/, "全过时也要说清楚没有越界");
});

test("emit 体检：16 栅格口径才开始查 0.5 网格落点", async (t) => {
	const dir = tempDir(t, "icon-check-grid");
	writeTree(dir, { "icons.json": JSON.stringify([{ name: "edge", d: "M3.3 3.3h17v17h-17z" }]) });
	const loose = await check({ path: join(dir, "icons.json"), lang: { grid: "24" } });
	const strict = await check({ path: join(dir, "icons.json"), lang: { grid: "16" } });
	assert.equal(loose.value.items[0].findings.some((one) => one.code === "offgrid"), false, "24 栅格不查 0.5 落点");
	assert.equal(strict.value.items[0].findings.some((one) => one.code === "offgrid"), true, "16 栅格必须查 0.5 落点");
	assert.equal(strict.value.lang.linesOnly, true, "grid=16 默认只许直线（TUI 约定）");
});

test("emit 体检：一条内联 d 也能体检；缺 path 报人话", async () => {
	const one = await check({ path: "M4 4h16v16H4z", lang: { grid: "16" } });
	assert.equal(one.value.count, 1);
	assert.equal(one.value.ok, true, "整数坐标的方框在 16 栅格下应合规");
	await rejects(() => check({}), /requires name, text or path/, "缺输入要说清楚要什么");
});

test("emit 体检：文件里声明的描边与 lang 不一致时点名（不静默放过）", async (t) => {
	const dir = tempDir(t, "icon-check-decl");
	writeTree(dir, { "icons.tsx": 'const S = { strokeWidth: 1.5, strokeLinejoin: "miter" };\nexport const G = { "box": "M4 4h16v16H4z" };\n' });
	const { value, text } = await check({ path: join(dir, "icons.tsx"), lang: { grid: "16", stroke: 1.2 } });
	assert.equal(value.ok, false, "声明 1.5 与 lang 1.2 不一致时不算通过");
	assert.deepEqual(value.mismatch.map((one) => one.key), ["stroke"], "只报真正不一致的那一项");
	assert.match(text, /lang\.stroke=1\.2/, "文本要点出期望值");
});

test("emit 体检：报告带原行与可机械替换的行级补丁；替换点不唯一时明确不给建议", async (t) => {
	const dir = tempDir(t, "icon-check-patch");
	writeTree(dir, {
		"icons.tsx": `const S = { strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" };
export const G = {
	"box": "M4 4h16v16H4z",
	"play": "M8 5l11 7-11 7z"
};
`,
		"dup.tsx": `const S = { strokeWidth: 1.5, padding: 1.5 };
export const G = { "box": "M4 4h16v16H4z" };
`
	});
	const { value, text } = await check({ path: join(dir, "icons.tsx"), lang: { grid: "24", linesOnly: true, stroke: 1.2 } });
	const stroke = value.patches.find((one) => one.from === "1.5");
	assert.ok(stroke !== undefined, `声明不一致要给补丁，实际 ${JSON.stringify(value.patches)}`);
	assert.equal(stroke.line, 1, "补丁要落在声明那一行");
	assert.equal(stroke.to, "1.2");
	assert.equal(stroke.unique, true, "该行「1.5」只出现一次，可以直接替换");
	assert.match(text, /改这一行 icons\.tsx:1：1\.5 → 1\.2/, "文本要给可直接落地的替换");
	const playItem = value.items.find((one) => one.name === "play");
	assert.match(playItem.snippet ?? "", /play/, "越界字形要带原行（否则还得自己去搜）");
	assert.match(text, /↳ 原行：/, "文本里也要显示原行");

	// 同一行里同一个数值出现两次：不给替换建议，说明为什么
	const dup = await check({ path: join(dir, "dup.tsx"), lang: { grid: "16", stroke: 1.2 } });
	assert.equal(dup.value.patches[0].unique, false, "替换点不唯一时不能标成可替换");
	assert.match(dup.text, /出现 2 次，替换点不唯一/, "要说清为什么没给补丁");
});

test("emit 体检：目录模式只认 .svg 与 icon 模块，图表路径与其它的源码不参与", async (t) => {
	// 实测教训：早先扫整个 src/ 会把图表路径（M10 80 C…）与测试夹具当图标，
	// 45 枚「图标」全是普通代码字符串。目录模式因此收得很紧。
	const dir = tempDir(t, "icon-check-dir");
	writeTree(dir, {
		"src/icons.tsx": 'export const G = { "box": "M4 4h16v16H4z" };\n',
		"src/kind-icons.ts": 'export const KIND = {};\n',
		"src/chart.test.tsx": 'const p = { path: "M10 80 C30 80 30 40 50 40" };\n',
		"src/data.ts": 'const x = { path: "M0 0 L100 0 L100 100 Z" };\n',
		"src/logo.svg": '<svg xmlns="http://www.w3.org/2000/svg"><path d="M2 2h20v20H2z"/></svg>\n',
		"README.md": "# 说明\n"
	});
	const { value } = await check({ path: join(dir, "src"), lang: { grid: "16" } });
	assert.deepEqual(value.items.map((one) => one.name).sort(), ["box", "logo"], "只应收到 icons.tsx 与 logo.svg 里的字形");
	assert.deepEqual(value.scanned, { files: 3 }, "报告要说清扫了几个文件（icons.tsx / kind-icons.ts / logo.svg；kind-icons 没有字典条目，贡献 0 枚）");
	assert.ok(value.items.every((one) => one.file !== undefined), "目录模式下每枚都要带相对路径");

	const empty = tempDir(t, "icon-check-empty");
	writeTree(empty, { "data.ts": 'const x = { path: "M0 0 L100 0 L100 100 Z" };\n' });
	await rejects(() => check({ path: empty }), /目录里没有 .svg/, "扫不到时要说明目录模式的扫描范围");
});

test("emit 体检：allow 按「图标名」或「图标名:code」放过，报告里明示放过了什么", async (t) => {
	const dir = tempDir(t, "icon-check-allow");
	writeTree(dir, {
		"icons.tsx": 'export const G = {\n\t"box": "M4 4h16v16H4z",\n\t"play": "M8 5l11 7-11 7z"\n};\n'
	});
	const path = join(dir, "icons.tsx");
	const lang = { grid: "24", linesOnly: true };
	const raw = await check({ path, lang });
	assert.equal(raw.value.failing, 1, "play 的斜线默认越界");

	const byCode = await check({ path, lang, allow: ["play:diagonal"] });
	assert.equal(byCode.value.failing, 0, "allow 后不再算越界");
	assert.deepEqual([...new Set(byCode.value.allowed.map((one) => one.by))], ["play:diagonal"]);
	assert.match(byCode.text, /已按 allow 放过 \d+ 条：play:diagonal/, "放过也要写出来，不能静默");

	const byName = await check({ path, lang, allow: ["play"] });
	assert.deepEqual([...new Set(byName.value.allowed.map((one) => one.by))], ["play"], "按图标名放过整枚");

	const byRule = await check({ path, lang, allow: ["diagonal"] });
	assert.equal(byRule.value.failing, 0, "按 code 放过整条规则");
});

test("emit 体检：项目级 .icon-language.json 打底，调用参数覆盖", async (t) => {
	const dir = tempDir(t, "icon-language-file");
	writeTree(dir, {
		".icon-language.json": JSON.stringify({ lang: { grid: "16", linesOnly: true, stroke: 1.5 }, allow: ["play"] }),
		"src/icons.tsx": 'export const G = {\n\t"box": "M4 4h16v16H4z",\n\t"play": "M8 5l11 7-11 7z",\n\t"dot": "M3.3 3.3h2v2h-2z"\n};\n'
	});
	const fromFile = await check({ path: join(dir, "src", "icons.tsx") });
	assert.equal(fromFile.value.language.file.endsWith(".icon-language.json"), true, "应从 path 往上找到项目声明");
	assert.equal(fromFile.value.lang.grid, 16, "文件里的 grid 生效");
	assert.equal(fromFile.value.lang.linesOnly, true, "文件里的 linesOnly 生效");
	assert.equal(fromFile.value.failing, 1, "文件里 allow 掉的 play 不再算越界；dot 的 0.5 落点仍是 error");
	assert.deepEqual(
		fromFile.value.items.filter((one) => one.ok === false).map((one) => one.name),
		["dot"],
		"剩下的越界应只有 dot"
	);
	assert.deepEqual([...new Set(fromFile.value.allowed.map((one) => one.by))], ["play"]);
	assert.match(fromFile.text, /语言来自 \.icon-language\.json/, "报告要说明语言来自哪里");

	// 调用参数覆盖文件：grid 给 24 时不查 0.5 落点，dot 的 offgrid 不再报
	const overridden = await check({ path: join(dir, "src", "icons.tsx"), lang: { grid: "24", linesOnly: false } });
	assert.equal(overridden.value.lang.grid, 24, "参数覆盖文件");
	assert.equal(overridden.value.failing, 0, "覆盖后 dot 的 offgrid 不成立");

	// 参数里的 allow 与文件里的 allow 是并集
	const union = await check({ path: join(dir, "src", "icons.tsx"), allow: ["dot"] });
	assert.deepEqual([...new Set(union.value.allowed.map((one) => one.by))].sort(), ["dot", "play"]);
	assert.equal(union.value.failing, 0, "文件 allow + 参数 allow 合起来就都放过了");

	// 坏 JSON 要说清是哪个文件，而不是裸 SyntaxError
	writeTree(dir, { ".icon-language.json": "{ not json" });
	await rejects(() => check({ path: join(dir, "src", "icons.tsx") }), /\.icon-language\.json 不是合法 JSON/, "坏 JSON 要指名文件");
});

test("emit 体检：不认识的文件类型直接说不认（不把内联 svg 的属性名当图标名）", async (t) => {
	const dir = tempDir(t, "icon-check-ext");
	writeTree(dir, { "page.html": '<svg stroke-width="1.5" aria-hidden="true"><path d="M4 4h16v16H4z"/></svg>' });
	await rejects(() => check({ path: join(dir, "page.html") }), /不认这种文件做图标集/, "HTML 不该被当图标模块来扫");
});

test("emit 体检：坏字形在出码阶段就报错，不产出半成品", async (t) => {
	const dir = tempDir(t, "icon-check-syntax");
	writeTree(dir, {
		"set.json": JSON.stringify([
			{ name: "bad-command", d: "M4 4 B 8 8" },
			{ name: "ok", d: "M4 4h16v16H4z" }
		])
	});
	// check 并入 emit 后，坏数据在出码时就被挡住：错误要指名是哪一枚，而不是含糊的「收到空值」
	const error = await rejects(() => check({ path: join(dir, "set.json"), lang: { grid: "24", linesOnly: false } }), /出码失败/);
	assert.match(error.message, /bad-command/, "错误要点名是哪一枚");
});

/* ------------------- 外部图标集（一枚一文件）与 TS 条目 ------------------- */

test("path 传 .svg 目录：一枚一文件的外部图标集（iconoir 形态）直接批量出码", async (t) => {
	const dir = tempDir(t, "icon-svgdir");
	const svgs = join(dir, "iconoir");
	writeTree(svgs, {
		"bell.svg": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path d="M4 4h8v8H4z"/></svg>',
		"clock.svg": '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path stroke-width="1.5" d="M8 4v8M4 8h8"/></svg>'
	});
	const { value, text } = await call("icon", { action: "emit", path: svgs, grid: "16", linesOnly: true, target: "raw" });
	assert.equal(value.count, 2, "目录里两枚 .svg 应各出一份码");
	assert.deepEqual(value.items.map((one) => one.name), ["bell", "clock"], "名字取自文件名，且按文件名排序");
	assert.match(text, /【bell】/, "批量文本应按文件名分节");
	// 单枚 .svg 文件也能直接当 path（多路径拼成一枚字形）
	const single = await call("icon", { action: "emit", path: join(svgs, "clock.svg"), grid: "16", target: "raw" });
	assert.equal(single.value.name, "clock");
	assert.match(single.value.code, /viewBox="0 0 16 16"/);
	await rejects(() => call("icon", { action: "emit", path: join(dir, "nope"), target: "raw" }), /图标集文件不存在/, "不存在的目录应报错");
});

test("ts=：批量出码直接产 TS 模块条目，粘进字典即可", async (t) => {
	const dir = tempDir(t, "icon-ts");
	const set = join(dir, "tui.json");
	writeTree(dir, {
		"tui.json": JSON.stringify([
			{ name: "term", d: "M2.5 4.5 6 8l-3.5 3.5M9 11.5h3.5" },
			{ name: "2nd", d: "M3 8h10M8 3v10" }
		])
	});
	const { value } = await call("icon", { action: "emit", path: set, grid: "16", linesOnly: true, target: "raw", ts: "tui" });
	assert.equal(value.ts, "tui", "应回填包装函数名");
	assert.equal(value.count, 2);
	assert.equal(
		value.code,
		"term: tui('M2.5 4.5 6 8l-3.5 3.5M9 11.5h3.5'),\n_2nd: tui('M3 8h10M8 3v10'),",
		`TS 条目应逐行可粘：${value.code}`
	);
	assert.equal(value.items[0].code, "term: tui('M2.5 4.5 6 8l-3.5 3.5M9 11.5h3.5'),", "items 里也要是 TS 行");
	assert.ok(value.notes.some((n) => n.includes("ts=tui")), "notes 应说明怎么用");
	// 单枚库图标：从 raw svg 取回 d 再包
	const one = await call("icon", { action: "emit", name: "menu", target: "raw", ts: "tui" });
	assert.match(one.value.code, /^menu: tui\('M/, `库图标应取回 path d 包成条目：${one.value.code}`);
	await rejects(() => call("icon", { action: "emit", name: "menu", target: "raw", ts: "t-ui" }), /包装函数名/, "ts 不是合法标识符应报错");
});
test("target=gpui/nsh：名单内出 IconName、名单外退回 svg().path，同一枚 SVG 落到 outPath", async (t) => {
	const dir = tempDir(t, "icon-rust-target");
	const gpui = await call("icon", { action: "emit", name: "search", target: "gpui", outPath: "icons/search.svg" }, { cwd: dir });
	// search 在 gpui-kit 自带的 1830 枚图标里：出枚举，不用自己放 SVG、不用注册 AssetSource
	assert.equal(gpui.value.code, "IconName::Search", "gpui 名单内应出 IconName");
	assert.ok(existsSync(join(dir, "icons", "search.svg")), "outPath 应落盘 SVG，而不是把片段写进 .svg");
	assert.match(readFileSync(join(dir, "icons", "search.svg"), "utf8"), /^<svg/);
	assert.match(gpui.text, /IconName::Search/, "文本里应能看到 Rust 片段");
	assert.match(gpui.text, /在 gpui-kit 自带图标包里/, "应说明为什么可以不用自备资源");

	// 名单外（gpui-kit 0.11.0 没有 bacon）：退回自备资源写法，并说明要自己注册资产
	const missing = await call("icon", { action: "emit", name: "bacon", target: "gpui" }, { cwd: dir });
	assert.equal(missing.value.code, 'svg().path("icons/bacon.svg")', "名单外退回 svg().path 片段");
	assert.match(missing.value.notes.join(" "), /不在 gpui-kit 的 \d+ 枚名单里/, "要说明为什么退回");

	const nsh = await call("icon", { action: "emit", name: "search", target: "nsh", outPath: "icons/search.svg" }, { cwd: dir });
	assert.equal(nsh.value.code, 'image("icons/search.svg")', "nsh 出 image(...) 片段");
	assert.match(nsh.value.notes.join(" "), /TSX/, "要写清 NSH 的适用面（界面通常在 TSX）");
});
