export interface Scope {
  id: number;
  names(): ReadonlySet<string>;
}

export class Scopes {
  private readonly stack: Scope[] = [];

  inside(scope: Scope | undefined, run: () => void): void {
    if (!scope) return run();
    this.stack.push(scope);
    run();
    this.stack.pop();
  }

  isLocal(name: string): boolean {
    return this.stack.some((s) => s.names().has(name));
  }

  uniqueName(name: string): string {
    const scope = this.stack.findLast((s) => s.names().has(name));
    return scope ? `${name}@${scope.id}` : name;
  }
}

export function lazyScope(id: number, collect: () => ReadonlySet<string>): Scope {
  let known: ReadonlySet<string> | undefined;
  return { id, names: () => (known ??= collect()) };
}
