import { combineStatus } from "./diff";
import type { Flow } from "./flow/flow";
import { externalOf, pathOf, ROOT, symbolId, type ChangeStatus, type Component, type GraphDiff, type Visibility } from "./model";
import type { Role } from "./roles";
import {
  compare, folderOf, patternViews, placer, symbolPlace, symbolRole,
  type DiagramKind, type EdgeLine, type Place, type PlanView, type View, type ViewEdge, type ViewMember, type ViewNode, type ViewOptions,
} from "./view";

const DRAWING_LIMIT = 120;
const CHART_BOXES = 40;
const CHART_ARROWS = 45;
const LISTED = 3;
const SIGN: Record<Visibility, ViewMember["sign"]> = { public: "+", protected: "#", private: "-" };

type Known = Component & { status: ChangeStatus };
interface Link {
  from: string;
  to: string;
  status: ChangeStatus;
  label?: string;
  line?: EdgeLine;
}

function inScope(scope: ViewOptions["scope"], path: string): boolean {
  return !scope || (scope.kind === "file" ? path === scope.path : path.startsWith(scope.path + "/"));
}

function finish(kind: DiagramKind, diff: GraphDiff, options: ViewOptions, plans: PlanView[], nodes: ViewNode[], edges: ViewEdge[],
  keyOf: (path: string, name: string) => string | undefined, notice?: string): View {
  const { level, scope, showMethods } = options;
  return {
    kind, level, ...(scope && { scope }), ...(showMethods && scope?.kind === "file" && { hasMethods: true }),
    nodes, edges, plans, patterns: patternViews(diff, nodes, keyOf), ...(notice !== undefined && { notice }),
  };
}

function bundle(links: Iterable<Link>): ViewEdge[] {
  const bundles = new Map<string, Link[]>();
  for (const l of links) {
    const key = JSON.stringify([l.from, l.to, l.line]);
    bundles.set(key, [...(bundles.get(key) ?? []), l]);
  }
  return [...bundles.values()].map((group): ViewEdge => {
    const { from, to, line } = group[0]!;
    const status = combineStatus(group.map((l) => l.status));
    const labels = [...new Set(group.filter((l) => status === "deleted" || l.status !== "deleted").flatMap((l) => l.label ?? []))].sort(compare);
    const label = labels.slice(0, LISTED).join(", ") + (labels.length > LISTED ? ` +${labels.length - LISTED} more` : "");
    return { from, to, kinds: [], status, label, ...(line && { line }) };
  }).sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to));
}

export function buildClassView(diff: GraphDiff, options: ViewOptions, plans: PlanView[] = []): View {
  const isType = (c: Known | undefined): c is Known => c?.kind === "class" || c?.kind === "interface";
  const typeOf = (id: string): string | undefined => {
    const c = diff.components.get(id);
    return c && (isType(c) ? id : (c as Known).parent);
  };
  const inside = new Set([...diff.components.values()].filter((c) => isType(c) && inScope(options.scope, c.path)).map((c) => c.id));
  const keyOf = (path: string, name: string) => symbolId(path, name);
  if (inside.size > DRAWING_LIMIT) {
    return finish("classes", diff, options, plans, [], [], keyOf, `This part has ${inside.size} classes and interfaces, too many to read in one diagram. Choose a smaller folder or a file.`);
  }

  const links: Link[] = [];
  const joined = new Set<string>();
  const pair = (a: string, b: string) => JSON.stringify([a, b]);
  const add = (from: string | undefined, to: string | undefined, status: ChangeStatus, line: EdgeLine, label?: string) => {
    if (from === undefined || to === undefined || (from === to && line === "uses")) return;
    if (!(inside.has(from) || inside.has(to)) || (options.hideOutside && !(inside.has(from) && inside.has(to)))) return;
    if (line === "uses" && joined.has(pair(from, to))) return;
    if (line !== "uses" && status !== "deleted") joined.add(pair(from, to));
    links.push({ from, to, status, line, ...(label && { label }) });
  };
  for (const u of diff.uses.values()) {
    if (u.kind !== "inherits") continue;
    const isRealized = diff.components.get(u.to)?.kind === "interface" && diff.components.get(u.from)?.kind === "class";
    add(typeOf(u.from), typeOf(u.to), u.status, isRealized ? "implements" : "extends");
  }
  for (const h of diff.holdings.values()) add(h.from, h.to, h.status, h.isCreated ? "owns" : "holds", h.field);
  for (const u of diff.uses.values()) if (u.kind === "calls" || u.kind === "instantiates") add(typeOf(u.from), typeOf(u.to), u.status, "uses");

  const shown = [...new Set([...inside, ...links.flatMap((l) => [l.from, l.to])])];
  const nodes = shown.sort((a, b) => Number(inside.has(b)) - Number(inside.has(a)) || compare(a, b)).map((id): ViewNode => {
    const c = diff.components.get(id)!;
    const isOutside = !inside.has(id);
    return {
      key: id, label: c.name, path: c.path, source: { path: c.path, line: c.line }, status: c.status, stale: c.stale === true, role: symbolRole(c),
      ...(isOutside ? { isOutside } : { members: membersOf(diff, c) }), ...(c.stereotype && { stereotype: c.stereotype }),
    };
  });
  return finish("classes", diff, options, plans, nodes, bundle(links), keyOf,
    nodes.length === 0 ? "There are no classes or interfaces here." : undefined);
}

function membersOf(diff: GraphDiff, c: Known): ViewMember[] {
  return (diff.members.get(c.id) ?? []).map((m): ViewMember => {
    const method = [m.name, ...(m.name === "constructor" ? ["__init__"] : [])].map((n) => symbolId(c.path, `${c.name}.${n}`)).find((id) => diff.components.has(id));
    return {
      kind: m.kind, text: m.text, sign: SIGN[m.visibility], suffix: m.isStatic ? "$" : m.isAbstract ? "*" : "", status: m.status,
      ...(m.kind === "method" && method !== undefined && !m.isAbstract && { flow: method }),
    };
  });
}

export function buildStructureView(diff: GraphDiff, options: ViewOptions, plans: PlanView[] = []): View {
  const { scope, hideOutside } = options;
  const calls = [...diff.uses.values()].filter((u) => (u.kind === "calls" || u.kind === "instantiates") && diff.components.has(u.from) && diff.components.has(u.to));
  const isIn = (id: string) => inScope(scope, pathOf(id));
  const relevant = calls.filter((u) => (hideOutside ? isIn(u.from) && isIn(u.to) : isIn(u.from) || isIn(u.to)));

  const detailed = (id: string): Place => {
    const c = diff.components.get(id)!;
    if (c.kind === "file") return { key: id, label: `${c.name} (top-level code)`, path: c.path, source: { path: c.path, line: 1 }, role: "topLevel" };
    const isCode = c.kind === "function" || c.kind === "method";
    return { key: id, label: isCode ? `${c.name}()` : c.name, path: c.path, source: { path: c.path, line: c.line }, role: symbolRole(c), ...(isCode && { flow: id }) };
  };
  const simplified = (byPath: (path: string) => Place) => (id: string) => byPath(pathOf(id));
  const levels: { place: (id: string) => Place; notice?: string }[] = [
    { place: detailed },
    { place: simplified(placer("files", scope)), notice: scope
      ? "Too many functions to read in one chart, so this shows files and folders. Open one to see its functions."
      : "Too many functions to read in one chart, so this shows files. Choose a folder or file to see its functions." },
    ...(scope ? [] : [{ place: simplified(placer("folders", undefined)), notice: "Too many functions and files to read in one chart, so this shows folders. Choose one to see more." }]),
  ];
  const isReadable = (place: (id: string) => Place) => {
    const pairs = relevant.map((u) => [place(u.from).key, place(u.to).key]).filter(([from, to]) => from !== to);
    return new Set(pairs.flat()).size <= CHART_BOXES && new Set(pairs.map((p) => JSON.stringify(p))).size <= CHART_ARROWS;
  };
  const at = scope?.kind === "file" ? 0 : levels.findIndex((l) => isReadable(l.place));
  const { place, notice } = levels[at === -1 ? levels.length - 1 : at]!;

  const nodes = new Map<string, ViewNode & { statuses: ChangeStatus[]; isInside: boolean }>();
  const touch = (id: string): string => {
    const { isFolder: _, ...p } = place(id);
    const c = diff.components.get(id)!;
    const node = nodes.get(p.key) ?? { ...p, status: "unchanged", stale: false, statuses: [], isInside: false };
    if (at === 0) node.statuses = [c.status === "modified" && c.kind !== "function" && c.kind !== "method" && !diff.ownChanges.has(id) ? "unchanged" : c.status];
    node.isInside ||= isIn(id);
    nodes.set(p.key, node);
    return p.key;
  };
  const links = relevant.map((u): Link => {
    const label = at === 0 ? couples(diff.components.get(u.to)!) : undefined;
    return { from: touch(u.from), to: touch(u.to), status: u.status, ...(label && { label }) };
  }).filter((l) => l.from !== l.to);
  if (at !== 0) {
    for (const c of diff.components.values()) if (c.kind === "file") nodes.get(place(c.id).key)?.statuses.push(c.status);
  }
  const linked = new Set(links.flatMap((l) => [l.from, l.to]));
  const drawn = [...nodes.values()].filter((n) => linked.has(n.key)).map(({ statuses, isInside, ...n }): ViewNode =>
    ({ ...n, status: combineStatus(statuses), ...(!isInside && { isOutside: true }) }));
  const rank = depths(drawn.map((n) => n.key), links);
  drawn.sort((a, b) => rank.get(a.key)! - rank.get(b.key)! || compare(a.key, b.key));
  const keyOf = (path: string, name: string) => (diff.components.has(symbolId(path, name)) ? place(symbolId(path, name)).key : undefined);
  return finish("structure", diff, options, plans, drawn, bundle(links), keyOf, drawn.length === 0 ? "No calls between functions were found here." : notice);
}

function couples({ signature }: Component): string | undefined {
  const takes = signature?.takes.join(", ");
  const gives = signature?.gives ?? (signature?.hasResult ? "result" : undefined);
  return [takes && `↓ ${takes}`, gives && `↑ ${gives}`].filter(Boolean).join("  ") || undefined;
}

function depths(keys: readonly string[], links: readonly Link[]): Map<string, number> {
  const called = new Set(links.map((l) => l.to));
  const next = new Map<string, string[]>();
  for (const l of links) next.set(l.from, [...(next.get(l.from) ?? []), l.to]);
  const found = new Map<string, number>();
  let level = keys.filter((k) => !called.has(k));
  for (let depth = 0; level.length > 0; depth++) {
    for (const k of level) found.set(k, depth);
    level = [...new Set(level.flatMap((k) => next.get(k) ?? []))].filter((k) => !found.has(k));
  }
  for (const k of keys) if (!found.has(k)) found.set(k, keys.length);
  return found;
}

export function buildDataFlowView(diff: GraphDiff, options: ViewOptions, plans: PlanView[] = []): View {
  const { level, scope, hideOutside, showMethods } = options;
  const inFile = scope?.kind === "file";
  const byPath = placer(level, scope);
  const stores = new Set([...diff.patterns.values()].filter((p) => p.kind === "repository" && p.confidence !== "low" && p.status !== "deleted")
    .flatMap((p) => p.participants.filter((x) => x.role === "repository").map((x) => symbolId(x.path, x.name))));

  const placeOf = (id: string): Place => {
    const outside = externalOf(id);
    if (outside) return { key: id, label: outside.name, role: outside.kind === "store" ? "store" : outside.kind === "client" ? "actor" : "external" };
    const c = diff.components.get(id)!;
    if (inFile && c.path === scope.path) {
      const owner = !showMethods && c.parent !== undefined ? diff.components.get(c.parent) ?? c : c;
      if (owner.kind === "file") return byPath(owner.path);
      const { group: _group, parent: _parent, ...p } = symbolPlace(owner, new Set());
      return p;
    }
    const type = c.parent ?? id;
    if (stores.has(type)) {
      const store = diff.components.get(type)!;
      return { key: type, label: store.name, path: store.path, source: { path: store.path, line: store.line }, role: "store", ...(!inScope(scope, store.path) && { isOutside: true }) };
    }
    return byPath(c.path);
  };

  const places = new Map<string, Place>();
  const touch = (id: string): string => {
    const p = placeOf(id);
    places.set(p.key, places.get(p.key) ?? p);
    return p.key;
  };
  const links: Link[] = [];
  for (const f of diff.flows.values()) {
    if (![f.from, f.to].every((id) => externalOf(id) || diff.components.has(id))) continue;
    const from = touch(f.from);
    const to = touch(f.to);
    const isIn = (key: string) => places.get(key)!.isOutside !== true && !externalOf(key);
    if (from === to || !(isIn(from) || isIn(to))) continue;
    if (hideOutside && [from, to].some((key) => places.get(key)!.isOutside)) continue;
    links.push({ from, to, status: f.status, ...(f.data !== undefined && { label: f.data }), ...(!f.isOneWay && { line: "twoWay" as const }) });
  }

  const statuses = new Map<string, ChangeStatus[]>();
  for (const c of diff.components.values()) {
    const isWhole = inFile && c.path === scope.path ? true : c.kind === "file" || stores.has(c.id);
    if (!isWhole) continue;
    const isRest = inFile && c.kind !== "function" && c.kind !== "method" && (c.kind === "file" || showMethods) && c.status === "modified" && !diff.ownChanges.has(c.id);
    const { key } = placeOf(c.id);
    if (places.has(key)) statuses.set(key, [...(statuses.get(key) ?? []), isRest ? "unchanged" : c.kind === "method" && !showMethods ? diff.components.get(c.parent!)?.status ?? c.status : c.status]);
  }
  for (const [key] of places) {
    if (!externalOf(key)) continue;
    const own = links.filter((l) => l.from === key || l.to === key).map((l) => l.status);
    statuses.set(key, own.every((s) => s === "added") ? ["added"] : own.every((s) => s === "deleted") ? ["deleted"] : ["unchanged"]);
  }
  const linked = new Set(links.flatMap((l) => [l.from, l.to]));
  const nodes = [...places.values()].filter((p) => linked.has(p.key)).sort((a, b) => compare(a.key, b.key)).map(({ isFolder: _, group: _group, ...p }): ViewNode => ({
    ...p, status: combineStatus(statuses.get(p.key) ?? []), stale: p.path !== undefined && diff.components.get(p.path)?.stale === true,
    ...(!inFile && p.role !== "store" && !scope && level === "files" && p.path && folderOf(p.path) !== ROOT && { label: p.path }),
  }));
  const keyOf = (path: string, name: string) => (diff.components.has(symbolId(path, name)) ? placeOf(symbolId(path, name)).key : undefined);
  return finish("dataflow", diff, options, plans, nodes, bundle(links), keyOf, nodes.length === 0 ? "No data moving between parts was found here." : undefined);
}

export function buildFlowView(diff: GraphDiff, id: string, now: Flow, before: Flow, options: ViewOptions, plans: PlanView[] = []): View {
  const { path, name, status } = diff.components.get(id)!;
  const isGone = status === "deleted";
  const flow = isGone ? before : now;
  const base = isGone || status === "added" ? { steps: [], links: [] } : before;
  const all = isGone ? "deleted" : status === "added" ? "added" : undefined;
  const { twins, removed } = align(flow, base);
  const stepStatus = (i: number): ChangeStatus => {
    if (all) return all;
    const twin = twins.get(i);
    return twin === undefined ? "added" : base.steps[twin]!.text === flow.steps[i]!.text ? "unchanged" : "modified";
  };
  const key = (i: number) => `step:${i}`;
  const nodes = flow.steps.map((s, i): ViewNode => ({
    key: key(i), label: s.text, path, source: { path, line: s.line }, status: stepStatus(i), stale: false, role: roleOf(s.kind),
  }));
  const wasLinked = new Set(base.links.map((l) => JSON.stringify([l.from, l.to, l.label])));
  const edges = flow.links.map((l): ViewEdge => {
    const [from, to] = [twins.get(l.from), twins.get(l.to)];
    const isOld = from !== undefined && to !== undefined && wasLinked.has(JSON.stringify([from, to, l.label]));
    return { from: key(l.from), to: key(l.to), kinds: [], label: l.label ?? "", status: all ?? (isOld ? "unchanged" : "added") };
  });
  for (const { index, after } of removed) {
    const s = base.steps[index]!;
    const own = `removed:${index}`;
    nodes.push({ key: own, label: s.text, path, source: { path, line: s.line }, status: "deleted", stale: false, role: roleOf(s.kind) });
    edges.push({ from: after === undefined ? key(0) : key(after), to: own, kinds: [], label: "", status: "deleted", line: "removed" });
  }
  const view = finish("flowchart", diff, { level: options.level, scope: { kind: "file", path } }, plans, nodes, edges, () => undefined);
  return { ...view, flow: { id, name } };
}

function roleOf(kind: Flow["steps"][number]["kind"]): Role {
  return kind === "start" || kind === "end" ? "terminal" : kind;
}

function align(now: Flow, base: Flow): { twins: Map<number, number>; removed: { index: number; after?: number }[] } {
  const a = now.steps;
  const b = base.steps;
  const same = (i: number, j: number) => a[i]!.kind === b[j]!.kind && a[i]!.text === b[j]!.text;
  const width = b.length + 1;
  const lengths = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lengths[i * width + j] = same(i, j) ? lengths[(i + 1) * width + j + 1]! + 1 : Math.max(lengths[(i + 1) * width + j]!, lengths[i * width + j + 1]!);
    }
  }
  const twins = new Map<number, number>();
  const removed: { index: number; after?: number }[] = [];
  let mine: number[] = [];
  let theirs: number[] = [];
  let last: number | undefined;
  const settle = () => {
    for (const j of theirs) {
      const at = mine.findIndex((i) => a[i]!.kind === b[j]!.kind);
      if (at === -1) removed.push({ index: j, ...(last !== undefined && { after: last }) });
      else twins.set(mine.splice(at, 1)[0]!, j);
    }
    mine = [];
    theirs = [];
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && same(i, j)) {
      settle();
      twins.set(i, j++);
      last = i++;
    } else if (j >= b.length || (i < a.length && lengths[(i + 1) * width + j]! >= lengths[i * width + j + 1]!)) mine.push(i++);
    else theirs.push(j++);
  }
  settle();
  return { twins, removed };
}
