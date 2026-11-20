# 渲染与截图：`render`

范围：SVG→PNG（多尺寸与 ICO）、HTML 截图，以及这些能力各自的依赖。一个工具两个动作，都要显式给 `out`。

## SVG → PNG：`action=svg`

`svg=icon.svg out=icon.png width=256`，或直接传内联标记 `svg="<svg …>"`。透明底保留；`sizes=[256,128,64]` 一次出多个尺寸，`ico=true` 再加一个 `.ico`。

产出 `<名字>-<尺寸>.png`（每个尺寸独立重渲染，不是缩 PNG）与 `<名字>.ico`（16/32/48/64/128/256 六帧内嵌 PNG，Windows 10/11 原生支持）。没有 .icns、Android adaptive 分层、PWA maskable 校验，需要请自行转。

**软件图标**：图标本体与底板各出一张，再用浏览器或设计软件叠；本工具不再合成图层（旧版 `action=composite` 已删除），也不再提供素材库与图差（旧版 `action=asset` / `action=diff`）。

## HTML → PNG：`action=html`

`html=page.html out=shot.png width=1280 height=764 pageScale=2 fullPage=true`。很多桌面应用的界面本身是 web 版，不能渲染 HTML 就看不到自己的输出。

`html` 只认两种输入：存在的本地 `.html` 路径，或带标签的内联标记。写了路径但文件不存在时直接报错（`HTML 文件不存在：… 解析为 …`）——浏览器会把路径字符串当正文渲染，截出一张写着路径的图并返回成功，模型会拿这张图继续往下做。

`out` 必填，缺了给中文指引而不是把 `undefined` 丢给文件系统；父目录不存在会自动创建。截图完成后先等文件落盘（最多 3 秒）再校验，避免「浏览器退出码 0，但文件还在写」的误报。

`fullPage` 分两趟：先 `--dump-dom` 量高，再用 `--window-size=W,内容高` 截第二趟。量高一次拿三个数：`scrollHeight`、内容高（`body` 子元素与文本节点包围盒的最大底边 + `body` 的下内边距）、视口高 `innerHeight`。无头窗口的视口高是 705px，页面写 `html,body{height:100%}` 时 `scrollHeight` 会被撑到与视口齐平——此时取内容高，所以短页面不会被截成 705 高、底部多一段白。内容确实超过视口时仍取 `scrollHeight`，长页面不受影响。页面若报 JS 错、拿不到高度，会明确报「需要先量内容高，但页面没有回报高度」而不是截出一张半张图。返回值带 `pixelWidth` / `pixelHeight`，直接从 PNG 的 IHDR 读实测像素；小于 1KB 的文件按字节数显示（`252 B`），不再四舍五入成 `0 KB`。

静态解析 CSS 算不出真实对比度时的补救（`review action=source render=true`）见[排版规则](layout-rules.md)。

## 依赖

| 能力 | 依赖 |
|---|---|
| SVG → PNG（含 ICO） | 完全自包含（vendored resvg，零外部进程） |
| HTML → PNG | 本机 Chromium 系浏览器（Edge / Chrome / Chromium），自动探测 |
| JPEG / WebP 图片输入（`review`） | 同上：先由浏览器转成同尺寸 PNG，再走内置解码器 |

不写自研布局引擎：浏览器引擎才是唯一可信的参照。探测不到时明确报错并给出下一步（装浏览器 / 配 `browserPath` / 改用 `action=svg`），不静默回退。没有浏览器的机器上，其余工具一切正常。
