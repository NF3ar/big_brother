import ts from "typescript";
import { typescriptFlow } from "../flow/typescriptFlow";
import { hashText, type FileSource } from "../source";
import { GENERIC_EVENTS, HTTP_CLIENTS, HTTP_METHODS, outsideAddress, RECEIVE_EVENT, routePath, SEND_EVENT, UNKNOWN } from "./channels";
import { Scopes } from "./scopes";
import { designFacts } from "./typescriptDesign";
import { TypescriptRoutes } from "./typescriptRoutes";
import { typeReader } from "./typescriptTypes";
import { typescriptScope } from "./typescriptScopes";
import type { Analyzer, ChannelFact, ContactFact, FileFacts, LocalUseFact, MemberCallFact, ReferenceFact, Resolver, SymbolFact } from "./analyzer";

export interface Binding {
  specifier: string;
  symbol?: string;
}

export const typescriptAnalyzer: Analyzer = {
  handles: (path) => /\.(?:[cm]?[jt]s|[jt]sx)$/.test(path),
  parse,
  createResolver,
  flow: typescriptFlow,
};

function parse(path: string, text: string): FileFacts {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const bindings = new Map<string, Binding>();
  const symbols: SymbolFact[] = [];
  const references: ReferenceFact[] = [];
  const localUses: LocalUseFact[] = [];
  const memberCalls: MemberCallFact[] = [];
  const methods = new Map<ts.Node, string>();
  let owner: string | undefined;
  const channels: ChannelFact[] = [];
  const contacts: ContactFact[] = [];
  const scopes = new Scopes();
  const requires = new Set<ts.Node>();

  const lineOf = (node: ts.Node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
  const addSymbol = (name: string, kind: SymbolFact["kind"], node: ts.Node) =>
    symbols.push({ name, kind, line: lineOf(node), hash: hashText(node.getText(file)) });
  const addImport = (specifier: string, node: ts.Node) =>
    references.push({ specifier, kind: "imports", line: lineOf(node) });

  const addClass = (name: string, node: ts.Node, body: ts.ClassLikeDeclaration) => {
    const parts = new Map<string, { line: number; texts: string[] }>();
    const rest = [text.slice(node.getStart(file), body.members.pos)];
    for (const member of body.members) {
      const method = methodName(member);
      if (method === undefined) {
        rest.push(member.getText(file));
        continue;
      }
      methods.set(member, `${name}.${method}`);
      const part = parts.get(method) ?? { line: lineOf(member), texts: [] };
      part.texts.push(member.getText(file));
      parts.set(method, part);
    }
    addSymbol(name, "class", node);
    symbols.at(-1)!.ownHash = hashText(rest.join("\n"));
    for (const [method, { line, texts }] of parts) symbols.push({ name: `${name}.${method}`, kind: "method", line, hash: hashText(texts.join("\n")) });
  };

  const collectImports = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const specifier = node.moduleSpecifier.text;
      addImport(specifier, node);
      const clause = node.importClause;
      if (clause?.name) bindings.set(clause.name.text, { specifier, symbol: "default" });
      const named = clause?.namedBindings;
      if (named && ts.isNamespaceImport(named)) bindings.set(named.name.text, { specifier });
      if (named && ts.isNamedImports(named)) {
        for (const e of named.elements) {
          bindings.set(e.name.text, { specifier, symbol: (e.propertyName ?? e.name).text });
        }
      }
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      addImport(node.moduleSpecifier.text, node);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteralLike(node.moduleReference.expression)
    ) {
      const specifier = node.moduleReference.expression.text;
      addImport(specifier, node);
      bindings.set(node.name.text, { specifier });
    } else if (ts.isCallExpression(node)) {
      const specifier = dynamicSpecifier(node);
      if (specifier !== undefined) {
        addImport(specifier, node);
        requires.add(bindRequire(node, specifier, bindings) ?? node);
      }
    }
    ts.forEachChild(node, collectImports);
  };
  collectImports(file);

  for (const statement of file.statements) {
    if (ts.isClassDeclaration(statement)) addClass(statement.name?.text ?? "default", statement, statement);
    else if (ts.isInterfaceDeclaration(statement)) addSymbol(statement.name.text, "interface", statement);
    else if (ts.isFunctionDeclaration(statement) && statement.body) {
      addSymbol(statement.name?.text ?? "default", "function", statement);
    } else if (ts.isVariableStatement(statement)) {
      for (const d of statement.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer) continue;
        if (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer)) {
          addSymbol(d.name.text, "function", d);
        } else if (ts.isClassExpression(d.initializer)) addClass(d.name.text, d, d.initializer);
      }
    }
  }

  const isSymbol = (s: ts.Statement) => ts.isClassDeclaration(s) || ts.isInterfaceDeclaration(s) || ts.isFunctionDeclaration(s) ||
    (ts.isVariableStatement(s) && s.declarationList.declarations.every((d) => symbols.some((x) => ts.isIdentifier(d.name) && x.name === d.name.text)));
  const topLevelHash = hashText(file.statements.filter((s) => !isSymbol(s)).map((s) => s.getText(file)).join("\n"));
  const types = typeReader(file, bindings);
  const symbolNames = new Set(symbols.map((s) => s.name));
  const routes = new TypescriptRoutes(file, bindings, scopes, dynamicSpecifier);
  const scopeOf = (node: ts.Node) => typescriptScope(node, requires);
  const refer = (expression: ts.Expression, kind: LocalUseFact["kind"], node: ts.Node) => {
    const first = ts.isPropertyAccessExpression(expression) ? expression.expression : expression;
    if (!ts.isIdentifier(first) || !(bindings.has(first.text) || symbolNames.has(first.text)) || scopes.isLocal(first.text)) return;
    const target = resolveBinding(expression, bindings);
    if (target) return void references.push({ ...target, kind, line: lineOf(node), ...(owner && { owner }) });
    const root = ts.isPropertyAccessExpression(expression) ? expression.expression : expression;
    if (ts.isIdentifier(root) && symbolNames.has(root.text)) {
      const method = root === expression ? undefined : (expression as ts.PropertyAccessExpression).name.text;
      localUses.push({ symbol: root.text, ...(method && { method }), kind, line: lineOf(node), ...(owner && { owner }) });
    }
  };

  const collectUses = (node: ts.Node, isOwnThis = true): void => {
    scopes.inside(scopeOf(node), () => collectInside(node, isOwnThis));
  };
  const collectInside = (node: ts.Node, isOwnThis: boolean): void => {
    routes.visit(node, owner);
    const method = methods.get(node);
    if (method !== undefined) {
      const outer = owner;
      owner = method;
      ts.forEachChild(node, (child) => {
        if (ts.isFunctionExpression(child)) scopes.inside(scopeOf(child), () => ts.forEachChild(child, (c) => collectUses(c)));
        else collectUses(child);
      });
      owner = outer;
      return;
    }
    if (ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node) || ts.isClassLike(node) || ts.isObjectLiteralExpression(node)) {
      if (ts.isObjectLiteralExpression(node)) {
        for (const p of node.properties) {
          const keepsThis = isOwnThis && !(ts.isMethodDeclaration(p) || ts.isAccessor(p));
          scopes.inside(scopeOf(p), () => ts.forEachChild(p, (c) => collectUses(c, keepsThis)));
        }
        return;
      }
      isOwnThis = false;
    }
    if (ts.isHeritageClause(node)) {
      for (const type of node.types) refer(type.expression, "inherits", type);
    } else if (ts.isNewExpression(node)) {
      refer(node.expression, "instantiates", node);
    } else if (ts.isCallExpression(node)) {
      refer(node.expression, "calls", node);
      const call = isOwnThis && owner ? memberCall(node.expression) : undefined;
      if (call) memberCalls.push({ ...call, line: lineOf(node), owner: owner! });
      else if (ts.isPropertyAccessExpression(node.expression)) {
        const on = types.receiverType(node.expression.expression);
        if (on) memberCalls.push({ method: node.expression.name.text, on, line: lineOf(node), ...(owner && { owner }) });
      }
      const channel = channelOf(node, routes);
      if (channel) channels.push({ ...channel, line: lineOf(node), ...(owner && { owner }) });
      const contact = contactOf(node, (name) => scopes.isLocal(name) || bindings.has(name));
      if (contact) contacts.push({ ...contact, line: lineOf(node), ...(owner && { owner }) });
    } else if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      refer(node.tagName as ts.Expression, "calls", node);
    } else if (ts.isDecorator(node) && !ts.isCallExpression(node.expression)) {
      refer(node.expression, "calls", node);
    }
    ts.forEachChild(node, (c) => collectUses(c, isOwnThis));
  };
  const collectFrom = (node: ts.Node, name: string | undefined) => {
    owner = name !== undefined && symbolNames.has(name) ? name : undefined;
    routes.visit(node, owner);
    scopes.inside(scopeOf(node), () => ts.forEachChild(node, (child) => collectUses(child)));
  };
  for (const statement of file.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const d of statement.declarationList.declarations) collectFrom(d, ts.isIdentifier(d.name) ? d.name.text : undefined);
    } else if (ts.isClassDeclaration(statement) || ts.isFunctionDeclaration(statement) || ts.isInterfaceDeclaration(statement)) {
      collectFrom(statement, statement.name?.text ?? "default");
    } else collectFrom(statement, undefined);
  }

  const errors = (file as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics;
  return { symbols, references, localUses, memberCalls, channels, contacts, routing: routes.facts, topLevelHash, design: designFacts(file, bindings), hasSyntaxErrors: (errors?.length ?? 0) > 0 };
}

function dynamicSpecifier(call: ts.CallExpression): string | undefined {
  const isImport = call.expression.kind === ts.SyntaxKind.ImportKeyword;
  const isRequire = ts.isIdentifier(call.expression) && call.expression.text === "require";
  const argument = call.arguments[0];
  return (isImport || isRequire) && argument && ts.isStringLiteralLike(argument) ? argument.text : undefined;
}

function bindRequire(call: ts.CallExpression, specifier: string, bindings: Map<string, Binding>): ts.Node | undefined {
  const holder = ts.isAwaitExpression(call.parent) ? call.parent.parent : call.parent;
  if (!ts.isVariableDeclaration(holder)) return undefined;
  if (ts.isIdentifier(holder.name)) bindings.set(holder.name.text, { specifier });
  else if (ts.isObjectBindingPattern(holder.name)) {
    for (const e of holder.name.elements) {
      if (!ts.isIdentifier(e.name)) continue;
      const symbol = e.propertyName && ts.isIdentifier(e.propertyName) ? e.propertyName.text : e.name.text;
      bindings.set(e.name.text, { specifier, symbol });
    }
  }
  return holder;
}

function methodName(member: ts.ClassElement): string | undefined {
  if (ts.isConstructorDeclaration(member)) return "constructor";
  const isCode = ts.isMethodDeclaration(member) || ts.isAccessor(member) ||
    (ts.isPropertyDeclaration(member) && member.initializer && (ts.isArrowFunction(member.initializer) || ts.isFunctionExpression(member.initializer)));
  return isCode && member.name && (ts.isIdentifier(member.name) || ts.isPrivateIdentifier(member.name)) ? member.name.text : undefined;
}

function memberCall(callee: ts.Expression): Pick<MemberCallFact, "method" | "field" | "fromBase"> | undefined {
  if (!ts.isPropertyAccessExpression(callee)) return undefined;
  const method = callee.name.text;
  const object = callee.expression;
  if (object.kind === ts.SyntaxKind.ThisKeyword) return { method };
  if (object.kind === ts.SyntaxKind.SuperKeyword) return { method, fromBase: true };
  return ts.isPropertyAccessExpression(object) && object.expression.kind === ts.SyntaxKind.ThisKeyword
    ? { method, field: object.name.text } : undefined;
}

function resolveBinding(expression: ts.Expression, bindings: Map<string, Binding>): Binding & { method?: string } | undefined {
  if (ts.isIdentifier(expression)) return bindings.get(expression.text);
  if (ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression)) {
    const owner = bindings.get(expression.expression.text);
    return owner && (owner.symbol ? { ...owner, method: expression.name.text } : { ...owner, symbol: expression.name.text });
  }
  return undefined;
}

function channelOf(call: ts.CallExpression, routes: TypescriptRoutes): Omit<ChannelFact, "line"> | undefined {
  const argument = call.arguments[0];
  if (!argument) return undefined;
  const callee = call.expression;

  if (ts.isIdentifier(callee) && callee.text === "fetch") {
    const route = literalRoute(argument);
    return route ? { kind: "http", role: "send", name: `${fetchMethod(call)} ${route}` } : undefined;
  }
  if (!ts.isPropertyAccessExpression(callee)) return undefined;
  const method = callee.name.text;

  if (SEND_EVENT.has(method) || RECEIVE_EVENT.has(method)) {
    const custom = ts.isNewExpression(argument) ? argument.arguments?.[0] : argument;
    if (!custom || !ts.isStringLiteralLike(custom) || GENERIC_EVENTS.has(custom.text)) return undefined;
    return { kind: "event", role: SEND_EVENT.has(method) ? "send" : "receive", name: custom.text };
  }
  if (HTTP_METHODS.has(method)) {
    const object = callee.expression;
    const owner = ts.isIdentifier(object) ? object.text : ts.isPropertyAccessExpression(object) ? object.name.text : "";
    const route = HTTP_CLIENTS.test(owner) ? literalRoute(argument) : undefined;
    const client = routes.refTo(object);
    if (route) return { kind: "http", role: "send", name: `${method.toUpperCase()} ${route}`, ...(client && { client }) };
  }
  return undefined;
}

function contactOf(call: ts.CallExpression, isDeclared: (name: string) => boolean): Omit<ContactFact, "line"> | undefined {
  const callee = call.expression;
  const address = call.arguments[0] && outsideAddress(literalText(call.arguments[0]) ?? "");
  if (ts.isIdentifier(callee)) {
    if (callee.text !== "fetch" || isDeclared("fetch") || !address) return undefined;
    return { kind: "service", name: address.host, data: `${fetchMethod(call).replace("*", "").trim()} ${address.path}`.trim(), direction: "out" };
  }
  if (!ts.isPropertyAccessExpression(callee) || !ts.isIdentifier(callee.expression)) return undefined;
  const object = callee.expression.text;
  const method = callee.name.text;
  if (/^(?:local|session)Storage$/.test(object) && !isDeclared(object)) {
    const direction = method === "getItem" ? "in" : method === "setItem" ? "out" : undefined;
    const key = call.arguments[0] && ts.isStringLiteralLike(call.arguments[0]) ? call.arguments[0].text : undefined;
    return direction && { kind: "store", name: "Browser storage", direction, ...(key && { data: key }) };
  }
  if (!address || !HTTP_METHODS.has(method) || !HTTP_CLIENTS.test(object)) return undefined;
  return { kind: "service", name: address.host, data: `${method.toUpperCase()} ${address.path}`, direction: "out" };
}

function literalRoute(node: ts.Expression): string | undefined {
  const text = literalText(node);
  return text === undefined ? undefined : routePath(text);
}

function literalText(node: ts.Expression): string | undefined {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (!ts.isTemplateExpression(node)) return undefined;
  return node.head.text + node.templateSpans.map((s) => UNKNOWN + s.literal.text).join("");
}

function fetchMethod(call: ts.CallExpression): string {
  const options = call.arguments[1];
  if (!options) return "GET";
  if (!ts.isObjectLiteralExpression(options)) return "*";
  for (const p of options.properties) {
    if (ts.isSpreadAssignment(p) || (p.name && ts.isComputedPropertyName(p.name))) return "*";
    if (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === "method") {
      return ts.isPropertyAssignment(p) && ts.isStringLiteralLike(p.initializer)
        ? p.initializer.text.toUpperCase()
        : "*";
    }
  }
  return "GET";
}

function createResolver(source: FileSource): Resolver {
  const directories = new Set<string>(["/"]);
  for (const path of source.keys()) {
    for (let i = path.indexOf("/"); i !== -1; i = path.indexOf("/", i + 1)) directories.add("/" + path.slice(0, i));
  }
  const host: ts.ParseConfigHost & ts.ModuleResolutionHost = {
    useCaseSensitiveFileNames: true,
    fileExists: (p) => source.has(p.slice(1)),
    readFile: (p) => source.get(p.slice(1))?.text,
    directoryExists: (p) => directories.has(p.length > 1 ? p.replace(/\/$/, "") : p),
    readDirectory: () => [],
  };

  interface Config {
    options: ts.CompilerOptions;
    covers(path: string): boolean;
    references: Config[];
  }
  const readConfig = (path: string, dir: string, isReference: boolean): Config => {
    const json = ts.readConfigFile(path, host.readFile).config ?? {};
    const { options, fileNames, wildcardDirectories = {}, projectReferences = [] } = ts.parseJsonConfigFileContent(json, host, dir, undefined, path);
    const folders = Object.entries(wildcardDirectories);
    return {
      options: withDefaults(options),
      covers: (file) => fileNames.includes(file) || folders.some(([folder, flags]) => {
        const prefix = folder.endsWith("/") ? folder : folder + "/";
        return file.startsWith(prefix) && (flags === ts.WatchDirectoryFlags.Recursive || !file.slice(prefix.length).includes("/"));
      }),
      references: isReference ? [] : projectReferences.map((r) => ts.resolveProjectReferencePath(r)).filter(host.fileExists)
        .map((p) => readConfig(p, p.slice(0, p.lastIndexOf("/")) || "/", true)),
    };
  };
  const withDefaults = (options: ts.CompilerOptions): ts.CompilerOptions =>
    ({ ...options, allowJs: true, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler });

  const configByDir = new Map<string, Config>();
  const configFor = (dir: string): Config => {
    const known = configByDir.get(dir);
    if (known) return known;
    const prefix = dir === "/" ? "/" : dir + "/";
    const path = ["tsconfig.json", "jsconfig.json"].map((n) => prefix + n).find(host.fileExists);
    const config = path ? readConfig(path, dir, false)
      : dir === "/" ? { options: withDefaults({}), covers: () => true, references: [] }
      : configFor(dir.slice(0, dir.lastIndexOf("/")) || "/");
    configByDir.set(dir, config);
    return config;
  };
  const optionsFor = (file: string): ts.CompilerOptions => {
    const config = configFor(file.slice(0, file.lastIndexOf("/")) || "/");
    if (config.covers(file)) return config.options;
    return (config.references.find((r) => r.covers(file)) ?? config).options;
  };

  return (fromPath, specifier) => {
    const from = "/" + fromPath;
    const options = optionsFor(from);
    const found = ts.resolveModuleName(specifier, from, options, host).resolvedModule?.resolvedFileName.slice(1);
    return found !== undefined && source.has(found) ? found : undefined;
  };
}
