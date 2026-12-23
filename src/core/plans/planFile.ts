import { isMap, isSeq, parseDocument, type Document } from "yaml";
import { errorText } from "../errors";
import type { RelationKind } from "../model";

export const PLANS_FOLDER = ".big-brother/plans";

export type PlanKind = "module" | "change";
export type PlanStatus = "draft" | "building" | "done";

export interface Connection {
  from?: string;
  to?: string;
  kind?: RelationKind;
  note?: string;
}

export interface Plan {
  slug: string;
  kind: PlanKind;
  name: string;
  path: string;
  status: PlanStatus;
  connections: Connection[];
  fingerprint?: string;
}

export type PlanFile = { slug: string; plan: Plan } | { slug: string; error: string };

const KINDS: readonly string[] = ["module", "change"] satisfies PlanKind[];
const STATUSES: readonly string[] = ["draft", "building", "done"] satisfies PlanStatus[];
const RELATIONS: readonly string[] = ["imports", "inherits", "calls", "instantiates", "event", "http"] satisfies RelationKind[];
const BLOCK = /^(\uFEFF?---[ \t]*\r?\n)([\s\S]*?)(\r?\n---[ \t]*(?=\r?\n|$))/;
const SECTIONS = { what: "## What it should do", done: "## Done when", agent: "## For the agent" };

export function isSlug(text: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(text);
}

export function slugify(name: string, taken: ReadonlySet<string> = new Set()): string {
  const base = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").slice(0, 50).replace(/^-|-$/g, "") || "plan";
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

export function parsePlan(slug: string, text: string): PlanFile {
  try {
    if (!isSlug(slug)) throw new Error("The file name may only contain a-z, 0-9 and single dashes");
    return { slug, plan: readPlan(slug, text) };
  } catch (error) {
    return { slug, error: errorText(error) };
  }
}

function readPlan(slug: string, text: string): Plan {
  const data: unknown = blockOf(text).document.toJS();
  if (!isRecord(data)) throw new Error("The settings block is empty");
  const { kind, name, path, status = "draft", connections, fingerprint } = data;
  if (!isOneOf(kind, KINDS)) throw new Error("kind must be module or change");
  if (typeof name !== "string" || !name.trim()) throw new Error("name is missing");
  const where = typeof path === "string" ? projectPath(path) : undefined;
  if (where === undefined) throw new Error("path must be a file or folder inside the project");
  if (!isOneOf(status, STATUSES)) throw new Error("status must be draft, building or done");
  if (connections != null && !Array.isArray(connections)) throw new Error("connections must be a list");
  return {
    slug, kind: kind as PlanKind, name: name.trim(), path: where, status: status as PlanStatus,
    connections: (connections as unknown[] | null | undefined ?? []).map(readConnection),
    ...(typeof fingerprint === "string" && { fingerprint }),
  };
}

function readConnection(value: unknown, index: number): Connection {
  const fail = (problem: string) => new Error(`Connection ${index + 1}: ${problem}`);
  if (!isRecord(value)) throw fail("write it as `to: path` or `from: path`");
  const { from, to, kind, note } = value;
  if ((from == null) === (to == null)) throw fail("give either `to` or `from`");
  const other = from ?? to;
  const path = typeof other === "string" ? projectPath(other) : undefined;
  if (path === undefined) throw fail("the path must be inside the project");
  if (kind != null && !isOneOf(kind, RELATIONS)) throw fail(`kind must be one of ${RELATIONS.join(", ")}`);
  return {
    ...(from == null ? { to: path } : { from: path }),
    ...(kind != null && { kind: kind as RelationKind }),
    ...(typeof note === "string" && { note }),
  };
}

export function newPlanText({ kind, name, path }: Pick<Plan, "kind" | "name" | "path">): string {
  const document = parseDocument("{}");
  document.contents = document.createNode({ kind, name, path, status: "draft", connections: [] }) as never;
  const scope = kind === "module"
    ? "Build only what this file describes, in `path`, using the listed connections."
    : "Change only what this file describes, in `path`, using the listed connections.";
  return `---
${document.toString({ lineWidth: 0 })}---
${SECTIONS.what}


${SECTIONS.done}


${SECTIONS.agent}
${scope}
In a connection, \`to\` is something this code uses and \`from\` is something that uses it.
Follow the project's own instructions. Do not edit the block at the top.
If something is unclear, ask before building.
`;
}

export function isDescribed(text: string): boolean {
  const body = text.replace(BLOCK, "").split(SECTIONS.agent)[0]!;
  return body.replace(SECTIONS.what, "").replace(SECTIONS.done, "").trim() !== "";
}

export interface PlanEdit {
  status?: PlanStatus;
  fingerprint?: string;
  add?: Connection;
  remove?: Connection;
}

export function editPlanBlock(text: string, edit: PlanEdit): { block: string; replaces: number } {
  const { document, match } = blockOf(text);
  if (edit.status) document.set("status", edit.status);
  if (edit.fingerprint) document.set("fingerprint", edit.fingerprint);
  if (edit.add) {
    let list = document.get("connections", true);
    if (!isSeq(list)) {
      document.set("connections", document.createNode([]));
      list = document.get("connections", true);
    }
    if (isSeq(list)) {
      if (list.items.length === 0) list.flow = false;
      list.add(document.createNode(edit.add));
    }
  }
  const { remove } = edit;
  const list = document.get("connections", true);
  if (remove && isSeq(list)) {
    const index = list.items.findIndex((item) => {
      if (!isMap(item)) return false;
      const same = (key: "from" | "to") => {
        const value = item.get(key);
        return (typeof value === "string" ? projectPath(value) : undefined) === remove[key];
      };
      return same("from") && same("to") && (item.get("kind") ?? undefined) === remove.kind;
    });
    if (index !== -1) list.items.splice(index, 1);
    if (list.items.length === 0) list.flow = true;
  }
  const eol = match[1]!.endsWith("\r\n") ? "\r\n" : "\n";
  const body = document.toString({ lineWidth: 0 }).trimEnd().replace(/\r?\n/g, eol);
  return { block: match[1]! + body + match[3]!, replaces: match[0].length };
}

function blockOf(text: string): { document: Document.Parsed; match: RegExpExecArray } {
  const match = BLOCK.exec(text);
  if (!match) throw new Error("The settings block between the --- lines is missing");
  const document = parseDocument(match[2]!);
  if (document.errors.length > 0) throw new Error(document.errors[0]!.message.split("\n")[0]!);
  return { document, match };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOneOf(value: unknown, options: readonly string[]): boolean {
  return typeof value === "string" && options.includes(value);
}
