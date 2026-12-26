import { isTestPath } from "../roles";

export function testPaths(files: readonly string[]): string[] {
  const mixed = new Set(files.filter((f) => !isTestPath(f)).flatMap(foldersOf));
  const found = files.filter(isTestPath).map((file) => foldersOf(file).find((folder) => !mixed.has(folder)) ?? file);
  return [...new Set(found)].sort();
}

function foldersOf(file: string): string[] {
  const parts = file.split("/").slice(0, -1);
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}
