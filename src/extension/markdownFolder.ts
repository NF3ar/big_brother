import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as vscode from "vscode";
import { errorText } from "../core/errors";
import { isSlug, slugify } from "../core/settingsBlock";
import { ownFolder } from "./ownFolder";

type Failed = { slug: string; error: string };

export class MarkdownFolder<T> {
  constructor(
    protected readonly root: vscode.Uri,
    private readonly name: string,
    private readonly parse: (slug: string, text: string) => T,
  ) {}

  async uri(slug: string): Promise<vscode.Uri> {
    if (!isSlug(slug)) throw new Error(`Not a file in ${this.name}: ${slug}`);
    await this.folder();
    return vscode.Uri.joinPath(this.root, this.name, `${slug}.md`);
  }

  async read(): Promise<(T | Failed)[]> {
    let folder: string;
    try {
      folder = await this.folder();
    } catch (error) {
      return [{ slug: this.name.split("/").at(-1)!, error: errorText(error) }];
    }
    const open = new Map(vscode.workspace.textDocuments.filter((d) => !d.isClosed && d.isDirty).map((d) => [d.uri.fsPath, d]));
    const files: T[] = [];
    for (const name of (await list(folder)).sort()) {
      const file = join(folder, name);
      try {
        files.push(this.parse(name.slice(0, -3), open.get(file)?.getText() ?? await readFile(file, "utf8")));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }
    return files;
  }

  async create(name: string, text: string): Promise<string> {
    const folder = await this.folder();
    await mkdir(folder, { recursive: true });
    const taken = new Set((await list(folder)).map((n) => n.slice(0, -3).toLowerCase()));
    const slug = slugify(name, taken, this.name.split("/").at(-1)!.replace(/s$/, ""));
    await writeFile(join(folder, `${slug}.md`), text, { flag: "wx" });
    return slug;
  }

  async text(slug: string): Promise<string> {
    return (await this.document(slug)).getText();
  }

  async save(slug: string): Promise<void> {
    const document = await this.document(slug);
    if (document.isDirty && !(await document.save())) throw new Error(`Could not save ${slug}.md`);
  }

  async delete(slug: string): Promise<void> {
    await vscode.workspace.fs.delete(await this.uri(slug), { useTrash: true });
  }

  protected async document(slug: string): Promise<vscode.TextDocument> {
    return vscode.workspace.openTextDocument(await this.uri(slug));
  }

  private folder(): Promise<string> {
    return ownFolder(this.root.fsPath, this.name);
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
