import type { Pattern } from "../model";
import { pattern, typeParticipant, uniqueBy, type PatternContext } from "./context";

const CONTAINER_DECORATOR = /^(?:Injectable|Inject|Controller|Component|Service|Resolver|injectable|singleton)$/;

export function injections(context: PatternContext): Pattern[] {
  return context.types.flatMap((type) => {
    const { fact, file } = type;
    const injected = fact.parameters.flatMap((p) => {
      const dependency = p.isStored && p.type ? context.projectType(file, p.type) : undefined;
      return dependency && dependency.fact.methods.length > 0 ? [{ parameter: p, dependency }] : [];
    });
    if (injected.length === 0) return [];
    const decorator = fact.decorators.find((d) => CONTAINER_DECORATOR.test(d));
    const abstract = injected.some((i) => i.dependency.fact.isAbstract);
    const dependencies = uniqueBy(injected.map((i) => i.dependency), (d) => d.id);
    return [pattern("injection", fact.name, { id: type.id, hash: fact.hash }, decorator || abstract ? "high" : "medium",
      [typeParticipant(type, "receiver"), ...dependencies.map((d) => typeParticipant(d, "dependency"))], [
        ...injected.map(({ parameter, dependency }) => ({
          text: `Receives "${parameter.name}": ${dependency.fact.name}${dependency.fact.isAbstract ? " (abstract)" : ""}`,
          path: file.path, line: parameter.line,
        })),
        ...(decorator ? [{ text: `Marked with @${decorator}`, path: file.path, line: fact.line }] : []),
      ])];
  });
}
