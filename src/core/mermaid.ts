import type { ChangeStatus } from "./model";
import type { View, ViewEdge, ViewNode } from "./view";

type Changed = Exclude<ChangeStatus, "unchanged">;

export const STATUS_STYLE: Record<Changed, { fill: string; line: string; marker: string }> = {
  added: { fill: "#1a7f37", line: "#2ea043", marker: "+" },
  modified: { fill: "#0969da", line: "#388bfd", marker: "~" },
  deleted: { fill: "#b62324", line: "#f85149", marker: "-" },
};
export const PLAN_STYLE = { fill: "#3c2a66", line: "#a371f7", marker: "plan" };
type Look = ChangeStatus | "planned" | "outside";
const LOOKS = { ...STATUS_STYLE, planned: PLAN_STYLE };
const STYLED = Object.keys(LOOKS) as (keyof typeof LOOKS)[];
const lookOf = (item: ViewNode | ViewEdge): Look =>
  item.isPlanned ? "planned" : item.status === "unchanged" && "isOutside" in item && item.isOutside ? "outside" : item.status;

export function toMermaid(view: View, focus?: ReadonlySet<string>): string {
  const ids = new Map(view.nodes.map((n, i) => [n.key, `n${i}`]));
  const lines = ["flowchart LR"];

  const groups = new Map<string | undefined, ViewNode[]>();
  for (const n of view.nodes) groups.set(n.group, [...(groups.get(n.group) ?? []), n]);
  let groupIndex = 0;
  for (const [group, nodes] of groups) {
    const declarations = nodes.map((n) => {
      const look = lookOf(n);
      return `${ids.get(n.key)}["${escapeLabel(nodeText(n))}"]${look === "unchanged" ? "" : `:::${look}`}`;
    });
    if (group === undefined) lines.push(...declarations.map((d) => `  ${d}`));
    else lines.push(`  subgraph g${groupIndex++}["${escapeLabel(group)}"]`, ...declarations.map((d) => `    ${d}`), "  end");
  }

  const edgesByLook = new Map<Look, number[]>();
  view.edges.forEach((e, i) => {
    const look = lookOf(e);
    const arrow = look === "deleted" || look === "planned" ? "-.->" : "-->";
    const label = escapeLabel(edgeText(e));
    lines.push(`  ${ids.get(e.from)} ${arrow}|"${label}"| ${ids.get(e.to)}`);
    edgesByLook.set(look, [...(edgesByLook.get(look) ?? []), i]);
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

export function mark(label: string, status: ChangeStatus): string {
  return status === "unchanged" ? label : `[${STATUS_STYLE[status].marker}] ${label}`;
}

export function nodeText(n: ViewNode): string {
  if (n.isPlanned) return `[${PLAN_STYLE.marker}] ${n.label}`;
  return mark(n.label, n.status) + (n.plan ? ` [${PLAN_STYLE.marker}]` : "") + (n.failed ? " (too complex to analyze)" : n.stale ? " (syntax error)" : "");
}

export function edgeText(e: ViewEdge): string {
  const kinds = e.kinds.join(", ");
  return e.isPlanned ? `[${PLAN_STYLE.marker}] ${kinds}`.trimEnd() : mark(kinds, e.status);
}

function escapeLabel(label: string): string {
  return label.replace(/[^\p{L}\p{N} ./,()[\]+~-]/gu, (c) => `#${c.codePointAt(0)};`);
}
