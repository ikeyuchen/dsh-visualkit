# 架构

范围：仓库结构、模块职责、四条不变量与扩展点。

```text
dsh-visualkit/
├── lib/                          19 个 .js，按职责分组（分组，非目录）
│   ├── 入口                      index.js：apply(ctx, config)，注册 3 个工具与系统提示段
│   ├── 图标                      icondb.js 加载与检索打分 · svg.js 序列化与 checkIcon · emit.js 4 种 target（raw / colibri / dsh-plugin / whale）· icon-render.js 9 种 style 预设 · icon-grid.js 16 网格直线门禁（grid / linesOnly）· shadow.js box-shadow 图元；gpui / nsh 两种 Rust 片段在 index.js 的出码层包装（按 `data/gpui-kit-icons.json` 判 `IconName`）
│   ├── 形状校验                  morphcore.js 装载 morphicons IIFE，供 icon emit 验引擎级形状
│   ├── 体检                      rules.js 规则表 · detect.js 判定 · taste.js 评分与返工指令 · taste-image.js 位图判据 · image-batch.js 截图批量（分布 / 离群 / 跨图一致性）· review.js 体检编排（工具与 CLI 共用同一份判据）
│   ├── 渲染                      render.js resvg 渲染（SVG→PNG、多尺寸、ICO）· render-html.js HTML → PNG · contrast-render.js 渲染对比度
│   └── 共用                      skip.js 跳过目录 · image-normalize.js JPEG / WebP → PNG
├── lib/layouts/                  12 个文件：index.js 三模式门面 · source.js / svg.js / image.js / rust.js 四条输入 · common.js 评分 · intent.js 豁免 · metrics-text.js 字宽 · png.js 解码 · rules-contrast.js / rules-punct.js / rules-structure.js 规则库
├── data/                         lucide（2029 图标 · 289 别名 · 43 类目）· tabler 包（6302 图标）· gpui-kit 图标名单（1830 枚名字，供 `icon target=gpui` 判 `IconName`）
├── vendor/                       morphicons（MIT）· resvg-js（MPL-2.0，win32-x64 绑定）；版本见 THIRD_PARTY.md
├── bin/                          dsh-visualkit.mjs：CLI 入口（review），退出码供 CI 当门禁
├── tools/                        release-check.mjs · check-docs.mjs（文档门禁）· selfcheck.mjs · corpus.mjs（样本契约与 doctor）· regen-gpui-kit-icons.mjs（从 cargo registry 重生成图标名单）
├── corpus/                       仓库内合成样本（manifest.json · ui/ · legacy/）；不进发布包，契约见 docs/corpus.md
├── locale/                       zh.json · en.json
├── test/                         21 个 .test.mjs + helpers.mjs + fixtures/
│   ├── 契约与发布                contract.test.mjs · pack.test.mjs · cli.test.mjs
│   ├── 图标与动效                icon.test.mjs · icon-dimensions.test.mjs · primitives.test.mjs
│   ├── 审美                      taste.test.mjs · taste-image.test.mjs · taste-image-corpus.test.mjs · legacy-baseline.test.mjs
│   ├── 排版体检                  layout-ui.test.mjs · layout-svg.test.mjs · layout-image.test.mjs · layout-integration.test.mjs · layout-contrast.test.mjs · layout-punct.test.mjs · metrics-structure.test.mjs
│   ├── 渲染                      render.test.mjs · html-render.test.mjs · contrast-render.test.mjs · image-normalize.test.mjs
├── cordis.patch.yml              组合包补丁
├── icon.svg                      插件图标
├── .nvmrc                        Node 版本（发布作业读取；CI 测试用显式矩阵 22.x 与 ubuntu 24.x）
├── SECURITY.md                   漏洞报告渠道
├── CONTRIBUTING.md               贡献流程
└── .github/                      workflows/（ci.yml · release.yml）· ISSUE_TEMPLATE/ · PULL_REQUEST_TEMPLATE.md · dependabot.yml
```

工具落到哪一层：`icon find/emit` → `icondb` → `data/lucide-icons.json` + `data/packs/` → `emit.js`（形状校验走 `svg.checkIcon()` 与 `morphcore`）；`render svg` → `render.js`，`render html` → `render-html.js`；`review source/image` → `review.js` 编排 → `layouts/` + `taste.js` → `detect.js`（批量走 `image-batch.js`），`review svg` → `layouts/svg.js`，Rust 源码 → `layouts/rust.js`。

`bin/dsh-visualkit.mjs` 只做参数解析与输出排版，判据一律调 `lib/review.js`：CLI 与工具的分数必须逐项相等，两套口径比没有 CLI 更糟。

工具的模型可见契约（名称、参数、枚举、默认值）只在 `lib/index.js` 的工具定义与 `Config` 里；AI 味规则与阈值只在 `lib/rules.js`。文档只能转述这些定义，核对方式见 `AGENTS.md` 的「事实源」。

## 测试分层

| 层 | 验什么 |
|---|---|
| 契约 | 3 工具注册/参数/必填/常驻 token 预算（不分档）、提示段、输出无损、错误消息可行动、确定性、相对路径按会话目录、零依赖与无外部程序守卫、包元数据完整性 |
| 渲染 | 自解 PNG 看像素：透明底、缩放保比、中文真画得出、多尺寸与 ICO 帧宽；渲染对比度；HTML→PNG 尺寸；JPEG / WebP 尺寸解析 |
| 图标/出码 | 2029 图标全量契约、9 种预设与正交维度、6 种出码 target（raw / gpui / nsh / colibri / dsh-plugin / whale）、非法 size/strokeWidth、shadow/dash 图元 |
| 体检 | 21 条规则逐条命中与反例、三档 profile、声明豁免、位图判据、三套排版判据、字符宽度表与规则接线；样本类用例：仓库内样本缺失即失败；只有 optional 的位图语料未配置时 skip |
| 发布边界 | tarball 必需文件/无泄漏/体积、拆包后只用包内 data+vendor 跑一次工具调用，并用拆包后的 `bin/` 跑一次体检、按退出码判定 |

各层对应的文件见上面的测试树。

## 四条不变量

**规则与检测同源**：`lib/rules.js` 的 `RULES` 一份定义提供规则 `id` / `scope` / `weight` / `ban` / `fix`；`review` 的审美检测器由 `lib/detect.js` 的 `DETECTORS` 按同一个 id 取实现并返回分数。系统提示段只保留固定概要，不逐条读 `ban`；新增规则必须同时提供 `scope` / `weight` / `ban` / `fix`，并在 `DETECTORS` 里实现，否则验收标准没有实现可依。

**分层计分，不把审美当缺陷**：

| scope | 含义 | `balanced` 权重 | `structure` 权重 |
|---|---|---|---|
| `quality` | 跨风格都成立的底线（字号层级、4px 网格、交互态、留白分层） | 1.0 | 1.0 |
| `style` | 审美取向（紫渐变、大圆角、毛玻璃、渐变文字） | 0.4 | **0（降为 advisories）** |
| `content` | 内容真实度（假大数、占位文案） | 0.8 | 0.5 |

分数不可跨 profile 比较，分母不同。`rules.js` 的 `gradeOf` 给审美分四档：`clean`（≤15）、`acceptable`（≤30）、`ai-tinged`（≤50）、`ai-default`（>50）。`clean` 只是分数档位，不是「继续优化到 0」的指令——避免分数被当成 KPI 后把设计推向安全区（Goodhart）。

**可读性与审美分开报**：`review action=source` 一次给两份分，可读性来自 `layouts/` 的 S 码（按严重度扣分，可被 CI 挡），审美来自 `rules.js` + `detect.js`（按规则权重归一、只给参考）。审美侧也保留字号档位类规则 `type-flat`；两套分并列上报、不互相折算。

**零外部进程**：`lib/` 下不得出现 `child_process` / `spawn` / `python` / `krita` / `playwright`，唯一例外是 `render-html.js` 调用本机浏览器；`dependencies` 必须为空；resvg 必须在 `vendor/`。由 `test/contract.test.mjs` 的独立性守卫断言。

## resvg 以 vendored 分发

把 `@resvg/resvg-js` 写进 `dependencies`，执行 `plugin_manager.install_bundle` 时 pnpm 会接管该依赖，把插件目录里的主包删掉、只剩平台二进制，运行时 `Cannot find package '@resvg/resvg-js'`。`vendor/resvg/` 同时放 JS 层与 `.node` 绑定，`js-binding.js` 优先找同目录 `.node`，不经过 `node_modules` 解析。代价是原生绑定固定 win32-x64，见 `package.json` 的 `os` / `cpu`。

## 扩展点

| 想加什么 | 改哪里 | 注意 |
|---|---|---|
| 新图标集 | `data/packs/` 放 `<名>.icons.json`，并在配置 `iconPacks` 里加该名字 | 需 24×24；fill 集可形变 |
| 新 AI 味规则 | `rules.js` 加条目 + `detect.js` 的 `DETECTORS` 加实现 | 必须给 `scope` / `weight` / `ban` / `fix` |
| 新排版规则 | `lib/layouts/` 对应模式加规则与阈值 | 先确认现有四条不变量没被破坏 |
| 新出码 target | `emit.js` 的 `TARGETS` + emitter 函数；需要包成 Rust 片段的（如 gpui / nsh）加在 `index.js` 的 `emitGlyph` | 要过注入面白名单校验；Rust 片段还要判名字是否在目标框架的图标清单里 |

新增第四个工具前先读 `docs/positioning.md` 的「工具面越窄，能套用的场景越宽」：同一件事已有工具在做一半的，先合并。
