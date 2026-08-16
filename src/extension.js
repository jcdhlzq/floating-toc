const vscode = require('vscode');

/**
 * 扩展宿主：负责两件事
 * 1. 把 floatingToc.* 配置同步到 Markdown 预览 webview 全局状态
 *    （webview 脚本通过 window.__floatingTocConfig 读取）；
 * 2. 注册 floating-toc.togglePanel 命令（快捷键 Ctrl/Cmd+Alt+T），
 *    切换 TOC 面板展开/吸附。
 *
 * 预览脚本本身仍由 markdown.previewScripts 注入，与此文件解耦。
 */

function syncConfig() {
  const cfg = vscode.workspace.getConfiguration('floatingToc');
  vscode.commands.executeCommand('setContext', 'floatingToc.config', {
    panelWidth: cfg.get('panelWidth'),
    collapseMargin: cfg.get('collapseMargin'),
    position: cfg.get('position'),
    glassOpacity: cfg.get('glassOpacity'),
    glassBlur: cfg.get('glassBlur'),
  });
}

function activate(context) {
  syncConfig();

  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('floatingToc')) syncConfig();
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('floating-toc.togglePanel', () => {
      vscode.commands.executeCommand('setContext', 'floatingToc.toggle', Date.now());
    })
  );
}

function deactivate() {}

module.exports = { activate, deactivate };
