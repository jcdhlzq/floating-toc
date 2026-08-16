# Floating TOC for Markdown Preview

在 VSCode 内置 Markdown 预览中展示浮动目录（Floating TOC），类似 Chrome 的 SmartTOC 插件。

## 功能

1. **展开 / 贴边吸附**：目录面板可展开或吸附到预览右边缘，吸附时仅显示竖排 “TOC” 标签，点击标签重新展开。
2. **滚动归属切换**：默认由预览页面响应滚轮；鼠标移入 TOC 面板或点击面板后，滚轮滚动目录列表；鼠标移出面板或点击面板外部，恢复页面响应滚动。
3. **当前标题高亮**：随页面滚动自动高亮当前所在标题（首标题前高亮第一个，滚到页底高亮最后一个）；颜色使用 VSCode 主题变量，自动适配深色 / 浅色主题。
4. **窄屏自动吸附**：面板宽度 300px；当预览宽度 ≤ 350px 时，页面滚动期间面板自动吸附，滚动停止 250ms 后恢复之前的状态（展开或保持吸附）。

## 使用

无需安装依赖、无构建步骤：

1. 在 VSCode 中打开本目录；
2. 按 `F5` 启动扩展开发宿主（Extension Development Host）；
3. 在新窗口中打开任意 Markdown 文件，按 `Cmd+Shift+V`（macOS）/ `Ctrl+Shift+V` 打开预览。

## 实现说明

通过官方贡献点 `markdown.previewScripts` / `markdown.previewStyles` 将脚本与样式注入内置 Markdown 预览 webview，因此不需要 markdown-it 插件，且 TOC 直接作用于 VSCode 渲染的标题元素。预览内容随编辑更新时，通过 `MutationObserver` 原地重建目录。
