// test/cli.test.mjs — bin/ 的命令行入口（`dsh-visualkit review`）的发布前测试。
//
// 为什么要有这个文件：CLI 存在的唯一理由是「能被 CI 调」，所以契约不是「跑得通」，
// 而是「退出码能被门禁直接吃」：
//   1. 0 = 没有 error 级 finding（warn/info 不算失败，门禁不该被噪声顶红）；
//   2. 1 = 有 error 级 finding 或有读不出来的图；
//   3. 2 = 用法错误 / 执行异常（写错的参数不能伪装成「体检通过」）；
// 另外两条是产品约束，不做就等于两套判据：
//   4. --json 的分数与 review 工具逐字段一致（同一份 lib/review.js）；
//   5. 相对路径按调用者的 cwd 解析（CI 里不会给你绝对路径）。
//
// 退出码用真子进程量：本文件的每一项都能被宿主原样照抄进 pipeline。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";

import { REPO, call, tempDir, writeTree } from "./helpers.mjs";

const BIN = join(REPO, "bin", "dsh-visualkit.mjs");

/** 跑一次 CLI：返回退出码与两个流，不抛（退出码本身就是被测对象）。 */
function run(args, opts = {}) {
	const out = spawnSync(process.execPath, [BIN, ...args], { cwd: opts.cwd ?? REPO, encoding: "utf8", timeout: 120_000 });
	assert.equal(out.error, undefined, `CLI 起不来：${out.error}`);
	return { code: out.status, stdout: out.stdout ?? "", stderr: out.stderr ?? "" };
}

/** 读 --json 的输出：CLI 的机器接口就是 stdout 上的一个 JSON。 */
function json(args, opts) {
	const out = run([...args, "--json"], opts);
	return { ...out, value: JSON.parse(out.stdout) };
}

/** 坏页面：8px 正文 + 浅灰正文（对比度、字号梯级、最小字号全踩），必定有 error。 */
const BAD_PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>
body{background:#fff;color:#f2f2f2;font-size:8px}h1{font-size:9px;margin:0}p{margin:0}
</style></head><body><h1>Settings</h1><p>Body text goes here.</p><button>Go</button></body></html>`;

/** 好页面：16/26px、对比度足够、留白与行距正常——不该有 error。 */
const GOOD_PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>
body{background:#fff;color:#1f2328;font-size:16px;line-height:24px;padding:16px}
h1{font-size:26px;margin:0 0 8px}p{margin:0 0 16px;max-width:64ch}
button{font-size:14px;padding:8px 12px;border:1px solid #d0d7de;border-radius:6px;background:#f6f8fa;color:#1f2328}
</style></head><body><h1>Settings</h1><p>Body text goes here for measurement, long enough to wrap into
a couple of lines so the paragraph metrics have something to chew on.</p><button>Save changes</button></body></html>`;

/* ------------------------------ 用法与退出码 ------------------------------ */

test("--help：0，打印用法且不跑体检", () => {
	const out = run(["--help"]);
	assert.equal(out.code, 0, "--help 本身不是错误");
	assert.match(out.stdout, /dsh-visualkit review/, "用法里要能看到子命令");
	assert.match(out.stdout, /退出码/, "用法要写清楚门禁怎么读退出码");
	// 帮助文本也要能从子命令这一侧摸到：`review --help`
	assert.equal(run(["review", "--help"]).code, 0);
});

test("用法错误一律 2：缺路径、未知子命令、未知选项、多给路径、缺选项值", () => {
	const noTarget = run(["review"]);
	assert.equal(noTarget.code, 2, "缺路径不能当通过");
	assert.match(noTarget.stderr, /需要一个路径/);
	assert.match(noTarget.stderr, /用法/, "用法错误要顺手把用法带上");

	const bogus = run(["lint", "a.html"]);
	assert.equal(bogus.code, 2);
	assert.match(bogus.stderr, /未知子命令：lint/);

	const unknown = run(["review", "x.html", "--strict"]);
	assert.equal(unknown.code, 2);
	assert.match(unknown.stderr, /未知选项：--strict/);

	const two = run(["review", "a.html", "b.html"]);
	assert.equal(two.code, 2);
	assert.match(two.stderr, /只接受一个路径/);

	const missingValue = run(["review", "a.html", "--action"]);
	assert.equal(missingValue.code, 2);
	assert.match(missingValue.stderr, /--action 需要一个值/);

	const badNumber = run(["review", "a.html", "--limit", "abc"]);
	assert.equal(badNumber.code, 2);
	assert.match(badNumber.stderr, /--limit 需要一个数字/);
});

/* ------------------------------ 退出码的语义 ------------------------------ */

test("坏页面：1；--json 的 counts.error 与退出码一致，文本能照着改", async (t) => {
	const dir = tempDir(t, "cli-bad");
	writeTree(dir, { "bad.html": BAD_PAGE });

	const out = json(["review", join(dir, "bad.html")]);
	assert.equal(out.code, 1, "有 error 级 finding 就必须非零，否则 CI 抓不住");
	assert.equal(out.value.action, "source");
	assert.ok(out.value.counts.error > 0, `样本要真有 error：${JSON.stringify(out.value.counts)}`);
	assert.ok(out.value.score < 100);
	for (const finding of out.value.findings) {
		assert.equal(typeof finding.rule, "string", "每条 finding 要能被 --ignore 指名");
		assert.equal(typeof finding.severity, "string");
	}

	const text = run(["review", join(dir, "bad.html")]);
	assert.equal(text.code, 1);
	assert.match(text.stdout, /^review \[source\] /m, "人读输出第一行是动作 + 目标 + 分数");
	assert.match(text.stdout, /\[ERROR\] /, "severity 要直接写在行首");
	assert.match(text.stdout, /fix: /, "每条都给出下一步改哪里");
});

test("好页面：0，且 --json 里没有 error 级 finding", async (t) => {
	const dir = tempDir(t, "cli-good");
	writeTree(dir, { "good.html": GOOD_PAGE });
	const out = json(["review", join(dir, "good.html")]);
	assert.equal(out.code, 0, "warn/info 不该把门禁顶红");
	assert.equal(out.value.counts.error, 0);
});

test("--ignore：跳过的规则不再计分，也不再让退出码变红", async (t) => {
	const dir = tempDir(t, "cli-ignore");
	writeTree(dir, { "bad.html": BAD_PAGE });
	const before = json(["review", join(dir, "bad.html")]).value;
	const one = before.findings.find((finding) => finding.severity === "error");
	assert.ok(one !== undefined, "样本里要至少有一条 error 才有得跳");

	const after = json(["review", join(dir, "bad.html"), "--ignore", one.rule]).value;
	assert.equal(after.counts.error, before.counts.error - 1, `${one.rule} 应该被跳过一条`);
	// 排版/构图分是罚分（越低越干净）：跳过一条 error，罚分只能降不能升
	assert.ok(after.score <= before.score, `跳过 ${one.rule} 后罚分不该变高：${before.score} → ${after.score}`);

	// 把所有 error 规则都跳掉：退出码必须回到 0，否则 CI 里没法「先放行再逐条修」
	const rules = [...new Set(before.findings.filter((finding) => finding.severity === "error").map((finding) => finding.rule))];
	const all = json(["review", join(dir, "bad.html"), "--ignore", rules.join(",")]);
	assert.equal(all.value.counts.error, 0);
	assert.equal(all.code, 0, `全跳过后应放行：${rules.join(",")}`);
});

test("--limit：只削减文本行数，不改退出码也不改 --json", async (t) => {
	const dir = tempDir(t, "cli-limit");
	writeTree(dir, { "bad.html": BAD_PAGE });
	const slice = (text) => (text.split("\n").filter((line) => /^ {2}\[(ERROR|WARN|INFO|taste)\] /i.test(line)).length);
	const full = run(["review", join(dir, "bad.html")]);
	const short = run(["review", join(dir, "bad.html"), "--limit", "1"]);
	assert.ok(slice(full.stdout) > 1, `样本要有多条 finding 才能看出截断：${full.stdout}`);
	assert.equal(slice(short.stdout), 1, "每条报告最多列 1 条");
	assert.equal(short.code, full.code, "截断只是显示，不影响门禁");
	assert.deepEqual(json(["review", join(dir, "bad.html"), "--limit", "1"]).value, json(["review", join(dir, "bad.html")]).value, "--json 不受 --limit 影响");
});

/* ------------------------------ 与工具同一份判据 ------------------------------ */

test("同一份判据：CLI 的分数与 review 工具逐项相等（不许两套口径）", async (t) => {
	const dir = tempDir(t, "cli-parity");
	writeTree(dir, { "bad.html": BAD_PAGE, "good.html": GOOD_PAGE });
	for (const name of ["bad.html", "good.html"]) {
		const viaTool = await call("review", { action: "source", root: name }, { cwd: dir });
		const viaCli = json(["review", name], { cwd: dir });
		assert.equal(viaCli.code, viaTool.value.counts.error > 0 ? 1 : 0, `${name} 的退出码要能从工具报告推出来`);
		assert.equal(viaCli.value.score, viaTool.value.score, `${name} 的分数必须一致`);
		assert.equal(viaCli.value.aesthetic.score, viaTool.value.aesthetic.score);
		assert.deepEqual(viaCli.value.findings.map((finding) => finding.rule), viaTool.value.findings.map((finding) => finding.rule));
	}
});

test("相对路径按调用者的 cwd 解析，不按 CLI 文件所在目录", async (t) => {
	const dir = tempDir(t, "cli-cwd");
	writeTree(dir, { "nested/bad.html": BAD_PAGE });
	const out = json(["review", "nested/bad.html"], { cwd: dir });
	assert.equal(out.code, 1);
	assert.equal(out.value.counts.error > 0, true);
});

/* ------------------------------ 其余两条判据 ------------------------------ */

test("--action svg：能按后缀自动识别，也能强制指定", async (t) => {
	const dir = tempDir(t, "cli-svg");
	writeTree(dir, {
		"poster.svg": `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200" viewBox="0 0 800 1200">
  <text x="64" y="180" font-size="64" font-weight="700" fill="#111111">设计的力量</text>
  <text x="64" y="420" font-size="20" fill="#333333">排版是信息的秩序</text>
</svg>`
	});
	const auto = json(["review", join(dir, "poster.svg")]);
	assert.equal(auto.value.action, "svg", "auto 要认 .svg");
	assert.equal(auto.code, auto.value.counts.error > 0 ? 1 : 0);
	const forced = json(["review", join(dir, "poster.svg"), "--action", "svg"]);
	assert.deepEqual(forced.value, auto.value);
});

test("读不出来的图：2（审查不了就不能放行），错误写到 stderr", async (t) => {
	const dir = tempDir(t, "cli-broken");
	writeTree(dir, { "broken.png": "not a png at all" });
	const out = run(["review", join(dir, "broken.png")]);
	assert.equal(out.code, 2, "读不出来是执行异常，不是「体检通过」");
	assert.match(out.stderr, /PNG/, "要说清楚期待什么格式");
	assert.equal(out.stdout, "", "失败时不该往 stdout 写半个报告");
});

/* ------------------------- --changed：只审刚改过的文件 ------------------------- */

// 这条给 CI 与「改完自检」共用同一口径：模型刚改的 3 个文件，不该为了审它们扫全仓。
// 用 mtime 判（不走 git），所以在没有 git 的目录里也能用。
test("--changed：三种写法都认，输出里必须写清扫了几个文件", async (t) => {
	const dir = tempDir(t, "cli-changed");
	writeTree(dir, {
		"old.css": "body{font-size:9px;line-height:1.1}",
		"new.css": "body{font-size:16px;line-height:1.6;max-width:640px;font-family:'Noto Sans SC',sans-serif}h1{font-size:40px}h2{font-size:26px}p{font-size:16px;line-height:1.6}"
	});
	const { utimesSync } = await import("node:fs");
	const old = new Date(Date.now() - 3 * 60 * 60 * 1000);
	utimesSync(join(dir, "old.css"), old, old);

	const bare = run(["review", dir, "--changed"]);
	assert.equal(bare.code, 0, `新的那个文件没问题，退出码应 0（实际 ${bare.code}）：${bare.stderr}`);
	assert.match(bare.stdout, /范围：最近 60 分钟内改过的 1\/2 个源码文件/);

	const sp = json(["review", dir, "--changed", "30"]);
	assert.equal(sp.value.metrics.changed.windowMinutes, 30);
	assert.equal(sp.value.metrics.changed.kept, 1);

	const eq = json(["review", dir, "--changed=30"]);
	assert.deepEqual(eq.value.metrics.changed, sp.value.metrics.changed, "--changed=30 与 --changed 30 必须等价");

	// 窗口内什么都没改：不能装成「通过」，要给 S0 说明（退出码仍是 0：S0 是 info）
	utimesSync(join(dir, "new.css"), old, old);
	const empty = json(["review", dir, "--changed", "30"]);
	assert.equal(empty.value.findings[0].rule, "S0");
	assert.equal(empty.code, 0);
	assert.match(empty.value.findings[0].message, /没有改动过的源码文件/);
});
test("Rust UI 源码：CLI 打印源码事实，不打可读性分", async (t) => {
	const dir = tempDir(t, "cli-rust");
	writeTree(dir, {
		"card.rs": 'use gpui_kit::*;\n\npub fn card() -> impl IntoElement {\n    div().p(px(14.)).bg(rgb(0xffffff)).child(text("立即开始").text_size(px(11.5)))\n}\n'
	});

	const out = run(["review", join(dir, "card.rs")]);
	assert.equal(out.code, 0, `warn 级源代码事实不该让门禁变红：${out.stderr}`);
	assert.match(out.stdout, /Rust UI 源码（gpui-kit）/, "首行要说清是 Rust 通道");
	assert.match(out.stdout, /源码事实：/, "要把字号/间距/颜色分布打出来");
	assert.match(out.stdout, /RUST-FONT-HALF/, "半档字号应被点名");
	assert.doesNotMatch(out.stdout, /\/100/, "Rust 源码不打可读性分");
});

test("没扫到 UI 源码：CLI 说「未审查」，不装成 clean / 没有问题", async (t) => {
	const dir = tempDir(t, "cli-unscanned");
	writeTree(dir, { "notes.md": "# 只有文档\n" });

	const out = run(["review", dir]);
	assert.equal(out.code, 0, "「没样本」不是执行失败");
	assert.match(out.stdout, /未审查/);
	assert.doesNotMatch(out.stdout, /没有发现问题/);
	assert.match(out.stdout, /action=image/, "要给下一步");
});
