# 发布流程

范围：版本策略、发布通道、发布与回滚步骤，以及数据更新的同步项。

## 版本策略

三位数字各有分工，别混着读：

| 位 | 含义 | 什么时候动 |
|---|---|---|
| `0.x.0` 的 `x`（train） | 一个**契约版本**：工具名、参数、枚举、默认值、规则阈值、分数口径定下来就不再改 | 只有契约变才开新 train |
| `X.Y.Z-beta.N` 的 `N` | 这个 train 的第 N 次**可安装快照** | 每次能装就 +1，不承诺稳定 |
| 第三位（patch） | 该 train **正式发布之后**的修复次数 | 只有这个 train 真发过正式版才用得上 |

最容易被误解的一条：**一个 train 只要没转正，patch 永远是 0**。`0.2.0-beta.8` 读作「0.2.0 的第 8 个预发布」，不是「0.2.0 的第 8 个补丁」——补丁要有意义，前提是 `0.2.0` 真的发布过；发布后修 bug 才是 `0.2.1`。

`latest` 只指向正式版，`beta` 指向最近一次预发布。**不指定 tag 安装会拿到 `latest`**，所以长期不转正的直接后果是：`npm i dsh-visualkit` 装到的是很老的版本，新能力只在 beta 通道上。

契约判定：改阈值算契约变更（用户会跨版本比分数，口径变了就不可比）；新增规则也算（分母变了，分数随之变化）。只改描述文案不算契约变更，但文案占常驻 token，改完要重跑发布检查确认预算。

通道状态随发布变化，用 `npm view dsh-visualkit dist-tags --json` 查 `latest` 与 `beta` 各指向哪个版本（本地缓存旧时加 `--prefer-online`）。发版后若 `latest` 没动，说明只发了包、没换默认版本，按晋级步骤补 `npm dist-tag add`。

## 发布通道

| 通道 | 版本号 | npm tag | git tag |
|---|---|---|---|
| 正式 | `X.Y.Z` | `latest` | `vX.Y.Z` |
| 测试 | `X.Y.Z-beta.N` 或 `X.Y.Z-rc.N` | `beta` | `vX.Y.Z-<预发布>` |

版本号带 `-` 自动发 `beta`，不带后缀才发 `latest`；测试版不覆盖 `latest`，否则正式用户会被升到未验证版本。

- 安装测试版（发布 `beta` 版本之后）：`dsh plugin --profile <profile> add dsh-visualkit@beta`；切回正式版用 `@latest`。
- 晋级（转正）：版本号去掉后缀（契约定型时开新 train，见上），CHANGELOG 合并 beta 条目，打 `vX.Y.Z` 发布，然后**把 `latest` 指过去**：`npm dist-tag add dsh-visualkit@0.3.0 latest`。不挪 dist-tag 等于只发了包、没换默认版本。
- 作废：`npm deprecate dsh-visualkit@X.Y.Z-beta.N "beta withdrawn; use @latest"`；清空通道用 `npm dist-tag rm dsh-visualkit beta`。

## 发布前检查

静态项与全套测试由 `prepublishOnly` 执行：`npm run release:check && npm test`。`release:check` 逐项判定：版本号三处一致（`package.json` / `package-lock.json` / `CHANGELOG.md`，且 CHANGELOG 首条就是当前版本）· beta 序号连续且未回退（读本地 tag，取不到 tag 时明确提示跳过而不是假装通过）· 无运行时依赖 · 递归扫描 `lib/`（除 `render-html.js`）无外部进程 · 常驻预算 ≤3100 · 仓库内样本齐备 · 必需文件齐备 · `files` 白名单不含开发期文件 · `prepublishOnly` 自身仍是 `release:check && npm test` · 文档门禁（登记 / 坏链 / 命令 / 措辞 / CHANGELOG 结构，判据在 `tools/check-docs.mjs`，单跑用 `npm run check:docs`）。

`release:check` 不覆盖的两项单独跑：

```powershell
npm run selfcheck   # 仓库内样本 + 本机真实项目的误报回归；新增噪声、样本缺失或无目标可跑都会失败
npm run test:pack   # 真 npm pack → 解包 → 拆包副本跑一次
```

覆盖率门禁（`npm run test:coverage`）只在 CI 的 windows 作业执行——ubuntu 作业跳过渲染与位图相关用例，覆盖率不可比，只跑 `npm test`、`corpus:doctor`、`check:docs` 与 `release:check`；门禁不进入 `prepublishOnly`，发布作业本身在 windows 上跑 `release:check && npm test`，渲染用例不会跳过。CI 没有配置可选的位图语料时，windows 里那批位图语料用例也会 skip。

人工项：新工具与新参数在 `README.md` 里有位置；有意变更的判据在 `docs/` 里记了原因；按 `README.md` 任一方式装一遍并重启 DSH 冒烟。用命令行安装时 `--profile` 必填，缺了直接报错。

## 发布

```powershell
# 1) 写 CHANGELOG：当前版本 + 日期
# 2) 合并本地未推送的提交
git reset --soft origin/main
git add -A && git commit -m "chore(release): vX.Y.Z"   # beta 写 vX.Y.Z-beta.N
# 3) 打 tag 推送，CI 校验 tag 与 package.json 版本一致
git tag vX.Y.Z                                          # beta 用 vX.Y.Z-beta.N
git push origin main vX.Y.Z   # 只推当前 tag，不要 --tags（会重推历史 tag 并触发旧发布）
```

`release.yml` 在 tag 推送后执行：`npm ci` → 校验 tag 与 `package.json` 版本一致 → 已存在的版本直接跳过，否则 `npm publish --access public --provenance --tag latest|beta`（版本号带 `-` 时自动选 `beta`）。测试与静态检查由 `prepublishOnly`（`release:check && npm test`）在发布时执行一次，不重复跑。作业跑在 windows-latest 上：ubuntu 会跳过渲染用例，而发布前必须真跑。手动触发（`workflow_dispatch`）只接受 tag，从分支发起会直接失败。

一次性配置：仓库 Settings → Secrets and variables → Actions 添加 `NPM_TOKEN`（npm 网站 → Access Tokens → Granular，权限 `read-write`，仅限本包）。`--provenance` 要求 workflow 有 `id-token: write` 权限，`release.yml` 已声明。

**发完不等于立刻可装**：npm 有传播延迟，`npm view dsh-visualkit@beta` 可能几分钟到十几分钟才返回新版本号，期间 `npm i` 装到的仍是上一版；registry 的 dist-tags 也会晚一步刷新。判断发布是否成功看 `npm publish` 的退出码与 `+ dsh-visualkit@X.Y.Z` 那行输出，不要用「立刻装一遍」当验证手段。排查时加 `--prefer-online` 绕过本地缓存。

npm 11 提供分阶段发布：`npm stage publish --tag beta` 先 stage（返回 stage-id），再用 `npm stage approve <stage-id>` 批准——这一步需要浏览器 2FA，且要等自动化审核完成（未完成时报 `409 ... automated review hasn't finished`，等几分钟重试）。直接 `npm publish` 仍可用，凭 token 发布、不必 2FA；两条路按账号的 2FA 设置选。

## 回滚

npm 不允许删除已发布的版本，72 小时内可 unpublish，之后只能 deprecate。线上问题应发新的 patch 版本，确需标记废弃用 `npm deprecate dsh-visualkit@X.Y.Z "…"`。

## 数据更新的特殊流程

改 `data/` 或 `vendor/` 时额外同步：

| 改了什么 | 必须同步 |
|---|---|
| 新增/升级图标集 | `THIRD_PARTY.md` 的版本与许可；`README.md` 的数据表；`test/contract.test.mjs` 的数量断言 |
| 升级 gpui-kit 图标名单 | `node tools/regen-gpui-kit-icons.mjs`（不给参数时取 registry 里版本最大的那份）重生成 `data/gpui-kit-icons.json`；`THIRD_PARTY.md` 的版本；`test/contract.test.mjs` 的 1830 断言；`docs/icon-emit.md` 与 `README.md` 提到的数量 |
| 升级 vendored resvg | `vendor/resvg/` 全套（JS + `.node`）；`THIRD_PARTY.md` 版本；确认 `os` / `cpu` 仍匹配 |
| 升级 morphicons | 重新构建两个 IIFE，头部注释写构建命令与版本；跑 `icon emit` 与 `primitives` 全链路自测 |
