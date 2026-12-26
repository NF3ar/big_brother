import { ICON_SIZE, isFolderRole, ROLES, type Role } from "../core/roles";
import {
  forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY,
  type Simulation, type SimulationLinkDatum, type SimulationNodeDatum,
} from "d3-force";
import { edgeText, nodeText, PLAN_STYLE, STATUS_STYLE } from "../core/mermaid";
import type { ChangeStatus } from "../core/model";
import { viewKey } from "./viewKey";
import type { View, ViewEdge, ViewNode } from "../core/view";

interface GraphNode extends SimulationNodeDatum {
  view: ViewNode;
  radius: number;
  neighbours: Set<GraphNode>;
}
interface GraphLink extends SimulationLinkDatum<GraphNode> {
  view: ViewEdge;
  source: GraphNode;
  target: GraphNode;
}

const LABEL_ZOOM = 0.7;
const CLICK_SLACK = 6;
const DRAG_START = 4;
const HANDLE = { gap: 12, radius: 5 };

export interface GraphActions {
  selected(node: ViewNode | undefined): void;
  opened(node: ViewNode): void;
  placed(x: number, y: number): void;
  connected(from: ViewNode, to: ViewNode): void;
}

export class GraphView {
  private nodes: GraphNode[] = [];
  private links: GraphLink[] = [];
  private ties: { source: GraphNode; target: GraphNode }[] = [];
  private topology = "";
  private shown: string | undefined;
  private readonly simulation: Simulation<GraphNode, GraphLink>;
  private readonly context: CanvasRenderingContext2D;
  private readonly reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  private colors = { text: "", line: "", node: "", background: "", font: "", lit: "", critical: "" };
  private x = 0;
  private y = 0;
  private scale = 1;
  private moved = false;
  private hovered: GraphNode | undefined;
  private dragged: GraphNode | undefined;
  private panning = false;
  private frame = 0;
  private highlighted: ReadonlySet<string> | undefined;

  private selectedKey: string | undefined;
  private critical: ReadonlyMap<string, number> = new Map();
  private press: { x: number; y: number; node: GraphNode | undefined } | undefined;
  private connecting: { from: GraphNode; x: number; y: number } | undefined;
  private placing = false;
  private readonly reserved = new Map<string, { x: number; y: number }>();

  constructor(private readonly canvas: HTMLCanvasElement, private readonly actions: GraphActions) {
    this.context = canvas.getContext("2d")!;
    this.simulation = forceSimulation<GraphNode, GraphLink>()
      .force("charge", forceManyBody<GraphNode>().strength(-260).distanceMax(600))
      .force("x", forceX<GraphNode>().strength(0.05))
      .force("y", forceY<GraphNode>().strength(0.07))
      .force("collide", forceCollide<GraphNode>((n) => n.radius + 10))
      .on("tick", () => this.changed())
      .stop();
    this.listen();
    new ResizeObserver(() => this.changed()).observe(canvas);
    this.readColors();
  }

  show(view: View): void {
    const shown = viewKey(view);
    if (shown !== this.shown) this.moved = false;
    this.shown = shown;
    this.critical = new Map((view.critical ?? []).map((key, i) => [key, i]));

    const topology = JSON.stringify([view.nodes.map((n) => n.key), view.edges.map((e) => [e.from, e.to])]);
    if (topology === this.topology) {
      this.nodes.forEach((n, i) => (n.view = view.nodes[i]!));
      this.links.forEach((l, i) => (l.view = view.edges[i]!));
      this.changed();
      return;
    }
    this.topology = topology;
    this.rebuild(view);
  }

  highlight(keys: ReadonlySet<string> | undefined): void {
    this.highlighted = keys;
    this.changed();
  }

  startPlacing(): void {
    this.placing = true;
    this.canvas.style.cursor = "crosshair";
  }

  cancel(): void {
    this.placing = false;
    this.connecting = undefined;
    this.canvas.style.cursor = "grab";
    this.changed();
  }

  reserve(name: string, x: number, y: number): void {
    this.reserved.set(name, { x: (x - this.x) / this.scale, y: (y - this.y) / this.scale });
  }

  select(key: string | undefined): void {
    this.selectedKey = key;
    this.changed();
  }

  fit(): void {
    this.moved = false;
    this.changed();
  }

  readColors(): void {
    const style = getComputedStyle(document.body);
    const get = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
    this.colors = {
      text: get("--vscode-foreground", "#888"),
      line: get("--vscode-descriptionForeground", "#888"),
      node: get("--vscode-descriptionForeground", "#888"),
      background: get("--vscode-editor-background", "#000"),
      font: get("--vscode-font-family", "sans-serif"),
      lit: get("--lit", "#ffc83d"),
      critical: get("--critical", "#ff8c1a"),
    };
    this.changed();
  }

  private isCritical({ source, target }: GraphLink): boolean {
    const at = this.critical.get(source.view.key);
    return at !== undefined && this.critical.get(target.view.key) === at + 1;
  }

  private rebuild(view: View): void {
    const before = new Map(this.nodes.map((n) => [n.view.key, n]));
    const byKey = new Map<string, GraphNode>();
    this.nodes = view.nodes.map((v) => {
      const old = before.get(v.key);
      const node: GraphNode = {
        view: v, radius: 0, neighbours: new Set(),
        ...(old && { x: old.x, y: old.y, vx: 0, vy: 0 }),
      };
      byKey.set(v.key, node);
      return node;
    });
    this.links = view.edges.map((v) => ({ view: v, source: byKey.get(v.from)!, target: byKey.get(v.to)! }));
    this.ties = this.nodes.flatMap((n) => {
      const parent = n.view.parent === undefined ? undefined : byKey.get(n.view.parent);
      return parent ? [{ source: n, target: parent }] : [];
    });
    for (const { source, target } of [...this.links, ...this.ties]) {
      source.neighbours.add(target);
      target.neighbours.add(source);
    }
    for (const node of this.nodes) {
      node.radius = 5 + 2.5 * Math.sqrt(node.neighbours.size);
      const place = node.view.isPlanned ? this.reserved.get(node.view.label) : undefined;
      if (place && node.x === undefined) {
        Object.assign(node, place);
        this.reserved.delete(node.view.label);
      }
      if (node.x !== undefined || before.size === 0) continue;
      const anchor = [...node.neighbours].find((n) => n.x !== undefined);
      if (anchor) {
        node.x = anchor.x! + 20;
        node.y = anchor.y! + 20;
      }
    }
    this.hovered = this.hovered && byKey.get(this.hovered.view.key);
    const current = (n: GraphNode | undefined) => n && byKey.get(n.view.key);
    const dragged = current(this.dragged);
    if (dragged) Object.assign(dragged, { fx: this.dragged!.fx, fy: this.dragged!.fy });
    else this.simulation.alphaTarget(0);
    this.dragged = dragged;
    if (this.press) this.press.node = current(this.press.node);
    const from = current(this.connecting?.from);
    this.connecting = this.connecting && from ? { ...this.connecting, from } : undefined;

    this.simulation.nodes(this.nodes);
    this.simulation.force("link", forceLink<GraphNode, GraphLink>(this.links).distance(90).strength(0.4));
    this.simulation.force("ties", forceLink<GraphNode, { source: GraphNode; target: GraphNode }>(this.ties).distance(50).strength(0.7));
    this.simulation.alpha(before.size === 0 ? 1 : 0.4);
    if (this.reducedMotion.matches) {
      this.simulation.tick(300);
      this.changed();
    } else this.simulation.restart();
  }

  private listen(): void {
    const { canvas } = this;
    const local = (e: MouseEvent) => {
      const box = canvas.getBoundingClientRect();
      return { x: e.clientX - box.left, y: e.clientY - box.top };
    };
    const world = (e: MouseEvent) => {
      const p = local(e);
      return { x: (p.x - this.x) / this.scale, y: (p.y - this.y) / this.scale };
    };
    const nodeAt = (e: MouseEvent) => {
      const p = world(e);
      const slack = CLICK_SLACK / this.scale;
      return this.nodes.findLast((n) => Math.hypot(n.x! - p.x, n.y! - p.y) <= n.radius + slack);
    };

    canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      const at = local(e);
      const next = Math.min(8, Math.max(0.05, this.scale * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002))));
      this.x = at.x - (at.x - this.x) * (next / this.scale);
      this.y = at.y - (at.y - this.y) * (next / this.scale);
      this.scale = next;
      this.moved = true;
      this.changed();
    }, { passive: false });
    canvas.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const at = local(e);
      if (this.placing) {
        this.cancel();
        this.actions.placed(at.x, at.y);
        return;
      }
      canvas.setPointerCapture(e.pointerId);
      const from = this.handleOwner();
      const handle = from && this.handleOf(from);
      const p = world(e);
      if (from && handle && Math.hypot(handle.x - p.x, handle.y - p.y) <= (HANDLE.radius + 4) / this.scale) {
        this.connecting = { from, ...p };
        this.moved = true;
      } else this.press = { ...at, node: nodeAt(e) };
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!canvas.hasPointerCapture(e.pointerId)) {
        if (this.placing) return;
        this.hovered = nodeAt(e) ?? (this.isNearHandle(world(e)) ? this.hovered : undefined);
        canvas.style.cursor = this.hovered ? "pointer" : "grab";
      } else if (this.connecting) {
        Object.assign(this.connecting, world(e));
        this.hovered = nodeAt(e);
      } else if (this.press) {
        const at = local(e);
        if (Math.hypot(at.x - this.press.x, at.y - this.press.y) < DRAG_START) return;
        this.dragged = this.press.node;
        this.panning = !this.dragged;
        this.press = undefined;
        this.moved = true;
      } else if (this.dragged) {
        const p = world(e);
        this.dragged.fx = p.x;
        this.dragged.fy = p.y;
        if (this.reducedMotion.matches) {
          this.dragged.x = p.x;
          this.dragged.y = p.y;
        } else this.simulation.alphaTarget(0.2).restart();
      } else if (this.panning) {
        this.x += e.movementX;
        this.y += e.movementY;
      }
      this.changed();
    });
    canvas.addEventListener("pointerup", (e) => {
      if (this.press) this.actions.selected(this.press.node?.view);
      if (this.connecting) {
        const target = nodeAt(e);
        const { from } = this.connecting;
        if (target && target !== from) this.actions.connected(from.view, target.view);
      }
    });
    canvas.addEventListener("lostpointercapture", () => {
      this.press = undefined;
      this.connecting = undefined;
      this.panning = false;
      this.simulation.alphaTarget(0);
      this.changed();
      if (!this.dragged) return;
      this.dragged.fx = this.dragged.fy = null;
      this.dragged = undefined;
    });
    canvas.addEventListener("dblclick", (e) => {
      const node = nodeAt(e);
      if (node) this.actions.opened(node.view);
    });
    canvas.addEventListener("pointerleave", () => {
      this.hovered = undefined;
      this.changed();
    });
  }

  private handleOwner(): GraphNode | undefined {
    const node = this.connecting ? undefined : this.hovered;
    return node && node.view.status !== "deleted" && this.nodes.some((n) => n.view.plan) ? node : undefined;
  }

  private handleOf(n: GraphNode): { x: number; y: number } {
    return { x: n.x! + n.radius + HANDLE.gap / this.scale, y: n.y! };
  }

  private isNearHandle(p: { x: number; y: number }): boolean {
    const owner = this.handleOwner();
    if (!owner) return false;
    const handle = this.handleOf(owner);
    return Math.hypot(handle.x - p.x, handle.y - p.y) <= (HANDLE.radius + 6) / this.scale;
  }

  private changed(): void {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  }

  private fitToCanvas(width: number, height: number): void {
    if (this.nodes.length === 0) return;
    const xs = this.nodes.map((n) => n.x!);
    const ys = this.nodes.map((n) => n.y!);
    const range = (values: number[]) => values.reduce(([lo, hi], v) => [Math.min(lo, v), Math.max(hi, v)] as [number, number], [Infinity, -Infinity] as [number, number]);
    const [left, right] = range(xs);
    const [top, bottom] = range(ys);
    this.scale = Math.min(1.2, width / (right - left + 200), height / (bottom - top + 100));
    this.x = width / 2 - ((left + right) / 2) * this.scale;
    this.y = height / 2 - ((top + bottom) / 2) * this.scale;
  }

  private draw(): void {
    const { canvas, context: c, colors } = this;
    const { clientWidth: width, clientHeight: height } = canvas;
    if (!width || !height) return;
    const ratio = devicePixelRatio;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    if (!this.moved) this.fitToCanvas(width, height);

    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    c.clearRect(0, 0, width, height);
    c.translate(this.x, this.y);
    c.scale(this.scale, this.scale);
    c.textAlign = "center";

    const focus = this.dragged ?? this.hovered;
    const { highlighted } = this;
    const inFocus = (n: GraphNode) =>
      focus ? n === focus || focus.neighbours.has(n) : !highlighted || highlighted.has(n.view.key);
    const colorOf = ({ status, isPlanned }: { status: ChangeStatus; isPlanned?: boolean }, normal: string) =>
      isPlanned ? PLAN_STYLE.line : status === "unchanged" ? normal : STATUS_STYLE[status].line;

    c.setLineDash([1, 4]);
    c.strokeStyle = colors.line;
    c.lineWidth = 1.5;
    for (const { source, target } of this.ties) {
      c.globalAlpha = inFocus(source) && inFocus(target) ? 0.8 : 0.1;
      c.beginPath();
      c.moveTo(source.x!, source.y!);
      c.lineTo(target.x!, target.y!);
      c.stroke();
    }
    c.setLineDash([]);
    for (const link of this.links) {
      const { source, target, view } = link;
      const active = focus !== undefined && (source === focus || target === focus);
      const outside = focus !== undefined || !(inFocus(source) && inFocus(target));
      const isLit = source.view.key === this.selectedKey;
      const isCritical = this.isCritical(link);
      c.globalAlpha = active || isLit || (isCritical && !outside) ? 1 : outside ? 0.08 : view.status === "unchanged" && !view.isPlanned ? 0.35 : 0.9;
      c.strokeStyle = c.fillStyle = colorOf(view, isLit ? colors.lit : isCritical ? colors.critical : colors.line);
      c.lineWidth = isLit || isCritical ? 3 : active || view.status !== "unchanged" ? 1.8 : 1;
      if (isLit) this.glow(8);
      this.drawArrow(link);
      this.glow(0);
      if (active) {
        c.font = `9px ${colors.font}`;
        const other = source === focus ? target : source;
        const at = (from: number, to: number) => from + (to - from) * 0.65;
        this.drawText(edgeText(view), at(focus.x!, other.x!), at(focus.y!, other.y!));
      }
    }
    for (const n of this.nodes) {
      const { status } = n.view;
      c.globalAlpha = inFocus(n) ? 1 : 0.15;
      c.fillStyle = n.view.isPlanned ? PLAN_STYLE.fill : colorOf(n.view, colors.node);
      this.traceBox(n);
      if (n.view.isOutside && status === "unchanged") {
        c.strokeStyle = colors.node;
        c.lineWidth = 1.5;
        c.stroke();
      } else c.fill();
      if (n.view.role && !n.view.isPlanned) {
        c.strokeStyle = ROLES[n.view.role].color;
        c.lineWidth = 2;
        c.stroke();
        this.drawIcon(n, n.view.role);
      }
      const step = this.critical.get(n.view.key);
      if (step !== undefined) this.drawStep(n, step);
      const isSelected = n.view.key === this.selectedKey;
      const isOutlined = n === focus || isSelected;
      if (isSelected) c.globalAlpha = 1;
      if (status === "deleted" || n.view.plan || isOutlined) {
        c.strokeStyle = isSelected ? colors.lit : isOutlined ? colors.text : n.view.plan ? PLAN_STYLE.line : STATUS_STYLE.deleted.line;
        c.lineWidth = isSelected ? 3 : 1.5;
        if (isSelected) this.glow(14);
        c.setLineDash(status === "deleted" || n.view.plan ? [4, 3] : []);
        c.beginPath();
        c.arc(n.x!, n.y!, n.radius + 3.5, 0, 2 * Math.PI);
        c.stroke();
        c.setLineDash([]);
        this.glow(0);
      }
    }
    c.font = `12px ${colors.font}`;
    for (const n of this.nodes) {
      const focused = (focus ?? highlighted) !== undefined && inFocus(n);
      if (this.scale < LABEL_ZOOM && n.view.status === "unchanged" && !n.view.plan && !focused) continue;
      c.globalAlpha = inFocus(n) ? 1 : 0.15;
      this.drawText(nodeText(n.view), n.x!, n.y! + n.radius + 15);
      if (n === focus && n.view.group) {
        c.globalAlpha = 0.7;
        this.drawText(n.view.group, n.x!, n.y! - n.radius - 10);
      }
    }
    c.globalAlpha = 1;
    this.drawConnecting();
  }

  private traceBox({ x, y, radius, view }: GraphNode): void {
    const { context: c } = this;
    c.beginPath();
    if (!isFolderRole(view.role)) return c.arc(x!, y!, radius, 0, 2 * Math.PI);
    const left = x! - radius;
    const top = y! - radius * 0.75;
    c.rect(left, top, radius * 2, radius * 1.5);
    c.rect(left, top - radius * 0.3, radius * 0.9, radius * 0.3);
  }

  private drawStep(n: GraphNode, step: number): void {
    const { context: c, colors } = this;
    const [x, y] = [n.x! - n.radius * 0.8, n.y! - n.radius * 0.8];
    c.fillStyle = colors.critical;
    c.beginPath();
    c.arc(x, y, 7, 0, 2 * Math.PI);
    c.fill();
    c.fillStyle = "#000000";
    c.font = `700 9px ${colors.font}`;
    c.fillText(String(step + 1), x, y + 3);
  }

  private drawIcon(n: GraphNode, role: Role): void {
    const { context: c, colors } = this;
    const scale = (n.radius * 1.15) / ICON_SIZE;
    c.save();
    c.translate(n.x! - (ICON_SIZE * scale) / 2, n.y! - (ICON_SIZE * scale) / 2);
    c.scale(scale, scale);
    c.strokeStyle = n.view.status !== "unchanged" ? "#ffffff" : n.view.isOutside ? ROLES[role].color : colors.background;
    c.lineWidth = 1.4;
    c.stroke(iconShape(role));
    c.restore();
  }

  private glow(size: number): void {
    this.context.shadowColor = this.colors.lit;
    this.context.shadowBlur = size * devicePixelRatio;
  }

  private drawConnecting(): void {
    const c = this.context;
    c.strokeStyle = c.fillStyle = PLAN_STYLE.line;
    const owner = this.handleOwner();
    if (owner) {
      const { x, y } = this.handleOf(owner);
      c.beginPath();
      c.arc(x, y, HANDLE.radius / this.scale, 0, 2 * Math.PI);
      c.fill();
    }
    if (!this.connecting) return;
    const { from, x, y } = this.connecting;
    c.lineWidth = 2 / this.scale;
    c.setLineDash([5 / this.scale, 4 / this.scale]);
    c.beginPath();
    c.moveTo(from.x!, from.y!);
    c.lineTo(x, y);
    c.stroke();
    c.setLineDash([]);
  }

  private drawArrow({ source, target, view }: GraphLink): void {
    const c = this.context;
    const dx = target.x! - source.x!;
    const dy = target.y! - source.y!;
    const length = Math.hypot(dx, dy);
    const gap = target.radius + 3;
    if (length <= source.radius + gap) return;
    const ux = dx / length;
    const uy = dy / length;
    const tipX = target.x! - ux * gap;
    const tipY = target.y! - uy * gap;
    c.setLineDash(view.status === "deleted" || view.isPlanned ? [5, 4] : []);
    c.beginPath();
    c.moveTo(source.x! + ux * source.radius, source.y! + uy * source.radius);
    c.lineTo(tipX - ux * 6, tipY - uy * 6);
    c.stroke();
    c.setLineDash([]);
    c.beginPath();
    c.moveTo(tipX, tipY);
    c.lineTo(tipX - ux * 7 - uy * 3.5, tipY - uy * 7 + ux * 3.5);
    c.lineTo(tipX - ux * 7 + uy * 3.5, tipY - uy * 7 - ux * 3.5);
    c.fill();
  }

  private drawText(text: string, x: number, y: number): void {
    const c = this.context;
    c.strokeStyle = this.colors.background;
    c.lineWidth = 4;
    c.lineJoin = "round";
    c.strokeText(text, x, y);
    c.fillStyle = this.colors.text;
    c.fillText(text, x, y);
  }
}

const shapes = new Map<Role, Path2D>();

function iconShape(role: Role): Path2D {
  const known = shapes.get(role) ?? new Path2D(ROLES[role].icon);
  shapes.set(role, known);
  return known;
}
