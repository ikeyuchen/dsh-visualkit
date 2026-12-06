/**
 * tools/regen-gpui-kit-icons.mjs — 重新生成 data/gpui-kit-icons.json。
 *
 * 名单来自 gpui-kit 自带的图标包（`gpui-kit-assets` crate 的 `assets/icons/*.svg`），
 * 只有名字、没有几何数据。图标变体名按上游 `build.rs` 的规则换算：
 * 按 `-` `_` `.` 切段，每段首字母大写、其余转小写（`a-arrow-down` → `AArrowDown`）。
 *
 * 用法：
 *   node tools/regen-gpui-kit-icons.mjs                    # 在 cargo registry 里找版本最大的 gpui-kit-assets
 *   node tools/regen-gpui-kit-icons.mjs <crate 目录>        # 指定某一份（如解包后的 gpui-kit-assets-0.11.0）
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "data", "gpui-kit-icons.json");

/** 在 cargo registry 里找 gpui-kit-assets，取版本号最大的那个。 */
function findCrate() {
	const cargoHome = process.env.CARGO_HOME ?? join(process.env.USERPROFILE ?? process.env.HOME ?? "", ".cargo");
	const registry = join(cargoHome, "registry", "src");
	if (existsSync(registry) === false) return null;
	const found = [];
	for (const mirror of readdirSync(registry)) {
		for (const name of readdirSync(join(registry, mirror))) {
			const match = /^gpui-kit-assets-(\d+\.\d+\.\d+)$/.exec(name);
			if (match !== null) found.push({ dir: join(registry, mirror, name), version: match[1], parts: match[1].split(".").map(Number) });
		}
	}
	found.sort((a, b) => b.parts[0] - a.parts[0] || b.parts[1] - a.parts[1] || b.parts[2] - a.parts[2]);
	return found[0] ?? null;
}

const dir = process.argv[2] === undefined ? findCrate() : { dir: resolve(process.argv[2]), version: null };
if (dir === null) {
	console.error("找不到 gpui-kit-assets：把解包后的 crate 目录作为参数传进来");
	process.exit(2);
}
const iconsDir = join(dir.dir, "assets", "icons");
if (existsSync(iconsDir) === false) {
	console.error(`目录里没有 assets/icons：${iconsDir}`);
	process.exit(2);
}

const names = readdirSync(iconsDir)
	.filter((file) => file.endsWith(".svg"))
	.map((file) => file.replace(/\.svg$/, ""))
	.sort();

/** 与上游 build.rs 同规则；顺带验证不产生非法标识符与重名。 */
const variantOf = (stem) =>
	stem
		.split(/[-_.]/)
		.filter((part) => part !== "")
		.map((part) => part[0].toUpperCase() + part.slice(1).toLowerCase())
		.join("");

const seen = new Map();
for (const name of names) {
	const variant = variantOf(name);
	if (/^[A-Za-z][A-Za-z0-9]*$/.test(variant) === false) throw new Error(`非法标识符：${name} → ${variant}`);
	if (seen.has(variant)) throw new Error(`重名：${seen.get(variant)} 与 ${name} → ${variant}`);
	seen.set(variant, name);
}

let version = dir.version ?? (/^gpui-kit-assets-(\d+\.\d+\.\d+)$/.exec(basename(dir.dir)) ?? [])[1] ?? "unknown";
let lucide = "";
try {
	const meta = JSON.parse(readFileSync(join(dir.dir, "lucide.json"), "utf8"));
	lucide = String(meta.version ?? "");
} catch {
	// 没有 lucide.json 就只写 crate 版本
}

const payload = {
	source: "gpui-kit-assets",
	package: "gpui-kit-assets",
	version,
	lucide,
	license: "ISC (Lucide)",
	count: names.length,
	note: "图标名（kebab-case）。对应 Rust 变体名按 gpui-kit-assets build.rs 规则生成：按 - _ . 切段，每段首字母大写、其余转小写。",
	icons: names
};
writeFileSync(OUT, `${JSON.stringify(payload, null, "\t")}\n`, "utf8");
console.log(`写入 ${names.length} 枚（gpui-kit-assets ${version}，lucide ${lucide || "未知"}）→ ${OUT}`);
