# 图标出码：`icon emit`

范围：`icon emit` 的 9 种视觉预设、正交参数、文字与渐变、`shapes` 图层、阴影与虚线，以及出码 `target` 的差异。检索用 `icon find`，见 [README 的「快速上手」](../README.md#快速上手)。

## 9 种风格预设

| style | 视觉语言 | 适合 | 16px 可读性 |
|---|---|---|---|
| `outline`（默认） | 2px 线性，Feather/Lucide 基线 | 通用 UI | 可读 |
| `hairline` | 1px 细线 | 大尺寸、高档版面 | 不可读（太细） |
| `bold` | 2.8px 粗线 | 强调、图标按钮 | 可读 |
| `sharp` | butt/miter 尖角端点 | 直线型图标（加号、减号、乘号、对勾、箭头） | 可读 |
| `solid` | 填充版（tabler `-filled`） | 小尺寸最清楚、选中态 | 最佳 |
| `duotone` | 20% 填充 + 线稿 | 中层装饰、功能入口 | 勉强（双色淡） |
| `badge` | 圆角方块底色 + 反白字形 | SaaS 功能入口、设置项 | 可读 |
| `knockout` | 正圆底色 + 反白字形 | app icon 语言、头像位 | 最佳 |
| `gradient` | 渐变描边（`color` 起色，末色自动导） | 营销位、大尺寸展示 | 勉强 |

同一 heart 在 96px 画布上与 `outline` 的像素差异（用 `render` 出图后逐像素比对）：`badge` 74% · `knockout` 61% · `solid`/`duotone` 43% · `hairline` 14% · `bold` 12% · `gradient` 6% · `sharp` 0%。`sharp` 只改线端与拐角，曲线封闭字形本就无可见端点，0% 是正确行为；直线型图标（menu/plus/x）有 7–11% 差异。

其他能力：`strokeWidth` 0–64 任意字重；tabler 的 411 个 `brand-*` 品牌 logo（含微信、淘宝、github，商标仅供平台指示用途，可用 `icon find "微信"`）。渐变可用于描边或填充，也可画在容器底与 `shapes` 各层上（见下文「文字、渐变与 `stops`」）；多色组合用 `shapes` 与各层的 `color` / `stops`。

`badge`/`knockout` 用 `color` 作底色；无渐变时 `color2` 作字形色，带渐变时 `color2` 作渐变末色、字形默认白色。`colibri` 的 ICONS 字典只能表达单色 `currentColor` 的内层节点，表达不了容器与渐变。`icon find` 会标注可选版本（如 `可选 filled/duotone 版`），做 hover/active 两态时直接取对应名字。尺寸 16–48px 都用同一套 24 网格数据矢量缩放。

## 出码 target

`target` 取 `raw` / `gpui` / `nsh` / `colibri` / `dsh-plugin` / `whale`：

- `raw`（默认）：裸 SVG 标记，供自行粘贴；
- `gpui`：名字在 gpui-kit 自带的 1830 枚图标里时出 `IconName::Search`（`data/gpui-kit-icons.json` 是那份名单，按 `gpui-kit-assets` 0.12.0 的 lucide 1.43.0 生成）；不在名单里才退回 `svg().path("icons/<name>.svg")`，并说明要自备资源、别占用 `icons/` 前缀。两种都带同一个 `svg` 字段；
- `nsh`：出 `image("icons/<name>.svg")`，同样带 `svg` 字段。这是 NSH 的 Rust 元素写法；界面写在 TSX 里时图标直接用 SVG 或组件，这段只适用于 Rust 原生视图；
- `colibri` / `dsh-plugin` / `whale`：特定项目的出码约定（组件写法、文件名、导出形式）。

给 `outPath` 时，`raw` 把 SVG 写到该路径；`gpui` / `nsh` 也写 SVG（不是写片段），片段里的引用用你给的相对路径。批量出码不接受 `outPath`：`items[]` 固定有 `name` / `code`，只有 `gpui` / `nsh` 带 `svg` 与 `.svg` 文件名，`dsh-plugin` 带 `filename: "icon.svg"`；`raw` 等没有 `svg` 字段时 SVG 就在 `code` 里。

## 正交维度：风格由参数拼出

| 维度 | 取值 | 作用 |
|---|---|---|
| `paint` | `stroke` / `fill` / `both` | 绘法（`both` = 填充 + 描边两层） |
| `strokeWidth` | 0–64 | 描边粗细 |
| `caps` | `round` / `butt` / `square` | 线端（`join` 自动配对） |
| `join` | `round` / `miter` / `bevel` | 显式转角 |
| `container` | `none` / `rounded` / `circle` / `squircle` | 字形装进底色（`none` 去掉预设容器） |
| `radius` | 0–12 | 容器圆角（squircle 时是曲率） |
| `inset` | 0–0.45 | 字形在容器里的留白 |
| `gradient` | `none` / `linear` / `radial` | 渐变类型 |
| `gradientAngle` | 0–360 | 渐变方向 |
| `duoOpacity` | 0–1 | 双色底层不透明度（需填充孪生体） |
| `color` / `color2` | 任意色值 | 主色 / 渐变末色或容器内字形色 |

`style` 的 9 个名字只是预设起点，真正的视觉语言由上述维度组合而成；传了维度参数就以它为准，覆盖预设。降级会说出口：填充字形上给 `strokeWidth` 会返回 note 明说「不生效」。渐变 id 按内容哈希唯一（`ak-g-<hash>`），同一页面内联多个渐变图标不串色。

## 适配既有 UI 语言：能改什么、改不动什么

图标能不能进一个界面，取决于它长得像不像这套界面，而不是库里有没有这个词。先说清边界，免得白试：

| 项目语言 | 这个工具能不能拉齐 |
|---|---|
| 描边粗细、端点圆/方、拐角圆/尖、容器与内缩、栅格 | **能**：`strokeWidth` / `caps` / `join` / `container` / `inset` / `grid` |
| 只走直线与 45° 折角、比例与字面宽度、语义变体（PDF vs Word） | **不能**：这些在路径拓扑里，参数改不动，只能自绘或给 `path` |

```text
icon emit name="file-text" caps=butt join=miter strokeWidth=1.5 size=18   → 方角 + 发丝线（只改端点与粗细）
icon emit path="src/icons/" ts="tui"                                     → 项目已有图标集：整批读入后按同一套参数重出
icon emit path="src/icons.tsx" ts="tui"                                  → 同上，直接读项目里的图标字典
icon find query="file type" set="src/icons.tsx"                          → 先查项目自己的词库，再用通用图标补齐
```

- **语言是参数，不是库**：圆头 vs 方角、2px vs 1.5 落在 `caps` / `join` / `strokeWidth`；但「曲线换折线」不在参数里。
- **项目已有图标集时先指向它**：`path` / `set` 收 `.json`、`.svg` 目录，以及项目自己的图标模块（`.tsx` / `.ts` / `.js` 里 `"name": "M…"` 或 `name: tui('M…')` 的字典）；批量会用同一套参数重出，尺寸与描边才统一。
- **几何不兼容时就自绘，但别放弃工具**：给 `path` 你写的 `d`，让它按项目语言出码（`ts=` 直接产字典条目、`linesOnly` 校验直线约束）。这类项目里它最实在的用法是当出码器与校验器：形状自己画，参数与体检交给它。
- **品牌字标**：库里没有，也不建议用 `text`（它走系统字体填充，CJK 字重随字体漂，和 1.5 描边图标不等重）；用 `path` 写成同描边的字形。

## 语言体检：`emit` 顺带完成

出码时顺手把整套字形按声明的语言过一遍，不需要单独调用；结果挂在返回值 `audit` 上，有越界、显式声明了语言、或批量出码时才打印：

```text
icon emit path="src/icons.tsx" lang={grid:"24", linesOnly:true}   → 出码 + 逐枚体检
icon emit path="src/icons/" grid="16"                             → .svg 目录；16 栅格额外查 0.5 落点
icon emit path="M4 4h16v16H4z" lang={grid:"16"}                   → 单条内联 d
```

| finding | 触发条件 | 严重度 |
|---|---|---|
| `curve` | 用了 C / S / Q / T / A（曲线、圆弧） | `linesOnly` 时 error，否则不报 |
| `diagonal` | 线段既非轴向也非 45° | 同上 |
| `offgrid` | 坐标不在 0.5 网格（16 栅格手绘的要求） | `grid=16` 时 error，24 时不报 |
| `bleed` | 墨迹贴边：24 栅格留白 < 2，16 栅格 < 1.5 | warn |
| `center` | 视觉中心偏离画布中心：24 栅格 > 1，16 栅格 > 0.5 | warn |

**为什么分档**：`offgrid` 是 16 网格的规矩，套到 24 栅格会把库自己判成大面积违规——实测 lucide 2029 枚里，16 口径严格合规只有 8.4%，只看拓扑是 20.8%。所以 24 栅格只查拓扑，16 才查落点；`grid=16` 时审计默认按 `linesOnly=true` 判定，`linesOnly` 显式给值优先。注意**出码前的硬门禁只在显式传 `linesOnly=true` 时触发**：只给 `grid=16` 会先出码，再由返回的 `audit` 报 error。

报告带 `文件:行` 与**该行原文**；越界时给出口：拓扑不合语言的字形改不动参数，只能 `path` 自绘或换一枚拓扑兼容的字形。它还会读源码里声明的 `strokeWidth` / `strokeLinecap` / `strokeLinejoin`，与 `lang` 不一致时点名（`mismatch`），并在能机械替换时给出**行级补丁**（这组声明只在 `path` 直接指向源码模块时读取，目录批量不读）：

```text
! icons.tsx 里声明 stroke=1.5，与 lang.stroke=1.2 不一致
   → 改这一行 icons.tsx:33：1.5 → 1.2
```

补丁只在「该行里这个值只出现一次」时给（`patches[].unique`）；出现多次时只报行号并说明「替换点不唯一」，不猜。体检只读源码；只有显式给 `outPath` 时才写你指定的文件。

`path` 给**目录**时只扫两类来源：`.svg` 文件，以及文件名里带 `icon` 的模块（`icons.tsx`、`kind-icons.ts`）；跳过 `node_modules` / `dist` / `out` / `build` / `*.test.*` / `__tests__` / `fixtures`，扫描文件数在返回值的 `audit.scanned.files`（文本报告不打印这个计数）。为什么收得这么紧：实测扫真实仓库的 `src/` 会把图表路径（`path: 'M 10 80 C …'`）和测试夹具里的大矩形当成图标——45 枚「图标」全是普通代码字符串。项目若用常量拼字形（`const FILE_PAGE = 'M…'`）而不是字典，直接把那个文件指给 `path`。

图标模块的三种写法都认：

```ts
"panel-left": "M3 5h18v14H3zM9 5v14",          // 字典条目 → 名字取键
close: tui('M6 6l12 12'),                      // 键调助手 → 名字取键
const plus = tui({ stroke: ['M8 3v10', 'M4 7h8'] })   // 常量 + 数组 → 名字取常量，多条路径合成一枚
```

**登记例外**：有些字形故意破例（播放三角约 36°、AI 星芒是 2:1 尖角）。用 `allow` 放过，报告会写清放过了什么，不静默：

```text
icon emit path="packages/design-system/src/icons-tui.tsx" lang={grid:"16"} allow=["ai","resume","aiRuntime"]
→ · 已按 allow 放过 23 条：ai, resume, aiRuntime
```

`allow` 三种写法：`"ai"`（整枚放过）、`"ai:diagonal"`（只放过这一条判据）、`"diagonal"`（整条规则放过）。实测 Flow-Pilot 的 `icons-tui.tsx`（91 枚、自带 lint 与例外登记）：默认 8 枚越界，登记掉 3 枚有理由的例外后剩 5 枚，全是 0.25 坐标不在 0.5 网格上——这类就是该由项目自己决定「改坐标」还是「登记例外」的。

### 项目级声明：`.icon-language.json`

`lang` / `allow` 是**项目事实**，不该每次调用现编。放在项目根（或图标目录旁）即可，体检会从 `path` 所在目录往上找，最多 6 层，第一个命中为准：

```json
{
  "lang": { "grid": "16", "linesOnly": true, "stroke": 1, "caps": "butt", "join": "miter" },
  "allow": ["ai", "resume", "aiRuntime", "star:offgrid"]
}
```

优先级：**文件打底、调用参数覆盖**——参数里给了的键赢，`allow` 取并集。报告首行会写 `· 语言来自 .icon-language.json`，不会悄悄换口径。文件里出现未知键会在报告里点名并忽略；JSON 坏了直接说是哪个文件。

`path` 指到文件时按扩展名分工：`.json` → 图标集，`.svg` → 单枚字形，`.ts` / `.tsx` / `.js` 等模块 → 扫字典；**其它类型（HTML / CSS / Markdown）直接说不认**——HTML 里的内联 `<svg>` 也是「M…」字面量，扫进去会把 `stroke-width` 这种属性名当成图标名。

## 文字、渐变与 `stops`

`text` 给了就取代字形：用文字当图形，`7z` 的方块、字母徽章 `K`、字母组合 `AI / PDF` 都是这一类；给了就可以不给 `name`。`text` 会截到前 4 个字符（超过不报错）。`textSize` 是 24 网格单位字号，不给则按字数自动适配安全区：`min(可用宽度 ÷ 字数 ÷ 0.62, 可用宽度 × 0.92)`，并封顶 24；无容器时可用宽度为 20，所以 `K` / `AI` / `PDF` 得到 18.4 / 16.13 / 10.75。居中用 `dominant-baseline="central"`：resvg 下 cy 落在 11.93（目标 12），`middle` 会偏到 11.13。文字可与阴影、渐变、中孔（`shapes`）叠加；内容做 XML 转义，不破坏 SVG 结构。报告标题写 `text "AI"`，一眼能看出这是文字而不是画出来的圆。

用 `gradient` 出码时，根壳带 `<linearGradient>` 或 `<radialGradient>`（id 形如 `ak-g-*`，由 stops、kind 与 angle 哈希得到，不同配置不会串色），字形走 `stroke=url(#…)` / `fill=url(#…)`；有容器时渐变画在容器底上、字形默认白色。返回的 `notes` 对渐变仍统一写成 `<linearGradient>`（radial 时文案没有区分），以实际 SVG 标签为准；同 id 仍不能在同一页重复定义。非渐变的普通描边字形提示 `fill=none + currentColor`；内部自带 fill 的字形提示根壳用 `color` 承接颜色。

`stops` 数组每项为 `color` 或 `color@offset`（0–1，对齐 SVG 的 `offset`）：

```text
3 段          stops: ["#FF0000", "#FFFF00@0.5", "#00FF00"]
彩虹 6 色      stops: ["#FF0000","#FF9900","#FFFF00","#00CC00","#0066FF","#9900FF"]   ← 未写偏移自动均分
径向 4 段      gradient: radial, stops: ["#FFF","#FFD6A5@0.35","#FF6B6B@0.7","#4B1D3F"]
锐变分界       stops: ["#111","#111@0.5","#EEE@0.5","#EEE"]      ← 同偏移两色
```

不传 `stops` 时走 `color`/`color2` 两色路径，末色可自动推导；传了就以它为准，颜色不再限制 hex。没有 `spreadMethod`：渐变向量总铺满整个 24 网格盒子，一次循环覆盖全部；条纹用多停靠点加同偏移锐变更精确。

## TUI 16 网格：`grid` 与 `linesOnly`

终端界面（TUI）的图标体系通常不是 24 网格圆头描边，而是 **16 网格 + 1px 直线 + 45° 斜线 + butt/miter**：像素对齐，缩到 16px 也不发虚。两个参数让手绘图标守这套规矩：

```text
icon emit path="M2.5 4.5 6 8l-3.5 3.5M9 11.5h3.5" grid=16 linesOnly=true target=raw
```

- `grid=16`：**只对手绘 path 生效**——出码时把 `viewBox="0 0 24 24"` 换成 `0 0 16 16`，坐标不缩放（16 网格的 1 就是 1px）。库图标是 24 网格，传了也不会改，只会在 notes 里说明。
- `linesOnly=true`：出码前的硬门禁，不合规直接报错、不产半成品。四条判据：
  - 只允许 `M/H/V/L/Z`（`C/S/Q/T/A` 一律拒，曲线在 16px 下必糊）；
  - 斜线必须 `|dx| == |dy|`（45°）；
  - 坐标落在 0.5 网格上（半像素对齐）；
  - 留白 ≥1.5 单位、视觉中心偏差 ≤0.5（16 网格；24 网格是留白 2、中心 1）。

报错会把每条违规点名，例如：

```text
power：
grid=16 的直线约束没通过（1 处）：
1. 视觉中心偏了：中心点 (4.25, 8.00)，离画布中心超过 0.5
   要么改正这些点，要么去掉 linesOnly 当普通图标出码（24 网格会缩糊，不推荐）。
```

## 整套出码：`path` 给图标集，`find set=` 先查项目词库

手绘一整套图标时不用一枚枚调：

```text
icon emit path="tui-icons.json" grid=16 linesOnly=true target=raw   → 一次出整套，code 以【name】分节
icon emit path="icons/" grid=16 linesOnly=true ts="tui"              → 目录里一枚 .svg 一文件，直接产 TS 条目
icon emit path="logo.svg"                                          → 取 <path d> 合成一枚（名字取文件名）
icon find query="终端" set="tui-icons.json"                        → 项目图标集排最前，再用 lucide/tabler 补齐
```

`path` 与 `set` 都收两种来源：图标集 JSON（数组或 `{ "icons": [...] }`，每项取 `name`（或 `id`）+ `d`（或 `path`）+ 可选 `keywords` / `aliases` / `tags`），或一个「一枚一文件」的 `.svg` 目录（iconoir、Feather 这类包原样可用，文件名即图标名，并把该文件里所有 `<path d>` 合成一枚字形）。目录批量上限 24 枚。

`ts="tui"` 把结果换成可直接粘进字典的 TS 条目，`name: tui('M…')`，多枚时逐行带逗号：

```ts
term: tui('M2.5 4.5 6 8l-3.5 3.5M9 11.5h3.5'),
_2nd: tui('M3 8h10M8 3v10'),
```

`ts` 的值是项目里「一段 `d` 出一枚图标」的包装函数名（只能字母/数字/下划线）；名字不是合法标识符时换成下划线、数字开头补 `_`。库图标没有原始 `d`，从生成的 SVG 里取回再包。

批量时 `outPath` 会被拒绝——逐枚写盘会互相覆盖；不带 `ts` 时 `code` 里是拼好的多段 SVG。`items[]` 里 `raw` 只有 `name` / `code`，要自己起名落盘；`gpui` / `nsh` 另有 `svg` 与 `.svg` 文件名，`dsh-plugin` 带 `icon.svg` 文件名。

`find set=` 返回的项目图标带 `pack: "set"` 与 `hasPath: true`，报告里写「先查项目图标集 xxx」——模型会优先用项目自带的字形，而不是从 8331 个通用图标里挑一个近似的。

## 自绘、`shapes` 与深度图元

`path` 参数直接吃原始 SVG path 数据（24 网格坐标）：`icon emit path="M12 2 L22 12 L12 22 L2 12 Z" paint=fill color="#E8620C"`。`shapes` 的每一层也可以只给 `path`（此时不需要 `name`）：

```jsonc
shapes: [
  { path: "M2 20 L9 8 L13 14 L16 10 L22 20 Z", color: "#FBBF24" },   // 山
  { path: "M5.5 6 m-2.5 0 a2.5 2.5 0 1 0 5 0 a2.5 2.5 0 1 0 -5 0 Z", color: "#FDE68A" },  // 日
  { path: "M2 17 C5 14 8 20 11 17 C14 14 17 20 20 17", color: "#38BDF8", weight: 1.2 }   // 水
]
```

自绘路径会被包成与库图标同构的节点，容器、渐变、阴影、遮罩减法、旋转、逐层线宽全部照旧生效。一条路径画环或镂空：`d` 里写多个子路径，加 `fillRule: "evenodd"` 即为外套内挖，例如环 `path="M12 2 a10 10 0 1 0 .01 0 Z M12 7 a5 5 0 1 0 .01 0 Z" fillRule=evenodd`（三孔板、花窗同法）。resvg 下外圆加内圆同向时 `nonzero` 中心 α=255（实心）、`evenodd` 中心 α=0（挖空），已写成像素级测试。

**安全**：path 数据直接进 `d="..."`，引号或尖括号能破出属性注入标签，因此走白名单校验（只允许 `MmLlHhVvCcSsQqTtAaZz` + 数字 + `. , - + e E` + 空白），必须以 `M`/`m` 开头，上限 4000 字符。非法整条丢弃，不静默截断。

`shapes` 是对象数组，每个元素是一个独立图层：

| 字段 | 取值 | 作用 |
|---|---|---|
| `name` / `path` | 库内图标名 / 自绘 path（至少给一个） | — |
| `scale` | 0.02–4，相对 24 网格中心 | 整体缩放 |
| `dx` / `dy` | 偏移（网格单位，y 向上为负） | 中孔靠它避开中心字形 |
| `rotate` | 绕自身中心旋转的度数 | 场景组合；菱形孔靠旋转方孔 45° 做出来 |
| `color` | 该层独立颜色（`rgba()` / 命名色均可） | 异色角标不必绕成「容器当底」 |
| `stops` | 该层独立渐变 | 品牌美术每层可各自带渐变 |
| `gradient` | `linear`（默认）/ `radial` | 径向做球体、光晕；线性做金属、渐变条 |
| `angle` | 该层渐变角度 −360–360（默认 45） | 渐变方向 |
| `weight` | 该层独立线宽 0.1–12 | 插画靠粗轮廓加细细节拉层次 |
| `fillRule` | `nonzero`（默认）/ `evenodd`（多子路径挖孔） | 自绘层的填充规则 |
| `subtract` | `true` = 从整个合成里挖掉（`<mask>`） | 环、吊牌孔、斜切角、镂空 |

未写的字段走默认值；写了但越界（如 `scale: 99`）整条丢弃，不静默夹到边界。`subtract` 不作用于文字，文字画在 mask 之外。每层渐变用 `objectBoundingBox` 坐标，自动适配该层包围盒。

深度与虚线只给图元，不提供「微拟物」「液态玻璃」这类风格名：

| 参数 | 适用 | 作用 |
|---|---|---|
| `shadow` | `icon emit` | CSS box-shadow 语法：逗号分隔多阴影，`inset` 内阴影，颜色任意 |
| `dash` | `icon emit` | `stroke-dasharray`（数组，按 24 网格单位） |

双光源微拟物写 `4px 4px 8px #A3B1C6, -4px -4px 8px #FFFFFF`，内阴影写 `inset 0 3px 6px rgba(0,0,0,.4)`，高程体系写 `0 1px 2px rgba(0,0,0,.12), 0 8px 24px rgba(0,0,0,.2)`，技术图虚线写 `dash: [4, 2]`。

resvg 约束：`feDropShadow` 无效，外阴影改用模糊的偏移副本；`feMorphology`（spread）无效，`shadow` 的第 4 个数值忽略，并在 notes 里说明。
