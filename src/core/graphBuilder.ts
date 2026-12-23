import type { Analyzer, FileFacts } from "./analyzers/analyzer";
import { Members } from "./members";
import { relationKey, symbolId, type Graph, type Relation } from "./model";
import { findDeclaration, type LinkedFile } from "./exports";
import { detectPatterns } from "./patterns";
import { findRoutes } from "./routes";
import type { FileSource } from "./source";

export class GraphBuilder {
  private cache = new Map<string, FileFacts>();
  private lastGood = new Map<string, FileFacts>();

  constructor(private readonly analyzers: readonly Analyzer[]) {}

  build(source: FileSource, live = false): Graph {
    const graph: Graph = { components: new Map(), relations: new Map(), uses: new Map(), patterns: new Map() };
    const resolvers = new Map(this.analyzers.map((a) => [a, a.createResolver(source)]));
    const files = new Map<string, LinkedFile>();

    for (const path of [...source.keys()].sort()) {
      const analyzer = this.analyzers.find((a) => a.handles(path));
      if (!analyzer) continue;
      const { text, hash } = source.get(path)!;
      const current = this.factsFor(analyzer, path, text, hash);
      let facts = current;
      if (live) {
        if (current.hasSyntaxErrors) facts = this.lastGood.get(path) ?? current;
        else this.lastGood.set(path, current);
      }
      const resolved = new Map<string, string | undefined>();
      const resolve = (specifier: string) => {
        if (!resolved.has(specifier)) resolved.set(specifier, resolvers.get(analyzer)!(path, specifier));
        return resolved.get(specifier);
      };
      files.set(path, { path, facts, resolve });

      graph.components.set(path, {
        id: path, kind: "file", name: path.slice(path.lastIndexOf("/") + 1), path, line: 1, hash,
        ownHash: facts.topLevelHash,
        ...(current.hasSyntaxErrors && { stale: true }),
        ...(current.failed && { failed: true }),
      });
      for (const s of facts.symbols) {
        const id = symbolId(path, s.name);
        if (s.kind === "interface" && graph.components.has(id)) continue;
        graph.components.set(id, {
          id, kind: s.kind, name: s.name, path, line: s.line, hash: s.hash,
          ...(s.ownHash !== undefined && { ownHash: s.ownHash }),
          ...(s.kind === "method" && { parent: symbolId(path, classOf(s.name)) }),
        });
      }
    }

    this.link(graph, files);
    return graph;
  }

  prune(sources: readonly FileSource[]): void {
    const keep = new Set<string>();
    for (const source of sources) for (const [path, { hash }] of source) keep.add(cacheKey(path, hash));
    for (const key of this.cache.keys()) if (!keep.has(key)) this.cache.delete(key);
    for (const path of this.lastGood.keys()) if (!sources.some((s) => s.has(path))) this.lastGood.delete(path);
  }

  private factsFor(analyzer: Analyzer, path: string, text: string, hash: string): FileFacts {
    const key = cacheKey(path, hash);
    let facts = this.cache.get(key);
    if (!facts) this.cache.set(key, (facts = parseOrGiveUp(analyzer, path, text)));
    return facts;
  }

  private link(graph: Graph, files: ReadonlyMap<string, LinkedFile>) {
    const addTo = (map: Map<string, Relation>, relation: Relation) => {
      const key = relationKey(relation);
      if (!map.has(key)) map.set(key, relation);
    };
    const idOf = (path: string, ...names: (string | undefined)[]) =>
      names.filter((n) => n !== undefined).map((n) => symbolId(path, n)).find((id) => graph.components.has(id)) ?? path;
    const receivers = new Map<string, { path: string; owner?: string }[]>();

    const listen = (key: string, place: { path: string; owner?: string }) =>
      receivers.set(key, [...(receivers.get(key) ?? []), place]);
    for (const { path, facts } of files.values()) {
      for (const c of facts.channels) {
        if (c.role !== "receive") continue;
        listen(`${c.kind} ${c.name}`, { path, ...(c.owner && { owner: c.owner }) });
      }
    }
    const routes = findRoutes(files);
    for (const { name, ...place } of routes.served) listen(`http ${name}`, place);

    const members = new Members(files, graph.components);
    const isDeclared = (path: string, name: string) => graph.components.has(symbolId(path, name));
    for (const file of files.values()) {
      const { path, facts, resolve } = file;
      for (const r of facts.references) {
        const target = resolve(r.specifier);
        if (target === undefined || target === path) continue;
        const found = [r.symbol, r.member].flatMap((name) => (name && findDeclaration(files, target, name, isDeclared)) || [])[0];
        const to = found ? idOf(found.path, found.name) : target;
        if (found?.path === path) continue;
        addTo(graph.relations, { from: path, to, kind: r.kind, line: r.line });
        const method = r.kind === "calls" ? r.method ?? r.member : undefined;
        const used = (found && method && method !== found.name && members.method(found, method)) || to;
        addTo(graph.uses, { from: idOf(path, r.owner), to: used, kind: r.kind, line: r.line });
      }
      for (const u of facts.localUses) {
        const method = u.method && members.method({ path, name: u.symbol }, u.method);
        if (!method && u.owner && classOf(u.owner) === u.symbol && u.kind === "calls") continue;
        const from = idOf(path, u.owner);
        const to = method || idOf(path, u.symbol);
        if (from !== to) addTo(graph.uses, { from, to, kind: u.kind, line: u.line });
      }
      for (const { owner, field, method, fromBase, line } of facts.memberCalls) {
        if (!owner) continue;
        const self = { path, name: classOf(owner) };
        const holder = field === undefined ? self : members.fieldType(self, field);
        if (!holder) continue;
        const to = members.method(holder, method, fromBase) ?? (field === undefined ? undefined : symbolId(holder.path, holder.name));
        const from = idOf(path, owner);
        if (to === undefined || to === from) continue;
        addTo(graph.uses, { from, to, kind: "calls", line });
        const target = graph.components.get(to)!;
        if (target.path !== path) addTo(graph.relations, { from: path, to: target.parent ?? to, kind: "calls", line });
      }
      for (const c of facts.channels) {
        if (c.role !== "send" || (c.client && routes.isRouter(file, c.client))) continue;
        for (const r of receivers.get(`${c.kind} ${c.name}`) ?? receivers.get(`${c.kind} ANY ${c.name.slice(c.name.indexOf(" ") + 1)}`) ?? []) {
          if (r.path !== path) addTo(graph.relations, { from: path, to: r.path, kind: c.kind, line: c.line });
          addTo(graph.uses, { from: idOf(path, c.owner), to: idOf(r.path, r.owner), kind: c.kind, line: c.line });
        }
      }
    }
    graph.patterns = detectPatterns([...files.values()], graph);
  }
}

function parseOrGiveUp(analyzer: Analyzer, path: string, text: string): FileFacts {
  try {
    return analyzer.parse(path, text);
  } catch {
    return {
      symbols: [], references: [], localUses: [], memberCalls: [], channels: [], topLevelHash: "", hasSyntaxErrors: true, failed: true,
      design: { types: [], functions: [], instances: [], exports: [], constructions: [] },
    };
  }
}

function classOf(symbol: string): string {
  return symbol.split(".")[0]!;
}

function cacheKey(path: string, hash: string): string {
  return `${path}\0${hash}`;
}
