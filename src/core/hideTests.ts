import { externalOf, pathOf, type GraphDiff } from "./model";
import { isTestPath } from "./roles";

export function hideTests(diff: GraphDiff): GraphDiff {
  const isKept = (id: string) => externalOf(id) !== undefined || !isTestPath(pathOf(id));
  const keep = <T>(map: Map<string, T>, test: (item: T) => boolean) => new Map([...map].filter(([, item]) => test(item)));
  const joins = ({ from, to }: { from: string; to: string }) => isKept(from) && isKept(to);
  return {
    ...diff,
    components: keep(diff.components, (c) => !isTestPath(c.path)),
    relations: keep(diff.relations, joins),
    uses: keep(diff.uses, joins),
    holdings: keep(diff.holdings, joins),
    flows: keep(diff.flows, joins),
    patterns: keep(diff.patterns, (p) => !p.participants.every((x) => isTestPath(x.path))),
  };
}
