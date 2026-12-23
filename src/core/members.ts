import type { TypeFact, TypeRef } from "./analyzers/analyzer";
import { append } from "./collections";
import { findDeclaration, type LinkedFile } from "./exports";
import { symbolId, type Component, type Signature } from "./model";

interface TypePlace {
  path: string;
  name: string;
}

export class Members {
  private readonly types = new Map<string, TypeFact[]>();

  constructor(
    private readonly files: ReadonlyMap<string, LinkedFile>,
    private readonly components: ReadonlyMap<string, Component>,
  ) {
    for (const { path, facts } of files.values()) {
      for (const t of facts.design.types) {
        const id = symbolId(path, t.name);
        append(this.types, id, t);
      }
    }
  }

  method(type: TypePlace, name: string, fromBase = false): string | undefined {
    return this.search(type, (at, isStart) => {
      const id = symbolId(at.path, `${at.name}.${name}`);
      return !(isStart && fromBase) && this.components.has(id) ? id : undefined;
    });
  }

  fieldType(type: TypePlace, field: string): TypePlace | undefined {
    return this.search(type, (at) => {
      const ref = this.factsOf(at).flatMap((t) => t.fields).find((f) => f.name === field && f.type)?.type;
      return ref && this.resolve(at.path, ref);
    });
  }

  signature(type: TypePlace, method: string): Signature | undefined {
    return this.search(type, (at) => this.factsOf(at).flatMap((t) => t.methods).find((m) => m.name === method)?.signature);
  }

  held(type: TypePlace): { field: string; to: string; isCreated: boolean }[] {
    return this.factsOf(type).flatMap((t) => t.fields).flatMap((f) => {
      const types = [...(f.type ? [f.type] : []), ...(f.mentions ?? [])];
      const ids = new Set(types.flatMap((ref) => this.resolve(type.path, ref) ?? []).map((p) => symbolId(p.path, p.name)));
      return [...ids].map((to) => ({ field: f.name, to, isCreated: f.isCreated === true }));
    });
  }

  private search<T>(type: TypePlace, test: (at: TypePlace, isStart: boolean) => T | undefined): T | undefined {
    const seen = new Set<string>();
    const visit = (at: TypePlace): T | undefined => {
      const id = symbolId(at.path, at.name);
      if (seen.has(id)) return undefined;
      const found = test(at, seen.size === 0);
      seen.add(id);
      if (found !== undefined) return found;
      for (const base of this.factsOf(at).flatMap((t) => t.bases)) {
        const place = this.resolve(at.path, base);
        const inherited = place && visit(place);
        if (inherited !== undefined) return inherited;
      }
      return undefined;
    };
    return visit(type);
  }

  private factsOf(at: TypePlace): TypeFact[] {
    return this.types.get(symbolId(at.path, at.name)) ?? [];
  }

  resolve(path: string, ref: TypeRef): TypePlace | undefined {
    const isDeclared = (p: string, name: string) => this.components.has(symbolId(p, name));
    if (ref.specifier === undefined) return isDeclared(path, ref.name) ? { path, name: ref.name } : undefined;
    const target = this.files.get(path)?.resolve(ref.specifier);
    return target === undefined ? undefined : findDeclaration(this.files, target, ref.name, isDeclared);
  }
}
