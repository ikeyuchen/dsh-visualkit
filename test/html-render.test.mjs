/**
 * test/html-render.test.mjs — HTML → PNG（可选依赖本机浏览器）。
 *
 * 这条能力的价值：很多软件的 UI 本身就是 web 版，不能渲染 HTML 就等于看不到
 * 自己的输出。实测：参照稿静态体检全绿之后，一渲染就看出头像权重、行高、
 * 字号全线偏大——这些静态规则抓不到。
 *
 * 没有浏览器的机器上自动 skip（而不是失败）：这是可选能力，不装也能用其他 4 个工具。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

import { CAN_RENDER, call, pngOf, px, rejects, tempDir, writeTree } from "./helpers.mjs";
import { findBrowser, missingBrowserError, renderHtml } from "../lib/render-html.js";

const browser = findBrowser();
// selector 的裁切、以及逐张读像素的断言都走 vendored resvg；没有对应平台原生绑定时整套跳过
// （CI 的 ubuntu 作业就是这样，只跑非渲染用例）
const skip =
	browser === null
		? "本机没装 Firefox / Chromium 系浏览器（可选能力）"
		: CAN_RENDER
			? false
			: "本平台无 resvg 原生绑定（selector 裁切与像素断言需要它）";

const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  body{margin:0;font:400 14px/1.5 "Microsoft YaHei",sans-serif;background:#F6F7F9}
  .box{width:200px;height:80px;margin:20px;background:#FB7299;border-radius:8px}
</style></head><body><div class="box"></div><p>中英混排 test 123</p></body></html>`;

test("html 渲染：探测不到浏览器时必须报错并给下一步（不静默假渲染）", () => {
	const err = missingBrowserError();
	assert.match(err.message, /Edge|Chrome|Chromium/);
	assert.match(err.message, /browserPath/);
	assert.match(err.message, /render action=svg/);
	const scratch = mkdtempSync(join(tmpdir(), "dsh-no-browser-"));
	assert.throws(
		() => renderHtml({ html: PAGE, out: join(scratch, "x.png"), browserPath: join(scratch, "nope.exe") }),
		// 指定一个必然不存在的浏览器路径 → 必须抛错
		/没有找到可用于渲染 HTML 的浏览器/
	);
});

test("html 渲染：内联 HTML → PNG，尺寸与像素比正确", { skip }, async (t) => {
	const dir = tempDir(t, "html-inline");
	const out = resolve(dir, "page.png");
	const r = renderHtml({ html: PAGE, out, width: 400, height: 200, scale: 1 });
	assert.ok(existsSync(out), "应产出 PNG");
	assert.ok(r.bytes > 500, `PNG 太小（${r.bytes} B）`);
	assert.equal(r.scale, 1);
	assert.equal(r.width, 400);
	// 1× → 400×200；2× → 800×400
	const r2 = renderHtml({ html: PAGE, out: resolve(dir, "page2x.png"), width: 400, height: 200, scale: 2 });
	assert.ok(r2.bytes > r.bytes, "2× 的字节数应明显更大");
});

test("html 渲染：重截同一路径要等这次真的落盘，不能拿旧图当成功", { skip }, async (t) => {
	// 旧的实现只看 `existsSync(out)`：同一路径被重截时旧图还在，于是浏览器哪怕一张都没写
	// 也会被判成功、还把旧图的尺寸回填。实测 Flow-Pilot 同一目标连拍 2–4 次很常见。
	const dir = tempDir(t, "html-rerender");
	const out = resolve(dir, "same.png");
	const page = (bg) => `<!doctype html><html><body style="margin:0;background:${bg};width:300px;height:150px"></body></html>`;
	renderHtml({ html: page("#C00"), out, width: 300, height: 150, scale: 1 });
	const first = readFileSync(out);
	const second = renderHtml({ html: page("#00C"), out, width: 300, height: 150, scale: 1 });
	const after = readFileSync(out);
	assert.notDeepEqual(after, first, "第二次渲染没覆盖旧图：判定逻辑可能又退回“存在即成功”");
	assert.equal(second.path, out);
	assert.ok(second.bytes > 0);
});

test("html 渲染：fullPage 真的截到底（不是默认 750×485 窗口）", { skip }, async (t) => {
	const dir = tempDir(t, "html-full");
	const tall = `<!doctype html><html><head><meta charset="utf-8"><style>
		body{margin:0} .blk{height:400px} .a{background:#123} .b{background:#456} .c{background:#789}
	</style></head><body><div class="blk a"></div><div class="blk b"></div><div class="blk c"></div></body></html>`;
	const out = resolve(dir, "tall.png");
	const r = renderHtml({ html: tall, out, width: 320, fullPage: true, scale: 1 });

	// 曾经的缺陷：只传 --screenshot（不带 --window-size）→ 浏览器用默认窗口截，
	// 报 320×800 但实际 750×485；所以必须两位维度都按**实测像素**断言。
	assert.equal(r.measured, true, "fullPage 应先量出内容高");
	assert.equal(r.pixelWidth, 320, `宽应是请求宽，实测 ${r.pixelWidth}`);
	assert.ok(r.pixelHeight >= 1200, `三块 400px 内容应截到 ≥1200px，实测 ${r.pixelHeight}`);
	assert.notEqual(r.pixelHeight, 485, "不能是浏览器默认窗口高（说明 fullPage 没生效）");
	assert.equal(r.height, Math.round(r.pixelHeight / r.scale), "回报的 height 必须与实测像素一致");

	// 非 fullPage：按传入视口截，不能变成整页
	const v = renderHtml({ html: tall, out: resolve(dir, "view.png"), width: 320, height: 200 });
	assert.equal(v.pixelHeight, 200, `视口截图应是 200，实测 ${v.pixelHeight}`);
});

test("html 渲染：穿过 render 工具也能跑，且输出无 undefined", { skip }, async (t) => {
	const dir = tempDir(t, "html-tool");
	const htmlPath = resolve(dir, "page.html");
	const { writeFileSync } = await import("node:fs");
	writeFileSync(htmlPath, PAGE, "utf8");
	const { value } = await call("render", { action: "html", html: htmlPath, out: resolve(dir, "r.png"), width: 400, height: 200 });
	assert.equal(value.action, "html");
	assert.ok(value.bytes > 0);
	assert.ok(typeof value.browser === "string" && value.browser.length > 0, "应回报用了哪个浏览器");
	const text = JSON.stringify(value);
	assert.equal(/undefined|"NaN"/.test(text), false, "输出不得带 undefined/NaN");
});

test("html 批量：目录一次出整套，文件名按输入名回填", { skip }, async (t) => {
	const dir = tempDir(t, "html-batch-dir");
	const pages = join(dir, "pages");
	writeTree(pages, { "a.html": PAGE, "b.html": PAGE, "c.htm": PAGE, "readme.txt": "不是页面" });
	const { value, text } = await call("render", { action: "html", html: pages, out: join(dir, "shots"), width: 300, height: 150 });
	// 实测（Flow-Pilot 11-20～11-22）：39/67 次截图是自己写 foreach 循环一条命令出 4–8 张，
	// 单张接口赢不了「一次调用出整套」——这条用例守的就是那个形态。
	assert.equal(value.count, 3, "目录里的 .html/.htm 应全部展开，.txt 跳过");
	assert.deepEqual(value.paths.map((one) => basename(one)).sort(), ["a.png", "b.png", "c.png"]);
	for (const one of value.paths) assert.ok(existsSync(one), `应产出 ${one}`);
	assert.match(text, /3 张/);
	assert.match(text, /- a\.png 300×150/);
	assert.equal(/undefined/.test(JSON.stringify(value)), false);
});

test("html 批量：一张坏不拖整批——其余照出，失败单独列", { skip }, async (t) => {
	const dir = tempDir(t, "html-batch-partial");
	writeTree(dir, { "ok.html": PAGE });
	const { value, text } = await call("render", {
		action: "html",
		html: [join(dir, "ok.html"), join(dir, "ghost.html")],
		out: [join(dir, "ok.png"), join(dir, "ghost.png")],
		width: 300,
		height: 150
	});
	assert.equal(value.count, 1, "能出的那张必须出");
	assert.equal(value.failed.length, 1);
	assert.match(value.failed[0].message, /HTML 文件不存在/);
	assert.match(text, /失败 1 张/);
	assert.equal(existsSync(join(dir, "ghost.png")), false, "失败的那张不该留半成品");
});

test("html 批量：参数错位必须报错，不能把 A 的图写成 B 的名字", async (t) => {
	const dir = tempDir(t, "html-batch-bad");
	writeTree(dir, { "a.html": PAGE, "b.html": PAGE });
	// out 数组与展开后的张数不一致
	await rejects(
		() => call("render", { action: "html", html: [join(dir, "a.html"), join(dir, "b.html")], out: [join(dir, "only.png")] }),
		/数量必须一致/
	);
	// 多张却给了 .png 文件路径：不能顺手建一个叫 x.png 的目录
	await rejects(() => call("render", { action: "html", html: [join(dir, "a.html"), join(dir, "b.html")], out: join(dir, "x.png") }), /out 要给目录/);
	// 空数组 / 空目录
	await rejects(() => call("render", { action: "html", html: [], out: join(dir, "s") }), /数组是空的/);
	const empty = join(dir, "empty");
	writeTree(empty, { "note.txt": "无页面" });
	await rejects(() => call("render", { action: "html", html: empty, out: join(dir, "s2") }), /目录里没有 \.html/);
});

test("html 渲染：短页面 fullPage 不得被视口撑高（内容 400 不能截成 705）", { skip }, async (t) => {
	const dir = tempDir(t, "html-short");
	// 曾经缺陷：量高直接取 scrollHeight，而无头窗口 800 高的可视区约 705，
	// 于是 scrollHeight 被撑到 705——短页底部多出一段白，回报高度也虚高。
	const short = `<!doctype html><html><head><meta charset="utf-8"><style>
		html,body{margin:0;height:100%} .card{height:120px;margin:0 0 16px;background:#eee}
		.sheet{padding:24px}
	</style></head><body><div class="sheet">
		<div class="card">一</div><div class="card">二</div><div class="card">三</div>
	</div></body></html>`;
	const r = renderHtml({ html: short, out: resolve(dir, "short.png"), width: 640, fullPage: true, scale: 1 });
	// 内容 = 24 + 3×(120+16) ≈ 456；只要求「明显小于视口 705」且不是 705 本身
	assert.ok(r.height < 620, `短页整页高度应贴近内容高，实测 ${r.height}`);
	assert.notEqual(r.height, 705, "不能把 705（视口高）当成内容高");
	const page = resolve(dir, "tall.html");
	// 长页面仍必须截到底（回归：别为了修短页把量高改小）
	const { writeFileSync } = await import("node:fs");
	writeFileSync(page, short.replace("</body>", '<div class="card">四</div><div class="card">五</div><div class="card">六</div></body>'), "utf8");
	const tall = renderHtml({ html: page, out: resolve(dir, "tall.png"), width: 640, fullPage: true, scale: 1 });
	assert.ok(tall.height > r.height, `内容变多时高度必须跟着长（${r.height} → ${tall.height}）`);
});

test("html 渲染：selector 只截元素盒子（按真实像素验，不是只看尺寸）", { skip }, async (t) => {
	const dir = tempDir(t, "html-clip");
	// 两块同尺寸、位置已知、颜色纯：裁错区域会立刻反映在像素上
	const page = `<!doctype html><html><head><meta charset="utf-8"><style>
		body{margin:0;background:#fff}
		.blk{width:120px;height:60px}
		.red{background:#ff0000}
		.blue{background:#0000ff;margin-top:8px}
	</style></head><body><div class="blk red"></div><div class="blk blue"></div></body></html>`;
	const out = resolve(dir, "blue.png");
	let r;
	try {
		r = renderHtml({ html: page, out, width: 640, selector: ".blue", scale: 2 });
	} catch (error) {
		// Edge 154 起 `--dump-dom` 不再输出 DOM（见 render-html.js 的说明）：元素盒子
		// 没有 DOM 就量不准，只能明确报错，不能裁一张位置错误的图。整页截图有哨兵兜底。
		if (/不再支持 --dump-dom/.test(error.message) === false) throw error;
		assert.match(error.message, /去掉 selector/, "应给出替代路径");
		return;
	}

	// 元素盒子的 CSS 尺寸，不是整页
	assert.equal(r.clipped, true, "元素模式必须自报 clipped");
	assert.equal(r.clip.selector, ".blue");
	assert.equal(r.clip.matched, 1);
	assert.equal(r.clip.y, 68, "两块 60 + 8 间距 → 第二块 y=68");
	assert.equal(r.width, 120);
	assert.equal(r.height, 60);
	assert.equal(r.pixelWidth, 240, "2× 像素比下裁出来的像素宽应是 240");
	assert.equal(r.pixelHeight, 120);

	// 像素验收：右下角是蓝，不是白（裁到空白）也不是红（裁错块）
	const img = pngOf(out);
	assert.equal(img.width, 240);
	assert.deepEqual([px(img, 230, 110).r, px(img, 230, 110).g, px(img, 230, 110).b], [0, 0, 255], "裁出来的应是蓝块，说明盒子位置对");
	assert.deepEqual([px(img, 5, 5).r, px(img, 5, 5).g, px(img, 5, 5).b], [0, 0, 255]);

	// 同页多处命中：取第一个并回报命中数（不静默）
	const multi = renderHtml({ html: page, out: resolve(dir, "first.png"), width: 640, selector: ".blk" });
	assert.equal(multi.clip.matched, 2);
	assert.equal(multi.clip.y, 0, "取第一个就是红块");

	// 未命中 / 零尺寸：报错，并说清下一步
	assert.throws(() => renderHtml({ html: page, out: resolve(dir, "none.png"), width: 640, selector: ".nope" }), /没有匹配到元素[\s\S]*\.nope/);
	const zero = `<!doctype html><html><body><div class="hidden" style="display:none">x</div></body></html>`;
	assert.throws(() => renderHtml({ html: zero, out: resolve(dir, "zero.png"), width: 400, selector: ".hidden" }), /尺寸为 0×0|没有匹配到元素/);
});

test("html 渲染：不存在的路径必须报错，不能把路径字符串渲染成文字图", { skip }, async (t) => {
	const dir = tempDir(t, "html-missing");
	const ghost = join(dir, "does-not-exist.html");
	assert.throws(() => renderHtml({ html: ghost, out: resolve(dir, "ghost.png"), width: 400 }), /HTML 文件不存在[\s\S]*does-not-exist/);
	// 工具层：错误信息要能被模型照着改（带解析后的绝对路径与「改用内联标记」）
	await rejects(() => call("render", { action: "html", html: ghost, out: resolve(dir, "ghost2.png") }), /HTML 文件不存在[\s\S]*内联标记/);
	assert.equal(existsSync(resolve(dir, "ghost.png")), false, "报错时不该留下半成品图");
});
test("html 多视口：width 数组一次出多档，文件名带档位、每档独立重排", { skip }, async (t) => {
	const dir = tempDir(t, "html-views");
	const page = resolve(dir, "page.html");
	const { writeFileSync } = await import("node:fs");
	writeFileSync(
		page,
		`<!doctype html><html><head><meta charset="utf-8"><style>
		body{margin:0;font:400 14px/1.5 sans-serif}
		p{margin:0;max-width:100%}
		</style></head><body><p>${"响应式排版需要在窄视口下换行，所以这段话足够长，用来制造不同视口下的高度差。".repeat(4)}</p></body></html>`,
		"utf8"
	);
	const { value, text } = await call("render", { action: "html", html: page, out: join(dir, "views"), width: [640, 360], fullPage: true, pageScale: 2 });

	assert.equal(value.count, 2, "两档宽度应出两张");
	assert.deepEqual(value.paths.map((one) => basename(one)).sort(), ["page-360w.png", "page-640w.png"]);
	assert.deepEqual(value.items.map((one) => one.viewportWidth), [640, 360], "逐张回填视口宽");
	// 像素宽 = 视口宽 × 像素比：证明是「按每档视口各渲一遍」，不是缩放同一张
	const pixels = value.paths.map((one) => pngOf(one).width);
	assert.deepEqual(pixels, [1280, 720]);
	// 窄视口换行更多 → 高度不同（布局真的重排了）
	const [wide, narrow] = value.items;
	assert.ok(narrow.height > wide.height, `窄视口应更高，实测 ${wide.height} vs ${narrow.height}`);
	assert.match(text, /2 张/);

	// 错误路径：给文件路径不给目录、多页 × 多宽、svg 用了数组
	await rejects(() => call("render", { action: "html", html: page, out: join(dir, "one.png"), width: [640, 360] }), /out 要给目录/);
	await rejects(() => call("render", { action: "html", html: [page, page], out: join(dir, "v"), width: [640, 360] }), /一次只展开一种维度/);
	await rejects(
		() => call("render", { action: "svg", svg: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24"/></svg>', out: join(dir, "i.png"), width: [16, 32] }),
		/svg 的多尺寸用 sizes/
	);
});

test("html 命名：内联标记没有文件名时兜底 page，不把 </div> 切进路径", { skip }, async (t) => {
	// 实测（0.4.1 冒烟）：内联 HTML + out 目录时 basename 会按 `/` 切到 `</div>` 之后，
	// 文件名变成 `div>.png`（Windows 非法字符）——浏览器退出码 0 但不出图。
	const dir = tempDir(t, "html-inline-name");
	const inline = '<!doctype html><meta charset="utf-8"><div class="wrap">内联标记</div>';
	const one = await call("render", { action: "html", html: inline, out: dir, width: 420 }, { cwd: dir });
	assert.equal(basename(one.value.path), "page.png", `单档应兜底成 page.png，实际 ${one.value.path}`);
	assert.ok(existsSync(one.value.path), "应真的落盘");

	const multi = await call("render", { action: "html", html: inline, out: dir, width: [420, 760] }, { cwd: dir });
	assert.deepEqual(multi.value.paths.map((file) => basename(file)).sort(), ["page-420w.png", "page-760w.png"]);
	for (const file of multi.value.paths) assert.ok(existsSync(file), `应落盘：${file}`);
});
test("html 引擎：默认 Gecko；pageScale 自动切 Chromium；selector 两个引擎都能做", { skip }, async (t) => {
	const dir = tempDir(t, "html-engine");
	const page = resolve(dir, "page.html");
	writeTree(dir, { "page.html": "<!doctype html><html><body><div class=\"card\" style=\"width:120px;height:60px\">engine</div></body></html>" });

	const picked = findBrowser(undefined, { scale: 1 });
	const r = renderHtml({ html: page, out: resolve(dir, "plain.png"), width: 400, height: 300 });
	assert.equal(r.engine, picked.engine, "默认应选探测到的第一个引擎（Firefox 在前）");
	assert.ok(["gecko", "chromium"].includes(r.engine));
	if (r.engine === "gecko") assert.match(r.engineVersion, /^\d+\./, "Firefox 应回填版本");

	// selector：两个引擎都支持（Chromium 走 DOM，Firefox 走像素标记）
	const clipped = renderHtml({ html: page, out: resolve(dir, "card.png"), width: 400, height: 300, selector: ".card" });
	assert.equal(clipped.clipped, true);
	assert.equal(clipped.width, 120, `元素宽应为 120，实际 ${clipped.width}（${clipped.engine}）`);
	assert.equal(clipped.height, 60);

	// pageScale≠1：Firefox 截图固定 1x，必须换 Chromium
	const chromium = findBrowser(undefined, { scale: 2 });
	if (chromium !== null) {
		const scaled = renderHtml({ html: page, out: resolve(dir, "scaled.png"), width: 200, height: 100, scale: 2 });
		assert.equal(scaled.engine, "chromium", "pageScale=2 应选 Chromium");
		assert.equal(scaled.pixelWidth, 400, "2x 像素宽");
	}

	// 显式指定 Firefox 又要 pageScale：明确报错，不悄悄忽略倍数
	const firefox = findBrowser(undefined, { scale: 1 });
	if (firefox?.engine === "gecko") {
		assert.throws(
			() => renderHtml({ html: page, out: resolve(dir, "ff2x.png"), width: 400, height: 300, scale: 2, browserPath: firefox.path }),
			/pageScale=[\d.]+ 需要 Chromium/,
			"显式 Firefox + pageScale 应报清楚原因"
		);
	}
});

test("html 引擎：selector 不再把 Firefox 换成 Chromium", { skip }, async (t) => {
	const dir = tempDir(t, "html-ff-selector");
	writeTree(dir, { "page.html": '<!doctype html><html><body><div class="card" style="width:120px;height:60px;background:#123">x</div></body></html>' });
	const ff = findBrowser(undefined, { scale: 1 });
	if (ff === null || ff.engine !== "gecko") return; // 没有 Firefox 就跳过这条 Firefox 专属断言
	const { value, text } = await call("render", { action: "html", html: join(dir, "page.html"), out: join(dir, "card.png"), width: 400, height: 300, selector: ".card" });
	assert.equal(value.engine, "gecko", "selector 也应留在 Firefox");
	assert.equal(value.clip.matched, 1);
	assert.equal(value.width, 120);
	assert.equal(value.height, 60);
	assert.match(text, /按像素标记量/, "报告应说明盒子是怎么量的");
});
