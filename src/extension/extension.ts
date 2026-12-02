import * as vscode from "vscode";
import { t } from "../i18n/strings";
import { Controller } from "./controller";
import { webviewHtml } from "./webviewHtml";

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const controller = new Controller(context);
  context.subscriptions.push(controller);
  await controller.start();

  const webviewOptions = (): vscode.WebviewOptions => ({
    enableScripts: true,
    localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, "dist", "webview")],
  });

  const panels = new Set<vscode.WebviewPanel>();
  const sidebar: vscode.WebviewViewProvider = {
    resolveWebviewView(view) {
      view.webview.options = webviewOptions();
      view.webview.html = webviewHtml(view.webview, context.extensionUri);
      const sub = controller.attach(view.webview, () => view.visible);
      view.onDidDispose(() => sub.dispose());
      view.onDidChangeVisibility(() => view.visible && void controller.refresh());
    },
  };
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (!e.affectsConfiguration("agentdeck.language")) return;
      for (const p of panels) p.title = t(controller.lang(), "ext.panelTitle");
    }),
    vscode.window.registerWebviewViewProvider("agentdeck.sidebar", sidebar),
    vscode.commands.registerCommand("agentdeck.openPanel", () => {
      const panel = vscode.window.createWebviewPanel("agentdeck.panel", t(controller.lang(), "ext.panelTitle"), vscode.ViewColumn.Active, {
        ...webviewOptions(),
        retainContextWhenHidden: true,
      });
      panel.webview.html = webviewHtml(panel.webview, context.extensionUri);
      const sub = controller.attach(panel.webview, () => panel.visible);
      panels.add(panel);
      panel.onDidDispose(() => {
        panels.delete(panel);
        sub.dispose();
      });
    }),
    vscode.commands.registerCommand("agentdeck.refresh", () => controller.refresh()),
  );
}

export function deactivate(): void {}
