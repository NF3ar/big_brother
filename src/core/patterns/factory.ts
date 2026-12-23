import type { TypeRef } from "../analyzers/analyzer";
import type { Pattern } from "../model";
import { pattern, typeParticipant, uniqueBy, type AnalyzedFile, type PatternContext, type ProjectType } from "./context";
import { classSingleton } from "./singleton";

const CREATOR_NAME = /^(?:create|make|build)(?![a-z])/;

export function factories(context: PatternContext): Pattern[] {
  const found: Pattern[] = [];
  for (const file of context.files) {
    for (const f of file.facts.design.functions) add(file, f.name, f.name, f.line, f.hash, f.creates);
  }
  for (const type of context.types) {
    if (type.fact.kind !== "class" || classSingleton(context, type)) continue;
    for (const m of type.fact.methods) {
      add(type.file, `${type.fact.name}.${m.name}`, m.name, m.line, type.fact.hash, m.creates);
    }
  }
  return found;

  function add(file: AnalyzedFile, name: string, ownName: string, line: number, hash: string, creates: TypeRef[]): void {
    const products = uniqueBy(creates.flatMap((ref) => context.projectType(file, ref) ?? []), (t) => t.id)
      .filter((t) => !/(?:Error|Exception)$/.test(t.fact.name));
    if (products.length === 0 || (products.length === 1 && !CREATOR_NAME.test(ownName))) return;
    const base = products.length > 1 ? sharedBase(products) : undefined;
    const evidence = [{ text: `Returns new ${products.map((p) => p.fact.name).join(", ")}`, path: file.path, line }];
    if (base) evidence.push({ text: `All of them are ${base.fact.name}`, path: base.file.path, line: base.fact.line });
    found.push(pattern("factory", name, { id: `${file.path}#${name}`, hash },
      base ? "high" : products.length > 1 ? "medium" : "low",
      [{ name, role: "factory", path: file.path }, ...products.map((p) => typeParticipant(p, "product"))], evidence));
  }

  function sharedBase(products: ProjectType[]): ProjectType | undefined {
    const [first, ...rest] = products.map((p) => new Map([[p.id, p], ...context.ancestors(p)]));
    return [...first!.values()].find((t) => rest.every((others) => others.has(t.id)));
  }
}
