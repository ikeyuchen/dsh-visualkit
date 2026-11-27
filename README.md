# dsh-visualkit

[![npm](https://img.shields.io/npm/v/dsh-visualkit)](https://www.npmjs.com/package/dsh-visualkit) [![platform](https://img.shields.io/badge/platform-Windows%20x64-lightgrey)](#安装) [![license](https://img.shields.io/npm/l/dsh-visualkit)](https://github.com/ikeyuchen/dsh-visualkit/blob/main/LICENSE)

**视觉设计工具箱**：补在 DSH 自有工具链的视觉缺口上——取真图标、定风格规格、判可读性与审美、批量改、本地出图。它不替换你已有的工具与工作流，只在你原本会「凭感觉过」的那一步加一道可核对的检查。

*Art toolkit that fills the visual gap in DSH's own toolchain — real icons, style specs, readability + aesthetic review, mechanical cleanup, local rendering. It complements your tools and workflow instead of replacing them.*

## 它做什么

- **看见**：`render` 把 SVG 或 HTML 出成 PNG（多尺寸、ICO、整页截图），AI 改完能自己看一眼
- **判**：`review` 对源码、截图或 SVG 出 findings——每条带严重度、修法与「修完这条 X→Y」的分数预期；源码同时给可读性与审美两个 0–100 分
- **改**：`tidy` 机械收敛间距 / 字号 / 行高 / 圆角，或做上下文安全的文本改写；默认干跑
- **取真资产**：`icon` 检索 8331 个图标并按项目约定出码，让模型不必编造 path
- **定规格**：`style` 给 token、结构配方与交互原语

全部本地离线，不依赖 Python、Krita、Playwright 或外部工作区。

### 补位，不替代

装上它，原有步骤一条不减，只是多几处「能看见、能判、能改对」：

| 你原本就这么做 | 继续用原来的工具 | 本包补的那一格 |
|---|---|---|
| 读文件、找代码、改代码 | `read` / `glob` / `grep` / `write` / `edit` | 不接管。`tidy` 只在「同一批 CSS 数值要收敛到一套规范」时用，结构改写仍走宿主 `write` / `edit` |
| 跑构建、测试、dev server | `pwsh` | 不接管，不改你的命令 |
| 看已经存在的截图 | `read_image` | 不接管。`render` 补的是「现在还没有图」这一步：HTML / SVG 直接落成 PNG |
| 造图、做文档 | 图像生成、Office 工具 | 不造图。`icon` 只取现成资产，`render` 只出像素 |
| 想清楚要做什么、怎么验收 | 你自己的计划与验收标准 | 不改流程。只在「写完 UI 代码 → 看一眼 → 改到过」加了可执行的检查点 |

## 安装

**方式一：DSH 内安装（推荐）**

1. 打开 DSH →「插件」→「添加插件」
2. 输入包名 `dsh-visualkit`，安装源保持「npm 官方源」
3. 点「安装」，装好后重启 DSH 生效

**方式二：命令行（同样走 npm）**

```bash
dsh plugin --profile <profile> add dsh-visualkit
```

`--profile` 必填，值为目标 profile 名（例如 `desktop`）；不传会直接报错。测试版用 `@beta`：`dsh plugin --profile <profile> add dsh-visualkit@beta`，切回正式版用 `@latest`。

**刚发布的版本不会立刻可装**：npm 有传播延迟，`npm view dsh-visualkit@beta` 可能要过几分钟到十几分钟才返回新版本号，期间装到的仍是上一版。遇到「版本明明发了却装到旧的」，等一会儿重试，或在命令前加 `--prefer-online` 绕过本地缓存；不要以为发版失败。

**方式三：源码**（开发或未发布版本）

```bash
git clone https://github.com/ikeyuchen/dsh-visualkit.git
dsh plugin --profile <profile> add ./dsh-visualkit
```

源码方式安装的是本地 link，切换或卸载前先在插件页卸载，不要直接对 link 安装执行 `dsh plugin remove`（见 `AGENTS.md`）。

运行环境：Windows x64；Node 版本见 `.nvmrc`，其余要求见 `package.json` 的 `engines` / `os` / `cpu`。改本地代码后触发一次 profile 重组合即可，不必重装。

可选依赖：`render action=html` 与 JPEG / WebP 图片输入需要本机 Chromium 系浏览器（自动探测）；其余能力完全自包含。

**验证安装**：重启后在对话里说「用 icon 找一个搜索图标」，看到工具调用并返回图标名即成功。

## 快速上手

四步走完一条最小链路。参数名与取值都已按实现核对，可直接照抄。

### 1. 取一个图标

```text
icon find query="搜索" limit=5          → 返回图标名、别名与可选变体（如 filled/duotone）
icon emit name="search" target="raw"    → 返回可直接粘贴的 SVG 标记
```

`target` 省略时按 `raw` 出码；`raw` 输出裸 SVG，`colibri` / `dsh-plugin` / `whale` 是三个项目的出码约定。手绘 16 网格图标用 `path="M…" grid=16 linesOnly=true`（只许直线与 45°，违规直接报错）；`path` 给 `.json` 图标集或 `.svg` 目录时一次出整套，`ts="tui"` 直接把整套换成 `name: tui('M…')` 的 TS 条目，`find set="icons.json"` 先查项目自带词库。

**图标要长得像你的界面**：库给的是语义与路径，能拉齐的是描边粗细、端点/拐角、容器与栅格（`caps` / `join` / `strokeWidth` / `container` / `inset`）；「曲线换折线」「改比例」改不动，那种情况给 `path` 自绘、让工具负责出码与 `linesOnly` 校验。项目已有图标集就先指向它（`path` / `set` 收 `.json`、`.svg` 目录和项目自己的 `icons.tsx` 字典）。边界与四条经验见[图标出码](https://github.com/ikeyuchen/dsh-visualkit/blob/main/docs/icon-emit.md)的「适配既有 UI 语言」。

### 2. 定一套风格规格

```text
style skin="swiss-minimal" format="css"
```

得到 `:root` 下的 token、骨架步骤与禁用清单，粘进页面的 `<style>` 即生效。`format` 可选 `css` / `json` / `tailwind` / `motion`；token 覆盖与机制层见[风格参考](https://github.com/ikeyuchen/dsh-visualkit/blob/main/docs/style-reference.md)。

### 3. 出一张图

```text
render action="svg" svg="icon.svg" out="icon.png" width=256
```

把上一步的 SVG 存成 `icon.svg`（也可直接传 `svg="<svg…>"` 内联标记）。`out` 必填，父目录不存在会自动创建；产出 PNG 透明底保留，`sizes=[256,128,64] ico=true` 可一次出多尺寸与 `.ico`。整页截图用 `render action="html" html="page.html" out="shot.png" fullPage=true`。细节见[渲染与截图](https://github.com/ikeyuchen/dsh-visualkit/blob/main/docs/rendering.md)。

### 4. 验收改完的结果

```text
review action="auto" root="src/"        → 可读性 + 审美两份 0–100 分，各带逐条 fix
```

`auto` 按路径判介质：目录 / 源码 → `source`，`.png|.jpg|.webp` → `image`，`.svg` → `svg`。分数越低越好：先修 `error`，`clean` 区间停止优化。判据与阈值见[AI 味](https://github.com/ikeyuchen/dsh-visualkit/blob/main/docs/ai-look.md)、[排版规则](https://github.com/ikeyuchen/dsh-visualkit/blob/main/docs/layout-rules.md)。完整改造案例见[工作流](https://github.com/ikeyuchen/dsh-visualkit/blob/main/docs/workflow.md)。

## 五个工具

| 工具 | action | 作用 |
|---|---|---|
| `icon` | `find` / `emit` / `check` | 检索 lucide 2029（官方 tags + 43 类目）与 tabler 6302，支持中英同义词；按项目约定出码，`style` 有 9 种预设、4 个 target；`check` 按声明语言体检整套图标（曲线 / 非 45° / 落点 / 贴边 / 居中），报 `文件:行` |
| `render` | `html` / `svg` | `svg`：SVG→PNG（透明底、多尺寸、ICO）；`html`：HTML→PNG（整页 / 视口 / **单个元素** / **同页多视口**、设备像素比），`html` 可给目录或数组一次出一整套；两条线都必须显式给 `out` |
| `review` | `auto` / `source` / `image` / `svg` | `source`：可读性（字体系统、行高、行长、对齐；S 码）与审美（21 项 AI 味指标）两份分并列，每条 finding 带**那一行源码**与可执行补丁，`changed` 只审刚改过的文件，`allow` / `ignore` 认 S/G/P 码；`image`：截图构图体检（传目录则批量：均分、离群、跨图栅格一致性）；`svg`：量成品文字几何 |
| `tidy` | `scan` / `spacing` / `font` / `leading` / `radius` / `text` | 前五个是机械收敛（间距网格、字号阶梯、行高、圆角），`text` 是上下文感知的文本改写；默认只出清单不写盘 |
| `style` | `format=css` / `json` / `tailwind` / `motion` | 8 皮肤 × 6 骨架 = 48 组合：token + 结构配方 + 分层禁用清单；`motion` 出交互原语层 |

`tidy` 的四个收敛动作分别保留什么：

| action | 收敛什么 | 保留不动 |
|---|---|---|
| `spacing` | `margin/padding/gap` → 4px 网格 | 0.5/1/2px（描边与微调）、负值只调幅度不改方向、裸 `0` |
| `font` | `font-size` → 给定阶梯 | 平局取大的那档（往小缩会让中文变糊）；组件里的 Tailwind 任意值字号一并收敛 |
| `leading` | `line-height` → `1.5 / 1.6 / 1.8` | 标题级一律不动、`<1.2` / `>2.2` / `px` / `var` |
| `radius` | `border-radius` → `2 / 4 / 8 / 12` | `50%`、`0`、`≥100px`（胶囊）、单角属性、多值简写 |

默认 dry-run，`write=true` 才落盘；注释与字符串里的数字不动，`var()/calc()/%/em/rem/auto` 不碰。规则选型与实测数据见 [css-normalization](https://github.com/ikeyuchen/dsh-visualkit/blob/main/docs/css-normalization.md)。

`text` 的两条边界：定位模式的主计数只算**文本节点**里的处数，属性值 / 脚本 / 注释里的同类字符另起一行说明（改那里无效，还可能把 `class="…"` 改坏）；`pairs` 一条都没匹配上时直接报错并列出缺的原文，不返回「改 0 处」。

`scan` 报越网格间距时直接给就近两侧目标（`10px×2→8/12`），不用自己算；组件里的 Tailwind 任意值字号（`text-[11.5px]`）单独报一行，`action=font` 会连同 CSS 的 `font-size` 一起收敛，`*.test.*` / `*.spec.*` 不动。`root` 指到只有组件的目录也能扫（不会报「没有可处理的 CSS/HTML 文件」），而 `spacing` / `leading` / `radius` 这类纯 CSS 动作会明确说明只处理 CSS/HTML；`root` 或 `html` 路径不存在时给中文提示，不是裸 `ENOENT`。

`review action=source` 的 `S1` 命中时附带可直接粘贴的修复模板（5 档 `:root` token + 一条 `tidy action=font` 命令 + 需就近归并的档位），每条 finding 还给出「修完这条 24→18」的分数预期：

```css
:root {
  --fs-xs: 10.75px;
  --fs-sm: 12.25px;
  --fs-base: 13.5px;
  --fs-md: 17.5px;
  --fs-xl: 20.25px;
}
```

套用顺序：写 token → `tidy action=font scale="10.75,12.25,13.5,17.5,20.25" write=true` → 重跑 `review action=source` 看分数变化。

**每条 finding 自带那一行源码与行级补丁**，不用再 read 一次文件去找行：`S1`（字号梯级）给可粘贴的 `:root` token 块，`S2`（最小字号 error）与 `S3`（行高）给 `from → to` 的单行改法——只在那一行里能**唯一**定位到该声明时才给，一行写了两个同名声明、或值走 `var()` 时不猜：

```text
[ERROR] S3 @page.html:3 — 正文行高过紧：line-height / font-size = 1.28（建议 1.5–1.8）
    │ body{font-size:13px;line-height:1.28}
    改这一行 page.html:3：line-height:1.28 → line-height: 1.6
```

**`changed` 只审刚改过的文件**：模型的工作单元是「我刚改的这几个文件」，不是整个仓库。`changed=true`（60 分钟）或给分钟数，按 mtime 过滤，报告里写明「最近 30 分钟内改过的 1/2 个源码文件」；窗口内没有改动时给 `S0` 说明是没扫到，不是「干净通过」。不走 git，所以非 git 目录也能用。

**元素级截图**：`render action=html html=page.html out=card.png selector=".card"` 只截该选择器命中的第一个元素（同页多个命中会在结果里回报命中数）。实现方式是保持原视口宽截整页、再用 vendored resvg 按盒子 1:1 裁出来——不是改 `--window-size`（那会改变布局宽度，截出来的图与真实页面不一致）。

**同页多视口**：`width` 给数组就是「一张页面按多档宽度各出一张」——`render action=html html=page.html out=.tmp/views width=[1440,1024,390] fullPage=true` 会得到 `page-1440w.png` / `page-1024w.png` / `page-390w.png`。每档都按自己的视口重新布局（不是缩放同一张），窄档换行更多、图更高。`out` 给目录（文件名带档位）或给等长数组；一页 × 多宽与多页 × 多宽不能同一次调用里混（会报错让分开）。

批量审查：真实一轮 UI 审查拍出来的是一组截图，不是一张。截图目录按文件名排序（最多 24 张），把「逐张看」换成「先看分布与离群，再看单张」：

```text
# 一组截图的审美分布 + 跨图一致性（背景 / 列栅格）+ 离群图
review action="auto" root="shots/"

# 一组截图的构图均分 + 离群 + 跨图栅格一致性
review action="image" root="shots/"
```

读不了的图只跳过并点名，不中断整批；批量仍是位图口径，字号体系 / 间距网格 / 图标成套性要看源码。

## 工具面固定，不占额外上下文

5 个工具**总是全部装载**，没有档位开关：任何配置下都注册 `icon`、`render`、`review`、`tidy`、`style`，顺序固定。

常驻开销合计 **3048 字符 ≈ 762 token**（5 个工具描述 + 全部参数说明 + 提示段），上限 3100，由 `npm run release:check` 卡，超了就不能发版。

## 配置

| 键 | 默认 | 说明 |
|---|---|---|
| `findLimit` | `12` | icon find 默认条数 |
| `iconPacks` | `["tabler"]` | 装载的可选图标包（lucide 始终内置） |
| `browserPath` | `""` | `action=html` 用的浏览器路径（空 = 自动探测） |

## 命令行：把体检接进 CI

`review` 的判据不只在工具里——需要门禁时不必接模型，直接跑命令行读退出码：

```powershell
npx dsh-visualkit review src/                # 退出码 1 = 有 error 级问题
npx dsh-visualkit review shot.png --json     # CI 里自己算门禁
npx dsh-visualkit review src/ --ignore S2    # 先放行一条，剩下的照报
```

| 退出码 | 含义 |
|---|---|
| `0` | 没有 error 级 finding（warn / info 不影响——门禁不该被噪声顶红） |
| `1` | 有 error 级 finding，或有读不出来的图 |
| `2` | 用法错误或执行异常（写错的参数不会伪装成通过） |

选项：`--json`、`--action auto\|source\|image\|svg`、`--changed [分钟]`、`--profile`、`--allow a,b`、`--ignore a,b`、`--render`、`--width` / `--height`、`--browser`、`--limit n`。

`--changed` 与工具的 `changed` 同一口径（按 mtime 取窗口内的文件，`--changed` 默认 60 分钟、`--changed 30` / `--changed=30` 给分钟数）：本地「改完自检」和 CI 里都少扫一大半文件，输出第一行会写清扫了几个。

判据与 `review` 工具是同一份代码（`lib/review.js`），不会出现「工具说没问题、CI 说有问题」的两套口径；`--json` 就是工具返回的完整报告。

## 数据与许可

| 数据 | 内容 | 许可 |
|---|---|---|
| `data/lucide-icons.json` | lucide：2029 图标 + 289 别名 + 官方 tags + 43 类目（0.9 MB） | ISC |
| `data/packs/tabler.icons.json` | tabler：6302 图标（2.0 MB） | MIT |
| `vendor/morphicons*.iife.js` | morphicons 形变引擎（100 KB，供 `icon emit` 做引擎级形状校验） | MIT |
| `vendor/resvg/` | resvg-js JS 层 + win32-x64 原生绑定（4.3 MB） | MPL-2.0 |

版本号、逐项许可与署名要求见 [THIRD_PARTY.md](https://github.com/ikeyuchen/dsh-visualkit/blob/main/THIRD_PARTY.md)。

## 测试

```powershell
npm test               # 全套功能测试（node:test），本机 windows 约 30 秒
npm run test:spec      # 同上，spec 风格逐条列出
npm run test:coverage  # 同上，量 lib/ 覆盖率并校验阈值（行 94 / 分支 86 / 函数 93，需全量用例）
npm run test:pack      # 只跑发布边界（真 npm pack → 解包 → 用拆包副本跑一遍）
npm run corpus:doctor  # 样本契约：仓库内样本在不在、lock 一不一致、有没有游离文件
npm run selfcheck      # 拿样本跑一遍，只报「以前不报、现在报」的规则（防误报回归）
npm run check:docs     # 文档门禁：登记/链接/命令/措辞/CHANGELOG 结构（约 0.1 秒）
```

CI 在 windows 与 ubuntu 都跑整套；非 win32 平台渲染用例自动 skip。文档门禁与静态发布检查在 ubuntu 作业里跑，覆盖率门禁在 windows 全量作业里跑。测试分层与文件映射见[架构文档](https://github.com/ikeyuchen/dsh-visualkit/blob/main/docs/ARCHITECTURE.md)。

**样本从哪来**：仓库内 `corpus/` 放合成、脱敏的单文件样本（历史形态与回归样本），本机真实项目只作为可选覆盖；样本缺失、内容被悄悄改、或文件没登记，都会让 `corpus:doctor` 与 `npm test` 直接失败，不会静默跳过。契约、字段与「怎么加一个样本」见[样本契约](https://github.com/ikeyuchen/dsh-visualkit/blob/main/docs/corpus.md)。

## 边界

- **不做像素级图像处理**：没有裁剪、滤镜、调色，也没有图层合成与图差。需要这类能力用 `dsh-imagekit`（造新图）；`dsh-visualkit` 管「让图和界面好看」。
- **不联网**：除 `action=html` 调用本机浏览器外，所有产物都在本地生成。
- **审查只报可核实的**：`image` 模式无 OCR，不量字号；`svg` 模式不量 `<g transform>` 内的文字（计入 `unmeasured` 并提示）。
- **`review` 的 emoji 规则按字符扫描**：注释、文案、状态标记里的 emoji 也会报；测试与样本目录默认跳过。
- **字体靠系统**：resvg 用系统字体，中文默认 `Microsoft YaHei`；换机器字体缺失会回退，不保证字形一致。
- **原生绑定是 win32-x64**：换平台需要重新 vendor `vendor/resvg/` 里对应的 `.node` 文件。

## 包信息

| 项 | 值 |
|---|---|
| 包名 / 仓库 | `dsh-visualkit` |
| 最新版本 | 见顶部 npm 徽章，或 `npm view dsh-visualkit version` |
| 许可 | MIT |
| 运行时依赖 | 无（resvg 已 vendored） |
| 可选依赖 | 本机 Chromium 系浏览器：`render action=html`，以及 JPEG / WebP 图片输入（需转码） |

## 进阶文档

| 文档 | 内容 |
|---|---|
| [能力全景](https://github.com/ikeyuchen/dsh-visualkit/blob/main/docs/features.md) | 按任务看：五个工具能做什么、边界、参数入口 |
| [工作流](https://github.com/ikeyuchen/dsh-visualkit/blob/main/docs/workflow.md) | 看见 → 判 → 改 → 再看见的完整案例 |
| [图标出码](https://github.com/ikeyuchen/dsh-visualkit/blob/main/docs/icon-emit.md) | 9 种预设、正交维度、文字与渐变、`shapes`、阴影与虚线 |
| [风格参考](https://github.com/ikeyuchen/dsh-visualkit/blob/main/docs/style-reference.md) | `style` 的 token 键、机制层与输出变量 |
| [交互层](https://github.com/ikeyuchen/dsh-visualkit/blob/main/docs/interaction-layer.md) | `format=motion` 的 8 个原语、变量表、JS 钩子与无障碍兜底 |
| [AI 味](https://github.com/ikeyuchen/dsh-visualkit/blob/main/docs/ai-look.md) | 21 项指标、位图层判据、分数口径 |
| [排版规则](https://github.com/ikeyuchen/dsh-visualkit/blob/main/docs/layout-rules.md) | 三套模式的规则集、应用外壳分档、阈值与豁免 |
| [渲染与截图](https://github.com/ikeyuchen/dsh-visualkit/blob/main/docs/rendering.md) | SVG→PNG、多尺寸与 ICO、HTML→PNG |
| [定位](https://github.com/ikeyuchen/dsh-visualkit/blob/main/docs/positioning.md) | 命名依据、场景矩阵、原语清单、能力边界 |
| [架构](https://github.com/ikeyuchen/dsh-visualkit/blob/main/docs/ARCHITECTURE.md) | 目录与模块职责、三条不变量 |
| [发布流程](https://github.com/ikeyuchen/dsh-visualkit/blob/main/docs/RELEASING.md) | 版本策略、发布通道、回滚 |

## 许可证

[MIT](https://github.com/ikeyuchen/dsh-visualkit/blob/main/LICENSE)

包内第三方资产（图标数据、vendored 引擎）的许可与署名逐项见 [THIRD_PARTY.md](https://github.com/ikeyuchen/dsh-visualkit/blob/main/THIRD_PARTY.md)。

