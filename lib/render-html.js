/**
 * render-html.js — HTML → PNG（调用本机已安装的浏览器无头模式）。
 *
 * **为什么必须有**：很多桌面软件的内部 UI 本身就是 web 版；不能渲染 HTML 就等于
 * “看不到自己的输出”，排版/间距/密度的问题根本无法发现。实测：参照稿在静态体检
 * 拿到 clean 之后，一渲染就看出头像权重、行高、字号全线偏大。
 *
 * **对“零外部进程”承诺的取舍**：核心渲染（SVG）依旧完全自包含（vendored resvg）；
 * 只有 HTML 这一项需要本机浏览器。这是有意为之：
 *   - 自己写 HTML/CSS 布局引擎去“验证”用户界面的布局，等于用可能错的尺子量东西，
 *     结论不可信；真实浏览器的引擎才是唯一可信的参照；
 *   - 探测不到浏览器时**明确报错并给方案**，绝不静默回退成“看起来对”的假渲染。
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { cropPngFile } from "./render.js";
import { decodePng } from "./layouts/png.js";

/**
 * 删除临时目录，失败不抛。
 *
 * Windows 上浏览器退出后几毫秒内仍持有 profile 里的文件句柄，`rmSync` 会 EPERM；
 * 实测（2026-12-06，Edge / Chrome 新版本）连续多次复现，渲染本身已成功却把整次
 * 调用判成失败。临时目录留给系统清理即可，不能因为收尾失败否定结果。
 */
function removeQuietly(dir) {
	try {
		rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
	} catch {
		// 锁住就放弃：下次启动时系统会清 %TEMP%
	}
}

/**
 * 末尾哨兵：放在 `</body>` 前的 1px 品红块，量整页高度用。
 *
 * 为什么不用 `--dump-dom` 量：Edge 154（Chromium 154）起该标志不再输出任何 DOM
 * （实测 stdout 恒为 0 字节，`--headless=new/old`、有无 sandbox 都一样），
 * 于是 fullPage 一律失败。哨兵只依赖「截图里能找到那一行像素」，与本机浏览器
 * 的命令行输出行为无关。
 */
const SENTINEL = '<div style="height:1px;width:8px;background:#FF00FF"></div>';

function withSentinel(html, baseUrl) {
	const copy = String(html);
	const base = `<base href="${baseUrl}">`;
	const at = copy.search(/<\/body\s*>/i);
	const body = at === -1 ? `${copy}${SENTINEL}` : `${copy.slice(0, at)}${SENTINEL}${copy.slice(at)}`;
	const headAt = body.search(/<head[^>]*>/i);
	if (headAt === -1) return base + body;
	const end = headAt + body.slice(headAt).indexOf(">") + 1;
	return `${body.slice(0, end)}${base}${body.slice(end)}`;
}

/** 这一行有没有品红哨兵像素（截图 1:1，不做缩放）。 */
function rowHasSentinel(img, y) {
	for (let x = 0; x < img.width; x += 1) {
		const i = (y * img.width + x) * img.channels;
		const d = img.data;
		if (d[i] > 240 && d[i + 1] < 20 && d[i + 2] > 240) return true;
	}
	return false;
}

/**
 * 元素级截图的像素标记：给命中的元素描一圈 2px 品红外框，命中的枚数用顶部一行的
 * 红点数表示（红与品红只差蓝通道，能分开数）。
 *
 * 存在的理由：Firefox 无头模式不输出 DOM，拿不到 `getBoundingClientRect`；但让页面
 * 自己把几何画成像素，就能只靠截图量出盒子——和整页哨兵同一套思路。
 */
function withMarker(html, baseUrl, selector) {
	const copy = String(html);
	const base = `<base href="${baseUrl}">`;
	const selLiteral = JSON.stringify(selector).replace(/</g, "\\u003c");
	const inject =
		// 只量几何的副本：内容 `visibility:hidden`（布局不变），标记 `visibility:visible`。
		// 这样图里除标记外没有别的像素，红点计数与品红包围盒都不会被页面自己的颜色干扰
		//（实测：页面里有一块纯红时，按行数红点会把那块红也算进去）。
		`<style id="dsh-marker-style">html *{visibility:hidden !important}</style>` +
		`<script>(function(){const SEL=${selLiteral};addEventListener("load",()=>{` +
		`const list=document.querySelectorAll(SEL);if(list.length===0)return;` +
		`const r=list[0].getBoundingClientRect();const X=r.left+window.scrollX,Y=r.top+window.scrollY;` +
		`const mk=(left,top,w,h,bg)=>{const d=document.createElement("div");` +
		// visibility 必须带 !important：上面那条 `html *{visibility:hidden !important}`
		// 会盖掉普通的 inline 声明（实测标记全部不可见，命中数恒为 0）。
		`d.style.cssText="position:absolute;z-index:2147483647;pointer-events:none;visibility:visible !important;background:"+bg+";left:"+left+"px;top:"+top+"px;width:"+w+"px;height:"+h+"px";` +
		`document.body.appendChild(d)};` +
		// 0 尺寸（display:none 等）：没法画框，画一个 6×6 的标记块，由读取方报「尺寸为 0×0」。
		// 直接用宽高 0 的框会画不出来，读取方只能看到「没有框」，于是误判成元素在折叠线以下。
		`if(r.width<1||r.height<1){mk(0,0,6,6,"#FF00FF");return}` +
		// 品红描边（框）：四条 2px 的边
		`mk(X,Y,Math.ceil(r.width),2,"#FF00FF");mk(X,Y+Math.ceil(r.height)-2,Math.ceil(r.width),2,"#FF00FF");` +
		`mk(X,Y,2,Math.ceil(r.height),"#FF00FF");mk(X+Math.ceil(r.width)-2,Y,2,Math.ceil(r.height),"#FF00FF");` +
		// 命中数：顶行每隔 2px 一个 1px 红点，最多 200 个
		`const n=Math.min(list.length,200);for(let i=0;i<n;i++)mk(i*2,0,1,1,"#FF0000");` +
		`});})();</script>`;
	const headAt = copy.search(/<head[^>]*>/i);
	const body = headAt === -1 ? base + copy : `${copy.slice(0, headAt + copy.slice(headAt).indexOf(">") + 1)}${base}${copy.slice(headAt + copy.slice(headAt).indexOf(">") + 1)}`;
	// 标记放在 </body> 前：此时 body 一定存在，标记不会因为 body 还没解析出来而丢失
	const at = body.search(/<\/body\s*>/i);
	return at === -1 ? `${body}${inject}` : `${body.slice(0, at)}${inject}${body.slice(at)}`;
}

/**
 * 读标记：顶部红点里「品红描边那一行」的最长连续段 = 命中枚数（每枚 2px 宽、间隔 2px），
 * 品红像素的包围盒 = 元素盒子。
 */
function readMarker(img) {
	// 命中数只在顶部两行数：元素框的上边从 y=0 起也可能压到这一行，所以数的是
	// 「品红（#FF00FF，蓝通道满）不算、只有红（#FF0000，蓝通道近 0）」的像素。
	let matched = 0;
	for (let y = 0; y < 2; y += 1) {
		for (let x = 0; x < img.width; x += 1) {
			const i = (y * img.width + x) * img.channels;
			const d = img.data;
			if (d[i] > 240 && d[i + 1] < 20 && d[i + 2] < 40) matched += 1;
		}
	}
	let x0 = Number.POSITIVE_INFINITY;
	let y0 = Number.POSITIVE_INFINITY;
	let x1 = -1;
	let y1 = -1;
	// 从 y=0 起扫：元素可能就贴在页面顶部，跳过首行会把盒子削掉 1px（实测 120×60 → 120×59）
	for (let y = 0; y < img.height; y += 1) {
		for (let x = 0; x < img.width; x += 1) {
			const i = (y * img.width + x) * img.channels;
			const d = img.data;
			if (d[i] > 240 && d[i + 1] < 20 && d[i + 2] > 200) {
				if (x < x0) x0 = x;
				if (x > x1) x1 = x;
				if (y < y0) y0 = y;
				if (y > y1) y1 = y;
			}
		}
	}
	return { matched, box: x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 } };
}

/**
 * Firefox 的元素盒子：截图 → 读标记。元素在折叠线以下时翻倍重截，最多 5 次。
 * 命中数为 0 时报「没有匹配到元素」，与 Chromium 那条路的错误口径一致。
 */
function measureByMarker({ browser, pageUrl, html, baseUrl, width, selector, timeoutMs }) {
	const dir = mkdtempSync(join(tmpdir(), "dsh-measure-"));
	const profileDir = mkdtempSync(join(tmpdir(), "dsh-ff-"));
	const file = join(dir, "measure.html");
	writeFileSync(file, withMarker(html, baseUrl, selector), "utf8");
	let height = 1600;
	try {
		for (let attempt = 0; attempt < 5; attempt += 1) {
			const shot = join(dir, `m-${height}.png`);
			const args = screenshotArgs(browser, { profile: profileDir, shot, width, height, url: pathToFileURL(file).href });
			spawnSync(browser.path, args, { windowsHide: true, timeout: timeoutMs, encoding: "utf8", cwd: dir });
			const deadline = Date.now() + Math.min(3000, timeoutMs);
			while (!existsSync(shot) && Date.now() < deadline) sleepSync(40);
			if (!existsSync(shot)) break;
			const marker = readMarker(decodePng(readFileSync(shot)));
			if (marker.matched === 0) {
				throw new Error(`没有匹配到元素：${selector}（Firefox 用像素标记判断命中，页面里没有任何元素对得上这个选择器）`);
			}
			// 6×6 的标记块 = 命中但尺寸为 0（注入脚本的约定）
			if (marker.box !== null && marker.box.x === 0 && marker.box.y === 0 && marker.box.width === 6 && marker.box.height === 6) {
				throw new Error(`selector 匹配到的元素尺寸为 0×0（display:none 或 0 尺寸？）：${selector}`);
			}
			if (marker.box === null) {
				// 有命中但框不在图里：元素在折叠线以下，加高重截
				height *= 2;
				if (height > 12_000) break;
				continue;
			}
			const bottom = marker.box.y + marker.box.height;
			// 命中但盒子是 0 尺寸（display:none 的 hidden 元素）：给与 Chromium 口径一致的报错
			if (marker.box.width <= 0 || marker.box.height <= 0) {
				throw new Error(`selector 匹配到的元素尺寸为 ${marker.box.width}×${marker.box.height}（display:none 或 0 尺寸？）：${selector}`);
			}
			// 框贴到图片底部：可能被裁掉了一部分，加高再来一次
			if (bottom >= height - 2 && height < 12_000) {
				height *= 2;
				continue;
			}
			return {
				height: bottom + 1,
				clip: { selector, matched: marker.matched, x: marker.box.x, y: marker.box.y, width: marker.box.width, height: marker.box.height }
			};
		}
		throw new Error(`量元素盒子失败：${selector}（元素在 12000px 以下，或页面撑得过高）`);
	} finally {
		removeQuietly(dir);
		removeQuietly(profileDir);
	}
}

/**
 * 一次截图要传的命令行。两个引擎的参数完全不同：
 *   Chromium：`--headless=new` + `--screenshot=` + `--user-data-dir=` + 像素比
 *   Firefox ：`--headless` + `--profile=` + `--screenshot=`，且没有像素比开关
 */
function screenshotArgs(browser, { profile, shot, width, height, scale = 1, url }) {
	if (browser.engine === "gecko") {
		return ["--headless", "--no-remote", "--profile", profile, `--window-size=${width},${height}`, `--screenshot=${shot}`, url];
	}
	return [
		"--headless=new",
		"--disable-gpu",
		"--hide-scrollbars",
		"--no-first-run",
		"--no-default-browser-check",
		"--disable-extensions",
		// 关掉 LCD 子像素渲染：否则文字边缘会出现橙/蓝彩色条纹，
		// 按像素量对比度时会把它们当成“低对比文字”（实测报出 1.97:1 的假结果）。
		"--disable-lcd-text",
		`--force-device-scale-factor=${scale}`,
		`--window-size=${width},${height}`,
		"--virtual-time-budget=3000",
		`--screenshot=${shot}`,
		`--user-data-dir=${profile}`,
		url
	];
}

/** 引擎版本：只探一次，失败返回空串（版本不该阻断出图）。 */
const VERSION_CACHE = new Map();
function browserVersion(browser) {
	if (VERSION_CACHE.has(browser.path)) return VERSION_CACHE.get(browser.path);
	let version = "";
	try {
		const run = spawnSync(browser.path, ["--version"], { encoding: "utf8", timeout: 15_000, windowsHide: true });
		const hit = /(\d+\.\d+(?:\.\d+)?)/.exec(String(run.stdout ?? ""));
		if (hit !== null) version = hit[1];
	} catch {
		// 有的浏览器 `--version` 会挂住：版本缺省，不影响截图
	}
	VERSION_CACHE.set(browser.path, version);
	return version;
}

/**
 * 清掉陈旧的临时 profile：Windows 上浏览器退出后句柄还会占一会儿，
 * 收尾失败就留下目录（实测一次测试攒了 300+MB）。只动自己命名的目录、
 * 且超过 6 小时没改过的，避免碰到正在跑的另一个渲染。
 */
let lastPrune = 0;
function pruneStaleProfiles() {
	const now = Date.now();
	if (now - lastPrune < 30 * 60_000) return;
	lastPrune = now;
	let names;
	try {
		names = readdirSync(tmpdir());
	} catch {
		return;
	}
	for (const name of names) {
		if (/^dsh-(?:chrome|ff|measure|html|contrast)-/.test(name) === false) continue;
		const dir = join(tmpdir(), name);
		try {
			const info = statSync(dir);
			if (info.isDirectory() && now - info.mtimeMs > 6 * 3600_000) removeQuietly(dir);
		} catch {
			// 并发删除/占用：跳过
		}
	}
}

/**
 * 用哨兵像素量内容高：截图 → 找品红行的 y。
 * 找不到（页面比截图高）就翻倍重截，最多 5 次；到顶仍找不到就按最高一次算。
 */
function measureBySentinel({ browser, pageUrl, html, baseUrl, width, timeoutMs }) {
	const dir = mkdtempSync(join(tmpdir(), "dsh-measure-"));
	const profileDir = mkdtempSync(join(tmpdir(), browser.engine === "gecko" ? "dsh-ff-" : "dsh-chrome-"));
	const file = join(dir, "measure.html");
	writeFileSync(file, withSentinel(html, baseUrl), "utf8");
	let height = 1600;
	try {
		for (let attempt = 0; attempt < 5; attempt += 1) {
			const shot = join(dir, `m-${height}.png`);
			const args = screenshotArgs(browser, { profile: profileDir, shot, width, height, url: pathToFileURL(file).href });
			spawnSync(browser.path, args, { windowsHide: true, timeout: timeoutMs, encoding: "utf8", cwd: dir });
			const deadline = Date.now() + Math.min(3000, timeoutMs);
			while (!existsSync(shot) && Date.now() < deadline) sleepSync(40);
			if (!existsSync(shot)) break;
			const img = decodePng(readFileSync(shot));
			let bottom = -1;
			for (let y = img.height - 1; y >= 0; y -= 1) {
				if (rowHasSentinel(img, y)) {
					bottom = y;
					break;
				}
			}
			if (bottom > 0 && bottom < img.height - 2) return bottom;
			height *= 2;
			if (height > 12_000) break;
		}
		return Math.min(height, 12_000);
	} finally {
		removeQuietly(dir);
		removeQuietly(profileDir);
	}
}

/**
 * 常见安装位置（Windows 优先，macOS/Linux 也列上）。
 *
 * **Firefox 排在前面**是有意的：Gecko 与 Blink 都能出图，但从零开始挑一个
 * 非 Chromium 的引擎更符合这个工具「可替换」的立场；只有 `pageScale != 1`
 * （Firefox 无头截图固定 1x）才必须用 Chromium。`selector` 两个引擎都支持：
 * Chromium 走 DOM，Firefox 走像素标记。
 */
const CANDIDATES = [
	// Windows · Gecko
	{ engine: "gecko", path: "C:/Program Files/Mozilla Firefox/firefox.exe" },
	{ engine: "gecko", path: "C:/Program Files (x86)/Mozilla Firefox/firefox.exe" },
	// Windows · Chromium
	{ engine: "chromium", path: "C:/Program Files/Google/Chrome/Application/chrome.exe" },
	{ engine: "chromium", path: "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe" },
	{ engine: "chromium", path: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" },
	{ engine: "chromium", path: "C:/Program Files/Microsoft/Edge/Application/msedge.exe" },
	// macOS
	{ engine: "gecko", path: "/Applications/Firefox.app/Contents/MacOS/firefox" },
	{ engine: "chromium", path: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" },
	{ engine: "chromium", path: "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" },
	// Linux
	{ engine: "gecko", path: "/usr/bin/firefox" },
	{ engine: "gecko", path: "/usr/lib/firefox/firefox" },
	{ engine: "chromium", path: "/usr/bin/google-chrome" },
	{ engine: "chromium", path: "/usr/bin/chromium" },
	{ engine: "chromium", path: "/usr/bin/chromium-browser" },
	{ engine: "chromium", path: "/usr/bin/microsoft-edge" }
];

/** 按可执行文件名推断引擎；配置里手填的路径也走这里。 */
function engineOf(path) {
	return /firefox/i.test(String(path)) ? "gecko" : "chromium";
}

/**
 * 找一个可用的浏览器。
 * @param {string} [explicit] 配置里明确指定的路径（优先级最高）
 * @param {{scale?: number}} [options] scale≠1 时必须是 Chromium（Firefox 截图固定 1x）
 * @returns {{path: string, source: "config"|"detected", engine: "chromium"|"gecko"}|null}
 */
export function findBrowser(explicit, options = {}) {
	const needsScale = typeof options.scale === "number" && options.scale !== 1;
	if (typeof explicit === "string" && explicit.trim() !== "") {
		const p = resolve(explicit.trim());
		if (!existsSync(p)) return null;
		return { path: p, source: "config", engine: engineOf(p) };
	}
	for (const candidate of CANDIDATES) {
		if (needsScale === true && candidate.engine !== "chromium") continue;
		if (existsSync(candidate.path)) return { path: candidate.path, source: "detected", engine: candidate.engine };
	}
	return null;
}

/** 探测不到时的错误文案：给可执行的下一步，而不是只说“没找到”。 */
export function missingBrowserError() {
	return new Error(
		"没有找到可用于渲染 HTML 的浏览器。\n" +
			"HTML 渲染需要本机已安装 Firefox（Gecko）或 Chromium 系浏览器（Chrome / Edge / Chromium）。\n" +
			"可选做法：1) 安装 Firefox；2) 安装 Chrome 或 Edge；3) 在插件配置里指定 browserPath 指向浏览器可执行文件；" +
			"4) 改用 render action=svg 处理 SVG（完全离线，不依赖浏览器）。"
	);
}

/**
 * 量出页面真实内容高（CSS px）。
 *
 * 为什么不用 `--screenshot` 自己“整页”：Chromium 无头模式的所有截图都只覆盖视口
 * （`--screenshot` 不传 `--window-size` 时用默认窗口），拿不到内容高就必须先算出来。
 * 这里在副本里插一段脚本，让**页面自己**把高度写进 title，用 `--dump-dom`
 * 读回来——全程不依赖 CDP，也不依赖页面配合。
 *
 * 副本里同时插 `<base href>`：副本在临时目录，不补 base 的话相对路径的 CSS/图片全部
 * 404，量到的是裸文本高度（会偏小得离谱）。
 *
 * **不能只看 scrollHeight**：无头窗口开 800 高时可视区约 705，`scrollHeight` 会被
 * 视口撑到 705，于是一个内容只有 400px 的短页面也会被裁成 705（底部一段白、回报高度
 * 虚高，实测 Flow-Pilot 的「卡在 705」就是这么来的）。所以同时量三个数：
 *   - H = scrollHeight（内容比视口高时它才是真值）
 *   - C = body 子节点的最大底边（页面被 min-height:100vh 撑满时它才是真值）
 *   - V = innerHeight（可视区；H≈V 说明页面高度可能只是被视口撑出来的）
 */
function measureHeight({ browser, pageUrl, html, baseUrl, width, selector, timeoutMs }) {
	// Firefox 不输出 DOM：整页高度走哨兵像素，元素盒子走像素标记
	if (browser.engine === "gecko") {
		if (selector !== null) return measureByMarker({ browser, pageUrl, html, baseUrl, width, selector, timeoutMs });
		return { height: measureBySentinel({ browser, pageUrl, html, baseUrl, width, timeoutMs }), clip: null };
	}
	const dir = mkdtempSync(join(tmpdir(), "dsh-measure-"));
	const profileDir = mkdtempSync(join(tmpdir(), "dsh-chrome-"));
	const file = join(dir, "measure.html");
	// 选择器要进 JS 字符串：JSON.stringify 处理引号与反斜杠，再把 `<` 转义掉，
	// 否则选择器里出现 `</script>` 会把注入脚本截断。
	const selLiteral = selector === null ? "null" : JSON.stringify(selector).replace(/</g, "\\u003c");
	const inject =
		`<base href="${baseUrl}"><script>addEventListener("load",()=>{` +
		`let bottom=0;const bump=(r)=>{if(r&&r.height>0)bottom=Math.max(bottom,r.bottom+window.scrollY)};` +
		`const b=document.body,d=document.documentElement;` +
		`if(b){for(const el of b.children)bump(el.getBoundingClientRect());` +
		`for(const n of b.childNodes){if(n.nodeType!==3||n.textContent.trim()==="")continue;` +
		`const rg=document.createRange();rg.selectNodeContents(n);for(const r of rg.getClientRects())bump(r)}` +
		`const cs=getComputedStyle(b);bottom+=(parseFloat(cs.paddingBottom)||0)}` +
		`const SEL=${selLiteral};let box="" ;if(SEL!==null){const list=document.querySelectorAll(SEL);` +
		`if(list.length>0){const r=list[0].getBoundingClientRect();` +
		// 起点向下取整、尺寸向上取整：盒子带小数（344×351.5）时取整方向反了会把最后一行边框切掉。
		// 实测（定价页卡片）下标 Math.round 得到 351，实际盒子 352，模型只好自己再裁一次。
		`box=":E:"+list.length+":"+Math.floor(r.left+window.scrollX)+":"+Math.floor(r.top+window.scrollY)+":"+Math.ceil(r.width)+":"+Math.ceil(r.height)}else{box=":E:0"}}` +
		`document.title="H:"+Math.max(d.scrollHeight,Math.round(d.getBoundingClientRect().height))` +
		`+":C:"+Math.max(Math.ceil(bottom),0)+":V:"+Math.round(window.innerHeight)+box});</script>`;
	// 插在 <head> 后面（base 必须先于其它相对 URL 出现）；没有 head 就塞到 <html> 后
	let copy = String(html);
	const headAt = copy.search(/<head[^>]*>/i);
	if (headAt === -1) copy = inject + copy;
	else {
		const end = headAt + copy.slice(headAt).indexOf(">") + 1;
		copy = copy.slice(0, end) + inject + copy.slice(end);
	}
	writeFileSync(file, copy, "utf8");

	try {
		const run = spawnSync(
			browser.path,
			[
				"--headless=new",
				"--disable-gpu",
				"--hide-scrollbars",
				"--no-first-run",
				"--no-default-browser-check",
				"--disable-extensions",
				"--disable-lcd-text",
				`--window-size=${width},800`,
				"--virtual-time-budget=3000",
				"--dump-dom",
				`--user-data-dir=${profileDir}`,
				pathToFileURL(file).href
			],
			{ windowsHide: true, timeout: timeoutMs, encoding: "utf8" }
		);
		// 只从 <title> 里取值：整份 DOM 里还有我们注入的脚本源码，
		// 里面写着 `box=":E:0"` 这样的字面量，直接在 stdout 上正则会先命中脚本自己（实测踩过）。
		const title = /<title>([\s\S]*?)<\/title>/i.exec(String(run.stdout ?? ""));
		const measuredText = title === null ? "" : title[1];
		const hit = /H:(\d+):C:(\d+):V:(\d+)/.exec(measuredText);
		// 浏览器不再输出 --dump-dom（实测 Edge 154）：两条路都有像素兜底，不去猜。
		if (hit === null) {
			if (selector !== null) return measureByMarker({ browser, pageUrl, html, baseUrl, width, selector, timeoutMs });
			return { height: measureBySentinel({ browser, pageUrl, html, baseUrl, width, timeoutMs }), clip: null };
		}
		const scroll = Number.parseInt(hit[1], 10);
		const content = Number.parseInt(hit[2], 10);
		const viewport = Number.parseInt(hit[3], 10);
		// H≈V：页面高度可能只是被视口撑出来的（body/html 设了 100vh 或 min-height:100vh），
		// 此时内容高更可信；内容真的占满视口（C≈H）时不改，避免把 100vh 首屏裁短。
		const stretched = Math.abs(scroll - viewport) <= 1;
		const chosen = stretched && content > 0 && content < scroll ? content : scroll;
		// 卡上限：防止某层 height:100vh 把“整页”拉成几万像素而截不出来
		const heightPx = Math.min(30_000, Math.max(1, chosen));
		if (selector === null) return { height: heightPx, clip: null };
		// E 段的匹配：`:E:<命中数>:<x>:<y>:<w>:<h>`；命中 0 时只有 `:E:0`
		const boxHit = /:E:(\d+)(?::(-?\d+):(-?\d+):(-?\d+):(-?\d+))?/.exec(measuredText);
		if (boxHit === null) {
			throw new Error(
				`量元素盒子失败：页面没有回报 E 标记（selector=${selector}，页面可能报了 JS 错）。\n` +
					`手动跑一次看页面自身报错：\n  "${browser.path}" --headless=new --dump-dom "${pageUrl}"`
			);
		}
		const matched = Number.parseInt(boxHit[1], 10);
		if (matched === 0) {
			throw new Error(
				`selector 没有匹配到元素：${selector}\n` +
					"  确认 class/id/标签名与页面一致（只认 CSS 选择器语法，不认 XPath）；" +
					"要整页就别传 selector。"
			);
		}
		const clip = {
			selector,
			matched,
			x: Math.max(0, Number.parseInt(boxHit[2], 10)),
			y: Math.max(0, Number.parseInt(boxHit[3], 10)),
			width: Number.parseInt(boxHit[4], 10),
			height: Number.parseInt(boxHit[5], 10)
		};
		if (clip.width < 1 || clip.height < 1) {
			throw new Error(`selector 匹配到的元素尺寸为 ${clip.width}×${clip.height}（display:none 或 0 尺寸？）：${selector}`);
		}
		return { height: heightPx, clip };
	} finally {
		for (const d of [dir, profileDir]) removeQuietly(d);
	}
}

/** 同步睡一会儿：整条渲染链路是同步的，这里不能用 await 等落盘。 */
function sleepSync(ms) {
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** 读 PNG 的 IHDR 取真实像素尺寸；解析失败返回 0（不因回报失败而连渲染一起报错）。 */
function pngSize(file) {
	try {
		const buf = readFileSync(file);
		const sig = buf.subarray(0, 8).toString("hex");
		if (sig !== "89504e470d0a1a0a") return { width: 0, height: 0 };
		return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
	} catch {
		return { width: 0, height: 0 };
	}
}

/**
 * 把 HTML 渲染成 PNG。
 * @param {object} opts
 * @param {string} opts.html  HTML 文件路径，或内联 HTML 标记
 * @param {string} opts.out   输出 .png 绝对路径
 * @param {number} [opts.width]  视口宽（默认 1280）
 * @param {number} [opts.height] 视口高（默认 800）；传 "full" 语义用整页截图
 * @param {number} [opts.scale]  设备像素比（默认 1；2 = 两倍图）
 * @param {boolean} [opts.fullPage] 整页截图（两趟：先量出内容高，再按该高截图）
 * @param {string} [opts.selector] 只截这个 CSS 选择器命中的元素（取第一个，按盒子裁剪）
 * @param {string} [opts.browserPath] 浏览器可执行文件
 * @param {number} [opts.timeoutMs] 超时（默认 45s）
 */
export function renderHtml(opts) {
	// 元素模式：给了 selector 就只截那个盒子（fullPage 对它没有意义，盒子本身定义尺寸）
	const selector = typeof opts.selector === "string" && opts.selector.trim() !== "" ? opts.selector.trim() : null;
	const width = Number.isFinite(opts.width) ? Math.max(1, Math.round(opts.width)) : 1280;
	const height = Number.isFinite(opts.height) ? Math.max(1, Math.round(opts.height)) : 800;
	const scale = Number.isFinite(opts.scale) ? Math.min(4, Math.max(0.5, opts.scale)) : 1;
	const timeoutMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : 45_000;

	// 引擎选择：默认优先 Firefox（Gecko）；selector 需要 DOM、pageScale≠1 需要真 2x，
	// 这两件事只有 Chromium 系能做，选择器/缩放下自动换到 Chromium。
	const browser = findBrowser(opts.browserPath, { scale });
	if (browser === null) throw missingBrowserError();
	if (browser.engine === "gecko" && scale !== 1) {
		throw new Error(`Firefox 无头截图固定 1x，pageScale=${scale} 需要 Chromium 系浏览器；去掉 pageScale 或指定 browserPath`);
	}

	// 内联 HTML 先落到临时文件（浏览器只接受 URL/路径）
	let pageUrl;
	let tempDir = null;
	const raw = String(opts.html ?? "");
	const looksLikePath = /[\\/]|\.html?$/i.test(raw) && !/[<>]/.test(raw);
	const pagePath = looksLikePath ? resolve(raw) : null;
	if (pagePath !== null) {
		// 看着像路径就必须是存在的文件：以前 `existsSync` 为假时落进下面的内联分支，
		// 于是把 `D:\…\does-not-exist.html` 这行字渲染成一张图、还报成功——模型会拿着
		// 那张“写着路径的图”继续做下去。文件名不像标记，猜不出用户本意，直接报错。
		if (!existsSync(pagePath)) {
			throw new Error(
				`HTML 文件不存在：${raw}\n` +
					`  解析为 ${pagePath}\n` +
					"  要渲染本地页面请给存在的 .html 路径；要渲染内联标记请直接传带标签的 HTML。"
			);
		}
		pageUrl = pathToFileURL(pagePath).href;
	} else {
		tempDir = mkdtempSync(join(tmpdir(), "dsh-html-"));
		const file = join(tempDir, "page.html");
		writeFileSync(file, raw, "utf8");
		pageUrl = pathToFileURL(file).href;
	}

	// 输出路径必须**绝对化**：浏览器以临时目录为 cwd 启动，相对路径会落到别处
	// （实测报“Failed to write file ... 系统找不到指定的路径”）。
	if (typeof opts.out !== "string" || opts.out.trim() === "") {
		throw new Error("HTML 渲染需要明确的输出路径（out），不会替你选默认文件名。");
	}
	const outAbs = resolve(opts.out);
	pruneStaleProfiles();
	const profileDir = mkdtempSync(join(tmpdir(), browser.engine === "gecko" ? "dsh-ff-" : "dsh-chrome-"));

	// 整页截图必须**两趟**。
	//
	// 曾经直接写成 `--screenshot`（不带 --window-size）就当成整页——实际上浏览器会按
	// 自己的默认窗口（实测 750×485）截，既不是整页也不是调用方传的宽高，
	// 但返回值里又把 width/height 原样回填，于是“报 1100×1500、实际 750×485”，
	// 看上去成功、图却是残的（靠人眼看图才发现）。
	//
	// 正确做法：先用 `--dump-dom` 让页面自己把 scrollHeight 写进 title，读出真实内容高，
	// 再用 `--window-size=W,内容高` 截第二趟。测高副本里插 `<base>`，保证相对路径的
	// CSS/图片仍按原目录解析（否则测高页面是裸文本，高度全错）。
	let shotHeight = height;
	let measured = false;
	let clip = null;
	if (opts.fullPage === true || selector !== null) {
		const probe = measureHeight({
			browser, pageUrl, width, timeoutMs, selector,
			html: pagePath === null ? raw : readFileSync(pagePath, "utf8"),
			baseUrl: new URL(".", pageUrl).href
		});
		shotHeight = probe.height;
		measured = opts.fullPage === true;
		clip = probe.clip;
	}
	// 元素盒子可能比内容高（绝对定位/溢出）：截图高度必须容得下它，否则裁剪会越界
	if (clip !== null) shotHeight = Math.min(30_000, Math.max(shotHeight, clip.y + clip.height));

	const shotPath = clip === null ? outAbs : join(profileDir, "full.png");
	const argsFor = (profile) => screenshotArgs(browser, { profile, shot: shotPath, width, height: shotHeight, scale, url: pageUrl });

	// 记录旧图的修改时间：浏览器退出 ≠ 图已落盘，但“文件存在”也不等于“这次写成功”
	// （同一路径常被重截，旧图还在）。只有 mtime 变了才算这次产出。
	// 元素模式截到临时 full.png，所以这里盯的是实际落盘路径，不是最终 out。
	const watchPath = shotPath;
	const finalPath = clip === null ? null : outAbs;
	const beforeMtime = existsSync(watchPath) ? statSync(watchPath).mtimeMs : null;
	const beforeFinal = finalPath === null || !existsSync(finalPath) ? null : statSync(finalPath).mtimeMs;
	let produced = false;
	let run = null;
	const waitMs = Math.min(3000, timeoutMs);
	try {
		// 两轮：Edge 154 连续启动两个 headless 实例时偶发“退出码 0 但没有图”
		// （实测 width 数组连拍 640→360 必现第二张失败）。换个 profile 再开一次即可。
		for (let attempt = 0; attempt < 2 && produced === false; attempt += 1) {
			const profile = attempt === 0 ? profileDir : join(tempDir ?? profileDir, `profile-${attempt + 1}`);
			run = spawnSync(browser.path, argsFor(profile), {
				windowsHide: true,
				timeout: timeoutMs,
				encoding: "utf8",
				cwd: tempDir ?? undefined
			});
			// Chromium 系即使成功也常往 stderr 写噪音（如 QQBrowser 导入器），不能用 stderr 判成败
			// 落盘比进程退出晚几毫秒（实测 Flow-Pilot 有两次因此误报“未产出文件”），轮询等一会儿
			const deadline = Date.now() + waitMs;
			for (;;) {
				if (existsSync(watchPath)) {
					const now = statSync(watchPath);
					if (beforeMtime === null ? now.size > 0 : now.mtimeMs !== beforeMtime) {
						produced = true;
						break;
					}
				}
				if (Date.now() >= deadline) break;
				sleepSync(40);
			}
			if (produced === false) sleepSync(200);
		}
		if (!produced) {
			const stderr = String(run?.stderr ?? "").trim().split("\n").slice(-4).join("\n");
			throw new Error(
				`HTML 渲染未产出文件（浏览器退出码 ${run?.status ?? "null"}，已等待 ${waitMs} ms）。\n` +
					`可能的下一步：1) 确认路径可写；2) 加大 timeoutMs；3) 手动跑一次：\n` +
					`  "${browser.path}" ${argsFor(profileDir).join(" ")}\n` +
					(stderr === "" ? "" : `浏览器输出：\n${stderr}`)
			);
		}
		// 元素模式：整页已落盘，按 CSS px × 设备像素比裁出元素盒子（1:1，不缩放）
		if (clip !== null) {
			// 盒子贴到页面右/下边缘时，ceil 出来的尺寸可能比截图多 1px（盒子带小数）：
			// 夹回图内，而不是报「裁剪区域超出截图范围」——那种报错帮不上模型。
			const shot = pngSize(shotPath);
			const boxW = Math.max(1, Math.round(clip.width * scale));
			const boxH = Math.max(1, Math.round(clip.height * scale));
			const width = Math.min(boxW, shot.width === 0 ? boxW : shot.width);
			const height = Math.min(boxH, shot.height === 0 ? boxH : shot.height);
			cropPngFile({
				src: shotPath,
				out: outAbs,
				x: Math.min(Math.round(clip.x * scale), shot.width === 0 ? 0 : Math.max(0, shot.width - width)),
				y: Math.min(Math.round(clip.y * scale), shot.height === 0 ? 0 : Math.max(0, shot.height - height)),
				width,
				height
			});
			// 同一路径重截：只有 mtime 变了才算这次产出（与上面的判据一致）
			if (!existsSync(outAbs) || statSync(outAbs).mtimeMs === beforeFinal) {
				throw new Error(`裁剪结果没有落盘：${outAbs}（写入失败或磁盘只读？）`);
			}
		}
		// 回报**实测**尺寸而不是请求尺寸：读 PNG 的 IHDR，报假数字比报错更坏
		const actual = pngSize(outAbs);
		return {
			path: outAbs,
			bytes: statSync(outAbs).size,
			width: actual.width === 0 ? width : Math.round(actual.width / scale),
			height: actual.height === 0 ? shotHeight : Math.round(actual.height / scale),
			pixelWidth: actual.width,
			pixelHeight: actual.height,
			scale,
			fullPage: opts.fullPage === true,
			measured,
			...(clip === null ? {} : { clip, clipped: true }),
			browser: browser.path,
			browserSource: browser.source,
			engine: browser.engine,
			// 只对 Gecko 探版本：Windows 上 `msedge --version` 不打印版本，还可能把
			// 用户日常的 Edge 以默认 profile 拉起来（实测 2026-12-07 00:23 的一次后台启动）。
			engineVersion: browser.engine === "gecko" ? browserVersion(browser) : ""
		};
	} finally {
		for (const dir of [tempDir, profileDir]) {
			if (dir !== null) removeQuietly(dir);
		}
	}
}
