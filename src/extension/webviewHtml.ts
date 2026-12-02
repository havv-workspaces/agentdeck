import { randomBytes } from "node:crypto";
import * as vscode from "vscode";

/** Strict CSP: only our bundled script (nonce) and stylesheet; no network, no inline script. */
export function webviewHtml(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  const nonce = randomBytes(16).toString("hex");
  const base = vscode.Uri.joinPath(extensionUri, "dist", "webview");
  const js = webview.asWebviewUri(vscode.Uri.joinPath(base, "main.js"));
  const css = webview.asWebviewUri(vscode.Uri.joinPath(base, "main.css"));
  const csp = [
    "default-src 'none'",
    `style-src ${webview.cspSource}`,
    `script-src 'nonce-${nonce}'`,
    `img-src ${webview.cspSource} data:`,
  ].join("; ");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="${css}">
<title>AgentDeck</title>
</head>
<body>
<div id="root"></div>
<script nonce="${nonce}" type="module" src="${js}"></script>
</body>
</html>`;
}
