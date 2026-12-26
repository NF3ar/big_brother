import mermaid from "mermaid";
import { create, createButton } from "./dom";
import { GraphView } from "./graphView";
import { ModuleForm } from "./moduleForm";
import { PAGE } from "./page";
import { errorText } from "../core/errors";
import { groupFolders, toMermaid } from "../core/mermaid";
import { PanZoom } from "./panZoom";
import type { DiagramKind, Scope, View, ViewLevel, ViewNode } from "../core/view";
import { showKey } from "./key";
import { fadeLabels, lightUp, markBusy, markCritical, paintClassDiagram, pointAt } from "./lightUp";
import { addUmlIcons } from "./umlIcons";
import { viewKey } from "./viewKey";
import { PlanList } from "./planList";
import { WorkflowList } from "./workflowList";
import { PatternList } from "./patternList";
import type { HostMessage, RenderMessage, WebviewMessage } from "./protocol";

declare function acquireVsCodeApi(): { postMessage(message: WebviewMessage): void };

const vscode = acquireVsCodeApi();
document.body.insertAdjacentHTML("beforeend", PAGE);

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const diagram = element("diagram");
const kind = element<HTMLSelectElement>("kind");
const level = element<HTMLSelectElement>("level");
const message = element("message");
const selection = element("selection");
const plans = new PlanList(element("plans"), (message) => vscode.postMessage(message));
const workflows = new WorkflowList(element("workflows"), (message) => vscode.postMessage(message));
let place: { x: number; y: number } | undefined;
const moduleForm = new ModuleForm(element<HTMLFormElement>("module-form"), (name, path) => {
  if (place) graph.reserve(name, place.x, place.y);
  vscode.postMessage({ type: "createModule", name, path });
});
const graph = new GraphView(element<HTMLCanvasElement>("graph"), {
  selected: selectNode,
  opened: openNode,
  placed: (x, y) => {
    showMessage(latest?.notice);
    place = { x, y };
    moduleForm.open(x, y);
  },
  connected: connect,
});
const panZoom = new PanZoom(element("viewport"), diagram, (x, y) => {
  const node = diagramNodeAt(x, y);
  const folder = node ? undefined : folderAt(x, y);
  if (folder === undefined) selectNode(node);
  else navigate({ kind: "folder", path: folder });
});
element("viewport").addEventListener("dblclick", (e) => {
  const node = diagramNodeAt(e.clientX, e.clientY);
  const row = document.elementFromPoint(e.clientX, e.clientY)?.closest<SVGElement>("#diagram .member")?.dataset.id?.split("#")[1];
  const flow = row === undefined ? undefined : node?.members?.[Number(row) - 1]?.flow;
  if (flow !== undefined) showFlow(flow);
  else if (node) openNode(node);
});

const patterns = new PatternList(element("patterns"), {
  selected: update,
  openSource: (path, line, deleted) => vscode.postMessage({ type: "openSource", path, line, deleted }),
});

let pointedId: string | undefined;
diagram.addEventListener("pointerover", (e) => {
  const id = (e.target as Element).closest<SVGElement>("g.node")?.dataset.id;
  if (id !== pointedId) pointAt(diagram, (pointedId = id));
});
diagram.addEventListener("pointerleave", () => pointAt(diagram, (pointedId = undefined)));

type Style = "diagram" | "graph";
let chosenStyle: Style = "diagram";
let style: Style = "diagram";
let latest: RenderMessage | undefined;
let drawnKey: string | undefined;
let drawFailed = false;
let drawing = false;
let renders = 0;
let onScreen: View | undefined;
let selectedKey: string | undefined;

async function draw(): Promise<void> {
  if (drawing) return;
  drawing = true;
  while (style === "diagram" && latest) {
    const { view, notice } = latest;
    const { focus } = patterns;
    const text = toMermaid(view, focus);
    const key = JSON.stringify([text, viewKey(view), view.critical, focus && [...focus], document.body.className]);
    if (key === drawnKey) {
      if (!drawFailed) shown(view, notice);
      break;
    }
    drawnKey = key;
    try {
      const { svg } = await mermaid.render(`architecture${renders++}`, text);
      diagram.innerHTML = svg;
      diagram.dataset.kind = view.kind;
      paintClassDiagram(diagram, view, focus);
      fadeLabels(diagram, view, focus);
      markFolders(view);
      markBusy(diagram, view);
      markCritical(diagram, view);
      addUmlIcons(diagram, view);
      sizeToViewBox();
      if (!onScreen || viewKey(onScreen) !== viewKey(view)) panZoom.fit();
      else panZoom.contentChanged();
      shown(view, notice);
      drawFailed = false;
    } catch (error) {
      drawFailed = true;
      showMessage(`Could not draw the diagram: ${errorText(error)}`, true);
    }
  }
  drawing = false;
}

function shown(view: View, notice: string | undefined): void {
  onScreen = view;
  lightUpSelected();
  showMessage(notice);
}

function update(): void {
  if (!latest) return;
  if (style === "diagram") void draw();
  else {
    graph.show(latest.view);
    graph.highlight(patterns.focus);
    showMessage(latest.notice);
  }
}

function setStyle(next: Style): void {
  chosenStyle = next;
  cancel();
  selectNode(undefined);
  applyStyle(next);
  update();
}

function applyStyle(next: Style): void {
  style = next;
  document.body.dataset.style = next;
  for (const s of ["diagram", "graph"] as const) {
    element(`show-${s}`).setAttribute("aria-pressed", String(s === next));
  }
}

function markFolders(view: View): void {
  const scope = view.scope?.kind === "folder" ? view.scope.path : undefined;
  groupFolders(view).forEach((folder, i) => {
    const box = diagram.querySelector<SVGElement>(`.clusters [data-id="g${i}"]`);
    if (box && folder !== undefined && folder !== scope) box.dataset.folder = folder;
  });
}

function folderAt(x: number, y: number): string | undefined {
  for (const e of document.elementsFromPoint(x, y)) {
    const folder = e.closest<SVGElement>("#diagram [data-folder]")?.dataset.folder;
    if (folder !== undefined) return folder;
  }
  return undefined;
}

function diagramNodeAt(x: number, y: number): ViewNode | undefined {
  const id = document.elementFromPoint(x, y)?.closest<SVGElement>("#diagram g.node")?.dataset.id;
  return id === undefined ? undefined : onScreen?.nodes[Number(id.slice(1))];
}

function showFlow(id: string): void {
  vscode.postMessage({ type: "showFlow", id });
}

function openNode(node: ViewNode): void {
  if (node.opens) navigate(node.opens);
  else if (node.source) openSource(node);
}

function navigate(scope: Scope | undefined): void {
  vscode.postMessage({ type: "navigate", ...(scope && { scope }) });
}

function openSource({ source, status }: ViewNode): void {
  if (source) vscode.postMessage({ type: "openSource", ...source, deleted: status === "deleted" });
}

const CHOICES: Record<DiagramKind, string | undefined> = {
  architecture: undefined, classes: "Choose folder or file…", dataflow: "Choose folder or file…", structure: "Choose folder or file…", flowchart: "Choose function…",
};

function showTrail({ kind, scope, flow }: View): void {
  const choice = CHOICES[kind];
  element("choose").hidden = choice === undefined;
  element("choose").textContent = choice ?? "";
  element("style-switch").hidden = kind !== "architecture";
  element("new-module").hidden = kind !== "architecture";
  element("trail").hidden = !scope;
  element("level-label").hidden = scope !== undefined || !(kind === "architecture" || kind === "dataflow");
  element("methods-label").hidden = scope?.kind !== "file" || !(kind === "architecture" || kind === "dataflow");
  for (const id of ["outside-label", "tests-label", "critical-label"]) element(id).hidden = kind === "flowchart";
  if (!scope) return;
  const steps = [createButton("link", "Project", () => navigate(undefined))];
  const parts = scope.path.split("/");
  parts.forEach((part, i) => {
    const isLast = i === parts.length - 1;
    const path = parts.slice(0, i + 1).join("/");
    const step = createButton("link", part, () => navigate({ kind: isLast ? scope.kind : "folder", path }));
    if (isLast && !flow) step.setAttribute("aria-current", "page");
    steps.push(step);
  });
  if (flow) {
    const step = createButton("link", `${flow.name}()`, () => undefined);
    step.setAttribute("aria-current", "page");
    steps.push(step);
  }
  element("trail-steps").replaceChildren(...steps.flatMap((s, i) => (i ? [document.createTextNode(" / "), s] : [s])));
}

function lightUpSelected(): void {
  const index = onScreen?.nodes.findIndex((n) => n.key === selectedKey) ?? -1;
  lightUp(diagram, index === -1 ? undefined : `n${index}`);
}

function selectNode(node: ViewNode | undefined): void {
  selectedKey = node?.key;
  lightUpSelected();
  graph.select(node?.key);
  selection.hidden = true;
  if (!node) return;
  if (node.plan) {
    showSide(true);
    plans.select(node.plan);
  }
  const { path, opens, source, status, plan } = node;
  if (path === undefined) return;
  selection.replaceChildren(create("b", "", node.key.includes("#") || node.key.includes(":") ? node.label : path));
  const isDeleted = status === "deleted";
  const { flow } = node;
  if (flow !== undefined) selection.append(createButton("", "Show flowchart", () => showFlow(flow)));
  if (opens) selection.append(createButton("", "Look inside", () => navigate(opens)));
  if (source) selection.append(createButton("", isDeleted ? "Open last committed version" : "Open code", () => openSource(node)));
  if (!isDeleted) {
    selection.append(createButton("", plan ? "Open the plan" : "Describe a change", () =>
      vscode.postMessage(plan ? { type: "plan", action: "edit", slug: plan } : { type: "describeChange", path })));
  }
  selection.hidden = false;
}

function connect(from: ViewNode, to: ViewNode): void {
  const pathOfNode = (node: ViewNode) => {
    const p = latest?.view.plans.find((x) => x.slug === node.plan);
    return node.isPlanned && p && "plan" in p ? p.plan.path : node.path ?? "";
  };
  const fromOwns = from.plan !== undefined && (from.isPlanned || !to.isPlanned);
  if (fromOwns) vscode.postMessage({ type: "connect", slug: from.plan!, direction: "to", path: pathOfNode(to) });
  else if (to.plan) vscode.postMessage({ type: "connect", slug: to.plan, direction: "from", path: pathOfNode(from) });
  else showMessage("Connect a planned module, or describe a change to one of these first.");
}

function showSide(visible: boolean): void {
  element("side").hidden = !visible;
  element("toggle-side").setAttribute("aria-expanded", String(visible));
}

function cancel(): void {
  graph.cancel();
  moduleForm.close();
  showMessage(latest?.notice);
}

function sizeToViewBox(): void {
  const svg = diagram.querySelector("svg");
  if (!svg) return;
  svg.style.maxWidth = "none";
  svg.setAttribute("width", String(svg.viewBox.baseVal.width));
  svg.setAttribute("height", String(svg.viewBox.baseVal.height));
}

function showMessage(text: string | undefined, isError = false): void {
  message.hidden = text === undefined;
  message.textContent = text ?? "";
  message.classList.toggle("error", isError);
}

function onToggle(id: string, toMessage: (checked: boolean) => WebviewMessage): void {
  const box = element<HTMLInputElement>(id);
  box.addEventListener("change", () => vscode.postMessage(toMessage(box.checked)));
}

function configure(): void {
  const { classList } = document.body;
  const dark = classList.contains("vscode-dark") ||
    (classList.contains("vscode-high-contrast") && !classList.contains("vscode-high-contrast-light"));
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    suppressErrorRendering: true,
    flowchart: { curve: "step" },
    theme: dark ? "dark" : "default",
    maxEdges: 10_000,
    maxTextSize: 5_000_000,
  });
}

window.addEventListener("message", (event: MessageEvent<HostMessage>) => {
  const data = event.data;
  if (data.type === "error") return showMessage(data.message, true);
  if (data.type === "selectPlan") {
    selectNode(undefined);
    showSide(true);
    return plans.select(data.slug);
  }
  if (latest && viewKey(latest.view) !== viewKey(data.view)) selectNode(undefined);
  showTrail(data.view);
  showKey(element("key"), data.view);
  kind.value = data.view.kind;
  latest = data;
  const wanted = data.view.kind === "architecture" ? chosenStyle : "diagram";
  if (wanted !== style) applyStyle(wanted);
  moduleForm.root = data.moduleRoot;
  element("plan-count").textContent = String(data.view.plans.filter((p) => !("plan" in p) || p.plan.status !== "done").length);
  plans.show(data.view.plans, data.workflows);
  workflows.show(data.workflows);
  level.value = data.view.level;
  element("files").textContent = String(data.counts.files);
  for (const status of ["added", "modified", "deleted"] as const) {
    element(status).textContent = String(data.counts[status]);
  }
  element("pattern-count").textContent = String(data.view.patterns.filter((p) => p.status !== "deleted").length);
  patterns.show(data.view.patterns);
  update();
});
level.addEventListener("change", () => vscode.postMessage({ type: "setLevel", level: level.value as ViewLevel }));
kind.addEventListener("change", () => vscode.postMessage({ type: "setKind", kind: kind.value as DiagramKind }));
element("choose").addEventListener("click", () => vscode.postMessage({ type: "choose" }));
onToggle("methods", (checked) => ({ type: "setMethods", shown: checked }));
onToggle("outside", (checked) => ({ type: "setOutside", hidden: !checked }));
onToggle("tests", (checked) => ({ type: "setTests", hidden: checked }));
onToggle("critical", (checked) => ({ type: "setCritical", shown: checked }));
element("fit").addEventListener("click", () => (style === "diagram" ? panZoom : graph).fit());
element("toggle-side").addEventListener("click", () => showSide(element("side").hidden));
element("new-module").addEventListener("click", () => {
  cancel();
  place = undefined;
  if (style === "graph") {
    graph.startPlacing();
    showMessage("Click where the new module should go. Press Escape to cancel.");
  } else moduleForm.open(12, 12);
});
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") cancel();
});
element("show-diagram").addEventListener("click", () => setStyle("diagram"));
element("show-graph").addEventListener("click", () => setStyle("graph"));

let theme = document.body.className;
new MutationObserver(() => {
  if (document.body.className === theme) return;
  theme = document.body.className;
  configure();
  graph.readColors();
  update();
}).observe(document.body, { attributes: true, attributeFilter: ["class"] });

configure();
setStyle(style);
vscode.postMessage({ type: "ready" });
