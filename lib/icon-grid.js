/**
 * lib/icon-grid.js — 16 网格直角图标（TUI 风格）的判据与几何读数。
 *
 * 为什么单独一层：lucide/tabler 是 24 网格 + 圆弧体系，缩到 11.5–16px 时
 * 弧线的抗锯齿会吃掉细节（实测 Flow-Pilot：cpu 的内框糊成一团、齿轮几乎消失）。
 * 终端类界面自己手绘 16 网格、只走直线与 45°、1px 描边，才能每档落在整像素上。
 * 本模块只做两件事：**读几何**（端点/包围盒）与**按项目规矩判合规**，
 * 不改几何、不做自动直角化——把曲线自动变成直线是重画，不是参数能解决的。
 */

/** 端点是否落在 0.5 网格上（16 网格手绘常用 x.5，1px 描边才居中）。 */
function onHalfGrid(value) {
	return Math.abs(value * 2 - Math.round(value * 2)) < 1e-9;
}

const CURVE_COMMANDS = new Set(["C", "S", "Q", "T", "A"]);

/**
 * 把 path d 摊平成「子路径 + 直线段 + 端点」，相对命令先转绝对。
 * 不认的写法（含 C/S/Q/T/A、以及 Z 之后的隐式起点）会记进 violations，不抛。
 */
export function readGlyph(d) {
	if (typeof d !== "string" || d.trim() === "") {
		return { ok: false, violations: [{ code: "empty", message: "path 是空的" }], bbox: null, segments: [] };
	}
	const tokens = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? [];
	const segments = [];
	const violations = [];
	let i = 0;
	let cmd = null;
	let x = 0;
	let y = 0;
	let startX = 0;
	let startY = 0;
	let subpath = 0;
	const numbers = () => {
		const out = [];
		while (i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i])) out.push(Number(tokens[i++]));
		return out;
	};
	const emit = (from, to, command) => {
		segments.push({ subpath, command, x1: from[0], y1: from[1], x2: to[0], y2: to[1] });
	};

	while (i < tokens.length) {
		if (/^[a-zA-Z]$/.test(tokens[i])) cmd = tokens[i++];
		if (cmd === null) {
			violations.push({ code: "syntax", message: `第 ${i} 个 token 前没有命令字母` });
			break;
		}
		const rel = cmd === cmd.toLowerCase();
		const upper = cmd.toUpperCase();
		const nums = numbers();
		if (CURVE_COMMANDS.has(upper)) {
			violations.push({
				code: "curve",
				message: `用了 ${upper} 命令（曲线/圆弧）；16 网格只允许 M/H/V/L/Z 与水平、垂直、45° 斜线`
			});
			// 仍吃掉操作数，避免把坐标当成新命令
			const step = upper === "A" ? 7 : upper === "C" ? 6 : upper === "S" || upper === "Q" ? 4 : 2;
			for (let n = 0; n + step <= nums.length; n += step) {
				const px = nums[n + step - 2];
				const py = nums[n + step - 1];
				if (Number.isFinite(px) && Number.isFinite(py)) {
					x = rel ? x + px : px;
					y = rel ? y + py : py;
				}
			}
			continue;
		}
		if (upper === "Z") {
			emit([x, y], [startX, startY], "Z");
			x = startX;
			y = startY;
			continue;
		}
		if (upper === "M") {
			for (let n = 0; n + 2 <= nums.length; n += 2) {
				const nx = rel ? x + nums[n] : nums[n];
				const ny = rel ? y + nums[n + 1] : nums[n + 1];
				if (n === 0) {
					subpath += 1;
					startX = nx;
					startY = ny;
				} else {
					// M 后续坐标对等价于 L
					emit([x, y], [nx, ny], "L");
				}
				x = nx;
				y = ny;
			}
			continue;
		}
		if (upper === "H") {
			for (const value of nums) {
				const nx = rel ? x + value : value;
				emit([x, y], [nx, y], "H");
				x = nx;
			}
			continue;
		}
		if (upper === "V") {
			for (const value of nums) {
				const ny = rel ? y + value : value;
				emit([x, y], [x, ny], "V");
				y = ny;
			}
			continue;
		}
		if (upper === "L") {
			for (let n = 0; n + 2 <= nums.length; n += 2) {
				const nx = rel ? x + nums[n] : nums[n];
				const ny = rel ? y + nums[n + 1] : nums[n + 1];
				emit([x, y], [nx, ny], "L");
				x = nx;
				y = ny;
			}
			continue;
		}
		violations.push({ code: "command", message: `不认识的命令 ${cmd}` });
	}

	if (segments.length === 0 && violations.length === 0) {
		return { ok: false, violations: [{ code: "empty", message: "path 里没有可读的线段" }], bbox: null, segments: [] };
	}
	const xs = segments.flatMap((s) => [s.x1, s.x2]);
	const ys = segments.flatMap((s) => [s.y1, s.y2]);
	const bbox = xs.length === 0 ? null : { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
	return { ok: violations.length === 0, violations, bbox, segments };
}

const GRID_RULES = {
	16: { padding: 1.5, centerTolerance: 0.5 },
	24: { padding: 2, centerTolerance: 1 }
};

/**
 * 按声明的网格判一枚手绘图标是否合规。
 * 返回 { ok, grid, violations:[{code,message}], bbox }；不抛错，调用方决定是报错还是提示。
 */
export function checkGlyph(d, grid = 16) {
	const rules = GRID_RULES[String(grid)] ?? GRID_RULES[16];
	const size = Number(grid) === 24 ? 24 : 16;
	const read = readGlyph(d);
	const violations = [...read.violations];

	for (const segment of read.segments) {
		if (segment.command === "Z") continue;
		const dx = segment.x2 - segment.x1;
		const dy = segment.y2 - segment.y1;
		const isOrthogonal = Math.abs(dx) < 1e-9 || Math.abs(dy) < 1e-9;
		const isDiagonal45 = Math.abs(Math.abs(dx) - Math.abs(dy)) < 1e-9;
		if (!isOrthogonal && !isDiagonal45) {
			violations.push({
				code: "diagonal",
				message: `有一段 ${dx.toFixed(2)}×${dy.toFixed(2)} 的斜线不是 45°（起点 ${segment.x1},${segment.y1} → 终点 ${segment.x2},${segment.y2}）`
			});
		}
	}
	for (const segment of read.segments) {
		for (const value of [segment.x1, segment.y1, segment.x2, segment.y2]) {
			if (!onHalfGrid(value)) {
				violations.push({ code: "offgrid", message: `坐标 ${value} 不在 0.5 网格上（16 网格手绘只应落在整数或 x.5）` });
				break;
			}
		}
	}

	if (read.bbox !== null) {
		const { minX, minY, maxX, maxY } = read.bbox;
		const pad = rules.padding;
		if (minX < pad || minY < pad || maxX > size - pad || maxY > size - pad) {
			violations.push({
				code: "bleed",
				message: `字形贴边：包围盒 ${minX}..${maxX} × ${minY}..${maxY}，四周至少留 ${pad}（${size} 网格）`
			});
		}
		const offsetX = Math.abs((minX + maxX) / 2 - size / 2);
		const offsetY = Math.abs((minY + maxY) / 2 - size / 2);
		if (offsetX > rules.centerTolerance || offsetY > rules.centerTolerance) {
			violations.push({
				code: "center",
				message: `视觉中心偏了：中心点 (${((minX + maxX) / 2).toFixed(2)}, ${((minY + maxY) / 2).toFixed(2)})，离画布中心超过 ${rules.centerTolerance}`
			});
		}
	}

	return { ok: violations.length === 0, grid: size, violations, bbox: read.bbox };
}

/** 把违规列表拼成给模型看的报错正文。 */
export function describeViolations(violations, grid = 16) {
	const lines = violations.map((v, i) => `${i + 1}. ${v.message}`);
	return `grid=${grid} 的直线约束没通过（${violations.length} 处）：\n${lines.join("\n")}\n  要么改正这些点，要么去掉 linesOnly 当普通图标出码（24 网格会缩糊，不推荐）。`;
}
