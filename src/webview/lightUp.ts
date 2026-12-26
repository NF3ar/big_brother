import { STATUS_STYLE } from "../core/mermaid";
import type { View } from "../core/view";

const ARROW_PARTS = '[data-id^="L_"], [data-id^="id_"]';

export function boxesOf(diagram: Element): Map<string, SVGGElement> {
  return new Map([...diagram.querySelectorAll<SVGGElement>("g.node[data-id]")].map((box) => [box.dataset.id!, box]));
}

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
  if (!focus) return;
  const boxes = boxesOf(diagram);
  view.nodes.forEach((n, i) => {
    if (!focus.has(n.key)) boxes.get(`n${i}`)!.style.opacity = "0.2";
  });
}

export const BUSY_ARROWS = 25;

export function markBusy(diagram: Element, view: View): void {
  diagram.classList.toggle("busy", view.kind !== "flowchart" && view.edges.length > BUSY_ARROWS);
  const changed = new Set(view.edges.filter((e) => e.status !== "unchanged" || e.isPlanned).map((e) => JSON.stringify([e.from, e.to])));
  for (const part of diagram.querySelectorAll<SVGElement>(ARROW_PARTS)) {
    const [, from, to] = part.dataset.id!.split("_").map((x) => view.nodes[Number(x.slice(1))]?.key);
    if (changed.has(JSON.stringify([from, to]))) part.classList.add("changed");
  }
}

export function pointAt(diagram: Element, nodeId: string | undefined): void {
  for (const part of diagram.querySelectorAll(".pointed")) part.classList.remove("pointed");
  if (nodeId === undefined) return;
  for (const part of diagram.querySelectorAll<SVGElement>(ARROW_PARTS)) {
    if (part.dataset.id!.split("_").slice(1, 3).includes(nodeId)) part.classList.add("pointed");
  }
}

export function markCritical(diagram: Element, { nodes, critical = [] }: View): void {
  if (critical.length === 0) return;
  const indexes = new Map(nodes.map((n, i) => [n.key, i]));
  const ids = critical.map((key) => indexes.get(key));
  const steps = new Set(ids.slice(1).map((to, i) => `${ids[i]} ${to}`));
  for (const part of diagram.querySelectorAll<SVGElement>(ARROW_PARTS)) {
    const [, from, to] = part.dataset.id!.split("_");
    if (steps.has(`${from!.slice(1)} ${to!.slice(1)}`)) part.classList.add("critical");
  }
  const boxes = boxesOf(diagram);
  const places = ids.flatMap((id, i) => {
    const box = boxes.get(`n${id}`);
    const shape = box?.querySelector<SVGGraphicsElement>("rect, polygon, path");
    return box && shape ? [{ box, i, bounds: shape.getBBox() }] : [];
  });
  for (const { box, i, bounds: { x, y, height } } of places) {
    box.classList.add("critical");
    const step = document.createElementNS("http://www.w3.org/2000/svg", "g");
    step.classList.add("critical-step");
    step.setAttribute("transform", `translate(${x},${y + height})`);
    const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
    circle.setAttribute("r", "8");
    const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
    text.setAttribute("text-anchor", "middle");
    text.setAttribute("y", "3.5");
    text.textContent = String(i + 1);
    step.append(circle, text);
    box.append(step);
  }
}
