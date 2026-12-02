import * as vscode from "vscode";

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand("agentdeck.refresh", () => {
      void vscode.window.showInformationMessage("AgentDeck: nothing to refresh yet.");
    }),
  );
}

export function deactivate(): void {}
