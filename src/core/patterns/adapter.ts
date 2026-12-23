import type { Pattern } from "../model";
import { pattern, raise, typeParticipant, type PatternContext, type ResolvedType } from "./context";

export function adapters(context: PatternContext): Pattern[] {
  return context.types.flatMap((type) => {
    const { fact, file } = type;
    if (fact.kind !== "class") return [];
    const targets = fact.bases.flatMap((ref) => context.resolve(file, ref) ?? []);
    const target = targets[0];
    const methods = fact.methods.filter((m) => m.isPublic && !m.isStatic);
    if (!target || methods.length === 0) return [];

    const ancestors = context.ancestors(type);
    const held = fact.fields.flatMap((field) => {
      const resolved = !field.isStatic && field.type ? context.resolve(file, field.type) : undefined;
      if (!resolved) return [];
      if ("project" in resolved) {
        const { project } = resolved;
        const shared = [project.id, ...context.ancestors(project).keys()].some((id) => ancestors.has(id));
        if (shared || project.id === type.id || project.fact.methods.length === 0) return [];
      }
      return [{ field, resolved, delegating: methods.filter((m) => m.delegatesTo.includes(field.name)) }];
    });
    const best = [...held].sort((a, b) => b.delegating.length - a.delegating.length)[0];
    if (!best || best.delegating.length * 2 < methods.length || best.delegating.length === 0) return [];

    const wrapsOnlyThis = held.length === 1 && best.delegating.length === methods.length;
    const participants = [typeParticipant(type, "adapter")];
    if ("project" in target) participants.push(typeParticipant(target.project, "target"));
    if ("project" in best.resolved) participants.push(typeParticipant(best.resolved.project, "adaptee"));
    return [pattern("adapter", fact.name, { id: type.id, hash: fact.hash },
      raise(wrapsOnlyThis ? "medium" : "low", /adapter|wrapper/i.test(fact.name)), participants, [
        { text: `Offers ${describe(target)}`, path: file.path, line: fact.line },
        { text: `Holds "${best.field.name}" (${describe(best.resolved)})`, path: file.path, line: best.field.line },
        {
          text: `${best.delegating.length} of ${methods.length} public methods pass calls on to it`,
          path: file.path, line: best.delegating[0]!.line,
        },
      ])];
  });
}

function describe(type: ResolvedType): string {
  return "project" in type ? type.project.fact.name : type.external;
}
