# 贡献指南

## 环境

- Node 22（`.nvmrc`）：本地请对齐；发布作业读这个文件，CI 测试显式跑 22.x，ubuntu 另加 24.x。
- Windows x64：`vendor/resvg` 只带 win32-x64 原生绑定，其他平台上渲染用例会自动跳过。

## 流程

1. 维护者直接小步提交到 `main`（本地攒够再推）；外部贡献从 `main` 开 `<type>/<kebab-case>` 分支，PR 标题按 `<type>(<scope>): <subject>`。
2. 改完跑：

   ```powershell
   npm test
   npm run test:coverage   # CI 的覆盖率门禁（行 94 / 分支 86 / 函数 93）
   npm run release:check   # 静态检查：版本/beta 阶梯/预算/依赖/必需文件/文档
   npm run check:docs      # 只跑文档门禁：登记/坏链/命令/措辞/CHANGELOG 结构
   npm run corpus:doctor   # 样本契约：仓库内样本在不在、lock 一不一致
   npm run selfcheck       # 盯误报回归（仓库内样本 + 本机真实项目覆盖）
   ```

   动了 `lib/` 再连跑一次 `npm test` 确认没有不确定性；动了 `data/` 或 `vendor/` 时同步 `THIRD_PARTY.md`；动了 `corpus/` 下的样本后跑 `npm run corpus:lock`。覆盖率门禁在 CI 的 windows 作业执行（ubuntu 会跳过渲染与位图相关用例，分母不可比；CI 没配置可选位图语料时，windows 的这批位图语料用例也会 skip），本地不通过会挡住 PR。
3. 提交信息按 `<type>(<scope>): <subject>`，细则见 `AGENTS.md`。
4. 开 PR 时按 `.github/PULL_REQUEST_TEMPLATE.md` 填写，贴出实际命令与输出摘要。

## 门禁矩阵

规范里能机器判的部分都指向一个具体命令；判不了的写明「评审」，不假装自动。

| 规范 | 机器强制点 | 命令 |
|---|---|---|
| 工具名/参数/枚举/默认值、常驻预算 ≤3100 | `test/contract.test.mjs` 的 `toolRegistry` 与预算用例；`tools/release-check.mjs` 复核预算 | `npm test` / `npm run release:check` |
| 零运行时依赖、`lib/` 不引外部进程 | `test/contract.test.mjs` 独立性守卫（递归扫 `lib/`）；`release-check` 同口径再扫一遍 | 同上 |
| 规则表与检测器同源 | `test/taste.test.mjs` 遍历 `RULES`，每条规则都有正例（命中、scope、fix、失分）与反例；`detect.js` 的 `DETECTORS` 需为每条规则 id 提供实现 | `npm test` |
| 数据文件数量与文档一致 | `test/contract.test.mjs` 断言 lucide 2029 / tabler 6302 / gpui-kit 1830；文档里的数字仍靠评审同步；gpui-kit 名单由 `tools/regen-gpui-kit-icons.mjs` 生成 | `npm test` |
| 数据文件三处登记（`files` / `REQUIRED` / `THIRD_PARTY.md`） | `test:pack` 与 `release:check` 强制 `files` 与 `REQUIRED` 的文件齐备；`THIRD_PARTY.md` 的许可、来源与版本同步靠评审 | `npm run test:pack` / `npm run release:check` |
| 覆盖率（行 94 / 分支 86 / 函数 93） | `node --test --experimental-test-coverage` 的阈值旗标 | `npm run test:coverage` |
| 样本契约（manifest / lock / 游离文件） | `test/contract.test.mjs` 契约用例；`tools/corpus.mjs` | `npm run corpus:doctor` |
| 文档登记、坏链、命令、措辞、CHANGELOG 结构 | `tools/check-docs.mjs`（`release:check` 与 CI 的 ubuntu 作业都会跑） | `npm run check:docs` |
| 版本三处一致、beta 序号连续不回退、tag = 版本 | `tools/release-check.mjs`（阶梯读本地 tag）；`release.yml` 的「Version matches tag」 | `npm run release:check` |
| 提交信息格式、判据是否合理、文案是否准确 | 无机器强制，靠评审 | — |

## 约束

`AGENTS.md` 的硬约束对人和 AI 代理同样有效：零运行时依赖、`lib/` 不引入外部进程、新增数据文件三处同步、
规则表与检测器同源。改判据前先读 `docs/ARCHITECTURE.md` 的四条不变量。

## 发布

只有维护者能发布，流程见 `docs/RELEASING.md`。
