import { relative, sep } from "node:path";
import * as vscode from "vscode";
import { projectPath } from "../core/settingsBlock";
import { testPaths } from "../core/workflows/testPaths";

type Item = vscode.QuickPickItem & { path?: string; browse?: "folder" | "file" };

export async function choosePath(folder: vscode.WorkspaceFolder, files: readonly string[], title: string): Promise<string | undefined> {
  const tests = testPaths(files);
  const folders = [...new Set(files.flatMap((f) => f.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"))))].sort();
  const items: Item[] = [
    ...(tests.length > 0 ? [{ label: "Tests", kind: vscode.QuickPickItemKind.Separator }, ...tests.map((path) => ({ label: path, path }))] : []),
    { label: "Anything else", kind: vscode.QuickPickItemKind.Separator },
    { label: "$(folder-opened) Browse for a folder…", browse: "folder" },
    { label: "$(go-to-file) Browse for a file…", browse: "file" },
    ...folders.filter((path) => !tests.includes(path)).map((path) => ({ label: path, path })),
  ];
  const chosen = await vscode.window.showQuickPick(items, { title, placeHolder: "Choose a folder or file" });
  if (!chosen?.browse) return chosen?.path;
  const picked = await vscode.window.showOpenDialog({
    title, defaultUri: folder.uri, openLabel: "Choose", canSelectFolders: chosen.browse === "folder", canSelectFiles: chosen.browse === "file",
  });
  if (!picked?.[0]) return undefined;
  const path = projectPath(relative(folder.uri.fsPath, picked[0].fsPath).split(sep).join("/"));
  if (path === undefined) void vscode.window.showWarningMessage("Choose something inside the project, other than .git and .big-brother.");
  return path;
}
