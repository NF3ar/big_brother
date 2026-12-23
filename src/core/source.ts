import { createHash } from "node:crypto";

export type FileSource = ReadonlyMap<string, SourceText>;

export interface SourceText {
  text: string;
  hash: string;
}

export const MAX_FILE_BYTES = 1_000_000;

const IGNORED_DIRS = new Set([
  "node_modules", ".git", "dist", "build", "out", "coverage", "vendor",
  ".next", ".nuxt", ".venv", "venv", "__pycache__", "site-packages", ".tox",
]);
const CODE = /\.(?:[cm]?[jt]s|[jt]sx|py)$/;
const NOISE = /(?:\.d\.[cm]?ts|\.min\.js)$/;
const CONFIG = /(?:^|\/)(?:tsconfig[^/]*|jsconfig)\.json$/;

export function isIgnoredDir(name: string): boolean {
  return IGNORED_DIRS.has(name);
}

export function isRelevantPath(path: string): boolean {
  if (path.split("/").slice(0, -1).some(isIgnoredDir)) return false;
  return (CODE.test(path) && !NOISE.test(path)) || CONFIG.test(path);
}

export function sourceText(raw: string): SourceText {
  const text = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  return { text, hash: hashText(text) };
}

export function hashText(text: string): string {
  return createHash("sha1").update(text).digest("base64");
}

export function sourceFrom(files: Record<string, string>): FileSource {
  return new Map(Object.entries(files).map(([path, text]) => [path, sourceText(text)]));
}

export function commonFolder(paths: readonly string[]): string {
  let common = paths[0]?.split("/").slice(0, -1) ?? [];
  for (const path of paths) {
    const parts = path.split("/").slice(0, -1);
    const end = common.findIndex((part, i) => parts[i] !== part);
    if (end !== -1) common = common.slice(0, end);
  }
  return common.length ? common.join("/") + "/" : "";
}
