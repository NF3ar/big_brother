import * as vscode from "vscode";
import type { Analyzer } from "../core/analyzers/analyzer";
import { createPythonAnalyzer } from "../core/analyzers/python";
import { typescriptAnalyzer } from "../core/analyzers/typescript";
import { ArchitecturePanel } from "./panel";

export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel("Big Brother", { log: true });
  let analyzers: Promise<Analyzer[]> | undefined;
  const start = vscode.window.createTreeView("bigBrother.start", {
    treeDataProvider: { getChildren: () => [], getTreeItem: (item: vscode.TreeItem) => item },
  });
  const openWhenVisible = (visible: boolean) => {
    if (visible && vscode.workspace.workspaceFolders?.length) void vscode.commands.executeCommand("bigBrother.open");
  };
  context.subscriptions.push(
    log,
    start,
    start.onDidChangeVisibility((e) => openWhenVisible(e.visible)),
    vscode.commands.registerCommand("bigBrother.open", async () => {
      const folder = vscode.workspace.workspaceFolders?.[0];
      if (!folder) {
        void vscode.window.showInformationMessage("Open a folder to see its architecture.");
        return;
      }
      ArchitecturePanel.show(context, folder, await (analyzers ??= loadAnalyzers(context.extensionUri, log)), log);
    }),
    vscode.commands.registerCommand("bigBrother.refresh", () => ArchitecturePanel.current?.refresh()),
    vscode.commands.registerCommand("bigBrother.delegate", async (uri?: vscode.Uri) => {
      const plan = uri ?? vscode.window.activeTextEditor?.document.uri;
      if (!plan) return;
      if (!ArchitecturePanel.current) await vscode.commands.executeCommand("bigBrother.open");
      await ArchitecturePanel.current?.delegate(plan);
    }),
    { dispose: () => ArchitecturePanel.current?.dispose() },
  );
  openWhenVisible(start.visible);
}

async function loadAnalyzers(extension: vscode.Uri, log: vscode.LogOutputChannel): Promise<Analyzer[]> {
  try {
    const read = (name: string) => vscode.workspace.fs.readFile(vscode.Uri.joinPath(extension, "dist", name));
    const [runtime, grammar] = await Promise.all([read("web-tree-sitter.wasm"), read("tree-sitter-python.wasm")]);
    return [typescriptAnalyzer, await createPythonAnalyzer({ runtime, grammar })];
  } catch (error) {
    log.error(error instanceof Error ? error : String(error));
    void vscode.window.showWarningMessage("Big Brother could not load its Python support, so Python files are not shown.");
    return [typescriptAnalyzer];
  }
}
