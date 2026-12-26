import type { Analyzer, ContactFact, FileFacts } from "./analyzers/analyzer";
import { append } from "./collections";
import { Members } from "./members";
import { baseName, externalId, relationKey, symbolId, type Graph, type Relation } from "./model";
import { outlineOf } from "./outline";
import { externalPackage, fileDirection } from "./packages";
import { findDeclaration, type LinkedFile } from "./exports";
import { detectPatterns } from "./patterns";
import { findRoutes } from "./routes";
import type { FileSource } from "./source";

const TURN_MS = 50;

export class GraphBuilder {
  private cache = new Map<string, FileFacts>();
  private lastGood = new Map<string, FileFacts>();

  constructor(private readonly analyzers: readonly Analyzer[]) {}

  async prepare(source: FileSource): Promise<void> {
    let turnEnds = performance.now() + TURN_MS;
    for (const [path, { text, hash }] of source) {
      const analyzer = this.analyzers.find((a) => a.handles(path));
      if (!analyzer) continue;
      this.factsFor(analyzer, path, text, hash);
      if (performance.now() < turnEnds) continue;
      await new Promise((resolve) => setTimeout(resolve));
      turnEnds = performance.now() + TURN_MS;
    }
  }

  build(source: FileSource, live = false): Graph {
    const graph: Graph = { components: new Map(), relations: new Map(), uses: new Map(), patterns: new Map(), holdings: new Map(), flows: new Map() };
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
        id: path, kind: "file", name: baseName(path), path, line: 1, hash,
        ownHash: facts.topLevelHash,
        ...(current.hasSyntaxErrors && { stale: true }),
        ...(current.failed && { failed: true }),
      });
      const outline = outlineOf(facts);
      for (const s of facts.symbols) {
        const id = symbolId(path, s.name);
        if (s.kind === "interface" && graph.components.has(id)) continue;
        graph.components.set(id, {
          id, kind: s.kind, name: s.name, path, line: s.line, hash: s.hash,
          ...(s.ownHash !== undefined && { ownHash: s.ownHash }),
          ...(s.kind === "method" && { parent: symbolId(path, classOf(s.name)) }),
          ...outline.get(s.name),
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
    const idOf = (path: string, name: string | undefined) => {
      const id = name === undefined ? path : symbolId(path, name);
      return graph.components.has(id) ? id : path;
    };
    const receivers = new Map<string, { path: string; owner?: string }[]>();
    const flow = (from: string, to: string, data: string | undefined, isOneWay = true) => {
      if (from !== to) graph.flows.set(`${from}\0${to}\0${data ?? ""}\0${isOneWay}`, { from, to, isOneWay, ...(data && { data }) });
    };
    const exchange = (from: string, to: string, signature = graph.components.get(to)?.signature) => {
      if (signature && signature.takes.length > 0) flow(from, to, signature.takes.join(", "));
      const given = signature?.gives ?? (signature?.hasResult ? "result" : undefined);
      if (given) flow(to, from, given);
    };
    const contact = (c: Pick<ContactFact, "kind" | "name" | "data" | "direction">, from: string) => {
      const outside = externalId(c.kind, c.name);
      if (c.direction === "in") flow(outside, from, c.data);
      else flow(from, outside, c.data, c.direction === "out");
    };

    for (const { path, facts } of files.values()) {
      for (const c of facts.channels) {
        if (c.role !== "receive") continue;
        append(receivers, `${c.kind} ${c.name}`, { path, ...(c.owner && { owner: c.owner }) });
      }
    }
    const routes = findRoutes(files);
    for (const { name, ...place } of routes.served) append(receivers, `http ${name}`, place);

    const reached = new Set<string>();
    const members = new Members(files, graph.components);
    const isDeclared = (path: string, name: string) => graph.components.has(symbolId(path, name));
    for (const file of files.values()) {
      const { path, facts, resolve } = file;
      const usedSpecifiers = new Set(facts.references.filter((r) => r.kind !== "imports").map((r) => r.specifier));
      for (const r of facts.references) {
        const target = resolve(r.specifier);
        const outside = target === undefined ? externalPackage(r.specifier) : undefined;
        if (outside && (r.kind !== "imports" || !usedSpecifiers.has(r.specifier))) {
          const direction = outside.name === "Files" ? fileDirection([r.symbol, r.member, r.method]) : undefined;
          contact({ ...outside, ...(direction && { direction }) }, idOf(path, r.owner));
        }
        if (target === undefined || target === path) continue;
        const found = [r.symbol, r.member].flatMap((name) => (name && findDeclaration(files, target, name, isDeclared)) || [])[0];
        const to = found ? idOf(found.path, found.name) : target;
        if (found?.path === path) continue;
        addTo(graph.relations, { from: path, to, kind: r.kind, line: r.line });
        const method = r.kind === "calls" ? r.method ?? r.member : undefined;
        const used = (found && method && method !== found.name && members.method(found, method)) || to;
        addTo(graph.uses, { from: idOf(path, r.owner), to: used, kind: r.kind, line: r.line });
        if (r.kind === "calls" || r.kind === "instantiates") exchange(idOf(path, r.owner), used);
      }
      for (const u of facts.localUses) {
        const method = u.method && members.method({ path, name: u.symbol }, u.method);
        if (!method && u.owner && classOf(u.owner) === u.symbol && u.kind === "calls") continue;
        const from = idOf(path, u.owner);
        const to = method || idOf(path, u.symbol);
        if (from !== to) addTo(graph.uses, { from, to, kind: u.kind, line: u.line });
        if (from !== to && u.kind !== "inherits") exchange(from, to);
      }
      for (const { owner, field, on, method, fromBase, line } of facts.memberCalls) {
        const self = { path, name: classOf(owner ?? "") };
        const holder = on ? members.resolve(path, on) : field === undefined ? self : members.fieldType(self, field);
        if (!holder) continue;
        const to = members.method(holder, method, fromBase) ?? (field === undefined && !on ? undefined : symbolId(holder.path, holder.name));
        const from = idOf(path, owner);
        if (to === undefined || to === from) continue;
        addTo(graph.uses, { from, to, kind: "calls", line });
        exchange(from, to, graph.components.get(to)!.parent ? undefined : members.signature(holder, method) ?? { takes: [] });
        const target = graph.components.get(to)!;
        if (target.path !== path) addTo(graph.relations, { from: path, to: target.parent ?? to, kind: "calls", line });
      }
      for (const c of facts.contacts) contact(c, idOf(path, c.owner));
      for (const t of facts.design.types) {
        const from = symbolId(path, t.name);
        for (const { field, to, isCreated } of members.held({ path, name: t.name })) {
          if (graph.components.has(from)) graph.holdings.set(`${from}\0${to}\0${field}`, { from, to, field, isCreated });
        }
      }
      for (const c of facts.channels) {
        if (c.role !== "send" || (c.client && routes.isRouter(file, c.client))) continue;
        const key = [`${c.kind} ${c.name}`, `${c.kind} ANY ${c.name.slice(c.name.indexOf(" ") + 1)}`].find((k) => receivers.has(k));
        if (key !== undefined) reached.add(key);
        for (const r of (key !== undefined && receivers.get(key)) || []) {
          flow(idOf(path, c.owner), idOf(r.path, r.owner), c.name);
          if (r.path !== path) addTo(graph.relations, { from: path, to: r.path, kind: c.kind, line: c.line });
          addTo(graph.uses, { from: idOf(path, c.owner), to: idOf(r.path, r.owner), kind: c.kind, line: c.line });
        }
      }
    }
    for (const { name, path, owner } of routes.served) {
      if (!reached.has(`http ${name}`)) flow(externalId("client", "HTTP client"), idOf(path, owner), name.replace(/^ANY /, ""));
    }
    graph.patterns = detectPatterns([...files.values()], graph);
  }
}

function parseOrGiveUp(analyzer: Analyzer, path: string, text: string): FileFacts {
  try {
    return analyzer.parse(path, text);
  } catch {
    return {
      symbols: [], references: [], localUses: [], memberCalls: [], channels: [], contacts: [], topLevelHash: "", hasSyntaxErrors: true, failed: true,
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
