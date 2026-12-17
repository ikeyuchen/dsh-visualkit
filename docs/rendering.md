# 渲染与截图：`render`

范围：SVG→PNG（多尺寸与 ICO）、HTML 截图，以及这些能力各自的依赖。一个工具两个动作，都要显式给 `out`。

## SVG → PNG：`action=svg`

`svg=icon.svg out=icon.png width=256`，或直接传内联标记 `svg="<svg …>"`。透明底保留；`sizes=[256,128,64]` 一次出多个尺寸，`ico=true` 再加一个 `.ico`。

产出 `<名字>-<尺寸>.png`（每个尺寸独立重渲染，不是缩 PNG）与 `<名字>.ico`（16/32/48/64/128/256 六帧内嵌 PNG，Windows 10/11 原生支持）。没有 .icns、Android adaptive 分层、PWA maskable 校验，需要请自行转。

**软件图标**：图标本体与底板各出一张，再用浏览器或设计软件叠——本工具只把内容落成像素，不做图层合成、素材库与图差。

## HTML → PNG：`action=html`

`html=page.html out=shot.png width=1280 height=764 pageScale=2 fullPage=true`。很多桌面应用的界面本身是 web 版，不能渲染 HTML 就看不到自己的输出。

`html` 接受四种输入：存在的本地 `.html` 路径、带标签的内联标记、一个目录（取其中所有 `.html` / `.htm`，按文件名排序）、一个数组（上面几种混着给）。写了路径但文件不存在时直接报错（`HTML 文件不存在：… 解析为 …`）——浏览器会把路径字符串当正文渲染，截出一张写着路径的图并返回成功，模型会拿这张图继续往下做。

`out` 必填，缺了给中文指引而不是把 `undefined` 丢给文件系统；父目录不存在会自动创建。截图完成后先等文件落盘（最多 3 秒）再校验，避免「浏览器退出码 0，但文件还在写」的误报。

### 批量：一次出整套

`html=.tmp/mock out=.tmp/shots/` 把目录里每个页面截一张；`html=[a.html,b.html] out=shots/` 同理。多张时 `out` 给目录（按输入文件名命名，重名自动加 `-2`——两个目录都有 `index.html` 很常见）或给与张数等长的数组（不等长直接报错，避免把 A 的图写成 B 的名字）。单张时 `out` 仍是 `.png` 文件路径，给目录也行。

为什么有这一条：实测一轮 UI 审查常要连拍 4–8 张，单张接口再准，也赢不了「一次调用出整套」这个成本差。

- 上限 24 张；超过就报错让拆批，不静默截断。
- 一张失败不拖整批：其余照出，返回的 `failed` 列出坏的那几张；全部失败才抛错。
- 返回值：单张与原字段一致（`path` / `bytes` / `pixelWidth` …，老调用方不受影响）；多张为 `{count, paths[], items[], failed?}`，`items` 每项带 `path` / `source` / `width` / `height` / `bytes` / `scale`。

`fullPage` 量高不再只依赖 `--dump-dom`：Chromium 正常从 DOM 的 `H/C/V` 与选择器测值里量；读不到（实测 Edge 154 不再输出 DOM）或 Firefox 无 DOM 可读时，在 `</body>` 前插一个 1px 品红哨兵，从 1600px 起按 1600 → 3200 → 6400 截图，在像素里找到哨兵行就得到内容高；三档都找不到才按 12000px 上限处理，再用 `--window-size=W,内容高` 截第二趟。短页面不会被截成视口高，长页面随翻倍继续量。返回值带 `pixelWidth` / `pixelHeight`，直接从 PNG 的 IHDR 读实测像素；小于 1KB 的文件按字节数显示（`252 B`），不再四舍五入成 `0 KB`。

### 两个引擎：Firefox 优先，Chromium 兜底

`render action=html` 支持 Gecko 与 Blink 两家，探测顺序 **Firefox → Chrome → Edge**（macOS / Linux 同理）。`browserPath` 手填时按文件名判断引擎。两家的命令行参数完全不同，封装在 `lib/render-html.js` 的 `screenshotArgs` 里。

| 能力 | Firefox（Gecko） | Chromium（Chrome / Edge） |
|---|---|---|
| 视口截图 | 支持 | 支持 |
| 整页截图 | 支持（哨兵量高） | 支持（DOM 量高；读不到时回退哨兵量高） |
| `pageScale` | **不支持**：无头截图固定 1x；自动探测会改选 Chromium，显式指定 Firefox 会报错 | 支持 |
| `selector` | 支持：不输出 DOM，改用**像素标记**量盒子 | 支持：走 `--dump-dom`；读不到 title 时回退像素标记 |

因此自动探测默认走 Firefox，只有 `pageScale ≠ 1` 时才改选 Chromium（显式指定 Firefox 加 `pageScale ≠ 1` 会报错）。两者渲染字体与布局细节可能差 1px，返回值里的 `engine` / `engineVersion` 说明这张图是谁出的（`engineVersion` 只对 Gecko 探版本，非 Gecko 为空串），跨引擎比较分数时要注意口径。

### 元素级：`selector`

`html=page.html out=card.png selector=".card"` 只截该 CSS 选择器命中的**第一个**元素，按它的盒子出图；同页多个命中时返回值里带 `clip.matched`，不静默挑一个。

实现分两步，**不是**改 `--window-size`：

1. 量出元素盒子的文档坐标与尺寸。Chromium 优先走注入脚本（`title` 里多一段 `E:命中数:x:y:w:h`），读不到时回退像素标记；Firefox 不输出 DOM，直接用**像素标记**：副本里把内容设为 `visibility:hidden`，再给命中的元素描一圈 2px 品红边框，顶部用红点记录命中枚数，截图后按品红包围盒得到盒子。两条路的命中数为 0 都直接报 `没有匹配到元素`。
2. 截图仍按**原视口宽**截整页（元素可能比内容高，截高取两者较大值），再用 vendored resvg 把 PNG 嵌进 SVG 的 `viewBox` 按盒子 1:1 裁出来（`lib/render.js` 的 `cropPngFile`）。

为什么不能只调 `--window-size`：窗口尺寸同时决定布局宽度，把窗口设成元素尺寸会让页面在窄视口下重排，截出来的图与真实页面在两个宽度下的样子都不一致。裁剪则完整保留原布局。

实测：900px 视口下 320×180 的卡片（文档坐标 64,162），`pageScale=2` 输出 640×360，四角像素是该卡片的边框与底色，不是周围页面。`clip` 里的坐标是 CSS px，输出像素 = 盒子 × `pageScale`。

盒子的取整方向是**起点向下、尺寸向上**：带小数的元素（如 `344×351.5`）用四舍五入会切掉最后一行边框。盒子贴到页面右下边缘时，裁剪区会夹回截图内，不报「超出范围」。

`selector` 两条路都能量：Firefox 走像素标记（不依赖 DOM），Chromium 走 `--dump-dom` 注入脚本；Chromium 不再输出 DOM 时（实测 Edge 154）回退到像素标记，不会裁一张位置错误的图。

`selector` 与 `fullPage` 同给时以 `selector` 为准（盒子自己定义尺寸），返回值 `clipped: true`。

### 同页多视口：`width` 给数组

`width=[1440,1024,390]` 表示「同一张页面按三档宽度各出一张」，一次调用完成响应式核对。每档按自己的视口重新布局（不是把一张图缩小），所以窄档换行更多、整页更高；文件名带档位（`page-1440w.png`），`items[].viewportWidth` 回填每张的视口宽。

- `out` 给目录（文件名按输入名 + 档位）或给等长数组；给 `.png` 文件路径会报错让改目录。
- 一次只展开一种维度：`html` 已是多张时再给 `width` 数组会报错，请分两次调用。
- `svg` 的 `width` 只收单个数字，多尺寸用 `sizes`。

实测动机（RepoDeck 47 小时设计会话）：91 次 render 里 23 次是同一页重截，验的是「1280 塌不塌、1024 塌不塌」。连调三次既慢又容易写错文件名；示例数据不入库。

静态解析 CSS 算不出真实对比度时的补救（`review action=source render=true`）见[排版规则](layout-rules.md)。

## 依赖

| 能力 | 依赖 |
|---|---|
| SVG → PNG（含 ICO） | 完全自包含（vendored resvg，零外部进程） |
| HTML → PNG | 本机浏览器：自动探测顺序 Firefox → Chrome → Edge；只有 `pageScale ≠ 1` 需要 Chromium 系（`selector` 两家都能做） |
| JPEG / WebP 图片输入（`review`） | 同上（浏览器只用于转码，1x 即可，不要求 Chromium） |

不写自研布局引擎：浏览器引擎才是唯一可信的参照。探测不到时明确报错并给出下一步（装浏览器 / 配 `browserPath` / 改用 `action=svg`），不静默回退。没有浏览器的机器上，其余工具一切正常。
