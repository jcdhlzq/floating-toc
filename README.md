# Floating TOC for Markdown Preview

在 VSCode 内置 Markdown 预览中展示浮动目录（Floating TOC），类似 Chrome 的 SmartTOC 插件。

## 功能

1. **展开 / 贴边吸附**：目录面板可展开或吸附到预览边缘，吸附时仅显示竖排 “TOC” 标签，点击标签重新展开。支持左/右边缘停靠（`floatingToc.position`）。
2. **滚动归属切换**：默认由预览页面响应滚轮；鼠标移入 TOC 面板或点击面板后，滚轮滚动目录列表；鼠标移出面板或点击面板外部，恢复页面响应滚动。
3. **当前标题高亮**：随页面滚动自动高亮当前所在标题（首标题前高亮第一个，滚到页底高亮最后一个）；颜色使用 VSCode 主题变量，自动适配深色 / 浅色主题。
4. **窄屏自动吸附**：当预览宽度 ≤ 面板宽度 + 余量（默认 300 + 50）时，页面滚动期间面板自动吸附，滚动停止约 250ms 后恢复之前的状态（展开或保持吸附）。
5. **标题折叠**：含子标题的条目前显示折叠箭头，点击收起/展开整个子树；折叠状态在文档编辑重建后保留；当前高亮标题被折叠时高亮其最近可见的祖先。
6. **毛玻璃面板**：背景不透明度与模糊半径可调（`floatingToc.glassOpacity` / `floatingToc.glassBlur`），透出预览内容。
7. **滚动进度条**：面板停靠边缘显示当前阅读位置在全文的比例。
8. **快捷键**：预览聚焦时按 `Ctrl+Alt+T`（macOS `Cmd+Alt+T`）切换面板展开/吸附。

## 设置项

| 设置 | 默认值 | 说明 |
| --- | --- | --- |
| `floatingToc.panelWidth` | `300` | 面板宽度（px），窄屏自动吸附的基准阈值 |
| `floatingToc.collapseMargin` | `50` | 窄屏判定余量（px） |
| `floatingToc.position` | `right` | 面板停靠边缘（`right` / `left`） |
| `floatingToc.glassOpacity` | `0.03` | 毛玻璃背景不透明度（0~1） |
| `floatingToc.glassBlur` | `12` | 毛玻璃模糊半径（px） |

## 使用

1. 在 VSCode 中打开本目录，按 `F5` 启动扩展开发宿主；或打包安装：
   ```
   npx @vscode/vsce package
   code --install-extension floating-toc-<version>.vsix
   ```
2. 打开任意 Markdown 文件，按 `Cmd+Shift+V`（macOS）/ `Ctrl+Shift+V` 打开预览。

## 实现说明

- 通过官方贡献点 `markdown.previewScripts` / `markdown.previewStyles` 将脚本与样式注入内置 Markdown 预览 webview，无需 markdown-it 插件，TOC 直接作用于 VSCode 渲染的标题元素。
- 预览内容随编辑更新时，通过 `MutationObserver` 原地重建目录，并保留列表滚动位置、高亮项与折叠状态。
- 扩展宿主（`src/extension.js`）通过 `setContext` 把 `floatingToc.*` 配置与快捷键命令同步到 webview 全局状态，预览脚本据此应用配置；改动设置后需刷新预览生效。
