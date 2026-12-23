import { combineStatus } from "./diff";
import { baseName, pathOf, relationKey, ROOT, symbolId, type ChangeStatus, type Component, type GraphDiff, type Pattern, type PatternKind, type Relation, type RelationKind } from "./model";
import { isUnder, type PlanCheck } from "./plans/check";
import { hashText } from "./source";
import type { Plan } from "./plans/planFile";
import { fileRole, folderRole, type Role } from "./roles";

const NO_CODE = hashText("");

export type ViewLevel = "folders" | "files";

export interface Scope {
  kind: "folder" | "file";
  path: string;
}

export const DIAGRAM_KINDS = ["architecture", "classes", "flowchart", "dataflow", "structure"] as const;
export type DiagramKind = (typeof DIAGRAM_KINDS)[number];

export interface ViewMember {
  kind: "field" | "method";
  text: string;
  sign: "+" | "#" | "-";
  suffix: "" | "$" | "*";
  status: ChangeStatus;
  flow?: string;
}

export interface ViewOptions {
  level: ViewLevel;
  scope?: Scope;
  hideOutside?: boolean;
  showMethods?: boolean;
}

export interface ViewNode {
  key: string;
  label: string;
  group?: string;
  parent?: string;
  path?: string;
  source?: { path: string; line: number };
  opens?: Scope;
  isOutside?: boolean;
  status: ChangeStatus;
  stale: boolean;
  failed?: boolean;
  plan?: string;
  isPlanned?: boolean;
  role?: Role;
  flow?: string;
  stereotype?: string;
  members?: ViewMember[];
}

export type EdgeLine = "extends" | "implements" | "owns" | "holds" | "uses" | "twoWay" | "removed";

export interface ViewEdge {
  from: string;
  to: string;
  kinds: RelationKind[];
  status: ChangeStatus;
  isPlanned?: boolean;
  label?: string;
  line?: EdgeLine;
}

export type PlanView = { slug: string; plan: Plan; check: PlanCheck } | { slug: string; error: string };

export interface PatternView extends Omit<Pattern, "hash"> {
  status: ChangeStatus;
  nodes: string[];
}

export interface View {
  kind: DiagramKind;
  flow?: { id: string; name: string };
  notice?: string;
  critical?: string[];
  level: ViewLevel;
  scope?: Scope;
  hasMethods?: boolean;
  patterns: PatternView[];
  plans: PlanView[];
  nodes: ViewNode[];
  edges: ViewEdge[];
}

const PATTERN_ORDER: PatternKind[] = ["layered", "singleton", "adapter", "factory", "observer", "repository", "injection"];
const KIND_ORDER: RelationKind[] = ["inherits", "instantiates", "calls", "event", "http", "imports"];

export function buildView(diff: GraphDiff, { level, scope, hideOutside, showMethods = false }: ViewOptions, plans: PlanView[] = []): View {
  const place = placer(level, scope);
  const inFile = scope?.kind === "file";
  const hasMethods = inFile && showMethods;
  const classesWithMethods = new Set(hasMethods ? [...diff.components.values()].flatMap((c) => c.parent ?? []) : []);

  const members = new Map<string, { place: Place; statuses: ChangeStatus[]; stale: boolean; failed: boolean; hasOwnCode: boolean; count: number }>();
  for (const c of diff.components.values()) {
    const at = c.kind === "file" ? place(c.path) : inFile && c.path === scope.path && (hasMethods || c.kind !== "method") ? symbolPlace(c, classesWithMethods) : undefined;
    if (!at) continue;
    const m = members.get(at.key) ?? { place: at, statuses: [], stale: false, failed: false, hasOwnCode: false, count: 0 };
    const isRest = inFile && c.status === "modified" && (c.id === scope.path || classesWithMethods.has(c.id));
    m.statuses.push(isRest && !diff.ownChanges.has(c.id) ? "unchanged" : c.status);
    m.failed ||= c.failed === true && c.status !== "deleted";
    m.hasOwnCode ||= c.ownHash !== NO_CODE;
    m.stale ||= c.stale === true && c.status !== "deleted";
    if (c.status !== "deleted") m.count++;
    members.set(at.key, m);
  }

  const bundles = new Map<string, { from: string; to: string; relations: { kind: RelationKind; status: ChangeStatus }[] }>();
  const keyOf = (id: string) => {
    const symbol = [id, diff.components.get(id)?.parent].find((x) => x !== undefined && members.has(x));
    return symbol ?? place(pathOf(id)).key;
  };
  const isInside = (key: string) => members.get(key)?.place.isOutside !== true;
  for (const r of !inFile ? diff.relations.values() : hasMethods ? diff.uses.values() : withoutMethods(diff)) {
    const from = keyOf(r.from);
    const to = keyOf(r.to);
    if (from === to || !(isInside(from) || isInside(to)) || (hideOutside && !(isInside(from) && isInside(to)))) continue;
    const key = JSON.stringify([from, to]);
    const bundle = bundles.get(key) ?? { from, to, relations: [] };
    bundle.relations.push(r);
    bundles.set(key, bundle);
  }
  if (inFile) dropImpliedImports(bundles, scope.path);

  const connected = new Set([...bundles.values()].flatMap((b) => [b.from, b.to]));
  const nodes = [...members]
    .filter(([key, m]) => connected.has(key) || !(m.place.isOutside || (inFile && key === scope.path && !isWorthShowing(m))))
    .sort(([a, x], [b, y]) => Number(x.place.isOutside ?? false) - Number(y.place.isOutside ?? false) || compare(a, b))
    .map(([, m]): ViewNode => {
      const { isFolder, ...at } = m.place;
      const label = isFolder && !at.isOutside ? `${at.label} (${m.count} ${m.count === 1 ? "file" : "files"})` : at.label;
      return { ...at, label, status: combineStatus(m.statuses), stale: m.stale, ...(m.failed && { failed: true }) };
    });

  const edges = [...bundles.values()]
    .sort((a, b) => compare(a.from, b.from) || compare(a.to, b.to))
    .map(({ from, to, relations }): ViewEdge => {
      const status = combineStatus(relations.map((r) => r.status));
      const shown = new Set(relations.filter((r) => status === "deleted" || r.status !== "deleted").map((r) => r.kind));
      if (shown.size > 1) shown.delete("imports");
      return { from, to, kinds: KIND_ORDER.filter((k) => shown.has(k)), status };
    });

  const patterns = patternViews(diff, nodes, (path, name) => keyOf(symbolId(path, name)));

  const isInScope = (path: string) => !scope || (scope.kind === "folder" && path.startsWith(scope.path + "/"));
  addPlans(plans, nodes, edges, (path) => place(path).key, isInScope);
  return { kind: "architecture", level, ...(scope && { scope }), ...(hasMethods && { hasMethods }), patterns, plans, nodes, edges };
}

export function patternViews(diff: GraphDiff, nodes: readonly ViewNode[], keyOf: (path: string, name: string) => string | undefined): PatternView[] {
  const indexes = new Map(nodes.map((n, i) => [n.key, i]));
  return [...diff.patterns.values()]
    .sort((a, b) => PATTERN_ORDER.indexOf(a.kind) - PATTERN_ORDER.indexOf(b.kind) || compare(a.name, b.name) || compare(a.id, b.id))
    .map(({ hash: _, ...p }): PatternView => {
      const found = new Set(p.participants.filter((x) => !x.isFolder).flatMap((x) => indexes.get(keyOf(x.path, x.name) ?? "") ?? []));
      const folders = p.participants.filter((x) => x.isFolder).map((x) => x.path);
      if (folders.length > 0) nodes.forEach(({ path }, i) => void (path !== undefined && folders.some((f) => isUnder(path, f)) && found.add(i)));
      return { ...p, nodes: [...found].sort((a, b) => a - b).map((i) => nodes[i]!.key) };
    });
}

export type Place = Pick<ViewNode, "key" | "label" | "group" | "parent" | "path" | "source" | "opens" | "isOutside" | "role" | "flow"> & { isFolder?: boolean };

export function placer(level: ViewLevel, scope: Scope | undefined): (path: string) => Place {
  const file = (path: string): Place => ({
    key: path, label: baseName(path), group: folderOf(path), path, source: { path, line: 1 }, opens: { kind: "file", path }, role: fileRole(path),
  });
  const folder = (path: string, label = path): Place =>
    path === ROOT ? { key: path, label, isFolder: true, role: "folder" } : { key: path, label, path, opens: { kind: "folder", path }, isFolder: true, role: folderRole(path) };

  if (!scope) return level === "files" ? file : (path) => folder(folderOf(path));
  if (scope.kind === "file") {
    return (path) => (path === scope.path
      ? { key: path, label: "(top-level code)", group: path, role: "topLevel", path, source: { path, line: 1 } }
      : { ...file(path), isOutside: true });
  }
  return (path) => {
    if (!path.startsWith(scope.path + "/")) return { ...folder(folderOf(path)), isOutside: true };
    const rest = path.slice(scope.path.length + 1);
    const slash = rest.indexOf("/");
    const child = slash === -1 ? file(path) : folder(`${scope.path}/${rest.slice(0, slash)}`, rest.slice(0, slash));
    return { ...child, group: scope.path };
  };
}

function withoutMethods(diff: GraphDiff): Iterable<Relation & { status: ChangeStatus }> {
  const symbolOf = (id: string) => diff.components.get(id)?.parent ?? id;
  const merged = new Map<string, Relation & { status: ChangeStatus }>();
  for (const use of diff.uses.values()) {
    const r = { ...use, from: symbolOf(use.from), to: symbolOf(use.to) };
    const key = relationKey(r);
    const other = merged.get(key);
    merged.set(key, !other ? r : other.status === r.status ? other : { ...r, status: "unchanged" });
  }
  return merged.values();
}

export function symbolRole({ kind, stereotype }: Component): Role {
  return kind === "class" && stereotype === "abstract" ? "abstract" : kind === "file" ? "topLevel" : kind;
}

export function symbolPlace(component: Component, classesWithMethods: ReadonlySet<string>): Place {
  const { id, kind, name, path, line, parent } = component;
  const role = symbolRole(component);
  const flow = kind === "function" || kind === "method" ? { flow: id } : {};
  if (parent !== undefined) return { key: id, label: `${name}()`, group: `class ${name.split(".")[0]}`, parent, path, source: { path, line }, role, ...flow };
  if (classesWithMethods.has(id)) return { key: id, label: name, group: `class ${name}`, path, source: { path, line }, role };
  const label = kind === "function" ? `${name}()` : kind === "interface" ? `${name} (interface)` : name;
  return { key: id, label, group: path, path, source: { path, line }, role, ...flow };
}

function dropImpliedImports(bundles: Map<string, { from: string; to: string; relations: { kind: RelationKind }[] }>, path: string): void {
  const isImport = (b: { relations: { kind: RelationKind }[] }) => b.relations.every((r) => r.kind === "imports");
  const used = new Set([...bundles.values()].filter((b) => !isImport(b)).flatMap((b) => [`from ${b.from}`, `to ${b.to}`]));
  for (const [key, b] of bundles) {
    if (isImport(b) && used.has(b.from === path ? `to ${b.to}` : `from ${b.from}`)) bundles.delete(key);
  }
}

export function existingScope(diff: GraphDiff, scope: Scope | undefined): Scope | undefined {
  if (!scope) return undefined;
  const files = [...diff.components.values()].filter((c) => c.kind === "file");
  if (scope.kind === "file" && files.some((c) => c.path === scope.path)) return scope;
  for (let path = scope.kind === "file" ? folderOf(scope.path) : scope.path; path !== ROOT; path = folderOf(path)) {
    if (files.some((c) => c.path.startsWith(path + "/"))) return { kind: "folder", path };
  }
  return undefined;
}

function addPlans(plans: PlanView[], nodes: ViewNode[], edges: ViewEdge[], keyOf: (path: string) => string, isInScope: (path: string) => boolean): void {
  const active = plans.flatMap((p) => ("plan" in p && p.plan.status !== "done" ? [p] : []));
  const real = new Map(nodes.map((n) => [n.key, n]));
  const planned = new Map<string, string>();
  for (const { slug, plan, check } of active) {
    const existing = plan.kind === "module" && check.built ? nodesFor(plan.path, nodes) : [real.get(plan.path)].flatMap((n) => n ?? []);
    for (const node of existing) node.plan ??= slug;
    if (existing.length === 1) planned.set(plan.path, existing[0]!.key);
    if (existing.length > 0 || (plan.kind === "module" && check.built)) continue;
    if (plan.kind === "module" && isInScope(plan.path)) {
      const key = `plan:${slug}`;
      nodes.push({ key, label: plan.name, status: "unchanged", stale: false, plan: slug, isPlanned: true });
      planned.set(plan.path, key);
    }
  }
  const nodeFor = (path: string) => planned.get(path) ??
    [path, keyOf(path)].find((key) => real.has(key) && real.get(key)!.status !== "deleted");

  const seen = new Set<string>();
  for (const { plan, check } of active) {
    for (const { connection, built } of check.connections) {
      const from = nodeFor(connection.from ?? plan.path);
      const to = nodeFor(connection.to ?? plan.path);
      const key = JSON.stringify([from, to]);
      if (!from || !to || from === to || seen.has(key)) continue;
      if (built && real.has(from) && real.has(to)) continue;
      seen.add(key);
      edges.push({ from, to, kinds: connection.kind ? [connection.kind] : [], status: "unchanged", isPlanned: true });
    }
  }
}

function nodesFor(path: string, nodes: ViewNode[]): ViewNode[] {
  const real = nodes.filter((n) => n.key === n.path && n.status !== "deleted" && !n.isPlanned);
  const inside = real.filter((n) => isUnder(n.path!, path));
  return inside.length > 0 ? inside : real.filter((n) => !n.isOutside && n.opens?.kind === "folder" && isUnder(path, n.path!));
}

function isWorthShowing({ statuses, stale, hasOwnCode }: { statuses: ChangeStatus[]; stale: boolean; hasOwnCode: boolean }): boolean {
  const status = combineStatus(statuses);
  return stale || status === "modified" || (status !== "unchanged" && hasOwnCode);
}

export function folderOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? ROOT : path.slice(0, slash);
}

export function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
