import { isMap, isSeq, parseDocument } from "yaml";
import { errorText } from "../errors";
import type { RelationKind } from "../model";
import type { Blocks } from "../sandbox/sandbox";
import { blockOf, isOneOf, isRecord, isSlug, projectPath, readPaths, settingsText, withoutBlock, writeBlock } from "../settingsBlock";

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
  workflow?: string;
  stage?: string;
  noAccess?: string[];
  readOnly?: string[];
}

export type PlanFile = { slug: string; plan: Plan } | { slug: string; error: string };

const KINDS: readonly string[] = ["module", "change"] satisfies PlanKind[];
const STATUSES: readonly string[] = ["draft", "building", "done"] satisfies PlanStatus[];
const RELATIONS: readonly string[] = ["imports", "inherits", "calls", "instantiates", "event", "http"] satisfies RelationKind[];
const SECTIONS = { what: "## What it should do", done: "## Done when", agent: "## For the agent" };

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
  const { kind, name, path, status = "draft", connections, fingerprint, workflow, stage } = data;
  const misspelled = Object.keys(data).find((key) => /^(no|read)/i.test(key) && key !== "noAccess" && key !== "readOnly");
  if (misspelled !== undefined) throw new Error(`Unknown setting ${misspelled}. Use noAccess or readOnly`);
  const [noAccess, readOnly] = [readPaths(data.noAccess, "noAccess"), readPaths(data.readOnly, "readOnly")];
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
    ...(typeof workflow === "string" && isSlug(workflow) && typeof stage === "string" && isSlug(stage) && { workflow, stage }),
    ...(noAccess.length > 0 && { noAccess }),
    ...(readOnly.length > 0 && { readOnly }),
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
${settingsText(document)}---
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
  const body = withoutBlock(text).split(SECTIONS.agent)[0]!;
  return body.replace(SECTIONS.what, "").replace(SECTIONS.done, "").trim() !== "";
}

export interface PlanEdit {
  status?: PlanStatus;
  fingerprint?: string;
  add?: Connection;
  remove?: Connection;
  at?: { workflow: string; stage: string } | null;
  block?: { path: string; access: keyof Blocks };
  unblock?: string;
}

export function blocksOf({ noAccess = [], readOnly = [] }: Partial<Blocks>): Blocks {
  return { noAccess, readOnly };
}

export function editPlanBlock(text: string, edit: PlanEdit): { block: string; replaces: number } {
  const { document, match } = blockOf(text);
  if (edit.status) document.set("status", edit.status);
  if (edit.fingerprint) document.set("fingerprint", edit.fingerprint);
  if (edit.at === null) for (const key of ["workflow", "stage"]) document.delete(key);
  else if (edit.at) for (const key of ["workflow", "stage"] as const) document.set(key, edit.at[key]);
  const path = edit.block?.path ?? edit.unblock;
  if (path !== undefined) {
    const data: unknown = document.toJS();
    for (const key of ["noAccess", "readOnly"] as const) {
      const now = isRecord(data) ? readPaths(data[key], key) : [];
      const wanted = [...now.filter((p) => p !== path), ...(edit.block?.access === key ? readPaths([path], key) : [])];
      if (wanted.length > 0) document.set(key, document.createNode(wanted, { flow: true }));
      else document.delete(key);
    }
  }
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
  return { block: writeBlock(document, match), replaces: match[0].length };
}
