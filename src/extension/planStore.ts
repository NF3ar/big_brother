import * as vscode from "vscode";
import { editPlanBlock, parsePlan, PLANS_FOLDER, type PlanEdit, type PlanFile } from "../core/plans/planFile";
import { MarkdownFolder } from "./markdownFolder";

export class PlanStore extends MarkdownFolder<PlanFile> {
  constructor(root: vscode.Uri) {
    super(root, PLANS_FOLDER, parsePlan);
  }

  async edit(slug: string, change: PlanEdit, save = false): Promise<void> {
    const document = await this.document(slug);
    const wasDirty = document.isDirty;
    const text = document.getText();
    const { block, replaces } = editPlanBlock(text, change);
    if (block !== text.slice(0, replaces)) {
      const edit = new vscode.WorkspaceEdit();
      edit.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(replaces)), block);
      if (!(await vscode.workspace.applyEdit(edit))) throw new Error(`Could not update ${slug}.md`);
    }
    if (save || !wasDirty) await this.save(slug);
  }
}
