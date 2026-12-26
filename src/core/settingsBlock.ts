import { parseDocument, type Document } from "yaml";

const BLOCK = /^(\uFEFF?---[ \t]*\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?=\r?\n|$))/;

export function blockOf(text: string): { document: Document.Parsed; match: RegExpExecArray } {
  const match = BLOCK.exec(text);
  if (!match) throw new Error("The settings block between the --- lines is missing");
  const document = parseDocument(match[2]!);
  if (document.errors.length > 0) throw new Error(document.errors[0]!.message.split("\n")[0]!);
  return { document, match };
}

export function withoutBlock(text: string): string {
  return text.replace(BLOCK, "");
}

export function settingsText(document: Document): string {
  return document.toString({ lineWidth: 0, flowCollectionPadding: false });
}

export function writeBlock(document: Document.Parsed, match: RegExpExecArray): string {
  const eol = match[1]!.endsWith("\r\n") ? "\r\n" : "\n";
  return match[1]! + settingsText(document).trimEnd().replace(/\r?\n/g, eol) + match[3]!;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isOneOf(value: unknown, options: readonly string[]): boolean {
  return typeof value === "string" && options.includes(value);
}

export function isSlug(text: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(text);
}

export function slugify(name: string, taken: ReadonlySet<string> = new Set(), fallback = "plan"): string {
  const base = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").slice(0, 50).replace(/^-|-$/g, "") || fallback;
  let slug = base;
  for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`;
  return slug;
}

export function projectPath(input: string): string | undefined {
  const text = input.trim().replaceAll("\\", "/");
  if (!text || text.startsWith("/") || /^[a-z]:/i.test(text) || /[\u0000-\u001f]/.test(text)) return undefined;
  const parts = text.split("/").filter((p) => p !== "" && p !== ".");
  if (parts.length === 0 || parts.includes("..") || parts[0] === ".big-brother" || parts[0] === ".git") return undefined;
  return parts.join("/");
}

export function readPaths(value: unknown, key: string): string[] {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new Error(`${key} must be a list of files or folders`);
  return value.map((item: unknown) => {
    const path = typeof item === "string" ? projectPath(item) : undefined;
    if (path === undefined) throw new Error(`${key} may only list files or folders inside the project`);
    if (/[*?]/.test(path)) throw new Error(`${key} does not support patterns such as ${path}. List the folder instead`);
    return path;
  });
}
