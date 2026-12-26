import * as vscode from "vscode";
import type { Analyzer } from "../core/analyzers/analyzer";
import { createPythonAnalyzer } from "../core/analyzers/python";
import { typescriptAnalyzer } from "../core/analyzers/typescript";
import { ArchitecturePanel } from "./panel";
import { WORKFLOW_EDITOR, WorkflowEditorProvider } from "./workflowEditor";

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
    vscode.window.registerCustomEditorProvider(WORKFLOW_EDITOR, new WorkflowEditorProvider(context.extensionUri, projectFiles, log)),
    vscode.commands.registerCommand("bigBrother.designWorkflow", (uri?: vscode.Uri) => reopen(uri, WORKFLOW_EDITOR)),
    vscode.commands.registerCommand("bigBrother.openWorkflowAsMarkdown", (uri?: vscode.Uri) => reopen(uri, "default")),
    { dispose: () => ArchitecturePanel.current?.dispose() },
  );
  openWhenVisible(start.visible);
}

async function reopen(uri: vscode.Uri | undefined, editor: string): Promise<void> {
  const target = uri ?? vscode.window.activeTextEditor?.document.uri;
  if (target) await vscode.commands.executeCommand("vscode.openWith", target, editor);
}

async function projectFiles(): Promise<readonly string[]> {
  const known = ArchitecturePanel.current?.projectFiles() ?? [];
  if (known.length > 0) return known;
  const found = await vscode.workspace.findFiles("**/*.{ts,tsx,js,jsx,mjs,cjs,py}", "**/{node_modules,dist,build,out,.venv,venv}/**", 5000);
  return found.map((uri) => vscode.workspace.asRelativePath(uri, false)).sort();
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
