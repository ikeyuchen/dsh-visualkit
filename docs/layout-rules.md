# 排版规则：`review action=source` 的可读性分

范围：三套模式（`ui` / `svg` / `image`）的规则集与阈值、应用外壳分档、声明豁免，以及从截图反推版式的 `profile` 与真实渲染对比度。AI 味评分见[AI 味](ai-look.md)。

三类输入、同一把尺（0–100，越低越好；可读性按严重度扣分：error 15 / warn 6 / info 2）。审美分（`review` 的 `aesthetic`）同样是 0–100 越低越好，但按规则权重归一计分，不是逐条扣分。

| 模式 | 输入 | 自动检测 | 不覆盖 |
|---|---|---|---|
| `ui` | HTML/CSS/Vue/JSX 源码 | 字号梯级与最小字号、行高比例、行长、字体家族数量、对齐、字距、中英混排空格 | 真实渲染后的换行与断句 |
| `svg` | 成品 SVG（海报/卡片/banner/信息图） | 文字层级、行距、安全区与贴边、溢出画布、文字重叠、对齐关系、最小字号（含 viewBox 缩放换算） | 字体回退后的真实字形宽度（用字符宽度模型估算） |
| `image` | 渲染后的 PNG（JPEG / WebP 需本机浏览器转码）；`root` 传目录时批量体检（最多 24 张，给均分 / 离群 / 跨图背景与列栅格一致性，坏图跳过并点名） | 内容边距与出血、密度、左右上下视觉平衡、对齐线索、分辨率 | 文字内容与对比度（无 OCR） |

`svg` 模式不需要 OCR：SVG 里本来就有 `text` 的坐标与字号，直接量真实几何；`image` 模式补「只有图没有源」的场景。三者产物结构一致（score/grade/counts/findings/metrics），可直接当门禁（如 `score < 35` 才允许交付）。

## 规则集

| 模式 | 规则 |
|---|---|
| `ui` | `S0`（无样本或无解析到 font-size，info）、`S1`–`S14` 字号梯级/最小字号（字号×字重）/行高/行长/字体数/对齐/字距/混排/标题层级/混排基线/阴影层级/响应式断点/组件状态矩阵/负外边距 · `punct-*` 12 条中文标点 · `contrast-*` 对比度 · `structure-heading-*` 标题跳级 · `structure-touch-*` 触摸目标 |
| `svg` | `G1`–`G9` 安全区/层级/行距/行长/溢出/重叠/对齐/最小字号/留白 · `contrast-*` · `structure-baseline-*` 基线网格 |
| `image` | `P1`–`P9` 贴边/边距对称/密度/平衡/对齐/分辨率/无 OCR 声明/卡片栅格一致性/列表行高一致性 |

**满血版面**（应用窗口截图）不按作品图的尺子量：`P1` 贴边与 `P2` 边距对称会被跳过，`P3` 的低覆盖率降为 info。判据是「至少三边 <2% 且最松一边 <5%」——窗口的四边都贴，但顶栏文字通常从 2–4% 开始；要求四边都 <2%，一处不满足就让另外三条 0% 变成贴边 error（实测一张 1000×705 的界面截图会被判 61/100 bad）。三边贴、另一边留 10%+ 的坏版面仍按贴边报。

## 应用外壳分档

桌面与 Web 应用的「工具栏 + 栏位」界面与文档、落地页对排版的要求不同，同一套尺子量会误报。检测到应用外壳后自动分档：

| 规则 | 文档页 | 应用外壳 |
|---|---|---|
| `S1` 字号梯级 | 最大/正文 < 1.6 → error | 降为 info（梯级偏平，仅作参考） |
| `S9` 标题层级 | h3/正文 < 1.25 → error | 降为 info（组件标题不靠字号分层级） |
| `S4` 行长 | 算 `max-width` 与根宽 | 根选择器只认 `max-width` |
| `structure-heading-first` | 文档 + 非外壳 + ≥3 个标题才判 | 不判 |

外壳判据（两条同时成立）：① 根元素满高（`height:100%` / `100vh`）或 `overflow:hidden`；② 存在 `display:flex/grid` 的布局容器。分档效果：某在线文档产品参照稿 56 → 24；Flow-Pilot（Electron 应用）66 → 27。

## 重点规则的阈值

| 规则 | 判据 / 阈值 |
|---|---|
| `S1` 字号档位 | >6 档报 warn、最大/正文 <1.6× 报 error（外壳降 info）。**应用外壳下「展示级」字号（≥1.5× 正文）不计入档位统计**——28/34 这类看板大数字与 11–16 的界面梯级是两套刻度，混在一起算会让每个正经桌面应用第一次调用就背一条不可执行的建议。非外壳的断裂 error 与 >6 档 warn 都带 `patch`：按正文推出的 5 档 `:root` token（文档页最大档保底 ≥1.6× 正文，外壳 1.5×）+ 「需就近归并」清单 + 套用顺序；应用外壳的「梯级偏平」info 不给模板（外壳字号本就密，硬拉梯级会破坏密度） |
| `S14` 负外边距 | `margin` 取负即报：用于把两块内容硬拉近会破坏间距层级 |
| `S13` 组件状态矩阵 | 有 `hover` 没 `focus` → warn（WCAG 2.4.7 AA）；≥2 个组件时给矩阵总览 info；组件间状态覆盖差 ≥2 另报 info；`active`/`disabled` 缺失不单独判 |
| `S12` 响应式断点 | 同方向差 ≤3px → warn；`max-width: X` 与 `min-width: X` 并存 → warn；两方向各 ≥2 档 → info；767 配 768 的标准互补对不报 |
| `S11` 阴影层级 | 光源方向不一致 → error；>4 档 → warn；相邻档位倍数 <1.3 → warn |
| `S10` 混排字号基线 | 阈值 1.8×；22px 大字标 + 16px 标签居中不报；典型场景如 5.42 GiB（72px 数字 + 20px 单位） |
| `S2` 字号 × 字重 | 有效字号 = 字号 × 字重系数（400→1.0 / 500→1.1 / 600+→1.2）；有效 <11 报 error、<13 报 warn。`sup`/`sub`/`small`/`code`/`kbd`/`samp`/`pre` 的 `.88em` 这类语义性缩小不算字号档，也不当最小字号（上标 10px 是排版手法，不是密排正文） |

`S1` 的 `:root` 模板示例（正文 14px、现有最大档 28px 时由 `buildTypeScalePatch` 推导；模板按正文与现有最大档算出，不保证每档之间都满足 1.6×）：

```css
:root {
  --fs-xs: 11.25px;
  --fs-sm: 12.75px;
  --fs-base: 14px;
  --fs-md: 18.25px;
  --fs-xl: 28px;
}
```

套用顺序：写 token → 把散落的 `font-size` 与 `text-[…px]` 就近改到 5 档 → 重跑 `review action=source` 看分数变化。

`punct-*` 的分类参考 [typography-audit](https://github.com/mblode/agent-skills) 的 78 条规则；对比度（WCAG 2 + APCA）与基线网格来自 [typography-skills](https://github.com/thomasguillot/typography-skills)；标题顺序与触摸目标来自 [layout-lint-mcp](https://github.com/LOsioChico/layout-lint-mcp)；覆盖度必须声明来自 [breaklint](https://github.com/godarg/breaklint)。业界常见做法是用 Playwright 量计算样式，本工具零外部进程：源码项解析声明，产物项读 SVG 真实坐标，文字宽度靠 95 字 advance 表（与 HarfBuzz 差 0.02%）。

## 覆盖度与声明豁免

报告带 `rulesRun`（覆盖标记计数，不是完整规则数：例如 S1/S2/S4/S9 共用字号条件，S7/S8/S10–S14 当前不进入该计数）与 `measured`（测了什么）。`rulesRun: 0` 表示没有可评估输入，不能把 `clean` 当作通过。

与审美分同一套语义，一个项目只需一份 `.design-intent.json`，有意偏离时写声明而不是跳过规则：

声明文件的 schema 是 `{ allow: [规则 id 或 S/G/P 码], skin, reason }`。如果项目用的是别的形状（例如 `{ intentional: [{ rule, why }] }`），报告会在审美块后打一行 `⚠ 声明文件里有 …，但不是本工具认识的 allow 数组——本次没有应用任何豁免`：这是提示你把声明改成上面的形状，不是工具没读到文件。

```json
{ "allow": ["S9", "structure-heading-first"], "reason": "h5/h6 未做组件映射，有意收敛到正文大小" }
```

`allow` 命中的规则不计分、不进 `findings`，而是记进报告的顶层 `exempted`（来自声明的另写进 `intent` 段）。`ui` 从扫描根目录读，`svg` 从 `.svg` 文件所在目录读。

## 范围收窄：`changed`

`changed=true`（默认 60 分钟）或 `changed=30`（分钟数）只审窗口内改过的源码文件，CLI 同款是 `--changed`。

1. 口径是 **mtime**，不走 git：插件对子进程的承诺只有「出图调浏览器」，而 mtime 恰好就是「刚写完这几个文件」的信号，非 git 项目也能用。代价是 checkout 重置时间戳后可能漏判——所以报告不假装全量：
2. `metrics.changed = { windowMinutes, kept, total }`，文本报告写明「范围：最近 30 分钟内改过的 1/2 个源码文件」，`total` 是**可体检文件总数**而不是命中数；
3. 窗口内没有改动时给 `S0`（info）说明「最近 N 分钟内没有改动过的源码文件」，不是「clean 通过」；
4. 扫到 ≥8 个文件却没给 `changed` 时，报告末尾提一句「只关心本次改动时可加 changed=true」——长会话最需要它却不容易想起来，提示只在「扫得多」时出现，单文件体检不打扰。

动机：全量扫一个大仓库的代价，往往比模型自己看截图还高，它就不调了。把范围压到刚改的那几个文件，调用才变成「更省事」。

## 结论落地：`snippet` 与行级 `patch`

`ui` 报告的每条 finding 带 `snippet`：`where` 指向的那一行源码原文（trim，超 160 字符截断）。模型拿到 `@page.html:8` 不必再 read 一次文件去找行。

可执行补丁（`patch`）只给三类，其余留给 `fix` 文字：

| 规则 | 补丁形态 |
|---|---|
| `S1` 字号梯级 | `{css, scale, mapping, apply}`：5 档 `:root` token 块 + 逐档就近归并清单 |
| `S2` 最小字号（仅 error，有效 <11px） | `{file, line, from, to, apply}`：把那一行的 `font-size` 提到 `14px`，**仅当原值是 px**；warn 档（11–13 有效 px）与 `em/rem` 值都**不给**——前者在密排外壳里常常是有意的，后者换成 px 会锁死「相对谁缩放」的语义 |
| `S3` 行高 | `{file, line, from, to, apply}`：把那一行的 `line-height` 改成 `1.6` |

行号指向**声明那一行**而不是选择器行（`rule.line` 只是块首）：多行 CSS 里两者不是一回事，实测 Flow-Pilot `index.css` 的 S2 因此指到 `[data-footnotes] {`，snippet 贴的是选择器、补丁也生成不出来。查找只在块内进行（遇到含 `}` 的行就停，最多看 12 行），找不到就退回块首。

行级补丁的生成条件很窄：那一行里该声明必须**恰好命中一次**，且值不是 `var()/calc()` 之类。一行写两个 `line-height`、用了 `font:` 简写、字号只以 Tailwind `text-[11px]` 出现时一律不给补丁——错补丁比没有补丁更坏。

同名的 `allow` / `ignore` 参数也可以直接传给 `review`，并且认排版侧的 `S*`、`G*`、`P*` 规则码：`ignore` 把命中的 finding 从结果里删掉并按权重和重算分数与 `counts`；`allow` 同样把规则移出 `findings` 并重算分数，但会记进 `exempted`（声明来自 `.design-intent.json` 时还保留 `intent`）。审美侧只接受它自己的 21 条规则 id，S 码传进来不会被误当成审美豁免。单个项目长期偏离时仍优先写进 `.design-intent.json`（一次声明、所有工具共用），参数适合一次性排查。

**两份分的分工**：`review action=source` 一次给两份分——可读性（S 码，管字体系统、行高、行长、对齐）与审美（21 项指标，管风格、文案）。审美侧也保留了 `type-flat`（字号档位与跳变）并计入加权分，两套分并列、不互相折算；审美 findings 带 `evidence` 与 `fix`，不按 severity 扣分。

## 渲染对比度：`ui` + `render=true`

静态解析能解析 `rgba()` 并按 alpha 合成；只有无法解析的颜色（如 `currentColor`、未解析的 CSS 变量）或渐变/图片底这类静态算不了的背景，才会给一条 `contrast-invalid`（info，说明这些对比度检查已跳过）。`review action=source root=page.html render=true width=760 height=420` 在真实像素上量；量过之后 `contrast-invalid` 会撤掉，低对比文字改报 `contrast-effective`。注意当前只有撤掉 `contrast-invalid` 的路径会重算可读性 `score`；若静态报告原本没有 `contrast-invalid`，新增的 `contrast-effective` 只进 `findings` / `counts`，不改原 `score`。

原理：同一页面渲两遍（A 正常；B 用 `*{color:transparent!important}` 把文字染透明，布局不变）→ A/B 差异大的像素是文字墨迹 → 连通域分组，域内最墨像素给文字色，同位置 B 渲染给真实背景 → 按文字色去重逐种配色报对比度。三条实现约束：不能取最小对比度像素（必然落在抗锯齿边缘）、不能按颜色聚类（边缘中间调自成一簇）、必须关 LCD 子像素渲染（彩边）。

渐变底加半透明白卡上的输出形如：

```text
[error] contrast-effective 实际渲染对比度不足：2.52:1 —— 文字 rgb(138,143,168)
        压在真实背景 rgb(75,58,185) 上（42px 墨迹）
```

同一页面上白字 9.42:1、深灰字 5.79:1 正确不报，与静态计算一致。

## 从截图反推版式：`image` 的 `profile`

| 字段 | 含义 |
|---|---|
| `palette` | 主色板 top 6 + 面积占比 |
| `columns` | 栏位与卡片的水平范围（自动排除版心间隙） |
| `rowPitch` | 行节奏（中位 pitch）；样本数见 `list.count` |
| `cards` / `cardGrid` | 卡片矩形与栅格：每张卡片的 (x,y,w,h)、列起点、列间距、行间距 |
| `vEdges` | 栏位垂直分界线（x 坐标），办公与客户端界面靠它分栏最稳 |
| `list` | 列表和表格行距及一致性：`pitch`、`count`、`uniformPct`、`outliers` |

按版面形态选读：大底色加规整栏位看 `columns` + `vEdges`；卡片栅格或渐变背景看 `cards` + `cardGrid`；表格与列表密集看 `list`。卡片阈值必须相对页面底色算：`#F6F7F9` 三通道都 ≥246，固定 246 会把整页底当卡片、连通成 2072×1414。
