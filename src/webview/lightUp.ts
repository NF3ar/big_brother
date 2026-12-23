import { STATUS_STYLE } from "../core/mermaid";
import type { View } from "../core/view";

export function lightUp(diagram: Element, nodeId: string | undefined): void {
  for (const part of diagram.querySelectorAll(".lit, .near")) part.classList.remove("lit", "near");
  diagram.classList.toggle("has-selection", nodeId !== undefined);
  if (nodeId === undefined) return;
  for (const part of diagram.querySelectorAll<SVGElement>("[data-id]")) {
    const id = part.dataset.id!;
    if (id === nodeId || id.startsWith(`L_${nodeId}_`) || id.startsWith(`id_${nodeId}_`)) part.classList.add("lit");
    else if (/^(?:L|id)_/.test(id) && id.split("_")[2] === nodeId) part.classList.add("near");
  }
  for (const arrow of diagram.querySelectorAll(".edgePaths > .lit")) arrow.parentElement!.append(arrow);
}

export function fadeLabels(diagram: Element, view: View, focus: ReadonlySet<string> | undefined): void {
  if (!focus) return;
  const isFocused = (index: string | undefined) => focus.has(view.nodes[Number(index)]?.key ?? "");
  for (const label of diagram.querySelectorAll<SVGElement>('.edgeLabel[data-id^="L_"]')) {
    const ends = /^L_n(\d+)_n(\d+)_/.exec(label.dataset.id!);
    if (ends && !(isFocused(ends[1]) && isFocused(ends[2]))) label.style.opacity = "0.2";
  }
}

export function paintClassDiagram(diagram: Element, view: View, focus: ReadonlySet<string> | undefined): void {
  if (view.kind !== "classes") return;
  view.edges.forEach((e, i) => {
    for (const part of diagram.querySelectorAll<SVGElement>(`[data-id^="id_"][data-id$="_${i + 1}"]`)) {
      if (e.status !== "unchanged") {
        for (const path of part.querySelectorAll("path")) {
          path.setAttribute("stroke", STATUS_STYLE[e.status].line);
          if (path.matches(".marker") && path.getAttribute("fill") !== "none") path.setAttribute("fill", STATUS_STYLE[e.status].line);
        }
      }
      if (focus && !(focus.has(e.from) && focus.has(e.to))) part.style.opacity = "0.15";
    }
  });
  view.nodes.forEach((n, i) => {
    if (focus && !focus.has(n.key)) diagram.querySelector<SVGElement>(`g.node[data-id="n${i}"]`)!.style.opacity = "0.2";
  });
}
