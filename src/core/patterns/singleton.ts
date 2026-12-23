import type { Pattern } from "../model";
import { pattern, typeParticipant, type PatternContext, type ProjectType } from "./context";

export function singletons(context: PatternContext): Pattern[] {
  return context.types.flatMap((type) => classSingleton(context, type) ?? moduleSingleton(context, type) ?? []);
}

export function classSingleton(context: PatternContext, type: ProjectType): Pattern | undefined {
  const { fact, file } = type;
  const own = fact.fields.filter((f) => f.isStatic && f.type && context.projectType(file, f.type)?.id === type.id);
  if (own.length !== 1) return undefined;
  const madeElsewhere = !fact.controlsCreation && context.constructions(type.id).some((c) => c.path !== file.path);
  if (madeElsewhere) return undefined;
  const evidence = [{ text: `Static field "${own[0]!.name}" holds the instance`, path: file.path, line: own[0]!.line }];
  if (fact.controlsCreation) evidence.push({ text: "Outside code cannot create a second one", path: file.path, line: fact.line });
  return pattern("singleton", fact.name, { id: type.id, hash: fact.hash },
    fact.controlsCreation ? "high" : "medium", [typeParticipant(type, "singleton")], evidence);
}

function moduleSingleton(context: PatternContext, type: ProjectType): Pattern | undefined {
  const { fact, file } = type;
  const instances = file.facts.design.instances.filter((i) => context.projectType(file, i.type)?.id === type.id);
  if (instances.length !== 1 || context.constructions(type.id).length !== 1) return undefined;
  const { name, line } = instances[0]!;
  const evidence = [{ text: `Exports the shared instance "${name}", the only one created`, path: file.path, line }];
  if (!fact.isExported) evidence.push({ text: "The class itself is not exported", path: file.path, line: fact.line });
  return pattern("singleton", fact.name, { id: type.id, hash: fact.hash },
    fact.isExported ? "low" : "medium", [typeParticipant(type, "singleton")], evidence);
}
