import { isTestPath } from "./roles";
import type { View, ViewNode } from "./view";

const SHORTEST = 3;

export function criticalPath({ kind, nodes, edges, scope }: View): string[] {
  if (kind === "flowchart") return [];
  const countsTests = scope !== undefined && isTestPath(scope.path);
  const isUsable = (n: ViewNode) => n.status !== "deleted" && !n.isPlanned && (countsTests || n.path === undefined || !isTestPath(n.path));
  const next = new Map(nodes.filter(isUsable).map((n) => [n.key, new Set<string>()]));
  const links = new Map([...next.keys()].map((k) => [k, 0]));
  for (const e of edges) {
    if (e.status === "deleted" || e.isPlanned || e.from === e.to || !next.has(e.from) || !next.has(e.to)) continue;
    next.get(e.from)!.add(e.to);
    for (const k of [e.from, e.to]) links.set(k, links.get(k)! + 1);
  }

  const groups = cycles(next);
  const groupOf = new Map(groups.flatMap((g, i) => g.map((k) => [k, i] as const)));
  const best: { length: number; weight: number; step?: [string, string] }[] = [];
  groups.forEach((group, i) => {
    const own = Math.max(...group.map((k) => links.get(k)!));
    let found: (typeof best)[number] = { length: 1, weight: own };
    for (const from of group) {
      for (const to of next.get(from)!) {
        if (groupOf.get(to) === i) continue;
        const rest = best[groupOf.get(to)!]!;
        if (isBetter({ length: rest.length + 1, weight: rest.weight + own }, found)) found = { length: rest.length + 1, weight: rest.weight + own, step: [from, to] };
      }
    }
    best.push(found);
  });
  if (best.length === 0) return [];

  let at = best.reduce((top, b, i) => (isBetter(b, best[top]!) ? i : top), 0);
  const path: string[] = [];
  let entry: string | undefined;
  for (let step = best[at]!.step; step; step = best[at]!.step) {
    path.push(...(entry === undefined ? [step[0]] : within(entry, step[0], next, new Set(groups[at]))));
    entry = step[1];
    at = groupOf.get(entry)!;
  }
  if (entry !== undefined) path.push(entry);
  return path.length >= SHORTEST ? path : [];
}

function isBetter(a: { length: number; weight: number }, b: { length: number; weight: number }): boolean {
  return a.length > b.length || (a.length === b.length && a.weight > b.weight);
}

function within(from: string, to: string, next: ReadonlyMap<string, ReadonlySet<string>>, group: ReadonlySet<string>): string[] {
  const before = new Map<string, string | undefined>([[from, undefined]]);
  for (const key of before.keys()) {
    if (key === to) break;
    for (const k of next.get(key)!) if (group.has(k) && !before.has(k)) before.set(k, key);
  }
  const path: string[] = [];
  for (let key: string | undefined = to; key !== undefined; key = before.get(key)) path.unshift(key);
  return path;
}

function cycles(next: ReadonlyMap<string, ReadonlySet<string>>): string[][] {
  const order = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const open = new Set<string>();
  const groups: string[][] = [];
  const visit = (key: string): void => {
    order.set(key, order.size);
    low.set(key, order.get(key)!);
    stack.push(key);
    open.add(key);
    for (const k of next.get(key)!) {
      if (!order.has(k)) {
        visit(k);
        low.set(key, Math.min(low.get(key)!, low.get(k)!));
      } else if (open.has(k)) low.set(key, Math.min(low.get(key)!, order.get(k)!));
    }
    if (low.get(key) !== order.get(key)) return;
    const group = stack.splice(stack.indexOf(key));
    for (const k of group) open.delete(k);
    groups.push(group);
  };
  for (const key of next.keys()) if (!order.has(key)) visit(key);
  return groups;
}
