import { append } from "./collections";
import { ROOT, type ChangeStatus } from "./model";
import { folderRole, isFolderRole, ROLES, type Role } from "./roles";
import type { EdgeLine, View, ViewEdge, ViewNode } from "./view";

type Changed = Exclude<ChangeStatus, "unchanged">;

export const STATUS_STYLE: Record<Changed, { fill: string; line: string; marker: string }> = {
  added: { fill: "#1a7f37", line: "#2ea043", marker: "+" },
  modified: { fill: "#0969da", line: "#388bfd", marker: "~" },
  deleted: { fill: "#b62324", line: "#f85149", marker: "-" },
};
export const PLAN_STYLE = { fill: "#3c2a66", line: "#a371f7", marker: "plan" };
const IN_FOLDERS: ReadonlySet<Role> = new Set<Role>(["folder", "testFolder", "typescript", "javascript", "python", "test"]);
type Look = ChangeStatus | "planned" | "outside";
const LOOKS = { ...STATUS_STYLE, planned: PLAN_STYLE };
const STYLED = Object.keys(LOOKS) as (keyof typeof LOOKS)[];
const lookOf = (item: ViewNode | ViewEdge): Look =>
  item.isPlanned ? "planned" : item.status === "unchanged" && "isOutside" in item && item.isOutside ? "outside" : item.status;

export function groupRole({ group, role }: ViewNode): Role | undefined {
  return group !== undefined && role && IN_FOLDERS.has(role) ? folderRole(group) : undefined;
}

export function groupFolders(view: View): (string | undefined)[] {
  const first = new Map<string, ViewNode>();
  for (const n of view.nodes) if (n.group !== undefined && !first.has(n.group)) first.set(n.group, n);
  return [...first].map(([group, n]) => (groupRole(n) && group !== ROOT ? group : undefined));
}

export function toMermaid(view: View, focus?: ReadonlySet<string>): string {
  if (view.kind === "classes") return toClassDiagram(view);
  const ids = new Map(view.nodes.map((n, i) => [n.key, `n${i}`]));
  const lines = [`flowchart ${view.kind === "flowchart" || (view.kind === "structure" && !isWide(view)) ? "TD" : "LR"}`];

  const groups = new Map<string | undefined, ViewNode[]>();
  for (const n of view.nodes) append(groups, n.group, n);
  let groupIndex = 0;
  for (const [group, nodes] of groups) {
    const declarations = nodes.map((n) => {
      const look = lookOf(n);
      const [open, close] = shapeOf(view, n);
      const text = view.kind === "flowchart" ? wrap(nodeText(n), n.role === "decision" ? 20 : 40) : [nodeText(n)];
      return `${ids.get(n.key)}${open}"${text.map(escapeLabel).join("<br/>")}"${close}${look === "unchanged" ? "" : `:::${look}`}`;
    });
    if (group === undefined) lines.push(...declarations.map((d) => `  ${d}`));
    else {
      const id = `g${groupIndex++}`;
      const role = groupRole(nodes[0]!);
      lines.push(`  subgraph ${id}["${escapeLabel(group)}"]`, ...declarations.map((d) => `    ${d}`), "  end");
      if (role) lines.push(`  style ${id} stroke:${ROLES[role].color}`);
    }
  }

  const edgesByLook = new Map<Look, number[]>();
  view.edges.forEach((e, i) => {
    const look = lookOf(e);
    const isDashed = look === "deleted" || look === "planned";
    const arrow = e.line === "twoWay" ? (isDashed ? "-.-" : "---") : isDashed ? "-.->" : "-->";
    const text = edgeText(e);
    lines.push(`  ${ids.get(e.from)} ${arrow}${text || e.label === undefined ? `|"${escapeLabel(text)}"|` : ""} ${ids.get(e.to)}`);
    append(edgesByLook, look, i);
  });

  const dimmedNodes = focus ? view.nodes.filter((n) => !focus.has(n.key)).map((n) => ids.get(n.key)) : [];
  if (dimmedNodes.length > 0) lines.push("  classDef dimmed opacity:0.2", `  class ${dimmedNodes.join(",")} dimmed`);
  const isDimmed = (i: number) => focus !== undefined && !(focus.has(view.edges[i]!.from) && focus.has(view.edges[i]!.to));

  for (const look of STYLED) {
    const { fill, line } = LOOKS[look];
    const dash = look === "deleted" || look === "planned" ? ",stroke-dasharray:5 5" : "";
    if (view.nodes.some((n) => lookOf(n) === look)) {
      lines.push(`  classDef ${look} fill:${fill},stroke:${line},color:#ffffff,stroke-width:2px${dash}`);
    }
    linkStyle(look, `stroke:${line},stroke-width:2px${dash}`);
  }
  if (view.nodes.some((n) => lookOf(n) === "outside")) lines.push("  classDef outside fill:transparent,stroke:#8b949e,stroke-width:1px");
  lines.push(...roleStyles(view, ids));
  linkStyle("unchanged", "");
  return lines.join("\n") + "\n";

  function linkStyle(look: Look, style: string): void {
    const indexes = edgesByLook.get(look) ?? [];
    for (const dimmed of [false, true]) {
      const group = indexes.filter((i) => isDimmed(i) === dimmed);
      const full = [style, dimmed ? "opacity:0.15" : ""].filter(Boolean).join(",");
      if (group.length > 0 && full) lines.push(`  linkStyle ${group.join(",")} ${full}`);
    }
  }
}

const SIDE_BY_SIDE = 8;

function isWide(view: View): boolean {
  const called = new Set(view.edges.map((e) => e.to));
  return view.nodes.filter((n) => !called.has(n.key)).length > SIDE_BY_SIDE;
}

const MEMBER_LIMIT = 70;
const CLASS_ARROWS: Record<Extract<EdgeLine, "extends" | "implements" | "owns" | "holds" | "uses">, string> = {
  extends: "--|>", implements: "..|>", owns: "*--", holds: "-->", uses: "..>",
};

function toClassDiagram(view: View): string {
  const ids = new Map(view.nodes.map((n, i) => [n.key, `n${i}`]));
  const lines = ["classDiagram", "  direction LR"];
  for (const n of view.nodes) {
    const id = ids.get(n.key)!;
    lines.push(`  class ${id}["${escapeLabel(nodeText(n))}"]`);
    if (n.stereotype) lines.push(`  <<${n.stereotype}>> ${id}`);
    for (const m of n.members ?? []) {
      const text = mark(shorten(m.text, MEMBER_LIMIT), m.status);
      const [open, close] = m.kind === "method" ? [text.indexOf("("), text.lastIndexOf(")")] : [-1, -1];
      const end = text.indexOf("): ") === -1 ? close : text.indexOf("): ");
      const isWhole = open !== -1 && end > open;
      const written = isWhole
        ? `${escapeMember(text.slice(0, open))}(${escapeMember(text.slice(open + 1, end))})${m.suffix}${escapeMember(text.slice(end + 1).replace(/^: /, " "))}`
        : `${escapeMember(text)}${m.suffix}`;
      lines.push(`  ${id} : ${m.sign}${written}`);
    }
  }
  for (const e of view.edges) {
    const text = edgeText(e);
    lines.push(`  ${ids.get(e.from)} ${CLASS_ARROWS[e.line as keyof typeof CLASS_ARROWS]} ${ids.get(e.to)}${text ? ` : ${escapeMember(text)}` : ""}`);
  }
  for (const look of [...STYLED, "outside"] as const) {
    const members = view.nodes.filter((n) => lookOf(n) === look).map((n) => ids.get(n.key));
    if (members.length === 0) continue;
    lines.push(look === "outside" ? "  classDef outside fill:transparent,stroke:#8b949e" : `  classDef ${look} fill:${LOOKS[look].fill},stroke:${LOOKS[look].line},color:#ffffff`);
    lines.push(`  cssClass "${members.join(",")}" ${look}`);
  }
  lines.push(...roleStyles(view, ids));
  return lines.join("\n") + "\n";
}

function roleStyles(view: View, ids: ReadonlyMap<string, string>): string[] {
  const byRole = new Map<Role, string[]>();
  for (const n of view.nodes) if (n.role && !n.isPlanned) append(byRole, n.role, ids.get(n.key)!);
  return [...byRole].flatMap(([role, members]) => [
    `  classDef role_${role} stroke:${ROLES[role].color},stroke-width:2px${isFolderRole(role) ? ",font-weight:bold" : ""}`,
    view.kind === "classes" ? `  cssClass "${members.join(",")}" role_${role}` : `  class ${members.join(",")} role_${role}`,
  ]);
}

function shapeOf(view: View, n: ViewNode): [string, string] {
  if (n.role === "store") return ["[(", ")]"];
  if (n.role === "terminal" || n.role === "exit" || (view.kind === "dataflow" && n.role !== "external" && n.role !== "actor")) return ["([", "])"];
  if (n.role === "decision") return ["{", "}"];
  if (n.role === "loop") return ["{{", "}}"];
  return view.kind === "structure" && n.isOutside ? ["[[", "]]"] : ["[", "]"];
}

function wrap(text: string, width: number): string[] {
  const lines = [""];
  for (const word of shorten(text, width * 4).split(" ")) {
    const last = lines.at(-1)!;
    if (last && last.length + word.length >= width) lines.push(word);
    else lines[lines.length - 1] = last ? `${last} ${word}` : word;
  }
  return lines;
}

function shorten(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

export function mark(label: string, status: ChangeStatus): string {
  return status === "unchanged" ? label : `[${STATUS_STYLE[status].marker}] ${label}`;
}

export function nodeText(n: ViewNode): string {
  if (n.isPlanned) return `[${PLAN_STYLE.marker}] ${n.label}`;
  return mark(n.label, n.status) + (n.plan ? ` [${PLAN_STYLE.marker}]` : "") + (n.failed ? " (too complex to analyze)" : n.stale ? " (syntax error)" : "");
}

export function edgeText(e: ViewEdge): string {
  const kinds = e.label ?? e.kinds.join(", ");
  if (e.line === "removed") return "removed";
  return e.isPlanned ? `[${PLAN_STYLE.marker}] ${kinds}`.trimEnd() : mark(kinds, e.status).trimEnd();
}

function escapeMember(text: string): string {
  return text.replace(/[^\p{L}\p{N} .,[\]+-]/gu, (c) => `#${c.codePointAt(0)};`);
}

function escapeLabel(label: string): string {
  return label.replace(/[^\p{L}\p{N} ./,()[\]+~-]/gu, (c) => `#${c.codePointAt(0)};`);
}
