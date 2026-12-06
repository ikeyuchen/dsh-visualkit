/**
 * layouts/rust.js — Rust 界面源码（gpui-kit / Native Shell）的「源码事实」检查。
 *
 * 为什么单开一条 lane：UI 转到 Rust 之后，`review action=source` 扫不到任何
 * HTML/CSS，于是给出「0 文件 / clean」——对一份真实的 Rust 界面代码来说，
 * 这等于说「看过了，没问题」。这条 lane 只报**能从源码里可靠读出来的事实**
 * （颜色字面量、字号档位、间距是否落网格、字形当图标、界面文案），
 * 不假装能量布局结果、实际对比度或断点效果——那些只有截图能看。
 *
 * 判据来源（两边官方文档都写死了，不是我们发明的口味）：
 *   - 颜色按语义 token 取，raw hex / rgb() / hsla() 只属于主题定义；
 *   - 间距落 4 点档位（2/4/8/12/16/24/32），字号 12/14/16/18/20 一类档位；
 *   - 图标是 SVG，不是文字字符或 emoji（TUI 目标除外）。
 * gpui-kit: https://gpui-kit.com/zh-CN/docs/design-guides.md
 * NSH:      https://nsh.dev/zh-CN/docs/design-guides.md
 *
 * 精度优先：只认框架特征明确的文件（imports / impl Render / 组件宏），
 * 只扫样式调用与字符串字面量的实参位置，注释与 #[cfg(test)] 一律剥掉。
 * 认不出框架就返回 null，让上层如实报「未审查」，而不是硬套规则。
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";

import { AI_COPY_PATTERNS } from "../detect.js";
import { isSkippableDir } from "../skip.js";
import { finalize, finding } from "./common.js";

/** 与 source.js 一致的「界面文件」后缀：目录里只要有一个，就交给 HTML/CSS lane。 */
const UI_EXTS = [".html", ".htm", ".css", ".vue", ".svelte", ".jsx", ".tsx", ".astro", ".js", ".mjs", ".ts"];

/**
 * Rust 专有的额外跳过目录：构建产物与基准。
 * 其余（node_modules / vendor / test / scripts / venv …）与 HTML/CSS lane 共用 skip.js 的判据，
 * 免得两条 lane 各写一份、修了一边漏另一边。
 */
const EXTRA_SKIP_DIRS = new Set(["target", "benches"]);

/** 目录是否不扫：共用判据 + Rust 专有项。 */
const skipDir = (name) => EXTRA_SKIP_DIRS.has(name) || isSkippableDir(name);

const MAX_FILES = 1500;
const MAX_BYTES = 512 * 1024;

/**
 * 主题/令牌文件：raw 颜色在这里是**正确**的，不在调用点才是问题。
 * 也认 typography / spacing / dimension 这类拆开命名的令牌文件（字号与间距常单独放）。
 */
const THEME_FILE_RE = /(theme|tokens?|palette|colors?|design[-_]?system|typography|spacing|dimension|type[-_]?scale)/i;

/** 主题里「像字号 / 像间距」的命名：只从这些名字里收档位，避免把任意数字当 token。 */
const THEME_FONT_NAME = /(?:FONT|TEXT|TYPE|BODY|LABEL|CAPTION|TITLE|HEADING|DISPLAY|MONO|BADGE|METRIC|NUMBER|KPI)/;
const THEME_SPACE_NAME = /(?:SPACE|GAP|PAD|MARGIN|INSET|SECTION|ROW_?H)/;

/**
 * 从主题文件里收「项目自己声明的档位」。
 * 认三种写法：`const TEXT_BODY: f32 = 14.0`、`fn body() -> Pixels { px(14.0) }`、
 * `font_size = px(14.0)`。只收名字像字号/间距的，不做通用数值提取。
 */
function collectThemeTokens(masked, fonts, spaces) {
	for (const match of masked.matchAll(/const\s+([A-Z0-9_]+)\s*:\s*[^=]+=\s*(?:[A-Za-z_][\w:]*\(\s*)?([\d.]+)/g)) {
		const value = Number(match[2]);
		if (Number.isFinite(value) === false) continue;
		if (THEME_FONT_NAME.test(match[1])) fonts.add(value);
		if (THEME_SPACE_NAME.test(match[1])) spaces.add(value);
	}
	for (const match of masked.matchAll(/fn\s+(\w+)\s*\([^)]*\)\s*->\s*[^{]+\{([\s\S]{0,400}?)\n\s*\}/g)) {
		if (THEME_FONT_NAME.test(match[1].toUpperCase()) === false) continue;
		for (const one of match[2].matchAll(/px\(\s*([\d.]+)\s*\)/g)) fonts.add(Number(one[1]));
	}
	for (const match of masked.matchAll(/font_size\s*=\s*px\(\s*([\d.]+)\s*\)/g)) fonts.add(Number(match[1]));
}

/** 字号档位（两边文档同一套；超过就是自己发明的档）。 */
const TYPE_SCALE = new Set([11, 12, 13, 14, 16, 18, 20, 24, 28, 30, 32, 34, 36, 40]);
const SPACE_SCALE = new Set([0, 2, 4, 6, 8, 10, 12, 16, 20, 24, 32, 40, 48, 64]);

/**
 * 间距方法名：只有这一组在表达「间距」，取 px() 实参判断 4 点网格。
 * 宽高与定位曾经混在同一张表里，于是 `.w(px(22.0))`（图标尺寸）被报成「间距不在 4 点档位」——
 * 尺寸本来就不受 4 点网格约束（22/96/1240 都是正常取值），见 SIZE_METHOD。
 */
const SPACING_METHOD = /\.\s*(p|px|py|pt|pb|pl|pr|ps|pe|m|mx|my|mt|mb|ml|mr|gap|gap_x|gap_y)\s*\(\s*px\(\s*([\d.]+)\s*\)\s*\)/g;

/** 尺寸/定位方法：只统计，不判网格。 */
const SIZE_METHOD = /\.\s*(w|h|size|min_w|min_h|max_w|max_h|top|bottom|left|right)\s*\(\s*px\(\s*([\d.]+)\s*\)\s*\)/g;

/**
 * 步长方法：gpui-kit / gpui-component 的 `.p_6()` `.gap_2()` 一类，`N` 是 **N×4px** 档位，
 * `.p_0p5()` / `.p_1p5()` 是半档（+2px）。这是 gpui-kit 项目最主要的写法——实测 RepoDeck
 * 有 208 处步长、只有 1 处裸 px；以前一条都读不到，于是「间距合规」对它等于没审。
 */
const SPACING_STEP = /\.\s*(p|px|py|pt|pb|pl|pr|ps|pe|m|mx|my|mt|mb|ml|mr|gap|gap_x|gap_y)_([0-9]+)(?:p([05]))?\s*\(\s*\)/g;

const FONT_METHOD = /\.?\b(?:text_size|font_size)\s*\(\s*px\(\s*([\d.]+)\s*\)\s*\)/g;
const RAW_COLOR = /\b(?:rgba?|hsla?)\s*\(\s*0x[0-9a-fA-F]{6,8}\s*(?:,\s*[\d.]+\s*)?\)|\b(?:rgba?|hsla?)\s*\(\s*(?:[\d.]+(?:\s*,\s*[\d.]+){2,3})\s*\)|"#[0-9a-fA-F]{3,8}"/g;

/**
 * 文案载体：`text("…")` / `.child("…")` 之外，gpui-kit 项目大量用 `Label::new("…")`。
 * 实测 RepoDeck 49 条、Flow-Pilot 154 条（其中 3 处 ✓/▾ 字形当图标）、Colibri 15 条在旧判据外，
 * 于是「没有命中 AI 套路」其实是「没读到主载体」。
 */
const COPY_CARRIER = /\b(?:text|label|title)\(\s*"((?:[^"\\\n]|\\.)*)"\s*\)|\.child\(\s*"((?:[^"\\\n]|\\.)*)"\s*\)|\b(?:Label|Text|RichText)::(?:new|from)\(\s*"((?:[^"\\\n]|\\.)*)"\s*\)/g;

/** 字形/emoji 字符：只当图标位看待，不当正文。 */
const GLYPH_ONLY_RE = /^(?:[\p{Emoji_Presentation}\u2190-\u21FF\u2300-\u23FF\u25A0-\u25FF\u2600-\u27BF\u2B00-\u2BFF\uFE0F\u200D]|\s)+$/u;

/**
 * 剥掉注释与测试模块，保留原文长度（行号不变）。
 * Rust 的 `#[cfg(test)] mod tests` 里全是夹具文案，扫进去必然误报（实测 Flow-Pilot
 * 的测试里有「立即体验」这类样本字符串）。
 */
function maskNonCode(text) {
	const cut = text.search(/#\[cfg\(test\)\]/);
	const body = cut === -1 ? text : `${text.slice(0, cut)}${" ".repeat(text.length - cut)}`;
	return body
		.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
		.replace(/(^|[^:])\/\/[^\n]*/g, (m, head) => head + " ".repeat(m.length - head.length));
}

function lineAt(text, index) {
	let line = 1;
	for (let i = 0; i < index && i < text.length; i += 1) if (text.charCodeAt(i) === 10) line += 1;
	return line;
}

/** 框架识别：认不出就返回 null（宁可说「没审」，不硬套规则）。 */
export function rustFramework(text) {
	if (/\bgpui_kit\b/.test(text)) return "gpui-kit";
	if (/\bgpui(?:_component|_base)?::/.test(text) || /\buse gpui\b/.test(text) || /\bimpl\s+Render\s+for\s+\w+/.test(text)) return "gpui";
	if (/\bnsh_(?:core|base|engine|testing)\b/.test(text) || /\buse\s+nsh(?:_|::)/.test(text)) return "nsh";
	return null;
}

/** 收集目录下的 .rs（不跟随符号链接，超量就停）。 */
function rustFiles(root) {
	const out = [];
	const walk = (dir) => {
		if (out.length >= MAX_FILES) return;
		let entries;
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			if (out.length >= MAX_FILES) return;
			if (entry.isDirectory()) {
				// 点目录（`.tmp`、`.git`）与构建/依赖目录都不扫：RepoDeck 的 `.tmp/research`
				// 里放着 vendored 的 gitbutler 源码，扫进来会把别人的 theme.rs 当成本项目的。
				if (skipDir(entry.name) || entry.name.startsWith(".")) continue;
				walk(join(dir, entry.name));
				continue;
			}
			if (entry.isFile() === false || entry.name.endsWith(".rs") === false) continue;
			out.push(join(dir, entry.name));
		}
	};
	walk(root);
	return out;
}

/** 目录里是否存在 HTML/CSS/JSX 一类界面文件（有就交给原来的 lane）。 */
function hasUiSource(root) {
	const walk = (dir, depth = 0) => {
		if (depth > 6) return false;
		let entries;
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return false;
		}
		for (const entry of entries) {
			if (entry.isDirectory()) {
				if (skipDir(entry.name) || entry.name.startsWith(".")) continue;
				if (walk(join(dir, entry.name), depth + 1)) return true;
				continue;
			}
			const lower = entry.name.toLowerCase();
			if (UI_EXTS.some((ext) => lower.endsWith(ext))) return true;
		}
		return false;
	};
	return walk(root);
}

function readText(file) {
	try {
		if (statSync(file).size > MAX_BYTES) return null;
		return readFileSync(file, "utf8");
	} catch {
		return null;
	}
}

/** `Cargo.toml` 是否在目标目录、父目录或祖父目录（`root=src` 这种常见指法也要认）。 */
function hasCargoNear(dir) {
	let probe = dir;
	for (let hop = 0; hop < 3; hop += 1) {
		if (existsSync(join(probe, "Cargo.toml"))) return true;
		const parent = dirname(probe);
		if (parent === probe) break;
		probe = parent;
	}
	return false;
}

/** Cargo.toml 里是否声明了应用自己的截图入口（`--features snapshot` 一类）。 */
function hasSnapshotEntry(dir) {
	let probe = dir;
	for (let hop = 0; hop < 3; hop += 1) {
		try {
			const text = readFileSync(join(probe, "Cargo.toml"), "utf8");
			if (/snapshot|frame[-_]shot/i.test(text)) return true;
		} catch {
			// 没有 Cargo.toml 就继续往上
		}
		const parent = dirname(probe);
		if (parent === probe) break;
		probe = parent;
	}
	return false;
}

/**
 * 目标是不是 Rust 界面源码：单文件看特征；目录里只要有带框架特征的 `.rs` 就算。
 *
 * Rust 项目常把设计稿 HTML 放在 `docs/design/` 或 `.tmp/` 下（RepoDeck 就有 60 多份），
 * 以前「目录里出现 HTML 就交给 HTML lane」会把整个 Rust 仓库当网页项目扫。现在只要
 * `Cargo.toml` 在附近，Rust UI 优先；没有 Cargo 又有前端源码时才让给 HTML lane。
 * @returns {Promise<string|null>} 原路径或 null（null = 交给原 lane）
 */
export async function rustUiTarget(target) {
	let isDir = false;
	try {
		isDir = statSync(target).isDirectory();
	} catch {
		return null;
	}
	if (isDir === false) {
		if (/\.rs$/i.test(target) === false) return null;
		const text = readText(target);
		return text !== null && rustFramework(text) !== null ? target : null;
	}
	let hasRustUi = false;
	for (const file of rustFiles(target)) {
		const text = readText(file);
		if (text !== null && rustFramework(text) !== null) {
			hasRustUi = true;
			break;
		}
	}
	if (hasRustUi === false) return null;
	if (hasCargoNear(target)) return target;
	return hasUiSource(target) ? null : target;
}

/** 从一个字符串字面量里解出 \u{…} 转义，判断是不是图标字体码位。 */
function unescapeRust(body) {
	const codes = [...body.matchAll(/\\u\{([0-9a-fA-F]+)\}/g)].map((m) => Number.parseInt(m[1], 16));
	const plain = body.replace(/\\u\{[0-9a-fA-F]+\}/g, (m) => String.fromCodePoint(Number.parseInt(m.slice(3, -1), 16)));
	return { plain, codes };
}

/**
 * 扫一份 Rust UI 源码（文件或目录）。
 * @param {string} root 绝对路径
 * @returns {Promise<object>} 与其它 lane 同形状的报告（mode = "rust"）
 */
export async function auditRustSource(root, opts = {}) {
	const changedMinutes = opts.changed === true ? 60 : typeof opts.changed === "number" && opts.changed > 0 ? opts.changed : null;
	const isDir = statSync(root).isDirectory();
	const rootDir = isDir ? root : join(root, "..");
	let candidates = isDir ? rustFiles(root) : [root];
	let changed = null;
	if (changedMinutes !== null) {
		const cutoff = Date.now() - changedMinutes * 60_000;
		const kept = candidates.filter((file) => {
			try {
				return statSync(file).mtimeMs >= cutoff;
			} catch {
				return false;
			}
		});
		changed = { windowMinutes: changedMinutes, total: candidates.length, kept: kept.length };
		candidates = kept;
	}
	const files = [];
	const seenFrameworks = new Set();
	for (const file of candidates) {
		const raw = readText(file);
		if (raw === null) continue;
		const framework = rustFramework(raw);
		if (framework === null) continue;
		seenFrameworks.add(framework);
		files.push({ path: file, rel: relative(rootDir, file).replaceAll("\\", "/"), raw, masked: maskNonCode(raw), theme: THEME_FILE_RE.test(basename(file)) });
	}
	const target = isDir ? root : files[0]?.path ?? root;

	/* 项目自己声明的档位：主题文件里收字号/间距，用来判断 UI 里的字面量是否在档 */
	const themeFonts = new Set();
	const themeSpaces = new Set();
	const themeFiles = [];
	for (const file of files) {
		if (file.theme === false) continue;
		themeFiles.push(file.rel);
		collectThemeTokens(file.masked, themeFonts, themeSpaces);
	}
	const themeCalls = files.reduce((sum, file) => sum + ((file.masked.match(/\btheme\(\)/g) ?? []).length), 0);

	/* 一个带框架特征的文件都没认出来：不在这里下结论，交给上层报「未审查」。 */
	if (files.length === 0) {
		const findings =
			changed !== null && changed.total > 0
				? [
						finding({
							severity: "info",
							rule: "S0",
							message: `最近 ${changed.windowMinutes} 分钟内没有改动过的 Rust UI 源码（共 ${changed.total} 个候选文件）——按 mtime 判，不是没扫到`,
							fix: "去掉 changed 看全量，或把窗口放大（changed=分钟数）",
							where: root
						})
					]
				: [];
		return finalize({ mode: "rust", target, metrics: { filesScanned: 0, frameworks: [], ...(changed === null ? {} : { changed }) }, findings });
	}

	const fontSizes = new Map();
	const fontWhere = new Map();
	const spacing = { total: 0, offGrid: 0, steps: 0, literals: 0, samples: new Map(), values: new Map(), firstOff: null };
	/* 尺寸单独统计：`.w(px(22.0))` 是图标宽度，不是间距，不该被 4 点网格判据命中 */
	const sizes = { total: 0, offGrid: 0, samples: new Map() };
	const colors = [];
	const glyphs = new Map();
	const iconFonts = new Map();
	const copies = [];

	/** 记一处间距（裸 px 或步长换算后的 px）。 */
	const addSpacing = (value, where, isStep) => {
		spacing.total += 1;
		if (isStep) spacing.steps += 1;
		else spacing.literals += 1;
		spacing.values.set(value, (spacing.values.get(value) ?? 0) + 1);
		if (SPACE_SCALE.has(value) === false) {
			spacing.offGrid += 1;
			spacing.samples.set(value, (spacing.samples.get(value) ?? 0) + 1);
			spacing.firstOff ??= where;
		}
	};

	for (const file of files) {
		const { masked, rel } = file;

		/* --- 颜色字面量：主题文件里是定义，别的地方是绕过 token --- */
		if (file.theme === false) {
			for (const match of masked.matchAll(RAW_COLOR)) {
				colors.push({ where: `${rel}:${lineAt(masked, match.index ?? 0)}`, value: match[0].slice(0, 40) });
			}
		}

		/* --- 字号档位 --- */
		for (const match of masked.matchAll(FONT_METHOD)) {
			const size = Number(match[1]);
			fontSizes.set(size, (fontSizes.get(size) ?? 0) + 1);
			if (fontWhere.has(size) === false) fontWhere.set(size, `${rel}:${lineAt(masked, match.index ?? 0)}`);
		}

		/* --- 间距是否落档位：裸 px() 与 `.p_6()` 一类步长方法都算 --- */
		for (const match of masked.matchAll(SPACING_METHOD)) {
			addSpacing(Number(match[2]), `${rel}:${lineAt(masked, match.index ?? 0)}`, false);
		}
		for (const match of masked.matchAll(SPACING_STEP)) {
			const step = Number(match[2]) + (match[3] === "5" ? 0.5 : 0);
			addSpacing(step * 4, `${rel}:${lineAt(masked, match.index ?? 0)}`, true);
		}

		/* --- 尺寸/定位：只统计，不判 4 点网格 --- */
		for (const match of masked.matchAll(SIZE_METHOD)) {
			const value = Number(match[2]);
			sizes.total += 1;
			sizes.samples.set(value, (sizes.samples.get(value) ?? 0) + 1);
			if (SPACE_SCALE.has(value) === false) sizes.offGrid += 1;
		}

		/* --- 界面字符串：字形当图标 / 图标字体码位 / 文案套路 ---
		 * 只看 text(...) / label(...) / .child("…") 的整个实参：`.join(" ↔ ")`
		 * 这类分隔符是文案里的符号，不是图标位（实测 RepoDeck 因此误报）。 */
		for (const match of masked.matchAll(COPY_CARRIER)) {
			const body = match[1] ?? match[2] ?? match[3] ?? "";
			if (body === "" || /https?:|\.svg|\.png|\/|::/.test(body)) continue;
			const where = `${rel}:${lineAt(masked, match.index ?? 0)}`;
			const { plain, codes } = unescapeRust(body);
			if (codes.some((code) => code >= 0xe000 && code <= 0xf8ff)) {
				iconFonts.set(plain, (iconFonts.get(plain) ?? 0) + 1);
				continue;
			}
			const char = plain.trim();
			if (char !== "" && char.length <= 3 && GLYPH_ONLY_RE.test(char)) {
				const prev = glyphs.get(char);
				glyphs.set(char, { count: (prev?.count ?? 0) + 1, where: prev?.where ?? where });
				continue;
			}
			if (plain.includes("{")) continue;
			for (const { re, why } of AI_COPY_PATTERNS) {
				if (new RegExp(re.source, "u").test(plain)) {
					copies.push({ where, why, text: plain.slice(0, 40) });
					break;
				}
			}
		}
	}

	/* ------------------------------ 发现项 ------------------------------ */
	const findings = [];
	const sortedSizes = [...fontSizes.entries()].sort((a, b) => a[0] - b[0]);
	const fractional = sortedSizes.filter(([size]) => Number.isInteger(size) === false);
	const offScale = sortedSizes.filter(([size]) => TYPE_SCALE.has(size) === false);

	if (colors.length > 0) {
		const sample = colors.slice(0, 3).map((one) => `${one.where} ${one.value}`).join("；");
		findings.push(
			finding({
				severity: "warn",
				rule: "RUST-COLOR",
				message: `颜色字面量 ${colors.length} 处不在主题文件里（${sample}${colors.length > 3 ? " …" : ""}）—— 调用点绕过 token，换主题/深色时不会跟着变`,
				fix: "把 raw 颜色收进 theme/tokens 文件（gpui-kit 的 ThemeColor、NSH 的 theme.json），调用点用 theme().primary / tokens::… 取；只有主题定义内部可以写 rgb/hsla",
				where: colors[0].where
			})
		);
	}

	if (fractional.length > 0) {
		const list = fractional.map(([size, count]) => `${size}×${count}`).join("、");
		findings.push(
			finding({
				severity: "warn",
				rule: "RUST-FONT-HALF",
				message: `字号出现半档值：${list}——像素级手调，说明没有走档位（12/14/16/18/20 一类）`,
				fix: "把半档收敛到最近的档位（11.5→12、13.5→14），或先定义项目自己的字号 token 再引用",
				where: fontWhere.get(fractional[0][0]) ?? files[0].rel
			})
		);
	}
	if (offScale.length > 0 && fractional.length === 0) {
		findings.push(
			finding({
				severity: "info",
				rule: "RUST-FONT-SCALE",
				message: `字号档位自定义：${offScale.map(([size, count]) => `${size}×${count}`).join("、")} 不在常用档（${[...TYPE_SCALE].sort((a, b) => a - b).join("/")}）`,
				fix: "确认这些值来自项目自己的字号 token；否则收敛到档位，别在调用点写新数值",
				where: fontWhere.get(offScale[0][0]) ?? files[0].rel
			})
		);
	}

	/* 项目自己声明了档位时，UI 里不在档的字号/间距比「通用档位」更有说服力 */
	const themeFontList = [...themeFonts].sort((a, b) => a - b);
	const offThemeFonts = sortedSizes.filter(([size]) => themeFonts.has(size) === false && Number.isInteger(size));
	const offThemeFontTotal = offThemeFonts.reduce((sum, [, count]) => sum + count, 0);
	if (themeFonts.size >= 3 && offThemeFontTotal >= 1) {
		findings.push(
			finding({
				severity: "warn",
				rule: "RUST-FONT-THEME",
				message: `字号 ${offThemeFontTotal} 处不在项目主题的档位（theme 声明 ${themeFontList.join("/")}；UI 里 ${offThemeFonts.map(([size, count]) => `${size}×${count}`).join("、")}）`,
				fix: "改用主题里的字号（如 text::body() / theme().font_size）；确需新档位就先加进主题文件，再在调用点引用",
				where: fontWhere.get(offThemeFonts[0][0]) ?? themeFiles[0]
			})
		);
	}

	if (spacing.total >= 20 && spacing.offGrid / spacing.total >= 0.25) {
		const samples = [...spacing.samples.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([value, count]) => `${value}×${count}`).join("、");
		findings.push(
			finding({
				severity: "info",
				rule: "RUST-SPACE-OFF",
				message: `间距 ${spacing.offGrid}/${spacing.total} 处不在 4 点档位（${samples}；分母 ${spacing.steps} 处 .p_N() 步长 + ${spacing.literals} 处 px() 字面量）—— 4 点网格之外的数值在缩放和高 DPI 下容易错位`,
				fix: "改用 4 点档位（4/8/12/16/24/32）：gpui-kit 用 .p_4()/.gap_2() 这类步长方法，NSH 用 .p_4() 或主题里的 spacing token",
				where: spacing.firstOff ?? undefined
			})
		);
	}

	const themeSpaceList = [...themeSpaces].sort((a, b) => a - b);
	const offThemeSpaces = [...spacing.values.entries()].filter(([value]) => themeSpaces.has(value) === false).sort((a, b) => b[1] - a[1]);
	const offThemeSpaceTotal = offThemeSpaces.reduce((sum, [, count]) => sum + count, 0);
	if (themeSpaces.size >= 3 && offThemeSpaceTotal >= 1) {
		findings.push(
			finding({
				severity: "info",
				rule: "RUST-SPACE-THEME",
				message: `间距 ${offThemeSpaceTotal}/${spacing.total} 处不在项目主题的档位（theme 声明 ${themeSpaceList.join("/")}；UI 里 ${offThemeSpaces.slice(0, 5).map(([value, count]) => `${value}×${count}`).join("、")}）`,
				fix: "改用主题里的 spacing token 或步长方法（.p_4()/.gap_2()）；只有物理边界（hairline、位图尺寸）才写裸点值",
				where: spacing.firstOff ?? undefined
			})
		);
	}

	let glyphShown = 0;
	for (const [char, info] of glyphs) {
		if (glyphShown >= 5) break;
		glyphShown += 1;
		findings.push(
			finding({
				severity: "warn",
				rule: "RUST-GLYPH",
				message: `把文字字符「${char}」当图标（${info.count} 处，首处 ${info.where}）—— 字号/字体一变就错位，也不跟随图标尺寸`,
				fix: "换成 SVG 图标：icon action=find 选型 → action=emit 出码；gpui-kit 用 Icon/IconName，NSH 用 ui 层的 Icon 组件",
				where: info.where
			})
		);
	}
	if (iconFonts.size > 0) {
		const sample = [...iconFonts.entries()].slice(0, 3).map(([char, count]) => `"${char}"×${count}`).join("、");
		findings.push(
			finding({
				severity: "info",
				rule: "RUST-ICON-FONT",
				message: `图标字体码位 ${iconFonts.size} 种（${sample}）—— 字形由字体文件决定，跨平台/换字体时可能变方块`,
				fix: "桌面应用优先用 SVG 资源（gpui-kit 的 IconName / NSH 的 ui Icon）；确实要用系统图标字体时，保持单一字体家族并在目标平台验证字形",
				where: files[0].rel
			})
		);
	}

	if (copies.length > 0) {
		const shown = copies.slice(0, 3).map((one) => `${one.where} “${one.text}”（${one.why}）`).join("；");
		findings.push(
			finding({
				severity: copies.length >= 4 ? "warn" : "info",
				rule: "RUST-COPY",
				message: `界面文案命中 AI 套路 ${copies.length} 处：${shown}${copies.length > 3 ? " …" : ""}`,
				fix: "改成具体动作与对象（“保存”“重试”），去掉箭头 CTA、鸡血形容词和“不是…而是…”句式",
				where: copies[0].where
			})
		);
	}

	return finalize({
		mode: "rust",
		target,
		metrics: {
			filesScanned: files.length,
			frameworks: [...seenFrameworks].sort(),
			fontSizes: sortedSizes.map(([size, count]) => ({ size, count })),
			fontLiterals: sortedSizes.reduce((sum, [, count]) => sum + count, 0),
			spacing: { total: spacing.total, offGrid: spacing.offGrid, steps: spacing.steps, literals: spacing.literals },
			/* 尺寸单独报：`.w(px(96.0))` 不参与 4 点网格判据，但读者要知道这些数字统计过 */
			sizes: { total: sizes.total, offGrid: sizes.offGrid },
			rawColors: { count: colors.length, files: [...new Set(colors.map((one) => one.where.split(":")[0]))].length },
			glyphs: [...glyphs.entries()].map(([char, info]) => ({ char, count: info.count })),
			iconFonts: [...iconFonts.entries()].map(([char, count]) => ({ char, count })),
			copyHits: copies.length,
			themeFiles: files.filter((file) => file.theme).map((file) => file.rel).slice(0, 5),
			...(themeFiles.length === 0
				? {}
				: {
						theme: {
							files: themeFiles.slice(0, 4),
							fontSizes: themeFontList,
							spacing: themeSpaceList,
							colorCalls: themeCalls
						}
					}),
			...(isDir === true && hasSnapshotEntry(root) ? { snapshot: true } : {}),
			...(changed === null ? {} : { changed })
		},
		findings
	});
}
