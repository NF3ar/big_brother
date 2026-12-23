import { groupRole } from "../core/mermaid";
import { ROLES } from "../core/roles";
import type { DiagramKind, View } from "../core/view";
import { create } from "./dom";
import { BUSY_ARROWS } from "./lightUp";
import { iconElement } from "./umlIcons";

const NOTES: Partial<Record<DiagramKind, string>> = {
  classes: "─▷ extends   ┄▷ implements   ◆─ creates and keeps   ─> keeps   ┄> uses   + public   # protected   - private   underlined: static",
  dataflow: "Arrows carry data. A line without an arrowhead means the direction is not visible in the code.",
  structure: "↓ passed in   ↑ returned   Double sides: outside the part shown",
  flowchart: "Dashed red: a step that was removed, next to where it used to be",
};

export function showKey(element: HTMLElement, view: View): void {
  const roles = [...new Set(view.nodes.flatMap((n) => (n.role && !n.isPlanned ? [n.role, groupRole(n)] : [])))];
  const items = (Object.keys(ROLES) as (keyof typeof ROLES)[]).filter((r) => roles.includes(r)).map((role) => {
    const item = create("span", "legend");
    item.append(iconElement(role), ROLES[role].label);
    return item;
  });
  if (view.critical?.length) {
    const item = create("span", "legend");
    item.append(create("i", "critical-line"), "Critical path: the longest chain, numbered");
    items.push(item);
  }
  const isBusy = view.kind !== "flowchart" && view.edges.length > BUSY_ARROWS;
  const note = [NOTES[view.kind], isBusy ? "Point at a box to see its arrows" : undefined].filter(Boolean).join("   ");
  element.replaceChildren(...items, ...(note ? [create("span", "note", note)] : []));
  element.hidden = element.childElementCount === 0;
}
