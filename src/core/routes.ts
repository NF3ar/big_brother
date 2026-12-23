import type { NameRef, RouteFact } from "./analyzers/analyzer";
import { normalRoute } from "./analyzers/channels";
import { findDeclaration, type LinkedFile } from "./exports";

export interface ServedRoute {
  name: string;
  path: string;
  owner?: string;
}

export interface Routes {
  served: ServedRoute[];
  isRouter(file: LinkedFile, ref: NameRef): boolean;
}

export function findRoutes(files: ReadonlyMap<string, LinkedFile>): Routes {
  const idOf = (path: string, name: string) => `${path}#${name}`;
  const groups = new Map<string, { prefix?: string; isApp: boolean }>();
  for (const { path, facts } of files.values()) for (const g of facts.routing?.groups ?? []) groups.set(idOf(path, g.name), g);

  const find = (file: LinkedFile, ref: NameRef | undefined, isDeclared: (path: string, name: string) => boolean) => {
    if (!ref) return undefined;
    if (ref.specifier === undefined) return isDeclared(file.path, ref.names[0]!) ? { path: file.path, name: ref.names[0]! } : undefined;
    const target = file.resolve(ref.specifier);
    if (target === undefined) return undefined;
    return ref.names.flatMap((name) => findDeclaration(files, target, name, isDeclared) ?? [])[0];
  };
  const groupOf = (file: LinkedFile, ref: NameRef | undefined) => {
    const found = find(file, ref, (path, name) => groups.has(idOf(path, name)));
    return found && idOf(found.path, found.name);
  };

  const mounts = new Map<string, { parent?: string; isInApp: boolean; prefix?: string; replacesPrefix: boolean }[]>();
  for (const file of files.values()) {
    for (const m of file.facts.routing?.mounts ?? []) {
      const child = groupOf(file, m.child);
      if (child === undefined) continue;
      const parent = groupOf(file, m.parent);
      mounts.set(child, [...(mounts.get(child) ?? []), { ...m, parent, isInApp: m.isInApp }]);
    }
  }

  const known = new Map<string, string[]>();
  const prefixesOf = (id: string, above: readonly string[] = []): string[] => {
    if (above.includes(id)) return [];
    const cached = known.get(id);
    if (cached) return cached;
    const { prefix: own, isApp } = groups.get(id)!;
    const places = mounts.get(id);
    const prefixes = !places ? (own === undefined || !isApp ? [] : [own]) : places.flatMap((m) => {
      const tail = m.replacesPrefix ? m.prefix : m.prefix === undefined || own === undefined ? undefined : m.prefix + own;
      if (tail === undefined) return [];
      const heads = m.parent !== undefined ? prefixesOf(m.parent, [...above, id]) : m.isInApp ? [""] : [];
      return heads.map((head) => head + tail);
    });
    const unique = [...new Set(prefixes)];
    if (above.length === 0) known.set(id, unique);
    return unique;
  };

  const served: ServedRoute[] = [];
  for (const file of files.values()) {
    for (const route of file.facts.routing?.routes ?? []) {
      const group = groupOf(file, route.group);
      const handlers = handlersOf(file, route);
      for (const prefix of group !== undefined ? prefixesOf(group) : route.isInApp && route.path.startsWith("/") ? [""] : []) {
        const full = normalRoute(prefix + route.path);
        for (const { methods, path, owner } of handlers) {
          for (const method of methods) served.push({ name: `${method} ${full}`, path, ...(owner && { owner }) });
        }
      }
    }
  }
  return { served, isRouter: (file, ref) => groupOf(file, ref) !== undefined };

  function handlersOf(file: LinkedFile, route: RouteFact): { methods: string[]; path: string; owner?: string }[] {
    const symbolOf = (path: string, name: string) => files.get(path)?.facts.symbols.find((s) => s.name === name);
    const place = find(file, route.handler, (path, name) => symbolOf(path, name) !== undefined);
    const http = place && symbolOf(place.path, place.name)!.http;
    if (!place) return [{ methods: route.methods ?? ["ANY"], path: file.path, ...(route.owner && { owner: route.owner }) }];
    const whole = { path: place.path, owner: place.name };
    if (symbolOf(place.path, place.name)!.kind !== "class") return [{ ...whole, methods: route.methods ?? http?.methods ?? ["ANY"] }];
    const own = (http?.methods ?? []).map((m) => ({ methods: [m], path: place.path, owner: `${place.name}.${m.toLowerCase()}` }));
    return http?.isComplete ? own : [...own, { ...whole, methods: ["ANY"] }];
  }
}
