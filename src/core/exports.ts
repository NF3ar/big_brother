import type { FileFacts } from "./analyzers/analyzer";

export interface LinkedFile {
  path: string;
  facts: FileFacts;
  resolve(specifier: string): string | undefined;
}

export function findDeclaration(
  files: ReadonlyMap<string, LinkedFile>, path: string, name: string,
  isDeclared: (path: string, name: string) => boolean, seen = new Set<string>(),
): { path: string; name: string } | undefined {
  const key = `${path}#${name}`;
  const file = files.get(path);
  if (!file || seen.has(key)) return undefined;
  seen.add(key);
  if (isDeclared(path, name)) return { path, name };
  for (const e of file.facts.design.exports) {
    if (e.exported !== name && !(e.exported === "*" && name !== "default")) continue;
    const wanted = e.exported === "*" ? name : e.name;
    const target = e.specifier === undefined ? path : file.resolve(e.specifier);
    const found = target === undefined ? undefined : findDeclaration(files, target, wanted, isDeclared, seen);
    if (found) return found;
  }
  return undefined;
}
