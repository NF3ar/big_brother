import { append } from "../collections";
import { findDeclaration, type LinkedFile } from "../exports";
import type { TypeFact, TypeRef } from "../analyzers/analyzer";
import type { Confidence, Evidence, Graph, Participant, Pattern, PatternKind } from "../model";
import { hashText } from "../source";

export type AnalyzedFile = LinkedFile;

export interface ProjectType {
  id: string;
  file: AnalyzedFile;
  fact: TypeFact;
}

export type ResolvedType = { project: ProjectType } | { external: string };

const TEST_PATH = /(?:^|\/)(?:tests?|__tests__|__mocks__|specs?|fixtures)\/|\.(?:test|spec)\.\w+$|(?:^|\/)(?:test_[^/]*|[^/]*_test|conftest)\.py$/;

export class PatternContext {
  readonly files: AnalyzedFile[];
  readonly types: ProjectType[];
  private readonly byPath: Map<string, AnalyzedFile>;
  private readonly byId: Map<string, ProjectType>;
  private readonly constructedIn = new Map<string, { path: string; line: number }[]>();

  constructor(allFiles: AnalyzedFile[], readonly graph: Graph) {
    this.files = allFiles.filter((f) => !isTest(f.path));
    this.byPath = new Map(allFiles.map((f) => [f.path, f]));
    this.types = this.files.flatMap((file) => file.facts.design.types.map((fact) => ({ id: `${file.path}#${fact.name}`, file, fact })));
    this.byId = new Map(this.types.map((t) => [t.id, t]));
    for (const file of this.files) {
      for (const { type, line } of file.facts.design.constructions) {
        const id = this.projectType(file, type)?.id;
        if (id) append(this.constructedIn, id, { path: file.path, line });
      }
    }
  }

  resolve(from: AnalyzedFile, ref: TypeRef): ResolvedType | undefined {
    if (ref.specifier === undefined) return this.declared(from.path, ref.name);
    const path = from.resolve(ref.specifier);
    if (path !== undefined) {
      const found = findDeclaration(this.byPath, path, ref.name, (p, name) => this.byId.has(`${p}#${name}`));
      return found && this.declared(found.path, found.name);
    }
    const source = ref.specifier.split(" import ")[0]!;
    return /^[./]/.test(source) ? undefined : { external: `${ref.name === "default" ? "" : `${ref.name} from `}${source}` };
  }

  projectType(from: AnalyzedFile, ref: TypeRef): ProjectType | undefined {
    const found = this.resolve(from, ref);
    return found && "project" in found ? found.project : undefined;
  }

  constructions(id: string): readonly { path: string; line: number }[] {
    return this.constructedIn.get(id) ?? [];
  }

  ancestors(type: ProjectType): Map<string, ProjectType> {
    const found = new Map<string, ProjectType>();
    const visit = (t: ProjectType): void => {
      for (const ref of t.fact.bases) {
        const base = this.projectType(t.file, ref);
        if (!base || found.has(base.id)) continue;
        found.set(base.id, base);
        visit(base);
      }
    };
    visit(type);
    return found;
  }

  private declared(path: string, name: string): ResolvedType | undefined {
    const project = this.byId.get(`${path}#${name}`);
    return project && { project };
  }
}

export function isTest(path: string): boolean {
  return TEST_PATH.test(path);
}

export function typeParticipant(type: ProjectType, role: string): Participant {
  return { name: type.fact.name, role, path: type.file.path };
}

export function pattern(
  kind: PatternKind, name: string, subject: { id: string; hash: string },
  confidence: Confidence, participants: Participant[], evidence: Evidence[],
): Pattern {
  const hash = hashText(JSON.stringify([subject.hash, participants.map((p) => [p.role, p.path, p.name])]));
  return { id: `${kind}:${subject.id}`, kind, name, confidence, participants, evidence, hash };
}

export function raise(confidence: Confidence, when: boolean): Confidence {
  if (!when) return confidence;
  return confidence === "low" ? "medium" : "high";
}

export function uniqueBy<T>(items: readonly T[], key: (item: T) => string): T[] {
  return [...new Map(items.map((i) => [key(i), i])).values()];
}
