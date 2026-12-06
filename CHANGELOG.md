# Changelog

记录用户可见的变更；格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

## [0.7.0] - 2026-12-07

Rust 侧的判据修到能读懂 gpui-kit 的真实写法：间距不再把宽高算进去，`.p_6()` 这类步长方法进分母，图标出码直接给 `IconName`。

### Added

- **`icon target=gpui` 命中名单时出 `IconName::Search`**：名字在 gpui-kit 自带的 1830 枚图标里（`data/gpui-kit-icons.json`，按 `gpui-kit-assets` 0.12.0 / lucide 1.43.0 生成，与 0.11.0 名单相同）就出枚举，不用自己放 SVG、不用注册 AssetSource；不在名单里才退回 `svg().path("icons/<name>.svg")` 并说明要自备资源、别占用 `icons/` 前缀。
- 文案载体新增 `Label::new("…")` / `Text::new("…")`：RepoDeck 49 条、Flow-Pilot 154 条（其中 3 处 `✓`/`▾` 字形当图标）、Colibri 15 条此前完全读不到。
- Rust 通道的 `spacing` 指标拆出 `steps` / `literals`，新增 `sizes` 指标（宽高与定位的 `px()` 计数）。

### Fixed

- **`RUST-SPACE-OFF` 不再把宽高当间距**：`.w(px(22.0))` 这类尺寸被算进「间距不在 4 点档位」，Colibri 因此被报 13/28（样本是 `w(22)`、`h(22)`、`w(9)` 的图标尺寸）。现在间距只含 `.p`/`.gap`/`.m` 一族，尺寸单独统计且不判网格；RepoDeck 从「58 处 / 11 处离网格」变成「214 处（步长 213）/ 0 处离网格」。
- **`.p_6()` / `.gap_2()` / `.p_1p5()` 步长方法计入间距**（N×4px，半档 +2px）：RepoDeck 208 处主要写法此前一条都读不到，「间距合规」对它等于没审。
- `venv` / `.venv` / `virtualenv` / `site-packages` / `__pycache__` / `_static` 不再参与扫描：Echo 的 `engines/*/venv` 里 streamlit / normalize 的第三方 CSS 与导出的 Sphinx 文档静态资源都被当成项目样式，一份仓库报出 60 条 finding。
- Rust 通道与 HTML/CSS 通道共用 `lib/skip.js` 的跳过判据，不再各写一份。
- 主题文件识别补 `typography` / `spacing` / `dimension` / `type-scale` 这类拆分命名。

## [0.6.0] - 2026-12-07

`render action=html` 的 `selector` 现在 Firefox 也能做：不再为了元素级截图退回 Chromium。

### Changed

- **元素盒子改由像素标记测量**（Firefox）：量盒子那一趟把页面内容设为 `visibility:hidden`，给命中的元素描一圈 2px 品红边框，顶部用红点记录命中数；截图后按品红包围盒得到盒子，1:1 裁剪。命中 0 与 0 尺寸都有和 Chromium 一致的报错。
- 引擎只剩一处必须 Chromium：`pageScale ≠ 1`（Firefox 无头截图固定 1x）。`selector` 不再是切换理由。
- 文本回报会说明盒子是「按像素标记量」还是「按 DOM 量」。

## [0.5.2] - 2026-12-07

### Fixed

- 不再对 Chromium 执行 `--version` 探测：Windows 上 `msedge --version` 不打印版本，还可能以默认 profile 拉起用户日常的 Edge（后台常驻的 `--no-startup-window` 进程）。`engineVersion` 只对 Firefox 回填，Chromium 的文本只显示引擎名。

## [0.5.1] - 2026-12-07

### Fixed

- 主题字号收集漏掉 `badge` / `metric` 这类角色名：RepoDeck 的 11 / 28 档没进 `theme.fontSizes`，会让走主题的字号被误判成「不在档」。现在认 `BADGE` / `METRIC` / `NUMBER` / `KPI`，RepoDeck 收到 11/12/13/14/16/28/34。

## [0.5.0] - 2026-12-07

面向 Rust UI 的三件事：审查会读项目自己的主题档位，图标能直接出 gpui / nsh 片段，报告会指向应用自带的截图入口。

### Added

- **Rust 主题感知**：`review action=source` 从 `theme.rs` / `tokens*.rs` 里收项目声明的字号与间距档位（`const TEXT_BODY`、`fn body() -> Pixels { px(14.0) }` 等写法），UI 字面量不在档时报 `RUST-FONT-THEME` / `RUST-SPACE-THEME`；报告额外给 `theme` 指标（声明档位、`theme()` 调用数）。
- **`icon target=gpui|nsh`**：出 `svg().path("icons/x.svg")` / `image("icons/x.svg")` 片段，同一枚 SVG 放在返回值 `svg` 字段；给 `outPath` 时落盘的是 SVG 而不是片段。
- **截图入口提示**：`Cargo.toml` 里声明了 `snapshot` / `frame-shot` 时，Rust 审查报告会提示「改完直接用它出图，再 `review action=image`」。

### Fixed

- Rust 扫描跳过点目录（`.tmp`、`.git`）：RepoDeck 的 `.tmp/research` 里 vendored 的 gitbutler 源码会被当成本项目，误报 `RUST-GLYPH`。跳过后面向源码的扫描从 213 个文件降到 18 个。

## [0.4.3] - 2026-12-07

Rust 项目根不再被设计稿 HTML 抢走：带 `Cargo.toml` 时优先 `RUST-*` 源码事实通道。

### Fixed

- `review action=source` 指向 Rust 仓库根时，此前只要目录里出现 `docs/design/*.html` 或 `.tmp/` 里的设计稿就会退回 HTML lane，把几百份设计稿当产品界面扫（实测 RepoDeck 600 个文件、Flow-Pilot 84 个）。现在 `Cargo.toml` 在目标、父级或祖父级时优先 Rust 通道；没有 Cargo 的混合目录（如 Tauri 的前端才是 UI）仍交给 HTML lane。
- 实测效果：RepoDeck 根从 600 个 HTML 文件变为 213 个 `.rs`（约 1 秒），Flow-Pilot 从 84 个变为 35 个。

## [0.4.2] - 2026-12-07

`icon` 的 `action=check` 并入 `emit`：出码时顺带按声明语言体检，不再单独占一个 action。

### Changed

- `icon emit` 在出码后自动体检，结果挂在返回值 `audit` 上；有越界、显式声明了语言、或批量出码时才打印，单枚干净图标不多一行。
- `lang` / `allow` 的说明改为 emit 口径；体检仍读 `.icon-language.json`（文件打底、参数覆盖、`allow` 取并集）。

### Removed

- `icon action=check`：从发布到现在 0 次真实调用，入口并入 `emit`。项目图标集的逐枚体检、`allow`、行级补丁能力都保留，只是不再有独立调用。

### Fixed

- 图标集里的坏字形（如不认识的 `B` 命令）在出码阶段就点名报错，不再只剩一句「收到空值」。
- 项目 `.icon-language.json` 里声明的 `grid` / `linesOnly` 不再被 emit 的默认 24 栅格覆盖：只有显式传 `grid` / `linesOnly` 才覆盖文件。

## [0.4.1] - 2026-12-06

`render action=html` 支持双引擎：默认优先 **Firefox（Gecko）**，Chromium 系（Chrome / Edge）作为后备；`selector` 与 `pageScale ≠ 1` 自动切到 Chromium，因为 Firefox 无头模式不输出 DOM、截图也固定 1x。返回值新增 `engine` / `engineVersion`，文本回报“渲染引擎：Firefox 161.0.1”。

### Added

- `render action=html` 增加 Gecko 适配：`--headless --profile <临时目录> --screenshot=` 的调用方式与 Chromium 分开封装；整页高度统一走哨兵像素（不再依赖 `--dump-dom`）。
- 引擎探测顺序：Firefox → Chrome → Edge（Windows），macOS / Linux 同样先 Gecko 后 Chromium；`browserPath` 手填路径时按文件名推断引擎。
- 每次渲染前清理超过 6 小时的 `dsh-chrome-*` / `dsh-ff-*` / `dsh-measure-*` 临时目录（Windows 上句柄占用会让收尾失败，实测会攒到几百 MB）。

### Changed

- `render` 的文本回报从“浏览器路径”改成“引擎 + 版本”；同一页面在 Gecko/Blink 下的度量可能差 1px，图是谁出的一眼可查。

### Fixed

- 显式 `browserPath` 指向 Firefox 又要求 `selector` / `pageScale` 时，明确说明需要 Chromium，不再回退出一张错位图。

## [0.4.0] - 2026-12-06

工具面从 5 个收敛到 3 个：删掉从未在真实项目里被调用过的 `tidy` 与 `style`（含 8 皮肤 × 6 骨架模板、motion 层）；剩下的 `icon` / `render` / `review` 都有真实使用。同时修掉 Edge 154 下 HTML 整页截图失效的问题。

### Added

- **`review action=source` 支持 Rust 界面源码（gpui-kit / NSH）**：认 `gpui_kit` / `gpui` / `nsh_core` / `nsh_base` 导入特征，走「源码事实」通道，报 `RUST-COLOR`（主题文件之外的 raw 颜色）、`RUST-FONT-HALF`（11.5 / 13.5 半档字号）、`RUST-FONT-SCALE`、`RUST-SPACE-OFF`（间距不在 4 点档位）、`RUST-GLYPH`（文字字符当图标）、`RUST-ICON-FONT`、`RUST-COPY`（套路文案）。不打排版分，注释与 `#[cfg(test)]` 不参与判定，主题文件里的颜色按定义处理；认不出框架的 `.rs` 不硬套规则。判据取自两家的设计指南。

### Changed

- `review action=image` 在 clean 截图上只回一行（构图/审美分数 + 一句边界），有 finding 才展开；一张正常的运行截图不再为「没有发现」付整段说明。
- `icon emit` 批量出码（项目图标集 / `.svg` 目录）时附一行 `icon check` 提示，并带上同一个 `path`；项目里有 `.icon-language.json` 时按它复核。
- 工具面 5 → 3（`icon` / `render` / `review`），常驻预算 3094 → 2.4k 左右；提示段不再列已删除的工具。
- `review` 的 S1 字号补丁不再让用户去跑 `tidy action=font`，改成「把散落 px 就近改到阶梯值」。

### Removed

- **`tidy`**（`scan` / `spacing` / `font` / `leading` / `radius` / `text`）：删除 `lib/css-rewrite.js` 与 `lib/html-context.js`。依据是会话日志：1143 个会话里插件自用之外 0 次调用；`review` 的 finding 已经带行级补丁，模型直接改文件，不需要多一轮「扫描→选动作→落盘」。
- **`style`**（8 皮肤 × 6 骨架、`format=css|json|tailwind|motion`）：删除 `lib/style.js`。同样 0 次真实调用（213 个会话可见却没人用），它只服务「从零开始挑一套视觉语言」这个很小的场景；架构上 UI 已转向 Rust，CSS token 输出落不了地。
- 随之删除三篇文档（`docs/style-reference.md`、`docs/interaction-layer.md`、`docs/css-normalization.md`）与 66 条相关测试。

### Fixed

- `review action=source` 对非 UI 单文件（Rust / Go 等）不再运行审美规则：此前会把 `format!("{from} → {to}")` 这类代码字符串当成界面文案，报出 `ai-copy`。现在只回 `S0`。
- `review action=source` 扫不到任何 UI 源码时不再回「2/100 clean」：那会被读成「看过了，没问题」。现在明确写「未审查（0 个文件）」并给出下一步（指向前端源码，或发运行截图走 `action=image`）。
- 本机专用样本目标（`flow-pilot` / `echo` / `colibri`）没配置时不再退回仓库根扫描：此前 `selfcheck` 会把插件自己当成 Flow-Pilot，报出整屏假回归（emoji / 紫渐变 / fake-stat 等）。现在按 `unconfigured` 跳过并提示未配置。
- **HTML 整页截图在 Edge 154 上恢复**：该版本起 `--dump-dom` 不再输出任何 DOM，`fullPage` 因此全部失败。现在改用「在 `</body>` 前放 1px 品红哨兵，截图后按像素找它」来量内容高，与本机浏览器的命令行输出行为解耦；元素模式（`selector`）仍需要 DOM，浏览器不支持时明确报错并给替代路径，不裁一张位置错误的图。
- HTML 渲染收尾不再因临时目录被浏览器短暂占用（Windows 上 `rmSync` 报 EPERM）而把已成功的渲染判成失败。
- 连续启动两个 headless 实例偶发「退出码 0 但没有图」（实测 width 数组连拍必现第二张）：换一个 profile 自动重试一次。

### Docs

- 工具面收缩后重写 README、能力全景、定位、工作流与架构文档：删掉 `tidy` / `style` 的章节与示例，常驻预算按实测更新。
- 描述文案审计：`package.json` 与中英 locale 的插件介绍改成正向表述并写清边界（渲染本地完成，仅 HTML→PNG 调本机浏览器），不再出现「零外部进程」与「需要浏览器」自相矛盾；`icon` 描述补上 `check`，`review` 描述写明只有 source/shot 给两份分；`allow`、`pairs`、`size`、`linesOnly` 等参数说明改到能照着用。
- 删掉已废方案与过程叙事（`composite` / `asset` / `diff`、旧工具名、旧阈值口径）；README 的元素截图、多视口与批量审查细节改由 `docs/rendering.md` 与 `docs/layout-rules.md` 承接，同一件事只留一个出处。
- `docs/RELEASING.md` 纠正发布通道说法：`npm publish` 仍可直接发布，`npm stage publish` → `npm stage approve` 才需要浏览器 2FA；通道状态改为用 dist-tags 现查，不写死在文档里。
- CHANGELOG 日期分隔符改为 Keep a Changelog 的 ` - `，清掉多余空行；包体积按实测（tarball 约 3 MB / 解包约 8 MB）。

## [0.3.0] - 2026-11-28

两件事：按 1032 个会话的图标使用数据把 `icon` 从「图标库」改成「图标语言层」（库没动，动的是入口与体检能力）；把文档与版本阶梯做成门禁，这两类漂移不再靠人记。

### Added

- **`icon action=check`：图标语言体检**。给它项目自己的图标模块（`.tsx` / `.ts` / `.js` 字典）、`.svg` 目录、`.json` 图标集，或一条内联 `d`，它按 `lang` 声明的语言逐枚报：`curve`（曲线/圆弧）、`diagonal`（非轴向非 45°）、`offgrid`（不在 0.5 网格）、`bleed`（贴边）、`center`（视觉中心偏），带 `文件:行` 与**该行原文**；越界时给出口（拓扑不合语言的字形改不动参数，只能 `path` 自绘）。还会读源码里声明的 `strokeWidth` / `strokeLinecap` / `strokeLinejoin`，与 `lang` 不一致时点名，并在能机械替换时给**行级补丁**（`改这一行 icons.tsx:33：1.5 → 1.2`）；该行里同一个值出现多次时只报行号并说明替换点不唯一，不猜。`check` 全程只读，不写项目文件。
- `check` 支持**目录**：只扫 `.svg` 与文件名带 `icon` 的模块，跳过 `node_modules` / `dist` / `out` / `build` / `*.test.*` / `__tests__` / `fixtures`，报告首行写清扫文件数。收得紧是因为实测：扫真实仓库的 `src/` 会把图表路径与测试夹具当图标，45 枚「图标」全是普通代码字符串。
- `check` 支持 `allow` 登记例外：`"ai"`（整枚）、`"ai:diagonal"`（单个判据）、`"diagonal"`（整条规则）。放过的条数会在报告里写出来，不静默。实测 Flow-Pilot 的 `icons-tui.tsx`（91 枚、自带 lint 与例外登记）：默认 8 枚越界，登记掉 `ai` / `resume` / `aiRuntime` 三个有理由的例外后剩 5 枚。
- **项目级语言声明 `.icon-language.json`**：`lang` / `allow` 从每次调用参数搬进项目。`check` 从 `path` 所在目录往上找（最多 6 层），**文件打底、参数覆盖**，`allow` 取并集；报告首行写明「语言来自 .icon-language.json」。未知键点名后忽略，JSON 坏了直接说是哪个文件。
- **`npm run selfcheck` 纳入图标体检**：每个目标额外跑一次 `icon action=check`（默认口径，项目有声明就用声明），基线里每目标多一个 `icons` 键（`glyphs` / `failing` / `codes`）。新出现的 finding 类别、或越界枚数变多，都算噪声回归。基线已刷新（10 个目标；实际有图标的只有 Colibri：13 枚 / 26 条 warn）。
- **判据分档（有意为之）**：`grid=24` 只查拓扑，`grid=16` 才查 0.5 网格落点。实测依据：同一套 `checkGlyph` 下，lucide 2029 枚在 16 口径「严格合规」只有 8.4%，只看拓扑是 20.8%——不分档会让 24 栅格项目第一次体检就满屏违规。
- **文档门禁** `tools/check-docs.mjs` + `npm run check:docs`（六项）：`docs/` 下每篇都要在 `AGENTS.md` 登记（反向也查）、相对链接与指向本仓库的绝对链接都要落到真实文件、写到的 `npm run` 脚本与 `node` 入口必须存在、不许出现本机绝对路径、不许出现计划态措辞、CHANGELOG 标题前要有空行且日期降序且首条版本等于 `package.json`。`release:check` 与 CI 的 ubuntu 作业都会跑。
- **图标集直接读项目自己的图标模块**：`emit path=`、`check path=` 与 `find set=` 除了 `.json` 图标集和 `.svg` 目录，现在也收 `.tsx` / `.ts` / `.js` 里 `"name": "M…"`、`panelLeft: tui('M…')` 这类字典。依据：四个盲测会话里有两个第一反应就是把 `set` 指向 `icons.tsx`，旧实现只认 JSON，回报「不是合法 JSON」。扫不到条目时给的是可执行错误（换 `.json` / `.svg` 目录 / 直接给 name 或 path），不是解析异常。
- `release:check` 新增两项：beta 序号连续且未回退（读本地 tag，取不到 tag 时明确提示跳过，不假装通过）、`prepublishOnly` 自身仍是 `release:check && npm test`——推 tag 发布会跳过一切本地自检，只靠它兜底。
- `CONTRIBUTING.md` 新增「门禁矩阵」：每条规范指向具体的脚本或用例，判不了的显式写「评审」，不假装自动。

### Changed

- `review` / `tidy` 的描述补上领域词（`UI review` / `CSS + text edits`），保持「做什么 + 返回什么」的写法，不加否定句。
- `release:check` 新增**转正提醒**：同一 train 发过 ≥3 个 beta 却没发过正式版时提示一句（读本地 tag，不联网）。当前 `0.2.0` 就会触发——`latest` 仍是 `0.0.3`，不指定 tag 安装装到的是老版本。
- **`icon` 的描述改成讲能力与场景**：库内取一枚 / 整批读 `.svg` 目录或项目图标集 / 按 `caps`、`join`、`strokeWidth` 与预设对齐描边风格 / 自绘时给 `path` / `check` 体检。原来只有一句「检索或出码」。依据：11-13 的会话里模型调了 1 次 `find` 就整批自绘，注释写的理由是「lucide 是圆角圆头 2px，与本产品全方角发丝线不是一套几何」——而这三个维度恰好是参数。
- `path` / `set` 的描述补明用途（整批导入项目图标 / 先查项目词库）；同时压缩纯外观类参数（`container` / `stops` / `color` / `dash` / `shapes` 子项等）给 `lang` 腾预算：常驻 3069 → 3048（上限 3100，净降 21）。
- **`icon emit` 省略 `target` 时按 `raw` 出码**：旧实现硬报 `action=emit requires target`，StateDeck 那次因此白丢一轮重试；显式给非法值仍由 schema 枚举拦住。
- CI 的 ubuntu 作业新增 `check:docs` 一步（与 `release:check` 分开跑，坏了能一眼看出是文档还是包元数据）；打包边界用例的泄漏清单补上 `tools/`、`corpus/` 与未列入 `files` 的 `CONTRIBUTING.md` / `SECURITY.md`。

### Fixed

- `icon emit` 在 `filename` 为空时仍把键带进输出，文本印成「建议文件名：null」；现在不带该键。
- 图标模块扫描按「字符串以 m 开头」判字形会把普通代码当图标（`ambience: "master"`、`value: 'mac 快捷键'` 全都命中）。改为校验路径字符集与数字个数（至少 4 个数字、只含 path 命令）；实测扫 Flow-Pilot 的 `components/` 从「45 枚全越界」回到「0 枚、明确报扫描范围」。
- 图标模块扫描原本只认「键 : 路径字面量」，真实项目的 `const plus = tui({ stroke: ['M…', 'M…'] })` 一枚都扫不到（Flow-Pilot 的 `icons-tui.tsx` 就是这种）。现在三种写法都认，同一名字下的多条路径合成一枚字形；结构键（`stroke` / `fill`）不会被当成图标名。
- `check` 会把 HTML 当图标模块扫：内联 `<svg>` 的 `d` 被收进来，名字取成 `stroke-width` / `aria-hidden`（实测把 corpus 的 HTML 样本扫出 2 枚假图标）。现在只认 `.json` / `.svg` / 模块扩展名（`.ts` / `.tsx` / `.js` …），其它类型直接说不认。
- `find` 命中 0 的引导从「换个词再搜」改为可执行出口：明说品牌/商标类通常不在库里，并给 `set`（项目图标集）、`text`（1-4 字符字形）、`path`（自带 d）三条路。实测模型在 `github`、`whale` 搜不到时转去联网抓图。
- 文档漂移四处：`CHANGELOG.md` 四个版本标题前缺空行（渲染时上一节会并进下一节）；`docs/corpus.md` 的本机覆盖示例写着真实绝对路径（含用户名），改为 `<…>` 占位；`docs/RELEASING.md` 还写着旧的两档常驻预算（2800/3100），实际早已是单档 3100；`AGENTS.md` 说 `selfcheck` 语料缺失会跳过，实际已改为非零退出。

### Docs

- `docs/RELEASING.md` 的版本策略重写：三位数字各管什么（train / beta 计数 / patch）· **patch 只在该 train 转正之后才有意义** · `latest` 的归属与「不转正就等于 `npm i` 装老版本」的后果 · 转正要 `npm dist-tag add` 挪 latest。同时删掉过时的「当前处于 0.0.x」。
- `docs/icon-emit.md` 新增两节：「适配既有 UI 语言」（能改什么 / 改不动什么）与「语言体检 `action=check`」（finding 表、分档理由、报告形态）；README 的工具表与图标小节同步，并写明 `target` 默认 `raw`，同时修正常驻字符数与 `npm test` 耗时。

## [0.2.0-beta.8] - 2026-11-28

工程化整改：把「样本缺失就静默跳过」这条假绿路径堵掉，并按高星仓库的现行做法补齐仓库元文件与 CI 默认值。插件的行为与工具签名不变。

### Added

- **样本契约** `corpus/manifest.json` + `tools/corpus.mjs`：仓库内合成样本（3 个历史形态 + 3 个回归样本）随仓库存在、CI 必跑；本机真实项目只作加法覆盖。`npm run corpus:doctor` 一眼看清每个目标的来源/状态。
- **样本锁** `corpus/lock.json`（sha256）：样本被改内容却没刷 lock、lock 里有已删文件、样本没登记，三种都算错；`corpus/` 下未登记的文件也算错（游离样本）。`npm run corpus:lock` 刷新。
- `test/contract.test.mjs` 新增样本契约用例；`release-check` 校验仓库内样本齐备；CI 的 ubuntu 作业新增 `corpus:doctor` 步骤。
- `.editorconfig`；`packageManager` 字段（npm@11.20.0）。

### Changed

- `npm run selfcheck`：仓库内样本缺失、本机覆盖指向空路径、或一个目标都没跑成时**非零退出**（旧实现三种情况都 `exit 0`）。`--allow-missing-local` 供换机器/清理磁盘时显式降级；`--update` 会显式移除 manifest 里已不存在的基线键。
- 历史样本从本机旧目录改为仓库内合成样本（`corpus/legacy/`）：旧目录已被清理，两条用例此前长期 skip。现在三条历史样本的分数/字号档数/正文大小逐字锁定。
- 位图语料：**未配置 → skip；配置了但目录不在 → 失败**（旧实现两种都 skip）。
- 本机配置支持新格式 `{ "overrides": { "<id>": "路径" } }`，旧格式（`corpus.<id>.tasteRoot` / `legacyBaseline`）仍可读并逐条提示迁移；配置里出现 manifest 没有的 id 会提示已忽略。
- CI：顶层 `permissions: {}`、作业级最小授权；`checkout` 加 `persist-credentials: false`；ubuntu 增加 Node 24 组合（`engines` 只给下限，上界不能裸奔）。

### Fixed

- `CONTRIBUTING.md` 的覆盖率阈值写成 85/80/90（实际 94/86/93），且把覆盖率门禁说成跑在 ubuntu（实际在 windows 全量作业）；一并改正。

## [0.2.0-beta.7] - 2026-11-28

按 11-26～11-28 的真实使用数据（RepoDeck 一个 47 小时会话用了 91 次 render）做的三项优化。

### Added

- `render action=html` 支持**同页多视口**：`width` 可给数组，一张页面按多档宽度各出一张（`page-1440w.png` / `page-1024w.png` …）。每档按自己的视口重新布局，不是缩放同一张；`items[].viewportWidth` 回填视口宽。`out` 给目录或等长数组；多页 × 多宽会在一次调用里报错让分开。

### Changed

- `review action=source` 的 `S1「档位过多」`：**应用外壳下展示级字号（≥1.5× 正文）不计入档位统计**。实测 RepoDeck 的 7 档里 28/34 是展示级、11–16 是界面梯级，混算会让每个正经桌面应用第一次调用就背一条不可执行的建议（该仓库 22 → 16 分，4 条 finding 全部可执行）。
- `review action=source` 扫到 ≥8 个文件又没给 `changed` 时，报告末尾提一句「只关心本次改动时可加 changed=true」。实测连续长会话最需要它却一次没用过；单文件体检不会出现这句。

### Docs

- README 与 `docs/RELEASING.md` 写明 **npm 传播延迟**：发布成功不等于立刻能装，`npm view` 与 dist-tags 会晚几分钟到十几分钟；判断发布成败看 `npm publish` 输出，不要用「立刻装一遍」验证。同时记录 npm 11 的分阶段发布（stage → approve，approve 需 2FA 且要等自动化审核）。

## [0.2.0-beta.6] - 2026-11-26

子代理实测发现的误报：编辑器外壳截图（1000×705）被 `review action=image` 判成 **61/100 bad**，四条 error 全是假的——三条 `P1 贴边` + 一条 `P3 覆盖率 1.16%`。

### Fixed

- 满血版面判据从「四边都 <2%」改为「**至少三边 <2% 且最松一边 <5%**」。应用窗口四边都贴，但顶栏文字通常从 2–4% 开始；旧口径一处不满足就让另外三条 0% 变成贴边 error。同一条口径下，三边贴、另一边留 10%+ 的坏版面仍按贴边报（回归测试守住）。
- 满血版面的低覆盖率由 `P3 warn` 降为 `info`，文案改为「墨迹覆盖率 N%：铺满画布的窗口截图通常是浅色外壳 + 细文字，这个数字正常」——不再说「画面几乎是空的」。同一张截图评分 61 → 4（clean）。

## [0.2.0-beta.5] - 2026-11-26

子代理实测发现的 1px 缺陷：`selector` 量盒子时四舍五入会把带小数的元素切掉最后一行/一列边框（定价页卡片实测 344×351，实际 344×352，模型只好自己再裁一次）。

### Fixed

- `render action=html selector=`：盒子起点向下取整、尺寸向上取整，与元素实际占位一致；盒子贴到页面右下边缘时，裁剪区自动夹回截图内，不再报「裁剪区域超出截图范围」。

## [0.2.0-beta.4] - 2026-11-26

按「模型凭什么选它」重排的两件事：让 `review` 的结论能直接落地（少一次 read、少一次判断），让 `render` 补上元素级截图这个能力缺口。不做任何强制触发（hook / required check），工具名与两份分的口径不变。

### Added

- `render action=html` 支持 **`selector`**：只截该 CSS 选择器命中的第一个元素，按盒子出图（同页多个命中时返回值带 `clip.matched`）。实现是保持原视口宽截整页、再用 vendored resvg 按盒子 1:1 裁出来——不改 `--window-size`，否则页面会在元素宽度下重排，截出来的图与真实页面都不一致。未命中 / 零尺寸直接报错并给下一步。
- `review action=source` 支持 **`changed`**：`true`（60 分钟）或分钟数，只审窗口内改过的源码文件（按 mtime，不走 git）；报告带 `metrics.changed = { windowMinutes, kept, total }`，文本第一行写「范围：最近 30 分钟内改过的 1/2 个源码文件」。窗口内没有改动时给 `S0` 说明是没扫到，不是「干净通过」。
- 命令行 `dsh-visualkit review` 增加 **`--changed [分钟]`**（也认 `--changed=30`），与工具同一口径。

### Changed

- `review action=source` 的每条 finding 增加 **`snippet`**：`where` 指向的那一行源码原文（trim，超 160 字截断），模型不必再 read 一次文件去找行。
- `review action=source` 的 **`S2`（最小字号 error）与 `S3`（行高）** 给行级补丁 `{file, line, from, to, apply}`，`S3` 的文本渲染形如 `改这一行 page.html:3：line-height:1.28 → line-height: 1.6`。补丁只在那一行能唯一命中该声明时生成；一行写两个同名声明、用 `font:` 简写、值是 `var()` 时一律不给——错补丁比没有补丁更坏。`S2` 的 warn 档（11–13 有效 px）与 `em/rem` 值也不给：前者在密排外壳里常常是有意的，后者换成 px 会锁死「相对谁缩放」的语义。行号指向**声明那一行**（多行 CSS 里 `rule.line` 只是选择器行）。
- 为守住 3100 字符常驻预算，等量精简了 `render` / `review` / `tidy` 的若干参数说明；预算上限未放宽（实测 3081/3100）。

## [0.2.0-beta.2] - 2026-11-23

按「真实项目怎么用它」的调研证据逐项补位：批量截图、等落盘、反向说明、整套图标出码、CI 门禁。五个工具名、参数名与两份分的口径都不变。

### Added

- `render action=html` 支持**批量**：`html` 可以是目录（展开其中的 `.html`，按文件名排序）或路径数组，`out` 给目录时按输入名命名，一次最多 24 张；多张时返回 `count` / `paths` / `items`，单张失败不拖累整批（失败项进 `failed`，全失败才报错）。
- `icon emit path=` 支持**一枚一文件的 `.svg` 目录**（iconoir 这类外部图标集的形态），按文件名排序整体出码。
- `icon emit ts=` 直接产 **TS 模块条目**：每个图标输出 `name: tui('M…')` 一行，粘进 `ICONS` 字典即可；库图标会自动取出 `path d`。
- `icon find set=` 也认 `.svg` 目录，不再只认 JSON。
- **新增命令行** `dsh-visualkit review`：给 CI 用退出码判门禁——`0` 无 error 级 finding、`1` 有 error 级 finding 或有读不出来的图、`2` 用法错误或执行异常；支持 `--json` / `--action` / `--profile` / `--allow` / `--ignore` / `--render` / `--width` / `--height` / `--browser` / `--limit`。判据与 `review` 工具共用 `lib/review.js`，分数逐项相同。

### Fixed

- `render action=html` 截图后**轮询等文件落盘**（最多等 3 秒）再判成功；重截到同一路径时比较 mtime，不再把上一张旧图当这次的结果，也不再误报「浏览器退出码 0 但未产出文件」。等待超时的报错带上已等待毫秒数。

### Changed

- 系统提示段补一句反向说明：静态 HTML→PNG 用 `render`，不要自己拼 `msedge --headless --screenshot`（`render` 会建父目录、等落盘、路径错直接报错）；为守住 3100 字符预算，同时等量精简了若干参数说明，预算上限未放宽。
- `lib/index.js` 的 review 实现搬到 `lib/review.js`，工具与 CLI 共用；`package.json` 增加 `bin` 入口（`files` 白名单带上 `bin/`）。

## [0.2.0-beta.1] - 2026-11-20

工具面从「按档位加载」改成「固定 5 个全量装载」，图标出码补上 TUI 那套 16 网格约束与整套导入；判据侧修掉两处把测试 fixture 当界面的误报。

### Breaking

- **删掉 `toolsetProfile` 配置键与档位机制**：`minimal` / `standard` / `all` 全部取消，`icon` / `render` / `review` / `tidy` / `style` 任何配置下都注册，顺序固定。配置里留着旧键不会报错，但也不再有任何效果。
- 常驻预算改为单档上限 **3100 字符**（原来分 2800 / 3100 两档量）。

### Added

- `icon emit` 的 `grid`（`16` / `24`）：手绘 `path` 出码时把 `viewBox` 换成 `0 0 16 16`、坐标不缩放；库图标是 24 网格，传了只说明、不改。
- `icon emit` 的 `linesOnly`：16 网格直线门禁——只许 `M/H/V/L/Z`、斜线必须 45°、坐标在 0.5 网格、留白 ≥1.5、视觉中心偏差 ≤0.5，违规直接报错并逐条点名，不产半成品。
- `icon emit path=` 支持整套出码：`.json` 图标集（数组或 `{"icons":[…]}`，取 `name`/`d` 或 `path` 与 `keywords`/`aliases`/`tags`）或 `.svg`（取所有 `<path d>` 合成一枚）。批量时拒收 `outPath`（会互相覆盖），`code` 以【name】分节，`items[].filename` 给建议文件名。
- `icon find` 的 `set=`：先查项目自带图标集（返回 `pack: "set"`、`hasPath: true`），再用 lucide / tabler 补齐。

### Fixed

- 审美审查不再把 `*.test.tsx` / `*.spec.ts` 里的样本文案算进分数（与排版侧同一口径，靠 `lib/skip.js` 的 `TEST_FILE_RE`）。
- 排版审查在目录扫描时跳过 `*.test.*` / `*.spec.*` 文件：测试里的长行、字体栈、触摸目标不是界面，不再计入 S4 / S5 / structure-*。把单个测试文件显式当 `root` 传入时仍会审，属有意行为。
- 语料基线随之刷新：Flow-Pilot 的 `no-breath` 从 80 降到 0（此前全部来自新增的测试文件）。

## [0.1.0-beta.4] - 2026-11-20

全工具实测（`.tmp/audit/` 脏样本 + 干净样本）暴露的一批「会误导模型」的行为，逐条修复；工具名、参数、动作、注册顺序与两份分的口径都没有变。

### Fixed

- `render` 传入看起来像路径但**不存在**的文件时直接报错（`HTML 文件不存在：… 解析为 …`）。以前会把路径字符串当内联 HTML 交给浏览器，截出一张写着路径的图并返回成功。
- `render` 的 `fullPage` 不再被视口撑高：量高同时取 `scrollHeight`、内容高与 `innerHeight`，`scrollHeight` 与视口齐平（页面写了 `height:100%`）时改取内容高。内容 400px 的页面由 705 高回到 462 高，长页面不受影响。
- `render` 小于 1KB 的产物按字节显示（`252 B`），不再四舍五入成 `0 KB`。
- `review` 的 `allow` / `ignore` 现在真的过滤排版侧的 `S*` / `G*` / `P*` 规则码：`ignore` 删掉命中项并按剩余权重重算分数与 `counts`，`allow` 记为「已声明豁免」；审美侧只接受自己的规则 id，S 码不会被误当成审美豁免。
- `review` 的 `render=true` 量过对比度后撤掉静态解析留下的 `contrast-invalid`（info，「这些对比度检查已跳过」），低对比文字改报实测的 `contrast-effective`，分数按实测结果重算。
- `tidy action=text` 的定位模式只把**文本节点**里的处数计入主计数，属性值 / 脚本 / 注释里的同类字符另起一行说明；此前一个正文只有 2 处问题的页面会报成 52 处。
- `tidy action=text` 的 `pairs` 一条都没匹配上时报错并列出缺的原文（附「先跑 scan/probe 看实际有什么」的下一步）；部分匹配时把没找到的原文带回结果。不再静默返回「改 0 处」。
- `tidy` 的 `root` / `html` 路径不存在时给中文提示（`root 不存在：… 相对路径按会话目录`、`HTML 文件不存在：…`），不再是裸 `ENOENT`。
- 标点类 finding（直引号、中文标点）带行号（`file:line`），同一句里的同类问题合并成一条并注明「本句共 N 处」；此前同一句报 3 条内容几乎相同、又指不到行的 finding。
- `icon action=emit text=…` 的报告标题写 `text "AI"`，不再沿用占位字形的 `circle (1 nodes)`；渐变图标的尾注改为说明 `<linearGradient>` 的 id 规则，不再自相矛盾地写 `fill=none + currentColor`。
- emoji 口径统一：`✏️`（基字符 + VS16）算一个 emoji，`review` 的审美计数与 `tidy action=text kind=emoji` 的种数不再一个报 3 条、一个报 2 种。
- `tidy` 的计数措辞统一：`scan` 首行同时给出 CSS/HTML 文件数与组件数，改写动作报「检查了 N 个文件、改动 K 处、涉及 P 个文件」，不再把扫描文件数说成改动文件数。
- `review action=source` 的 `spacing-offgrid` 不再把 `em`/`rem` 等比间距折成 px 判 4px 网格（改在说明里计数）；`ai-copy` 的箭头 CTA 只认 `→`/`➜`/`↦`，面包屑的 `›` 不再误报。
- `review` 的 S2 不再把 `sup`/`sub`/`small`/`code`/`kbd`/`samp`/`pre` 的语义性缩小算进字号阶梯与最小字号（上标 10px 不再报 error）。
- 位图 `P7` 的能力边界提示带文件名，文本里不再出现 `@undefined`。
- `.design-intent.json` 不是 `{ allow: [...] }` 形状时，评审报告在审美块后明说「本次没有应用任何豁免」，并把认不出的键名写出来。
- 旧版语料基线随 `ai-copy` 的口径变化刷新：7 个历史版本页面的审美分 27 → 26（它们都含 `›` 面包屑，此前被当成箭头 CTA 计入）。判据有意变更，分数随之下降，属预期。

## [0.1.0-beta.3] - 2026-11-20

### Changed

- 工具 `edit` 改名为 `tidy`。宿主 DSH 自带同名 `edit`，装进同一个 profile 后插件那个被遮蔽：提示段还在宣传 `edit`，模型一调却落到宿主的文件编辑上。改名同时让语义更准——这组动作只做「数值收敛」和「上下文安全的文本清理」，不做结构改写。
- 调用写法相应改为 `tidy action=scan|spacing|font|leading|radius|text`，参数一个没动；`review` 的 `S1` 修复模板现在给的是 `tidy action=font scale="…" write=true`。

## [0.1.0-beta.2] - 2026-11-20

装机后第一次实测暴露出来的都是「看得见但不该看见」的渲染问题，判据本身没动。

### Fixed

- `review` 的审美条目不再渲染成 `[undefined] emoji-icon undefined`：两份报告的字段不同（排版是 `severity`/`where`/`message`，审美是 `file`/`line`/`evidence`），渲染层以前统一按前者读，审美每条都是空的。现在审美条目标 `[taste]` 并指向 `file:line`，也不再编逐条分数预期——审美分是加权比值，不是逐条扣分。
- 分数行补上口径：`100/100 (bad，扣分制越低越好)`。此前只写 `100/100 (bad)`，读起来像「满分且差评」。
- 空报告文案从 `no layout issues` 改为 `no issues`：审美块没有 layout 可言。
- 清理残留的旧动作名：`action=ui 需要 root` → `review action=source 需要 root`；位图体检的边界说明 `action=ui` → `action=source`；`render-html` 的「改用 action=render 处理 SVG」→ 「改用 render action=svg」。

## [0.1.0-beta.1] - 2026-11-19

工具面从 8 个收到 5 个：按「看见（render）/ 判（review）/ 改（edit）」重组，生成侧只留 icon 与 style。上一版的工具名、参数与动作全部作废，脚本里调用过旧工具的要按下面迁移。

### Breaking

- **工具数 8 → 5**：`icon`、`render`、`review`、`edit`、`style`。档位改名为 minimal（`icon`+`render`）、standard（再+`review`/`edit`）、all（再+`style`），默认档是 standard，常驻 2753 字符（原 3585）。
- `taste_check` 与 `layout_check` 合并为 `review`：`action=source` 同时给可读性（原 layout 的 S 码与分数）与审美（原 taste 的 21 条规则、三档 `profile`），两块分数并列上报、不再互相折算；`action=image` 是原来的截图体检（`taste:image` 的卡片放进 `aesthetic`）；`action=svg` 是原来的 SVG 结构化体检；`action=auto` 按路径后缀选。
- `html_edit` 与 `css_edit` 合并为 `edit`：`action=scan|spacing|font|leading|radius|text`；CSS 归一动作改名为 `spacing` / `font`（原 `snap` / `scale`），仍默认干跑，`write=true` 才落盘。
- `design_render` 拆成 `render`（`action=html|svg`）：`composite`、`diff`、`asset` 三个动作删除；出图必须显式给 `out`，`png` 参数仍作为旧别名接受；缺少 `out` 时给中文指引并自动创建父目录，截图改为等文件落盘（最多 3 秒）后再校验，修掉「浏览器退出码 0 但文件还没写出来」的误报。
- `design_style` 改名为 `style`，参数不变。
- `morph` 工具删除（`morphcore.js` 与 vendored 的 morphicons 仍保留，服务于 `icon emit` 的形状校验），`icon` 的 `emit` 去掉 `echo` target 与 `partner` / `spring` 参数，余 4 个 target。
- `data/assets/` 素材库（225 个文件）删除：它只服务于已删除的 `render action=asset`。

### Added

- `review` 合并报告：每条发现带「修完这条 X→Y」的分数预期与可粘贴的修复模板；源码目录里没有可扫文件时给 S0 说明性 finding（不再直接报错）；`action=image` 指到只有源码的目录时自动退回源码审查。

### Changed

- 档位常驻预算随之收紧：默认档 2800 字符、全量档 3100 字符（release:check 同步）。
- 定位表述改为「对宿主工具链的补位」：提示段新增一句，说明文件编辑、命令与看图仍归宿主；README 增「补位，不替代」分工表，`docs/positioning.md` 增与宿主的分工和嵌入点两节，`docs/workflow.md` 说明原流程一条不减。

## [0.0.4-beta.1] - 2026-11-13

### Added

- `taste_check` 的 `root` 现在可以是截图目录：一次给出分数分布（均分 / 最好 / 最差）、跨图一致性（背景、列栅格、同源度）与离群图，离群条目还标出最严重的判据；读不了的图跳过并点名，最多 24 张。
- `layout_check action=image` 的 `input` 现在可以是截图目录：逐张构图体检后给出均分、离群图与跨图一致性（背景 / 列栅格 / 同源度），同样跳过坏图、上限 24 张；目录里没有图时报错点名。
- `design_render action=diff` 的 `base` / `compare` 现在可以是目录：按同名文件配对（`before/home.png` ↔ `after/home.png`），逐对给均差，文本里列变化最大与「比不了」的几对；某一对尺寸不同只记原因，不中断整批。

- `layout_check action=ui` 的 `S1` 字号问题现在给出可执行修复：附带 5 档 `:root` 字号 token（满足 1.6× 跳变）+ 一条 `css_edit action=scale` 命令 + 需就近归并的档位清单，应用外壳只提示不给模板；每条 finding 另外标出「修完这条 24→18」的分数预期。
- `css_edit action=scale` 现在同时收敛组件里的 Tailwind 任意值字号（`text-[11.5px]` → `text-[12.25px]`），`*.test.*` / `*.spec.*` 不动；`scan` 会单独列出组件字号分布。

### Changed

- 覆盖率门禁改由 CI 的 windows 全量作业执行（ubuntu 作业跳过渲染与位图用例，`render.js` / `diff.js` / `layouts/png.js` 等只跑到三成左右，行覆盖率长期不达标）；阈值按全量口径重设为行 94 / 分支 86 / 函数 93，windows 全量实测 95.79 / 87.64 / 95.36。
- `css_edit action=scan` 对越网格间距直接给就近两侧目标（`10px×2→8/12`），不再只报「不在网格」。
- 三个批量入口（`taste_check` 截图目录、`layout_check action=image` 目录、`design_render action=diff` 双目录）不加参数，沿用「目录即批量」语义；工具说明相应改写后常驻预算仍是 minimal 2393 / standard 3585 / all 4140 字符。

### Fixed

- `css_edit` 的 `root` 指到只有组件文件的目录（如 `src/renderer/src/components`）不再报「没有可处理的 CSS/HTML 文件」：组件已是可处理对象，`scan` 照常出报告；`snap` / `leading` / `radius` 这类纯 CSS 动作会明确说明只处理 CSS/HTML；确实找不到样式时才报错，并向上指出样式所在目录。
- `css_edit` 在 `action=scale` 改不动任何字号时给出下一步（扫了几个组件、该把 `root` 指到含 `.css` 的目录），不再只回一句「0 处」。
- `test/layout-contrast.test.mjs` 的颜色审计性能用例在覆盖率插桩下不再误报：插桩会设 `NODE_V8_COVERAGE`，此时预算放宽到 2000ms，只拦数量级退化；未插桩仍按本地 100ms / CI 300ms 卡。

## [0.0.3] - 2026-11-13

### Added

- beta 发布通道：`dsh plugin --profile <profile> add dsh-visualkit@beta` 安装测试版，不影响 `latest`。
- 覆盖率门禁：`npm run test:coverage`（行 85 / 分支 80 / 函数 90），CI 的 ubuntu 作业执行；新增 `test/image-normalize.test.mjs` 覆盖 JPEG / WebP 尺寸解析与输入归一化。
- 仓库协作文件：`SECURITY.md`（漏洞报告渠道）、`CONTRIBUTING.md`（贡献流程）、`tools/assets/requirements.txt`（建库脚本依赖）。

### Fixed

- CI 的渲染产物上传从未生效：`.test-out` 是隐藏目录，`upload-artifact` 需要显式 `include-hidden-files: true`；同时把 `if-no-files-found` 改为 `error`，产物缺失立即失败。
- 图标数据的 `tagCount` / `categoryCount` 改为真实值（4575 个 tag、43 个类目），`meta()` 字段名同步为 `tagCount` / `categoryCount`。
- 旧插件名残留：错误消息、日志前缀与预览临时目录统一为 `dsh-visualkit`；`vendor/resvg/package.json` 的包名改为 `dsh-visualkit-resvg-vendored`。
- 移除 4 个未登记的遗留素材文件（`data/assets/stickers/twemoji_*.svg`，与已登记素材重名）。
- 提示段里的工具列表改按本步实际准入的工具集生成：被宿主工具限制挡掉的工具不再写进提示文字。

### Changed

- CI：同一 ref 的新推送取消旧 run；作业加超时（15 / 5 分钟）；action 固定到 commit SHA；静态发布检查只在 ubuntu 跑；性能预算在共享 runner 上放宽 3 倍。
- 发布：改在 windows 上执行（ubuntu 会跳过渲染用例），去掉重复的测试步骤，手动触发只接受 tag。
- Node 版本由 `.nvmrc` 固定为 22，CI 与本地共用。
- 文档校正：安装命令补 `--profile`，配置表补 `toolsetProfile` 与 `browserPath`，`layout_check` 规则集补 `S0`，体积与耗时数字按实测更新；素材许可表合并到 `THIRD_PARTY.md`，CSS action 表与交互层示例合并到 `README.md`，各文档按职责单点归属。
- peer 依赖 `@deepseek-ai/schemastery` 放宽到 `^3.18.4`。
- 测试基线对齐 DSH 0.2.2：devDependency `@deepseek-ai/dsh-tools` 由 `0.2.1-rc.5` 升到 `0.2.2-rc.2`，peer 链随之解析到 `@deepseek-ai/cordis` 4.1.0；`defineTool` 契约两版一致，包内代码无需改动。

## [0.0.2] - 2026-11-09

安装文档与工程流程修正，功能与契约不变。

### Changed

- 安装说明改为三种方式：DSH 插件页按包名安装（推荐）、命令行、源码；命令行必须带 `--profile`。
- README 不写死版本号，运行时要求指向 `package.json` 的 `engines`。

### Fixed

- CI：测试脚本改显式 glob；ubuntu 作业用 `npm ci --force`；包测试自带 tar 解析；渲染类用例只在 win32 跑。
- `release.yml` 改用 `npm ci --force`，推送 tag 自动发布并附带 provenance。

## [0.0.1] - 2026-11-08

首个公开发布版本。八个工具同用一套原语，可落成 UI 界面、网页、平面图、海报与文本版式。

### Added

- `icon`：检索 lucide（2029 图标 / 289 别名 / 43 类目）与 tabler（6302 图标），支持中英文同义词与别名解析；`emit` 出 5 种 target（`colibri` / `echo` / `dsh-plugin` / `whale` / `raw`）与 9 种 style 预设。
- `morph`：形变兼容双层体检（项目契约 + morphicons 2.0.2 引擎），附自包含动效预览页。
- `taste_check`：`taste` 给 AI 味 0–100 分与返工指令（21 条规则 / 三档 profile / `.design-intent.json` 豁免）；`audit` 巡检 emoji 图标、MorphIcon 误用与 ICONS 字典。
- `layout_check`：`ui` 走 `S0`–`S14`，`svg` 走 `G1`–`G9`，`image` 走 `P1`–`P9`，三者同为 0–100 分。
- `design_style`：8 皮肤 × 6 骨架 = 48 组合，输出 `css` / `json` / `tailwind`；`format=motion` 给 8 个交互原语。
- `design_render`：`render` / `composite` 出图与图层合成，`html` / `diff` 做页面截图与差异比对，`asset` 检索 221 项内置素材。
- `html_edit`：`scan` 判定命中落在文本 / 属性 / 脚本 / 注释的位置，`rewrite` 按 `scope=text|text+attr|all` 限定范围。
- `css_edit`：`scan` / `snap` / `scale` / `leading` / `radius`，默认 dry-run，`write=true` 才落盘。
- 运行：零运行时依赖；resvg-js 2.6.2（MPL-2.0）与 morphicons 2.0.2（MIT）vendored 到 `vendor/`；常驻预算默认档 3600 / 全量档 4200 字符；平台 win32-x64；许可 MIT，版本要求见 `package.json` 的 `engines`，第三方许可见 `THIRD_PARTY.md`。
