import * as vscode from "vscode";
import { testPaths } from "../core/workflows/testPaths";
import { newWorkflowText, type WorkflowFile } from "../core/workflows/workflowFile";
import type { WebviewMessage } from "../webview/protocol";
import type { MarkdownFolder } from "./markdownFolder";
import { WORKFLOW_EDITOR } from "./workflowEditor";

export interface WorkflowContext {
  store: MarkdownFolder<WorkflowFile>;
  workflows: readonly WorkflowFile[];
  files: readonly string[];
  column: vscode.ViewColumn;
}

type WorkflowMessage = Extract<WebviewMessage, { type: "newWorkflow" | "workflow" }>;

export async function handleWorkflowMessage(message: WorkflowMessage, { store, workflows, files, column }: WorkflowContext): Promise<void> {
  if (message.type === "newWorkflow") {
    const name = (await vscode.window.showInputBox({ title: "New workflow", prompt: "Name", value: "Tests first" }))?.trim();
    if (!name) return;
    const slug = await store.create(name, newWorkflowText(name, testPaths(files)));
    return open(await store.uri(slug), WORKFLOW_EDITOR);
  }
  const file = workflows.find((w) => w.slug === message.slug);
  if (!file) return;
  const uri = await store.uri(file.slug);
  if (message.action !== "delete") return open(uri, message.action === "design" ? WORKFLOW_EDITOR : "default");
  const answer = await vscode.window.showWarningMessage(
    `Delete the workflow "${"workflow" in file ? file.workflow.name : file.slug}"?`,
    { modal: true, detail: "The file moves to the trash. Plans that use it keep their text." }, "Delete");
  if (answer === "Delete") await store.delete(file.slug);

  async function open(target: vscode.Uri, editor: string): Promise<void> {
    await vscode.commands.executeCommand("vscode.openWith", target, editor, { viewColumn: column, preview: false });
  }
}
