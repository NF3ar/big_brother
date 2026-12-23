import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as vscode from "vscode";
import { errorText } from "../core/errors";
import {
  editPlanBlock, isSlug, newPlanText, parsePlan, PLANS_FOLDER, slugify, type Plan, type PlanEdit, type PlanFile,
} from "../core/plans/planFile";
import { planFolder } from "./planFolder";

export class PlanStore {
  constructor(private readonly root: vscode.Uri) {}

  async uri(slug: string): Promise<vscode.Uri> {
    if (!isSlug(slug)) throw new Error(`Not a plan: ${slug}`);
    await planFolder(this.root.fsPath);
    return vscode.Uri.joinPath(this.root, PLANS_FOLDER, `${slug}.md`);
  }

  async read(): Promise<PlanFile[]> {
    let folder: string;
    try {
      folder = await planFolder(this.root.fsPath);
    } catch (error) {
      return [{ slug: "plans", error: errorText(error) }];
    }
    const open = new Map(vscode.workspace.textDocuments.filter((d) => !d.isClosed && d.isDirty).map((d) => [d.uri.fsPath, d]));
    const plans: PlanFile[] = [];
    for (const name of (await list(folder)).sort()) {
      const file = join(folder, name);
      try {
        plans.push(parsePlan(name.slice(0, -3), open.get(file)?.getText() ?? await readFile(file, "utf8")));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    return plans;
  }

  async create(plan: Pick<Plan, "kind" | "name" | "path">): Promise<string> {
    const folder = await planFolder(this.root.fsPath);
    await mkdir(folder, { recursive: true });
    const slug = slugify(plan.name, new Set((await list(folder)).map((n) => n.slice(0, -3).toLowerCase())));
    await writeFile(join(folder, `${slug}.md`), newPlanText(plan), { flag: "wx" });
    return slug;
  }

  async text(slug: string): Promise<string> {
    return (await vscode.workspace.openTextDocument(await this.uri(slug))).getText();
  }

  async edit(slug: string, change: PlanEdit, save = false): Promise<void> {
    const document = await vscode.workspace.openTextDocument(await this.uri(slug));
    const wasDirty = document.isDirty;
    const text = document.getText();
    const { block, replaces } = editPlanBlock(text, change);
    if (block !== text.slice(0, replaces)) {
      const edit = new vscode.WorkspaceEdit();
      edit.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(replaces)), block);
      if (!(await vscode.workspace.applyEdit(edit))) throw new Error(`Could not update ${slug}.md`);
    }
    if ((save || !wasDirty) && document.isDirty && !(await document.save())) throw new Error(`Could not save ${slug}.md`);
  }

  async delete(slug: string): Promise<void> {
    await vscode.workspace.fs.delete(await this.uri(slug), { useTrash: true });
  }
}

async function list(folder: string): Promise<string[]> {
  try {
    const entries = await readdir(folder, { withFileTypes: true });
    return entries.filter((e) => e.isFile() && e.name.endsWith(".md")).map((e) => e.name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}
