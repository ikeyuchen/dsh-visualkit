/**
 * render.js — render 工具 action=svg 的实现：SVG→PNG，只用 resvg，不调外部进程。
 *
 * resvg 不走 dependencies：直接 import vendor/resvg 的 JS 层，不经过 node_modules
 * 解析，也不依赖系统软件（原因见 docs/ARCHITECTURE.md）。
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname } from "node:path";
import { createRequire } from "node:module";

// resvg 是 **vendored** 的（vendor/resvg/），不是 npm 依赖。
//
// 为何不走 dependencies（2026-11-07 实测）：官方 install_bundle 会跑 pnpm，
// 它会把这类型 link 包声明的 dependencies 接管——实测直接把插件目录里的
// `@resvg/resvg-js` 主包删了，只剩平台二进制，导致 `Cannot find package`。
// vendored 后插件自带全部东西，装包/重组合都不会再动它。
//
// 用 createRequire 而非 ESM named import：vendor 里是 CJS，且 js-binding 的
// 导出是动态赋值（`module.exports.Resvg = Resvg`），cjs-module-lexer 不保证能识别。
//
// **必须延迟加载**：vendored 只带 win32-x64 绑定，在 linux / macOS 上 require 会直接抛
// "Failed to load native binding"。顶层 require 会让整个插件在这些平台「一 import 就崩」，
// 连累 CI 的 ubuntu 作业与渲染之外的纯 JS 能力（图标 / 体检 / 风格）。所以第一次
// 真正渲染时才加载，并把平台信息写进错误消息。
const require = createRequire(import.meta.url);
let ResvgClass = null;
function resvgClass() {
	if (ResvgClass === null) {
		try {
			ResvgClass = require("../vendor/resvg/index.js").Resvg;
		} catch (error) {
			throw new Error(
				`SVG 渲染需要 vendored resvg 的 win32-x64 原生绑定（当前 ${process.platform}/${process.arch}）：${error?.message ?? error}`
			);
		}
	}
	return ResvgClass;
}

/** 自动判断输入是 SVG 标记、SVG 文件还是位图文件（位图只用于给出明确报错）。 */
async function loadInput(input, label) {
	const raw = String(input ?? "").trim();
	if (raw === "") throw new Error(`${label} is empty`);
	if (raw.includes("<")) return { kind: "markup", svg: raw };
	if (!existsSync(raw)) throw new Error(`${label} not found: ${raw}`);
	const ext = extname(raw).toLowerCase();
	if (ext === ".svg") return { kind: "svgFile", path: raw, svg: await readFile(raw, "utf8") };
	if (ext === ".png" || ext === ".jpg" || ext === ".jpeg" || ext === ".webp") {
		return { kind: "raster", path: raw };
	}
	throw new Error(`${label}: unsupported file type "${ext}"（支持 .svg / .png / .jpg / .webp）`);
}

const RESVG_OPTS = {
	// 系统字体：中文界面大量用雅黑，显式列出比依赖 fallback 稳
	font: { loadSystemFonts: true, defaultFontFamily: "Microsoft YaHei" },
	background: "rgba(0,0,0,0)"
};

/** 宽度上限：防模型传 100000 直接撑爆内存（实测 100000×30000 的 PNG 已 13MB）。 */
const MAX_WIDTH = 20000;

/** 校验 width：undefined = 用固有尺寸；否则必须是有界正整数。 */
function normalizeWidth(width) {
	if (width === undefined || width === null) return undefined;
	const n = typeof width === "number" ? width : Number.NaN;
	if (!Number.isFinite(n) || n <= 0 || n > MAX_WIDTH) {
		throw new Error(`width 必须是 1–${MAX_WIDTH} 的数字（收到 ${JSON.stringify(width)}）；不传则用 SVG 固有尺寸`);
	}
	return Math.round(n);
}

/** 输出必须是 .png：PNG 字节写到 .jpg 会让下游误判格式。 */
function assertPngPath(file, label) {
	if (typeof file !== "string" || file.trim() === "") throw new Error(`${label} is required`);
	if (!file.toLowerCase().endsWith(".png")) throw new Error(`${label} 必须以 .png 结尾（收到 "${file}"）：本工具只输出 PNG`);
}

/**
 * 裁一块矩形出来（从已渲染的 PNG 里取 `<selector>` 的盒子）。
 *
 * 为什么不在浏览器侧裁：`--screenshot` 只能整视口，`--window-size` 又会改变布局宽度，
 * 于是「元素截图」在 Chromium CLI 上做不到保真。这里保持**原视口宽不变**截整页，
 * 再用 vendored resvg 把 `<image>` 嵌进 SVG 的 viewBox 取子区域——1:1 映射，不缩放，
 * 实测左半红/右半白的 200×100 裁出 100×100，像素与原因一致。
 *
 * @param {{src:string,out:string,x:number,y:number,width:number,height:number}} opts
 * @returns {{width:number,height:number,bytes:number}}
 */
export function cropPngFile({ src, out, x, y, width, height }) {
	const whole = readFileSync(src);
	const size = { width: whole.readUInt32BE(16), height: whole.readUInt32BE(20) };
	// 越界不静默：裁到图外说明量出来的盒子与截图不一致，报错比给一张空白图好
	if (x < 0 || y < 0 || width < 1 || height < 1 || x + width > size.width || y + height > size.height) {
		throw new Error(
			`裁剪区域超出截图范围：要裁 ${width}×${height} @(${x},${y})，截图只有 ${size.width}×${size.height}`
		);
	}
	const svg =
		`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="${x} ${y} ${width} ${height}">` +
		`<image x="0" y="0" width="${size.width}" height="${size.height}" xlink:href="data:image/png;base64,${whole.toString("base64")}"/></svg>`;
	const { buf } = renderToPng(svg);
	mkdirSync(dirname(out), { recursive: true });
	writeFileSync(out, buf);
	return { width, height, bytes: buf.length };
}

/** 渲染一个 SVG 输入到 PNG buffer。width 给定时按宽度等比缩放。 */
function renderToPng(svg, width) {
	const opts = { ...RESVG_OPTS };
	const fit = normalizeWidth(width);
	if (fit !== undefined) opts.fitTo = { mode: "width", value: fit };
	const image = new (resvgClass())(svg, opts).render();
	return { buf: image.asPng(), width: image.width, height: image.height };
}

async function ensureDir(file) {
	await mkdir(dirname(file), { recursive: true });
}

/**
 * action=svg：SVG（标记或文件）→ PNG，可选多尺寸与 .ico。
 * @returns {{path:string,width:number,height:number,bytes:number}}
 */
async function renderSvg({ svg, png, width, sizes, ico }) {
	assertPngPath(png, "png output path");
	const input = await loadInput(svg, "svg");
	if (input.kind === "raster") throw new Error("render 只接受 SVG 输入（标记或 .svg 文件）；位图不是它的输入");
	const { buf, width: w, height: h } = renderToPng(input.svg, width);
	await ensureDir(png);
	await writeFile(png, buf);
	const derived = await writeDerived(input.svg, png, sizes, ico);
	return { path: png, width: w, height: h, bytes: buf.length, ...derived };
}

/** ICO 内嵌帧的尺寸集（Windows 图标标准 6 档）。 */
const ICO_SIZES = [16, 32, 48, 64, 128, 256];

/** sizes 校验：数组、每项整数 8–4096、去重、最多 12 个。 */
function normalizeSizes(sizes) {
	if (sizes === undefined || sizes === null) return [];
	if (!Array.isArray(sizes)) throw new Error(`sizes 必须是数字数组（收到 ${JSON.stringify(sizes)}）`);
	const out = [];
	for (const raw of sizes) {
		if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 8 || raw > 4096) {
			throw new Error(`sizes 里的尺寸必须是 8–4096 的数字（收到 ${JSON.stringify(raw)}）`);
		}
		const n = Math.round(raw);
		if (!out.includes(n)) out.push(n);
	}
	if (out.length > 12) throw new Error(`sizes 最多 12 个尺寸（收到 ${out.length} 个）`);
	return out;
}

/** 多尺寸输出命名：app-1024.png 的变体是 app-1024-512.png？不——档位名即尺寸：app-512.png。 */
function withSizeSuffix(file, size) {
	const ext = extname(file);
	const stem = ext === "" ? file : file.slice(0, file.length - ext.length);
	return `${stem}-${size}${ext === "" ? ".png" : ext}`;
}

function icoPathOf(png) {
	const ext = extname(png);
	return `${ext === "" ? png : png.slice(0, png.length - ext.length)}.ico`;
}

/**
 * PNG 帧 → ICO 容器（不引入图像库）：ICONDIR + ICONDIRENTRY[] + PNG 数据。
 * Vista 以后的 .ico 允许直接嵌 PNG（Windows 10/11 原生支持），不需要 BMP 格式。
 */
function pngIco(frames) {
	const count = frames.length;
	const header = Buffer.alloc(6);
	header.writeUInt16LE(0, 0); // reserved
	header.writeUInt16LE(1, 2); // type = icon
	header.writeUInt16LE(count, 4);
	const entries = Buffer.alloc(16 * count);
	let offset = 6 + 16 * count;
	frames.forEach((frame, i) => {
		const e = i * 16;
		entries.writeUInt8(frame.width >= 256 ? 0 : frame.width, e);
		entries.writeUInt8(frame.height >= 256 ? 0 : frame.height, e + 1);
		entries.writeUInt8(0, e + 2); // colorCount
		entries.writeUInt8(0, e + 3); // reserved
		entries.writeUInt16LE(1, e + 4); // planes
		entries.writeUInt16LE(32, e + 6); // bitCount
		entries.writeUInt32LE(frame.buf.length, e + 8);
		entries.writeUInt32LE(offset, e + 12);
		offset += frame.buf.length;
	});
	return Buffer.concat([header, entries, ...frames.map((f) => f.buf)]);
}

/** 写多尺寸变体 + 可选 .ico，返回附加字段（无变体时返回空对象）。 */
async function writeDerived(svg, png, sizes, ico) {
	const extras = {};
	const list = normalizeSizes(sizes);
	if (list.length > 0) {
		const variants = [];
		for (const size of list) {
			const { buf, width, height } = renderToPng(svg, size);
			const file = withSizeSuffix(png, size);
			await ensureDir(file);
			await writeFile(file, buf);
			variants.push({ path: file, width, height, bytes: buf.length });
		}
		extras.variants = variants;
	}
	if (ico === true) {
		const frames = ICO_SIZES.map((size) => {
			const { buf, width, height } = renderToPng(svg, size);
			return { buf, width, height };
		});
		const file = icoPathOf(png);
		await ensureDir(file);
		await writeFile(file, pngIco(frames));
		extras.ico = file;
	}
	return extras;
}

export { renderSvg };
