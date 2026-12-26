const vscode = require("vscode");

exports.activate = () => {
  const revealed = [];
  vscode.window.registerCustomEditorProvider("sidemark-test.editor", {
    resolveCustomTextEditor(document, panel) {
      panel.webview.html = "<p>Third-party editor</p>";
    },
  });
  vscode.commands.registerCommand("sidemark-test.revealLine", (uri, line) => {
    revealed.push([uri.toString(), line]);
  });
  return { revealed };
};
