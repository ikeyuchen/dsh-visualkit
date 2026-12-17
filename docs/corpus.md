# 样本（corpus）：真实形态的回归基线

范围：样本从哪来、缺失时怎么算失败、怎么加一个新样本、`manifest` 与 `.selfcheck.local.json` 的字段。样本本身不写在这里的正文里，只写契约。

## 为什么要样本

单元测试用合成夹具，造不出「注释里的 emoji」「Vue 插值留下的空格」「`getElementById` 绑定的按钮」这类真实形态；这些问题只有拿真实项目跑才会暴露。样本承担两件事：

| 用途 | 消费方 | 失败条件 |
|---|---|---|
| **噪声回归**：以前不报的规则现在报了 | `npm run selfcheck`（对比 `.selfcheck-baseline.json`） | 出现新的 error/warn 命中（排版 / AI 味 / 图标体检三类都算） |
| **分数稳定**：同一份样本的分数不该漂 | `test/legacy-baseline.test.mjs`（读 `corpus/manifest.json` 的 `expect`） | 分数/字号档数/正文变了 |

## 两种来源，一条契约

| 来源 | 位置 | 是否入库 | 缺失时 |
|---|---|---|---|
| 仓库内样本 | `corpus/`（合成、脱敏、几十 KB） | 是 | **失败**（CI 的基线靠它） |
| 本机真实项目 | 环境变量或 `.selfcheck.local.json` | 否（路径属于本机） | 配了却不在 → **失败**；没配 → 提示「未跑」，不算错 |

每个目标的来源与状态在 `npm run corpus:doctor` 里一目了然：`repo-ok` / `local-ok` / `repo-missing` / `local-missing` / `unconfigured`。

**样本缺失必须判错**：selfcheck 打印「跳过」后 `exit 0`、用例自标 skip，会让样本目录被清理后 CI 依旧全绿。仓库内样本缺失直接判错，自检脚本在「一个目标都没跑成」时也非零退出。

## `corpus/manifest.json`

```json
{
  "version": 1,
  "targets": [
    { "id": "self", "label": "本插件", "kind": "source", "taste": "lib", "layout": "lib" },
    { "id": "ui-comment-emoji", "kind": "source", "taste": "corpus/ui/comment-emoji.html", "layout": "corpus/ui/comment-emoji.html" },
    { "id": "legacy-a", "kind": "html", "file": "corpus/legacy/legacy-a.html",
      "expect": { "taste": 19, "layout": 65, "fontSizes": 7, "body": 12 } },
    { "id": "flow-pilot", "label": "本机：Flow-Pilot", "kind": "source", "env": "VISUALKIT_CORPUS_FLOW_PILOT" },
    { "id": "image-corpus", "kind": "image-dir", "env": "VISUALKIT_IMAGE_CORPUS", "optional": true }
  ]
}
```

| 字段 | 含义 |
|---|---|
| `id` | 唯一键，也是 `.selfcheck-baseline.json` 的键（不要改） |
| `label` | 给人看的显示名 |
| `kind` | `source`（要 taste + layout 两个根）/ `html`（单文件 + `expect`）/ `image-dir`（位图目录） |
| `taste` / `layout` | `kind=source` 的仓库相对路径（可以是同一目录） |
| `file` / `expect` | `kind=html` 的样本文件与期望值（`taste` / `layout` / `fontSizes` / `body`） |
| `provenance` | 这份样本哪来的（合成时写清复刻的是哪次真实形态与日期），`corpus:doctor` 会打出来 |
| `env` | 本机覆盖用的环境变量名（优先于配置文件的 `overrides`） |
| `localKey` | `.selfcheck.local.json` 的旧格式键（兼容用；新格式用 `overrides[id]`） |
| `optional` | 允许「未配置」而不报错（位图语料就是这种） |

清单里不出现任何本机绝对路径——发布包与仓库都不能带。

## 两道防呆：样本锁 + 游离文件

| 机制 | 拦什么 | 怎么修 |
|---|---|---|
| `corpus/lock.json`（sha256，单文件样本） | 样本被改内容却没留下痕迹、lock 里有已删文件、样本没登记进 lock | 确认是有意修改后 `npm run corpus:lock` |
| 游离文件检查 | `corpus/` 下有文件没在 manifest 里登记（改了也不会被任何用例跑到） | 加进 manifest，或删掉 |

释义：目录型目标（`self` → `lib/`）**不入锁**——它随代码整体变化，锁它只会让每次提交都刷新 lock。`corpus:doctor`、`npm test` 的契约用例都会校验这两条。

## 本机覆盖（`.selfcheck.local.json`，gitignore）

```json
{
  "overrides": {
    "colibri": "<Colibri 仓库>"
  },
  "imageCorpus": "<截图目录>"
}
```

`<…>` 换成该项目的真实绝对路径（这个文件不入库，写本机路径是正常的）。

旧格式（`corpus.<id>.tasteRoot` / `legacyBaseline` / `imageCorpus`）仍能读，但会逐条提示迁移；`legacyBaseline.dir` 只会被读取并告警，当前没有消费方，不生效（历史样本改为仓库内合成，仍可用 `corpus/legacy/` 作参照）。配置里出现 manifest 没有的 id 会提示「已忽略」，不会静默丢。

## 命令

| 命令 | 作用 |
|---|---|
| `npm run corpus:doctor` | 列出每个目标的来源/状态/路径；样本缺失、lock 不一致、游离文件都非零退出 |
| `npm run corpus:doctor -- --allow-missing-local` | 换机器或临时清理磁盘时，忽略本机覆盖的空路径 |
| `npm run corpus:lock` | 刷新 `corpus/lock.json`（样本内容有意变更后跑） |
| `npm run selfcheck` | 拿全部可用目标跑体检，与基线比对；样本缺失或一个都没跑成 → 非零 |
| `npm run selfcheck -- --update` | 有意改判据后刷新基线；manifest 里已不存在的键会被显式移除并打印 |
| `npm run selfcheck -- --verbose` | 打印每个目标的全部命中 |

`release-check` 只校验**仓库内**样本齐备（`--allow-missing-local` 语义），发版不依赖任何本机项目；CI 在 ubuntu 作业里跑 `corpus:doctor -- --allow-missing-local`，windows 作业跑 `test:coverage`。CI 没有本机覆盖，旧版 `legacy-*` 合成样本仍会跑，可选的位图语料则会 skip（`.selfcheck.local.json` 不入库）。

`selfcheck` 每个目标跑三项：AI 味、排版、**图标体检**（`icon action=emit` 打目标目录，取返回值里的 `audit`；项目里有 `.icon-language.json` 就用它声明的语言）。扫不到图标记 0 枚，不算错——多数样本是单文件 HTML，本来没有图标模块。基线里每目标多一个 `icons` 键（`glyphs` / `failing` / `codes`），新出现的 finding 类别或越界枚数变多都算噪声回归。

## 加一个新样本

1. 把文件放进 `corpus/`（合成、脱敏；单文件 ≤ 几十 KB）。
2. 在 `corpus/manifest.json` 加一条：`source` 给 `taste`/`layout`，`html` 给 `file` 并先留空 `expect`。
3. `npm run selfcheck -- --update` 生成基线；`html` 型样本把当次分数抄进 `expect`，并在 CHANGELOG 说明为什么钉这组数。

改判据让已有样本分数变化时：先判断是「改好了」还是「新误报」，前者同步改 `expect` 与基线并写清原因，后者修判据。

## 与发布包的关系

`corpus/` 是开发期资产：不在 `package.json` 的 `files` 白名单里，不进 tarball（`test/pack.test.mjs` 守着）。装了包的用户不需要任何样本。
