import { Language, Parser, type Node } from "web-tree-sitter";
import { pythonFlow } from "../flow/pythonFlow";
import { hashText, type FileSource } from "../source";
import type { Analyzer, ChannelFact, ContactFact, FileFacts, LocalUseFact, MemberCallFact, ReferenceFact, Resolver, SymbolFact } from "./analyzer";
import { GENERIC_EVENTS, HTTP_CLIENTS, HTTP_METHODS, outsideAddress, RECEIVE_EVENT, routePath, SEND_EVENT, UNKNOWN } from "./channels";
import { pythonDesignFacts } from "./pythonDesign";
import { isComprehension, pythonScope } from "./pythonScopes";
import { pythonTypes } from "./pythonTypes";
import { Scopes } from "./scopes";
import { RouteCollector, stringText, viewMethods } from "./pythonRoutes";

export interface PythonParserFiles {
  runtime: Uint8Array;
  grammar: Uint8Array;
}

export interface PythonBinding {
  specifier: string;
  symbol?: string;
}

export interface PythonNames {
  bindings: Map<string, PythonBinding>;
  modules: Set<string>;
}

export async function createPythonAnalyzer({ runtime, grammar }: PythonParserFiles): Promise<Analyzer> {
  await Parser.init({ wasmBinary: runtime });
  const parser = new Parser();
  parser.setLanguage(await Language.load(grammar));
  const read = <T>(text: string, use: (root: Node) => T): T => {
    const tree = parser.parse(text);
    if (!tree) throw new Error("The Python parser returned nothing");
    try {
      return use(tree.rootNode);
    } finally {
      tree.delete();
    }
  };
  return {
    handles: (path) => path.endsWith(".py"),
    parse: (_path, text) => read(text, factsOf),
    createResolver,
    flow: (_path, text, symbol) => read(text, (root) => pythonFlow(root, symbol)),
  };
}

function factsOf(root: Node): FileFacts {
  const symbols: SymbolFact[] = [];
  const references: ReferenceFact[] = [];
  const localUses: LocalUseFact[] = [];
  const memberCalls: MemberCallFact[] = [];
  const channels: ChannelFact[] = [];
  const contacts: ContactFact[] = [];
  const names = collectImports(root, references);

  const top = root.namedChildren.map((node) => ({ node, definition: definitionOf(node) }));
  for (const { node, definition } of top) {
    if (!definition) continue;
    const isClass = definition.type === "class_definition";
    const name = definition.childForFieldName("name")!.text;
    const http = viewMethods(node);
    symbols.push({ name, kind: isClass ? "class" : "function", line: lineOf(definition), hash: hashText(node.text), ...(http && { http }) });
    if (isClass) addMethods(symbols, node, definition);
  }

  const types = pythonTypes(root, names);
  const symbolNames = new Set(symbols.map((s) => s.name));
  let owner: string | undefined;
  const scopes = new Scopes();
  const routes = new RouteCollector(root, names, scopes);
  const refer = (callee: Node, kind: LocalUseFact["kind"]) => {
    const first = dottedParts(callee)?.[0];
    if (first === undefined || !(symbolNames.has(first) || isImported(first, names)) || scopes.isLocal(first)) return;
    const place = { kind, line: lineOf(callee), ...(owner && { owner }) };
    const target = resolveName(callee, names);
    if (target) return void references.push({ ...target, ...place });
    const root = callee.type === "attribute" ? callee.childForFieldName("object") : callee;
    if (root?.type === "identifier" && symbolNames.has(root.text)) {
      const method = callee.type === "attribute" ? callee.childForFieldName("attribute")!.text : undefined;
      localUses.push({ symbol: root.text, ...(method && { method }), ...place });
    }
  };
  const visit = (node: Node, isOwnSelf = true): void => {
    const { type } = node;
    routes.visit(node, type, owner);
    if (type === "call") {
      const callee = node.childForFieldName("function")!;
      refer(callee, isConstructor(callee) ? "instantiates" : "calls");
      const call = isOwnSelf && owner ? memberCall(callee) : undefined;
      if (call) memberCalls.push({ ...call, line: lineOf(node), owner: owner! });
      else if (callee.type === "attribute") {
        const on = types.receiverType(callee.childForFieldName("object")!);
        if (on) memberCalls.push({ method: callee.childForFieldName("attribute")!.text, on, line: lineOf(node), ...(owner && { owner }) });
      }
      for (const c of channelsOf(node, routes)) channels.push({ ...c, line: lineOf(node), ...(owner && { owner }) });
      const contact = contactOf(node, (name) => scopes.isLocal(name) || symbolNames.has(name) || names.bindings.has(name));
      if (contact) contacts.push({ ...contact, line: lineOf(node), ...(owner && { owner }) });
    } else if (type === "decorator") {
      const target = node.namedChildren[0];
      if (target && target.type !== "call") refer(target, "calls");
    } else if (type === "class_definition") {
      for (const base of basesOf(node)) refer(base, "inherits");
    }
    const scope = pythonScope(node, type);
    const body = scope && !isComprehension(type) ? node.childForFieldName("body")?.id : undefined;
    for (const child of node.namedChildren) {
      const isInside = body === undefined || child.id === body;
      scopes.inside(isInside ? scope : undefined, () => visit(child, isOwnSelf && child.type !== "class_definition"));
    }
  };
  const visitClass = (outer: Node, definition: Node, name: string): void => {
    const body = definition.childForFieldName("body")!;
    for (const base of basesOf(definition)) refer(base, "inherits");
    for (const part of outer.namedChildren) if (part.type === "decorator") visit(part);
    for (const part of definition.namedChildren) if (part.id !== body.id) visit(part);
    for (const statement of body.namedChildren) {
      const method = definitionOf(statement);
      owner = method?.type === "function_definition" ? `${name}.${method.childForFieldName("name")!.text}` : name;
      visit(statement, statement.type !== "class_definition");
    }
  };
  for (const { node, definition } of top) {
    owner = definition?.childForFieldName("name")?.text;
    if (definition?.type === "class_definition") visitClass(node, definition, owner!);
    else visit(node);
  }
  const topLevelHash = hashText(top.filter((t) => !t.definition && t.node.type !== "comment").map((t) => t.node.text).join("\n"));
  return { symbols, references, localUses, memberCalls, channels, contacts, routing: routes.facts, topLevelHash, design: pythonDesignFacts(root, types, names), hasSyntaxErrors: root.hasError };
}

function addMethods(symbols: SymbolFact[], outer: Node, definition: Node): void {
  const parts = new Map<string, { line: number; texts: string[] }>();
  const body = definition.childForFieldName("body")!;
  const rest = [
    ...outer.namedChildren.filter((c) => c.type === "decorator"),
    ...definition.namedChildren.filter((c) => c.id !== body.id),
  ].map((n) => n.text);
  for (const statement of body.namedChildren) {
    const method = definitionOf(statement);
    if (method?.type !== "function_definition") {
      if (statement.type !== "comment") rest.push(statement.text);
      continue;
    }
    const name = method.childForFieldName("name")!.text;
    const part = parts.get(name) ?? { line: lineOf(method), texts: [] };
    part.texts.push(statement.text);
    parts.set(name, part);
  }
  const owner = symbols.at(-1)!;
  owner.ownHash = hashText(rest.join("\n"));
  for (const [name, { line, texts }] of parts) symbols.push({ name: `${owner.name}.${name}`, kind: "method", line, hash: hashText(texts.join("\n")) });
}

function memberCall(callee: Node): Pick<MemberCallFact, "method" | "field" | "fromBase"> | undefined {
  if (callee.type !== "attribute") return undefined;
  const method = callee.childForFieldName("attribute")!.text;
  const object = callee.childForFieldName("object")!;
  if (object.type === "call") return object.childForFieldName("function")!.text === "super" ? { method, fromBase: true } : undefined;
  const parts = dottedParts(object);
  if (!parts || (parts[0] !== "self" && parts[0] !== "cls") || parts.length > 2) return undefined;
  return { method, ...(parts[1] && { field: parts[1] }) };
}

function collectImports(root: Node, references: ReferenceFact[]): PythonNames {
  const names: PythonNames = { bindings: new Map(), modules: new Set() };
  const add = (specifier: string, node: Node) => references.push({ specifier, kind: "imports", line: lineOf(node) });

  for (const node of root.descendantsOfType(["import_statement", "import_from_statement"])) {
    if (node.type === "import_statement") {
      for (const item of node.namedChildren) {
        const alias = item.childForFieldName("alias");
        const module = alias ? item.childForFieldName("name")!.text : item.text;
        add(module, node);
        if (alias) names.bindings.set(alias.text, { specifier: module });
        else names.modules.add(module);
      }
      continue;
    }
    const module = node.childForFieldName("module_name")!;
    if (node.namedChildren.some((c) => c.type === "wildcard_import")) {
      add(`${module.text} import *`, node);
      continue;
    }
    for (const item of node.namedChildren) {
      if (item.id === module.id || !["dotted_name", "aliased_import"].includes(item.type)) continue;
      const alias = item.childForFieldName("alias");
      const symbol = alias ? item.childForFieldName("name")!.text : item.text;
      const specifier = `${module.text} import ${symbol}`;
      add(specifier, node);
      names.bindings.set(alias?.text ?? symbol, { specifier, symbol });
    }
  }
  return names;
}

export function isImported(name: string, { bindings, modules }: PythonNames): boolean {
  return bindings.has(name) || [...modules].some((m) => m === name || m.startsWith(`${name}.`));
}

export function resolveName(node: Node, { bindings, modules }: PythonNames): { specifier: string; symbol?: string; member?: string } | undefined {
  const parts = dottedParts(node);
  if (!parts) return undefined;
  const [first, second] = parts;
  const binding = bindings.get(first!);
  if (binding) {
    if (!binding.symbol) return { ...binding, ...(second && { symbol: second }) };
    return { specifier: binding.specifier, symbol: binding.symbol, ...(second && { member: second }) };
  }
  for (let end = parts.length; end > 0; end--) {
    const specifier = parts.slice(0, end).join(".");
    if (modules.has(specifier)) return { specifier, ...(parts[end] && { symbol: parts[end] }) };
  }
  return undefined;
}

export function dottedParts(node: Node): string[] | undefined {
  const { type } = node;
  if (type === "identifier") return [node.text];
  if (type !== "attribute") return undefined;
  const owner = dottedParts(node.childForFieldName("object")!);
  return owner && [...owner, node.childForFieldName("attribute")!.text];
}

export function isConstructor(callee: Node): boolean {
  const name = dottedParts(callee)?.at(-1);
  return name !== undefined && /^_*[A-Z]/.test(name) && !/^[A-Z0-9_]{2,}$/.test(name);
}

export function definitionOf(node: Node): Node | undefined {
  const { type } = node;
  if (type === "class_definition" || type === "function_definition") return node;
  return type === "decorated_definition" ? node.childForFieldName("definition") ?? undefined : undefined;
}

export function basesOf(classNode: Node): Node[] {
  return (classNode.childForFieldName("superclasses")?.namedChildren ?? [])
    .map((b) => (b.type === "subscript" ? b.childForFieldName("value")! : b))
    .filter((b) => b.type === "identifier" || b.type === "attribute");
}

export function lineOf(node: Node): number {
  return node.startPosition.row + 1;
}

function contactOf(call: Node, isDeclared: (name: string) => boolean): Omit<ContactFact, "line"> | undefined {
  const callee = call.childForFieldName("function")!;
  const given = call.childForFieldName("arguments")?.namedChildren ?? [];
  if (callee.type === "identifier" && callee.text === "open" && !isDeclared("open")) {
    const named = given.find((a) => a.type === "keyword_argument" && a.childForFieldName("name")!.text === "mode")?.childForFieldName("value");
    const second = given[1]?.type === "keyword_argument" ? undefined : given[1];
    const mode = named ?? second;
    const text = !mode ? "r" : mode.type === "string" ? stringText(mode, () => "+") ?? "+" : "+";
    const direction = text.includes("+") ? undefined : /[wax]/.test(text) ? "out" : "in";
    return { kind: "store", name: "Files", ...(direction && { direction }) };
  }
  if (callee.type !== "attribute" || given[0]?.type !== "string") return undefined;
  const method = callee.childForFieldName("attribute")!.text;
  const client = dottedParts(callee.childForFieldName("object")!)?.at(-1) ?? "";
  const address = outsideAddress(stringText(given[0], () => UNKNOWN) ?? "");
  if (!address || !HTTP_METHODS.has(method) || !HTTP_CLIENTS.test(client)) return undefined;
  return { kind: "service", name: address.host, data: `${method.toUpperCase()} ${address.path}`, direction: "out" };
}

function channelsOf(call: Node, routes: RouteCollector): Omit<ChannelFact, "line">[] {
  const callee = call.childForFieldName("function")!;
  const argument = call.childForFieldName("arguments")?.namedChildren[0];
  if (callee.type !== "attribute" || argument?.type !== "string") return [];
  const method = callee.childForFieldName("attribute")!.text;
  const text = stringText(argument, () => UNKNOWN);
  if (text === undefined) return [];

  if (SEND_EVENT.has(method) || RECEIVE_EVENT.has(method)) {
    if (GENERIC_EVENTS.has(text) || text.includes(UNKNOWN)) return [];
    return [{ kind: "event", role: SEND_EVENT.has(method) ? "send" : "receive", name: text }];
  }
  if (call.parent?.type === "decorator") return [];
  const object = callee.childForFieldName("object")!;
  const name = dottedParts(object)?.at(-1) ?? "";
  const client = routes.refTo(object);
  const route = HTTP_METHODS.has(method) && HTTP_CLIENTS.test(name) ? routePath(text) : undefined;
  return route ? [{ kind: "http", role: "send", name: `${method.toUpperCase()} ${route}`, ...(client && { client }) }] : [];
}

function createResolver(source: FileSource): Resolver {
  const parent = (dir: string) => dir.slice(0, Math.max(0, dir.lastIndexOf("/")));
  const join = (dir: string, rest: string) => [dir, rest].filter(Boolean).join("/");
  const find = (base: string) =>
    [`${base}.py`, join(base, "__init__.py")].find((path) => source.has(path));
  const locate = (root: string, module: string, name: string | undefined) => {
    const base = join(root, module);
    return (name && name !== "*" ? find(join(base, name)) : undefined) ?? find(base);
  };

  const rootsByDir = new Map<string, string[]>();
  const rootsFor = (dir: string): string[] => {
    const known = rootsByDir.get(dir);
    if (known) return known;
    let root = dir;
    while (root && source.has(join(root, "__init__.py"))) root = parent(root);
    const roots = [root];
    while (root) roots.push((root = parent(root)));
    roots.push("src");
    rootsByDir.set(dir, roots);
    return roots;
  };

  return (fromPath, specifier) => {
    const [module, name] = specifier.split(" import ") as [string, string | undefined];
    const dir = parent(fromPath);
    const relative = /^(\.+)(.*)$/.exec(module.replace(/\s/g, ""));
    if (relative) {
      let base = dir;
      for (let i = 1; i < relative[1]!.length; i++) base = parent(base);
      return locate(base, relative[2]!.replaceAll(".", "/"), name);
    }
    const path = module.replaceAll(".", "/");
    for (const root of rootsFor(dir)) {
      const found = locate(root, path, name);
      if (found) return found;
    }
    return undefined;
  };
}
