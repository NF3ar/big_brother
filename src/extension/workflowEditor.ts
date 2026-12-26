import { basename } from "node:path";
import * as vscode from "vscode";
import { errorText } from "../core/errors";
import { editWorkflow, parseWorkflow, type WorkflowEdit } from "../core/workflows/workflowFile";
import type { EditorHostMessage, EditorMessage } from "../webview/workflow/protocol";
import { choosePath } from "./choosePath";
import { pageHtml } from "./pageHtml";

export const WORKFLOW_EDITOR = "bigBrother.workflow";

export class WorkflowEditorProvider implements vscode.CustomTextEditorProvider {
  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly projectFiles: () => Promise<readonly string[]>,
    private readonly log: vscode.LogOutputChannel,
  ) {}

  resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
    const dist = vscode.Uri.joinPath(this.extensionUri, "dist");
    const { webview } = panel;
    const post = (message: EditorHostMessage) => void webview.postMessage(message);
    const read = () => parseWorkflow(basename(document.uri.fsPath, ".md"), document.getText());
    const show = () => post({ type: "workflow", file: read() });
    let queue = Promise.resolve();
    const listeners = [
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.document.uri.toString() === document.uri.toString() && e.contentChanges.length > 0) show();
      }),
      webview.onDidReceiveMessage((message: EditorMessage) => {
        queue = queue.then(() => this.receive(message, document, show)).catch((error: unknown) => {
          this.log.warn(errorText(error));
          post({ type: "refused", message: errorText(error) });
        });
      }),
    ];
    panel.onDidDispose(() => listeners.forEach((l) => l.dispose()));
    webview.options = { enableScripts: true, localResourceRoots: [dist] };
    webview.html = pageHtml(webview, vscode.Uri.joinPath(dist, "workflow.js"), "Workflow");
  }

  private async receive(message: EditorMessage, document: vscode.TextDocument, show: () => void): Promise<void> {
    switch (message.type) {
      case "ready":
        return show();
      case "openText":
        await vscode.commands.executeCommand("vscode.openWith", document.uri, "default");
        return;
      case "edit":
        return apply(document, message.edit);
      case "choosePath": {
        const folder = vscode.workspace.getWorkspaceFolder(document.uri);
        if (!folder) return;
        const { id, access } = message;
        const path = await choosePath(folder, await this.projectFiles(), `${access === "noAccess" ? "No access" : "Read only"} in ${id}`);
        const file = parseWorkflow("workflow", document.getText());
        const stage = "workflow" in file ? file.workflow.stages.find((s) => s.id === id) : undefined;
        if (path === undefined || !stage) return;
        const without = { noAccess: stage.noAccess.filter((p) => p !== path), readOnly: stage.readOnly.filter((p) => p !== path) };
        return apply(document, { type: "update", id, set: { ...without, [access]: [...without[access], path] } });
      }
    }
  }
}

async function apply(document: vscode.TextDocument, change: WorkflowEdit): Promise<void> {
  const before = document.getText();
  const after = editWorkflow(before, change);
  if (after === before) return;
  let start = 0;
  while (start < before.length && before[start] === after[start]) start++;
  let end = 0;
  while (end < Math.min(before.length, after.length) - start && before.at(-1 - end) === after.at(-1 - end)) end++;
  const edit = new vscode.WorkspaceEdit();
  edit.replace(document.uri, new vscode.Range(document.positionAt(start), document.positionAt(before.length - end)), after.slice(start, after.length - end));
  if (!(await vscode.workspace.applyEdit(edit))) throw new Error("Could not change the workflow");
}
