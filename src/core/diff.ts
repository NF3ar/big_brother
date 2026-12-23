import type { ChangeStatus, Graph, GraphDiff } from "./model";

export function diffGraphs(current: Graph, baseline: Graph | undefined): GraphDiff {
  const base = baseline ?? current;
  const ownChanges = [...current.components.values()].filter((c) => {
    const before = base.components.get(c.id);
    return before && before.ownHash !== c.ownHash;
  });
  return {
    ownChanges: new Set(ownChanges.map((c) => c.id)),
    components: diffMaps(current.components, base.components, (a, b) => a.hash !== b.hash),
    relations: diffMaps(current.relations, base.relations, () => false),
    uses: diffMaps(current.uses, base.uses, () => false),
    patterns: diffMaps(current.patterns, base.patterns, (a, b) => a.hash !== b.hash),
  };
}

function diffMaps<T>(current: Map<string, T>, base: Map<string, T>, changed: (a: T, b: T) => boolean) {
  const result = new Map<string, T & { status: ChangeStatus }>();
  for (const [key, item] of current) {
    const before = base.get(key);
    const status = before === undefined ? "added" : changed(item, before) ? "modified" : "unchanged";
    result.set(key, { ...item, status });
  }
  for (const [key, item] of base) if (!current.has(key)) result.set(key, { ...item, status: "deleted" });
  return result;
}

export function combineStatus(statuses: Iterable<ChangeStatus>): ChangeStatus {
  const distinct = new Set(statuses);
  if (distinct.size === 0) return "unchanged";
  return distinct.size === 1 ? [...distinct][0]! : "modified";
}
