import { groupRole } from "../core/mermaid";
import { ICON_SIZE, isFolderRole, ROLES, type Role } from "../core/roles";
import type { View, ViewNode } from "../core/view";
import { boxesOf } from "./lightUp";

const SVG = "http://www.w3.org/2000/svg";
const SHOWN_BY_SHAPE: ReadonlySet<Role> = new Set<Role>(["store", "terminal", "step", "decision", "loop", "exit"]);
const TAB = { width: 34, height: 7 };
const CORNER = { size: 14, margin: 3 };

export function iconPath(role: Role): SVGPathElement {
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", ROLES[role].icon);
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", ROLES[role].color);
  path.setAttribute("stroke-width", "1.5");
  path.setAttribute("stroke-linejoin", "round");
  return path;
}

export function iconElement(role: Role): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", `0 0 ${ICON_SIZE} ${ICON_SIZE}`);
  svg.setAttribute("aria-hidden", "true");
  svg.append(iconPath(role));
  return svg;
}

export function addUmlIcons(diagram: Element, view: View): void {
  const boxes = boxesOf(diagram);
  const places = view.nodes.flatMap((node, i) => {
    if (!node.role || node.isPlanned || SHOWN_BY_SHAPE.has(node.role)) return [];
    const box = boxes.get(`n${i}`);
    const shape = box?.querySelector<SVGGraphicsElement>("rect, polygon, path");
    return box && shape ? [{ node, role: node.role, box, shape, bounds: shape.getBBox() }] : [];
  });
  const groups = new Map<string, ViewNode>();
  for (const n of view.nodes) if (n.group !== undefined && !groups.has(n.group)) groups.set(n.group, n);
  const frames = [...groups.values()].flatMap((n, i) => {
    const role = groupRole(n);
    const frame = role && diagram.querySelector<SVGGraphicsElement>(`.clusters [data-id="g${i}"] rect`);
    return role && frame ? [{ frame, role, bounds: frame.getBBox() }] : [];
  });

  for (const { node, role, box, shape, bounds } of places) {
    if (isFolderRole(role)) {
      addTab(shape, bounds, role);
      continue;
    }
    const { x, y, width, height } = bounds;
    const isRound = view.kind === "dataflow" && role !== "external" && role !== "actor";
    const icon = iconPath(role);
    icon.classList.add("uml-icon");
    if (node.status !== "unchanged") icon.setAttribute("stroke", "#ffffff");
    const sides = view.kind === "structure" && node.isOutside ? 8 : 0;
    const left = isRound ? x + CORNER.margin + 3 : x + width - CORNER.size - CORNER.margin - sides;
    const top = isRound ? y + (height - CORNER.size) / 2 : y + CORNER.margin;
    icon.setAttribute("transform", `translate(${left},${top}) scale(${CORNER.size / ICON_SIZE})`);
    box.append(icon);
  }
  for (const { frame, role, bounds } of frames) addTab(frame, bounds, role);
}

function addTab(shape: SVGGraphicsElement, { x, y, width }: DOMRect, role: Role): void {
  const tab = shape.cloneNode() as SVGElement;
  for (const name of ["points", "d", "filter"]) tab.removeAttribute(name);
  const rect = tab.tagName === "rect" ? tab : document.createElementNS(SVG, "rect");
  rect.setAttribute("x", String(x));
  rect.setAttribute("y", String(y - TAB.height));
  rect.setAttribute("width", String(Math.min(TAB.width, width / 2)));
  rect.setAttribute("height", String(TAB.height));
  rect.style.setProperty("fill", ROLES[role].color, "important");
  rect.classList.add("uml-tab");
  shape.after(rect);
}
