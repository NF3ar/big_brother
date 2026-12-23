import { pathOf, type Evidence, type Pattern } from "../model";
import { commonFolder } from "../source";
import { isTest, pattern, raise, type PatternContext } from "./context";

const LAYER_NAME = /^(?:ui|web|views?|pages|components|presentation|api|routes|controllers?|handlers|application|app|services?|domain|core|models?|data|db|database|repositor(?:y|ies)|persistence|infrastructure|infra)$/i;

export function layers(context: PatternContext): Pattern[] {
  const relations = [...context.graph.relations.values()].filter((r) =>
    r.kind !== "event" && r.kind !== "http" && !isTest(pathOf(r.from)) && !isTest(pathOf(r.to)));
  const linked = relations.map((r) => [pathOf(r.from), pathOf(r.to)]).filter(([a, b]) => folderOf(a!) !== folderOf(b!)).flat();
  const root = commonFolder(linked.filter((path) => path.includes("/")));
  const layerOf = (path: string): string | undefined => {
    if (!path.startsWith(root)) return undefined;
    const rest = path.slice(root.length);
    const slash = rest.indexOf("/");
    return slash === -1 ? undefined : root + rest.slice(0, slash);
  };

  const uses = new Map<string, Map<string, Evidence>>();
  for (const r of relations) {
    const fromPath = pathOf(r.from);
    const toPath = pathOf(r.to);
    const from = layerOf(fromPath);
    const to = layerOf(toPath);
    if (!from || !to || from === to) continue;
    const targets = uses.get(from) ?? new Map<string, Evidence>();
    if (!targets.has(to)) targets.set(to, { text: `${name(from)} uses ${name(to)}`, path: fromPath, line: r.line });
    uses.set(from, targets);
  }

  const depths = new Map<string, number>();
  const visiting = new Set<string>();
  const depthOf = (folder: string): number | undefined => {
    const known = depths.get(folder);
    if (known !== undefined) return known;
    if (visiting.has(folder)) return undefined;
    visiting.add(folder);
    let depth = 1;
    for (const next of uses.get(folder)?.keys() ?? []) {
      const below = depthOf(next);
      if (below === undefined) return undefined;
      depth = Math.max(depth, below + 1);
    }
    depths.set(folder, depth);
    return depth;
  };
  for (const folder of uses.keys()) if (depthOf(folder) === undefined) return [];
  const levels = Math.max(0, ...depths.values());
  if (levels < 3) return [];

  const ordered = [...depths].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1));
  const strict = [...uses].every(([from, targets]) => [...targets.keys()].every((to) => depths.get(from)! - depths.get(to)! === 1));
  const telling = ordered.filter(([folder]) => LAYER_NAME.test(name(folder))).length >= 2;
  const evidence = [...uses.values()].flatMap((targets) => [...targets.values()]);
  return [pattern("layered", ordered.map(([folder]) => name(folder)).join(" → "), { id: root, hash: "" },
    raise(strict ? "medium" : "low", telling),
    ordered.map(([folder, depth]) => ({ name: name(folder), role: `level ${levels - depth + 1}`, path: folder, isFolder: true })),
    [...evidence, { text: strict ? "Each level uses only the one below" : "No folder is used by one below it", ...at(evidence[0]!) }])];
}

function folderOf(path: string): string {
  return path.slice(0, path.lastIndexOf("/") + 1);
}

const at = ({ path, line }: Evidence) => ({ path, line });

function name(folder: string): string {
  return folder.slice(folder.lastIndexOf("/") + 1);
}
