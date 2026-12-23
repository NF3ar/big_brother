import { symbolId, type ChangeStatus, type Component, type Graph, type GraphDiff, type Member } from "./model";

export function diffGraphs(current: Graph, baseline: Graph | undefined): GraphDiff {
  const base = baseline ?? current;
  const ownChanges = [...current.components.values()].filter((c) => {
    const before = base.components.get(c.id);
    return before && before.ownHash !== c.ownHash;
  });
  const components = diffMaps(current.components, base.components, (a, b) => a.hash !== b.hash);
  const members = new Map([...components.values()].filter((c) => c.members).map((c) => {
    const now = current.components.get(c.id);
    const before = base.components.get(c.id);
    return [c.id, diffMembers(now, before, c)] as const;
  }));
  return {
    ownChanges: new Set(ownChanges.map((c) => c.id)),
    components,
    members,
    holdings: diffMaps(current.holdings, base.holdings, (a, b) => a.isCreated !== b.isCreated),
    flows: diffMaps(current.flows, base.flows, () => false),
    relations: diffMaps(current.relations, base.relations, () => false),
    uses: diffMaps(current.uses, base.uses, () => false),
    patterns: diffMaps(current.patterns, base.patterns, (a, b) => a.hash !== b.hash),
  };

  function diffMembers(now: Component | undefined, before: Component | undefined, { path, name }: Component): (Member & { status: ChangeStatus })[] {
    const keyed = (c: Component | undefined) => new Map((c?.members ?? []).map((m) => [`${m.kind} ${m.name}`, m]));
    const isChanged = (a: Member, b: Member) => {
      if (a.text !== b.text || a.visibility !== b.visibility || a.isStatic !== b.isStatic || a.isAbstract !== b.isAbstract) return true;
      const id = symbolId(path, `${name}.${a.name}`);
      return a.kind === "method" && current.components.get(id)?.hash !== base.components.get(id)?.hash;
    };
    return [...diffMaps(keyed(now), keyed(before), isChanged).values()];
  }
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
