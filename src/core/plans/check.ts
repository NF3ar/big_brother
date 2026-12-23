import { pathOf, type Graph } from "../model";
import { hashText } from "../source";
import type { Connection, Plan } from "./planFile";

export interface PlanCheck {
  built: boolean;
  files: number;
  connections: { connection: Connection; built: boolean }[];
}

export function checkPlan(plan: Plan, graph: Graph): PlanCheck {
  const files = [...graph.components.values()].filter((c) => c.kind === "file" && isUnder(c.path, plan.path)).length;
  const relations = [...graph.relations.values()].map((r) => ({ from: pathOf(r.from), to: pathOf(r.to), kind: r.kind }));
  return {
    files,
    built: plan.kind === "module"
      ? files > 0
      : plan.fingerprint !== undefined && plan.fingerprint !== fingerprint(plan.path, graph),
    connections: plan.connections.map((connection) => {
      const from = connection.from ?? plan.path;
      const to = connection.to ?? plan.path;
      const built = relations.some((r) =>
        isUnder(r.from, from) && isUnder(r.to, to) && (connection.kind === undefined || r.kind === connection.kind));
      return { connection, built };
    }),
  };
}

export function fingerprint(path: string, graph: Graph): string {
  const files = [...graph.components.values()].filter((c) => c.kind === "file" && isUnder(c.path, path));
  return hashText(JSON.stringify(files.map((c) => [c.path, c.hash]).sort(([a], [b]) => (a! < b! ? -1 : 1))));
}

export function isUnder(path: string, folder: string): boolean {
  return path === folder || path.startsWith(folder + "/");
}
