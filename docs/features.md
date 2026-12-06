# 能力全景

按「你要做的事」组织的一份清单：每个能力写清它做什么、什么时候用、边界在哪、细节去哪看。阈值与判据不在这里重复——它们是各专题文档的单一出处。

包名 `dsh-visualkit`，五个工具：`icon` · `render` · `review` · `tidy` · `style`。零运行时依赖；除 `render action=html` 调本机浏览器外，全部本地计算、不联网。

## 一、图标

| 能力 | 做什么 | 什么时候用 | 边界 |
|---|---|---|---|
| `icon action=find` | 在 8331 枚内置图标里按中英文、别名、类目检索（lucide 2029 + tabler 6302） | 想知道「有没有一枚叫这个的图标」 | 品牌/商标类不在库里，空结果会给三条出口 |
| `icon action=emit` | 按项目约定出码：一枚字形 / 整个 `.svg` 目录 / 项目自己的图标模块；9 种预设 + 正交参数（`paint` / `caps` / `join` / `strokeWidth` / `container` / `inset` / 渐变 / `shapes`） | 要一段能直接粘进项目的图标代码 | 能改描边风格，**改不动路径拓扑**（曲线换折线、改比例） |
| `icon action=check` | 按声明的语言（`lang`）体检整套图标：`curve` / `diagonal` / `offgrid` / `bleed` / `center`，报 `文件:行` | 项目已有一层 `icons.tsx`，要确认新加的几枚没跑偏 | 判的是几何，不是审美 |
| 批量与 TS 条目 | `path` 给目录/图标集 → 一次出整套；`ts="tui"` → 直接产 `name: tui('M…')` 字典条目 | 一次补齐 10 枚以上图标 | `.svg` 目录一次最多 24 枚；批量不接受 `outPath` |
| 16 网格手绘门禁 | `grid=16` + `linesOnly=true`：只许直线与 45°、坐标落 0.5 网格，违规直接报 | TUI / 终端类界面 | 库内字形是 24 网格，套 16 只对手绘 `path` 生效 |

细节：风格预设与全部参数见 [图标出码](icon-emit.md)；语言体检的判据与分档理由也在同一篇。

## 二、出图

| 能力 | 做什么 | 关键参数 |
|---|---|---|
| SVG → PNG | 真渲染（vendored resvg，非近似），多档宽度一次出；`sizes` + `ico` 出多尺寸与 ICO | `svg`、`out`、`width`、`sizes`、`ico` |
| HTML → PNG | 调本机 Chromium 系浏览器真渲染；支持整页、元素裁切、多视口 | `html`、`out`、`width`（可数组）、`height`、`fullPage`、`selector`、`pageScale` |
| 批量 | `svg` / `html` 给目录 → 一次出整套，文件名按输入名回填 | 目录即批量入口 |
| 元素级截图 | `selector` 命中元素后只截那一块（量盒子后裁切，不是估算） | 与 `fullPage` 同给时以 `selector` 为准 |

边界：HTML 渲染需要本机装有 Edge / Chrome / Chromium 之一，找不到会报错并给下一步，不静默假渲染。细节见 [渲染与截图](rendering.md)。

## 三、视觉审查

| 能力 | 看什么 | 输出 |
|---|---|---|
| `review action=source` | 源码里的排版与「AI 味」：字号档位、行高、行宽、间距网格、对比度、圆角/阴影/渐变/emoji/文案句式等；Rust 界面源码（gpui-kit / NSH）另有一条「源码事实」通道（见下） | 可读性分 + 审美分两份，findings 带 `文件:行`、代码片段与行级补丁，可直接落地 |
| `review action=image` | 位图界面：贴边、留白、墨迹覆盖率、对齐等版面判据 | 同样两份分 + findings |
| `review action=svg` | SVG 画布内的文字与版面（`<g transform>` 内的文字计入 `unmeasured` 并提示） | 排版分 + findings（不含审美分） |
| `changed` | 只审最近 N 分钟改过的文件，报告写明「最近的 k/n」 | 长会话里避免全量重扫 |
| `profile` / `allow` / `ignore` | 严格度档位、按规则 id 放行或跳过 | 与项目既有技术债共存 |
| `render` | 源码审查时按真实渲染量对比度（渐变/图片底才准） | 关闭时用估算口径 |

原生应用没有前端源码可审时，走 `action=image`：截图 → review → 改 → 再截图；这一层只量构图与像素事实，字号/对比度用 `action=source` / `action=svg`。

### Rust UI 源码（gpui-kit / NSH）

UI 写在 Rust 里时，`action=source` 认 `gpui_kit` / `gpui` / `nsh_core` / `nsh_base` 这些导入特征，走「源码事实」通道：只报能从源码里可靠读出的东西，不打排版分。

| 规则 | 判据 | 严重度 |
|---|---|---|
| `RUST-COLOR` | `rgb(0x…)` / `hsla(…)` 一类颜色字面量出现在主题文件之外（主题文件里是定义，不报） | warn |
| `RUST-FONT-HALF` | 字号出现半档值（11.5 / 13.5），说明在按像素手调而不是走档位 | warn |
| `RUST-FONT-SCALE` | 字号档位不在常用档（12/14/16/18/20 一类） | info |
| `RUST-SPACE-OFF` | 间距 / 尺寸 `px()` 有 ≥25% 落在 4 点档位之外 | info |
| `RUST-GLYPH` | 用文字字符（`✓` / `▾` / emoji）当图标 | warn |
| `RUST-ICON-FONT` | 图标字体码位（`\u{e921}` 这类），跨平台可能变方块 | info |
| `RUST-COPY` | 界面字符串命中 AI 套路文案（箭头 CTA、鸡血形容词、对仗句式） | info / warn |

边界：认不出框架的 `.rs` 不进这条通道，报告会明确写「未审查」而不是给一个 clean 分；注释与 `#[cfg(test)]` 里的内容不参与判定；`changed` 按 mtime 只审刚改过的 `.rs`；布局结果、实际对比度、断点与图标外观仍然只能看运行截图（`action=image`）。判据出处是两家的设计指南：[gpui-kit](https://gpui-kit.com/zh-CN/docs/design-guides.md)、[NSH](https://nsh.dev/zh-CN/docs/design-guides.md)。

判据清单、21 项指标与分数口径见 [AI 味与位图层判据](ai-look.md)、[排版规则](layout-rules.md)。

## 四、批量规整

`tidy` 六个动作，默认只报告不落盘（`write=true` 才写）：

| 动作 | 做什么 |
|---|---|
| `scan` | 看清现状：间距/字号/行高/圆角的分布与越界项，Tailwind 任意值也计入 |
| `spacing` / `font` / `leading` / `radius` | 按 4px 网格与字号阶梯收敛，幂等 |
| `text` | 文本级改写：`find`+`replace`、批量 `pairs`、整类扫描（`emoji` / `straight-quote` / `cjk-punct`），`scope` 决定动不动属性、脚本、注释 |

保留规则（哪些写法故意不收敛）见 [README 的 tidy 一节](../README.md)；选型测量见 [CSS 归一的取舍](css-normalization.md)。

## 五、风格规格

| 能力 | 内容 |
|---|---|
| 皮肤 | 8 种视觉语言（工业编辑、战术档案、复古档案、网格工作室、瑞士极简、粗野主义、静奢、几何趣味） |
| 骨架 | 6 种信息结构（档案作业、叙事长页、仪表盘、着陆页、文档型、编辑器型） |
| 输出格式 | `css` / `json`（token）/ `tailwind`（可执行）/ `motion`（交互原语层） |
| 覆盖 | `tokens` 用 `k=v` 直接改单个值；皮肤自带 4 档字号阶梯、状态与 `prefers-reduced-motion` 兜底 |

定位与 `format=motion` 的边界见 [风格参考](style-reference.md)、[动效原语](interaction-layer.md)。

## 六、工程化配套（给维护者，不进模型上下文）

| 能力 | 命令 |
|---|---|
| 样本契约 | `npm run corpus:doctor` / `corpus:lock`：仓库内合成样本必跑，本机真实项目只作加法覆盖，缺失/被改/游离文件都非零退出 |
| 误报回归 | `npm run selfcheck`：拿样本 + 本机项目跑一遍，只在「以前不报、现在报」时失败 |
| 文档门禁 | `npm run check:docs`：登记 / 坏链 / 命令 / 措辞 / CHANGELOG 结构 |
| 发布检查 | `npm run release:check`：版本三处一致、beta 阶梯、常驻预算、依赖、必需文件、样本齐备、文档 |
| 打包边界 | `npm run test:pack`：真 `npm pack` → 解包 → 用拆包副本跑一次 |
| CLI | `bin/dsh-visualkit.mjs`：`review` 的退出码可直接当 CI 门禁 |

## 七、参数入口

工具名、参数、枚举与默认值只以 `lib/index.js` 的工具定义为事实源（核对方式见 `AGENTS.md` 的「事实源」表）。常用参数：

| 工具 | 主要参数 |
|---|---|
| `icon` | `action`(find/emit/check) · `query` · `limit` · `name` · `path` · `set` · `grid`(16/24) · `linesOnly` · `target`(colibri/dsh-plugin/whale/raw，默认 raw) · `style`(9 种) · `paint` · `caps` · `join` · `container` · `radius` · `inset` · `gradient` · `gradientAngle` · `stops` · `duoOpacity` · `shadow` · `dash` · `fillRule` · `shapes` · `size` · `strokeWidth` · `color` · `color2` · `text` · `textSize` · `ts` · `lang` · `allow` · `outPath` |
| `render` | `action`(html/svg) · `html` · `svg` · `out` · `width`(数字或数组) · `height` · `fullPage` · `selector` · `pageScale` · `sizes` · `ico` |
| `review` | `action`(auto/source/image/svg) · `root` · `profile`(balanced/strict/structure) · `allow` · `ignore` · `changed` · `render` · `width` · `height` |
| `tidy` | `action`(scan/spacing/font/leading/radius/text) · `root` · `write` · `grid` · `scale` · `probe` · `kind` · `find` · `replace` · `pairs` · `scope`(text/text+attr/all) · `out` |
| `style` | `skin`(8 种) · `skeleton`(6 种) · `format`(css/json/tailwind/motion) · `tokens` |

配置键（`Config`）：`findLimit` · `iconPacks` · `browserPath`。

## 八、边界与不做

完整的不做清单见 [定位与分工](positioning.md)；最容易误解的四条：

- **不做像素级图像处理**：没有滤镜、调色、图层合成与图差；元素级截图的裁切只用于定位。
- **不联网**：除 `action=html` 用本机浏览器外全本地。
- **审查只报可核实的**：位图模式无 OCR、不量字号；`<g transform>` 内的文字计入 `unmeasured`。
- **不改路径拓扑**：图标只能在描边风格与栅格上进参数，形状本身不重画。

## 九、运行环境

Windows x64（vendored resvg 只有 win32-x64 绑定）；Node ≥ 22.19；`render action=html` 与 JPEG/WebP 输入需要本机 Chromium 系浏览器。见 `package.json` 的 `engines` / `os` / `cpu`。
