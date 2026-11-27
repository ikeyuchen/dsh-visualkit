// test/legacy-baseline.test.mjs — 历史样本的分数必须逐字稳定（排版体系没变，分数就不该动）。
//
// 样本在仓库里（`corpus/legacy/`，合成、脱敏），期望值写在同一份 `corpus/manifest.json` 的
// `expect` 字段里——这是 2026-11-28 改的：旧实现把样本放在本机 `D:\追放\…`，目录被清理后
// 两条用例自标 skip、CI 依旧全绿，等于防线消失。现在仓库内样本缺失就是失败。
//
// 为什么值得钉：这三份样本复刻的是历史上真实出现的三种形态（紫渐变看板 / 密排外壳 /
// 中文报告页），覆盖 S1/S2/S3/S9/punct/contrast 与审美侧的紫渐变、emoji、死按钮。
// 分数一变动，要么是判据改进（改 expect 并说明），要么是新误报（修判据）。
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";

import { taste } from "../lib/taste.js";
import { auditSource } from "../lib/layouts/source.js";
import { resolveTargets } from "../tools/corpus.mjs";

const resolved = resolveTargets();
const rows = resolved.targets.filter((target) => target.kind === "html" && target.expect !== undefined);
const withEmoji = resolved.targets.find((target) => target.id === "legacy-a");

test("历史样本：清单里的单文件样本都存在（样本没了就是失败，不是跳过）", () => {
	assert.ok(rows.length >= 3, `清单里的历史样本太少（${rows.length} 个）：样本被删等于基线被删`);
	for (const row of rows) {
		assert.equal(row.state, "repo-ok", `${row.id} 的样本不存在或不可用：${row.path}（state=${row.state}）`);
		assert.equal(existsSync(row.path), true, `${row.id} 的样本文件不存在：${row.path}`);
	}
});

test("历史样本：分数与字号档数逐字稳定（3 个版本）", async () => {
	for (const row of rows) {
		const t = await taste(row.path, {});
		const l = await auditSource(row.path);
		assert.equal(t.score, row.expect.taste, `${row.id}: AI 味分变了（${row.expect.taste} → ${t.score}）——先确认是改进了判据还是引入了新误报`);
		assert.equal(l.score, row.expect.layout, `${row.id}: 排版分变了（${row.expect.layout} → ${l.score}）`);
		assert.equal((l.metrics.fontSizes ?? []).length, row.expect.fontSizes, `${row.id}: 字号档数变了`);
		assert.equal(l.metrics.bodySize, row.expect.body, `${row.id}: 正文字号变了`);
	}
});

test("历史样本：emoji 命中必须是真命中（旧版界面确实拿 emoji 当图标）", async () => {
	assert.ok(withEmoji !== undefined, "清单里应有 legacy-a（含 emoji 图标的历史样本）");
	const t = await taste(withEmoji.path, {});
	const emoji = t.metrics.find((m) => m.id === "emoji-icon");
	assert.ok(emoji !== undefined, "旧版界面拿 emoji 当图标，必须命中 emoji-icon");
	assert.ok(emoji.note.includes("emoji"), `note 应说明 emoji 数量：${emoji.note}`);

	// 对照组：注释里的 emoji 一个都不算（corpus/ui/comment-emoji.html）
	const commentOnly = resolved.targets.find((target) => target.id === "ui-comment-emoji");
	assert.ok(commentOnly !== undefined, "清单里应有 ui-comment-emoji 回归样本");
	const plain = await taste(commentOnly.path, {});
	const hit = plain.metrics.find((m) => m.id === "emoji-icon");
	assert.equal(hit === undefined || hit.score === 0, true, `注释里的 emoji 不该计分：${JSON.stringify(hit)}`);
});
