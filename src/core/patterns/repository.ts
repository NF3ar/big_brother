import type { Pattern } from "../model";
import { pattern, typeParticipant, type PatternContext, type ProjectType } from "./context";

const READ = /^(?:find|get|fetch|load|list|query|exists|count|all)(?![a-z])/;
const WRITE = /^(?:save|insert|create|update|upsert|delete|remove|add|store|persist)(?![a-z])/;
const REPOSITORY_NAME = /(?:Repo|Repository|Dao|DAO|Store)$/;
const OTHER_ROLE_NAME = /(?:Service|Controller|Handler|Cache|Client|Manager|Api|API)$/;

export function repositories(context: PatternContext): Pattern[] {
  return context.types.flatMap((type) => {
    const { fact, file } = type;
    const methods = fact.methods.filter((m) => m.isPublic && !m.isStatic);
    const reads = methods.filter((m) => READ.test(m.name));
    const writes = methods.filter((m) => WRITE.test(m.name));
    if (!reads.length || !writes.length || (reads.length + writes.length) * 3 < methods.length * 2) return [];

    const named = REPOSITORY_NAME.test(fact.name);
    const entity = entityOf(context, type, [...reads, ...writes].flatMap((m) => [...m.parameterTypes, ...m.resultTypes]));
    if (!named && (!entity || OTHER_ROLE_NAME.test(fact.name))) return [];

    const names = (list: typeof methods) => list.map((m) => m.name).join(", ");
    return [pattern("repository", fact.name, { id: type.id, hash: fact.hash },
      named ? (entity ? "high" : "medium") : "low",
      [typeParticipant(type, "repository"), ...(entity ? [typeParticipant(entity, "entity")] : [])], [
        { text: `Reads: ${names(reads)}`, path: file.path, line: reads[0]!.line },
        { text: `Writes: ${names(writes)}`, path: file.path, line: writes[0]!.line },
        ...(entity ? [{ text: `Works with ${entity.fact.name}`, path: entity.file.path, line: entity.fact.line }] : []),
      ])];
  });
}

function entityOf(context: PatternContext, type: ProjectType, refs: { name: string; specifier?: string }[]) {
  const counts = new Map<string, { type: ProjectType; count: number }>();
  for (const ref of refs) {
    const found = context.projectType(type.file, ref);
    if (!found || found.id === type.id) continue;
    counts.set(found.id, { type: found, count: (counts.get(found.id)?.count ?? 0) + 1 });
  }
  return [...counts.values()].sort((a, b) => b.count - a.count)[0]?.type;
}
