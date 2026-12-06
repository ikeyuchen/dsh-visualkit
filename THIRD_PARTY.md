# 第三方资产与许可

本包的代码以 MIT 发布（见 `LICENSE`）；包内分发的资产来自第三方项目，各自遵循原许可。本文件是第三方版本、许可与署名的唯一出处。

## 一、运行时依赖（vendored）

| 组件 | 版本 | 许可 | 用途 | 位置 |
|---|---|---|---|---|
| [morphicons](https://github.com/guillermolg00/morphicons) | 2.0.2 | MIT，版权归 Guillermo | SVG 图标形变引擎，供 `icon emit` 做引擎级形状校验 | `vendor/morphicons.iife.js`、`vendor/morphicons-adapters.iife.js` |
| [resvg-js](https://github.com/thx/resvg-js) | 2.6.2 | **MPL-2.0** | SVG → PNG 渲染，含 win32-x64 原生绑定 | `vendor/resvg/` |

> **resvg 是 MPL-2.0**：本包分发其未修改的构建产物并保留原 `LICENSE`（`vendor/resvg/LICENSE`）。MPL-2.0 是文件级 copyleft，只有修改 resvg 源文件才需要公开那部分，与本包自身代码无关。

> **重新 vendor 的方法**：从 npm 取 `@resvg/resvg-js` 2.6.2 的 JS 层（`index.js`、`js-binding.js`、`index.d.ts`、`js-binding.d.ts`）与同版本 win32-x64 平台包里的 `resvgjs.win32-x64-msvc.node`，连同上游 `LICENSE` 一起放进 `vendor/resvg/`，目录内的 `package.json` 保留 `version` 与 `license` 字段。升级时同步改本表版本号，并确认 `os` / `cpu` 仍为 win32 / x64。

## 二、图标数据

| 数据 | 版本 | 许可 | 位置 |
|---|---|---|---|
| [lucide](https://lucide.dev) | 1.70.0 | **ISC** | `data/lucide-icons.json`（2029 图标 + 289 别名 + 官方 tags + 43 类目） |
| [Tabler Icons](https://tabler.io/icons) | 1.2.43（iconSet 3.50，via `@iconify-json/tabler`） | **MIT** | `data/packs/tabler.icons.json`（6302 图标） |
| [gpui-kit](https://gpui-kit.com) `gpui-kit-assets` 图标名单 | 0.12.0（打包 lucide 1.43.0；与 0.11.0 的名单逐项相同） | **ISC**（Lucide） | `data/gpui-kit-icons.json`（1830 个图标名，只有名字清单，不含几何数据） |

前两个数据文件是从上游 npm 包提取的几何数据（`[tag, attrs][]` 形式），许可见各文件的 `source` 字段。

`data/gpui-kit-icons.json` 只用来判断 `icon target=gpui` 该不该出 `IconName::X`：名字来自 gpui-kit 自带图标包的资产清单（`gpui-kit-assets` 的 `assets/icons/*.svg`），几何仍由 gpui-kit 运行时提供，本包不再分发 SVG。变体名按上游 `build.rs` 的规则换算（按 `-` `_` `.` 切段，每段首字母大写、其余转小写），与枚举定义逐字对齐。升级 gpui-kit 后用 `node tools/regen-gpui-kit-icons.mjs` 重生成（不给参数时取 cargo registry 里版本最大的那份，也可以直接传解包后的 crate 目录），再同步本表版本号。

## 三、商标与字体

`data/packs/tabler.icons.json` 里的 `brand-*` 来自 Tabler，按 **MIT** 分发。Logo 的商标权属各公司，许可只覆盖几何数据，不代表授权在这些商标所有者的场合使用；仅建议用于平台指示，例如登录按钮旁标注「用 GitHub 登录」。商业使用请自行确认各平台品牌规范。

本包不内嵌字体文件。渲染使用系统字体，`render` 默认 `Microsoft YaHei`，字体许可由使用者所在系统承担。
