import type { Node } from "web-tree-sitter";
import type { NameRef, RoutingFacts } from "./analyzer";
import { HTTP_METHODS } from "./channels";
import { definitionOf, dottedParts, isImported, lineOf, resolveName, type PythonNames } from "./python";
import { assignedNames } from "./pythonScopes";
import { addGroup, isAppName } from "./routing";
import type { Scopes } from "./scopes";

const APPS = new Set(["FastAPI", "Flask"]);
const ROUTERS = new Set(["APIRouter", "Blueprint"]);
const VIEWSET_ROUTERS = new Set(["DefaultRouter", "SimpleRouter"]);
const PLAIN_VIEWS = new Set(["View", "APIView"]);

export class RouteCollector {
  readonly facts: RoutingFacts = { groups: [], routes: [], mounts: [] };
  private readonly viewsetRouters = new Set<string>();
  private readonly constants = new Map<string, string>();
  private readonly usesDjangoUrls: boolean;

  constructor(root: Node, private readonly names: PythonNames, private readonly scopes: Scopes) {
    const { counts } = assignedNames(root);
    const changedInside = new Set(root.descendantsOfType("global_statement").flatMap((g) => g.namedChildren.map((n) => n.text)));
    this.usesDjangoUrls = [...names.bindings.values()].some((b) => /^django\.(?:urls|conf\.urls)/.test(b.specifier));
    for (const statement of root.namedChildren) {
      const assignment = statement.type === "expression_statement" ? statement.namedChildren[0] : undefined;
      if (assignment?.type !== "assignment") continue;
      const left = assignment.childForFieldName("left")!;
      const value = this.text(assignment.childForFieldName("right"));
      if (left.type !== "identifier") continue;
      if (value === undefined) continue;
      if (counts.get(left.text) === 1 && !changedInside.has(left.text)) this.constants.set(left.text, value);
      if (left.text === "ROOT_URLCONF") {
        this.facts.mounts.push({ child: { specifier: value, names: ["urlpatterns"] }, isInApp: true, prefix: "", replacesPrefix: false });
      }
    }
  }

  visit(node: Node, owner: string | undefined): void {
    if (node.type === "call") this.visitCall(node, owner);
    if (node.type !== "assignment" && node.type !== "augmented_assignment") return;
    const left = node.childForFieldName("left")!;
    const right = node.childForFieldName("right");
    if (left.type !== "identifier" || !right) return;
    const callee = right.type === "call" ? right.childForFieldName("function")! : undefined;
    const target = callee && this.resolve(callee) && dottedParts(callee)?.at(-1);
    const isRouter = target !== undefined && (APPS.has(target) || ROUTERS.has(target));
    const isViewsetRouter = target !== undefined && VIEWSET_ROUTERS.has(target);
    const isUrlList = left.text === "urlpatterns" || (this.usesDjangoUrls && right.type === "list");
    if (!isRouter && !isViewsetRouter && !isUrlList) return;
    const name = this.scopes.uniqueName(left.text);
    if (isRouter) {
      const option = keyword(right, "prefix") ?? keyword(right, "url_prefix");
      this.addGroup(name, option ? this.text(option) : "", APPS.has(target));
    } else if (isViewsetRouter) {
      this.viewsetRouters.add(name);
      this.addGroup(name, "");
    } else {
      this.addGroup(name, "");
      this.addPatterns(right, name);
    }
  }

  private visitCall(call: Node, owner: string | undefined): void {
    const callee = call.childForFieldName("function")!;
    if (callee.type !== "attribute") return;
    const object = callee.childForFieldName("object")!;
    const method = callee.childForFieldName("attribute")!.text;
    const args = positional(call);
    const holder = dottedParts(object)?.at(-1) ?? "";
    const group = this.refTo(object);

    const mount = (child: NameRef | undefined, option: Node | undefined, replacesPrefix: boolean) => {
      if (!child) return;
      const prefix = option ? this.text(option) : "";
      this.facts.mounts.push({
        child, isInApp: isAppName(holder), replacesPrefix: replacesPrefix && option !== undefined,
        ...(group && { parent: group }), ...(prefix !== undefined && { prefix }),
      });
    };
    if (method === "include_router") return mount(this.refTo(args[0]), keyword(call, "prefix"), false);
    if (method === "register_blueprint") return mount(this.refTo(args[0]), keyword(call, "url_prefix"), true);
    if (method === "mount" && args.length > 1) return mount(this.refTo(args[1]), args[0], false);

    if (method === "register" && object.type === "identifier" && this.viewsetRouters.has(this.scopes.uniqueName(object.text)) && group) {
      const path = this.text(args[0]);
      const handler = this.refTo(args[1]);
      if (path === undefined || !handler) return;
      for (const suffix of ["/", "/{id}/"]) {
        this.facts.routes.push({ group, isInApp: false, path: `${path && "/"}${path}${suffix}`, handler, line: lineOf(call) });
      }
      return;
    }

    const isRoute = method === "route" || method === "api_route";
    if (!isRoute && !HTTP_METHODS.has(method)) return;
    const isApplied = call.parent?.type === "decorator" || (call.parent?.type === "call" && call.parent.childForFieldName("function")?.id === call.id);
    if (!isApplied) return;
    const path = this.text(args[0]);
    if (path === undefined || !(path.startsWith("/") || path === "")) return;
    const option = keyword(call, "methods");
    const methods = !isRoute ? [method.toUpperCase()] : option ? this.methodNames(option) : ["GET"];
    this.facts.routes.push({ path, methods, isInApp: isAppName(holder), line: lineOf(call), ...(group && { group }), ...(owner && { owner }) });
  }

  private addPatterns(node: Node, group: string): void {
    const parent = { names: [group] };
    if (node.type === "list" || node.type === "tuple" || node.type === "binary_operator" || node.type === "list_splat" || node.type === "parenthesized_expression") {
      for (const child of node.namedChildren) this.addPatterns(child, group);
    } else if (node.type === "identifier" || node.type === "attribute") {
      const child = this.patternsRef(node);
      if (child && !(child.specifier === undefined && child.names[0] === group)) this.facts.mounts.push({ parent, child, prefix: "", isInApp: false, replacesPrefix: false });
    } else if (node.type === "call") {
      const kind = this.djangoFunction(node);
      if (kind === "i18n_patterns") return this.addTranslated(node, group);
      if (kind !== "path" && kind !== "re_path" && kind !== "url") return;
      const [route, view] = positional(node);
      const path = kind === "path" ? this.text(route) : regexRoute(route);
      if (!view) return;
      if (view.type === "call" && this.djangoFunction(view) === "include") return this.addInclude(view, path, group);
      if (path === undefined) return;
      const handler = this.viewRef(view);
      this.facts.routes.push({ group: parent, isInApp: false, path, line: lineOf(node), ...(handler && { handler }) });
    }
  }

  private addTranslated(call: Node, group: string): void {
    const name = `i18n:${call.startIndex}`;
    this.addGroup(name, "");
    for (const pattern of positional(call)) this.addPatterns(pattern, name);
    const prefixes = keyword(call, "prefix_default_language")?.text === "False" ? ["", "{language}/"] : ["{language}/"];
    for (const prefix of prefixes) {
      this.facts.mounts.push({ parent: { names: [group] }, child: { names: [name] }, isInApp: false, replacesPrefix: false, prefix });
    }
  }

  private addInclude(call: Node, prefix: string | undefined, group: string): void {
    let target = positional(call)[0];
    if (target?.type === "tuple") target = target.namedChildren[0];
    if (!target) return;
    let child: NameRef | undefined;
    if (target.type === "list") {
      const name = `include:${target.startIndex}`;
      this.addGroup(name, "");
      this.addPatterns(target, name);
      child = { names: [name] };
    } else {
      const module = this.text(target);
      child = module !== undefined ? { specifier: module, names: ["urlpatterns"] } : this.patternsRef(target);
    }
    if (child) this.facts.mounts.push({ parent: { names: [group] }, child, isInApp: false, replacesPrefix: false, ...(prefix !== undefined && { prefix }) });
  }

  private patternsRef(node: Node): NameRef | undefined {
    const isRouter = node.type === "attribute" && node.childForFieldName("attribute")!.text === "urls";
    const ref = (isRouter ? this.refTo(node.childForFieldName("object")!) : undefined) ?? this.refTo(node);
    return ref?.specifier === undefined ? ref : { ...ref, names: [...ref.names, "urlpatterns"] };
  }

  private viewRef(node: Node): NameRef | undefined {
    if (node.type !== "call") return this.refTo(node);
    const callee = node.childForFieldName("function")!;
    if (callee.type === "attribute" && callee.childForFieldName("attribute")!.text === "as_view") return this.refTo(callee.childForFieldName("object"));
    const inner = positional(node)[0];
    return inner && this.viewRef(inner);
  }

  private djangoFunction(call: Node): string | undefined {
    const target = this.resolve(call.childForFieldName("function")!);
    return target && /^django\.(?:urls|conf\.urls)/.test(target.specifier) ? target.member ?? target.symbol : undefined;
  }

  private addGroup(name: string, prefix: string | undefined, isApp = false): void {
    addGroup(this.facts, name, prefix, isApp);
  }

  private resolve(node: Node): ReturnType<typeof resolveName> {
    const root = dottedParts(node)?.[0];
    return root === undefined || !isImported(root, this.names) || this.scopes.isLocal(root) ? undefined : resolveName(node, this.names);
  }

  refTo(node: Node | null | undefined): NameRef | undefined {
    if (!node) return undefined;
    const target = this.resolve(node);
    if (target) return { specifier: target.specifier, names: [target.symbol, target.member].filter((n) => n !== undefined) };
    return node.type === "identifier" ? { names: [this.scopes.uniqueName(node.text)] } : undefined;
  }

  private methodNames(node: Node): string[] {
    return node.namedChildren.flatMap((m) => this.text(m)?.toUpperCase() ?? []);
  }

  private text(node: Node | null | undefined): string | undefined {
    if (node?.type === "identifier") return this.scopes.isLocal(node.text) ? undefined : this.constants.get(node.text);
    if (node?.type === "binary_operator" && node.childForFieldName("operator")?.text === "+") {
      const left = this.text(node.childForFieldName("left"));
      const right = this.text(node.childForFieldName("right"));
      return left === undefined || right === undefined ? undefined : left + right;
    }
    if (node?.type !== "string") return undefined;
    return stringText(node, (value) => this.text(value));
  }
}

export function stringText(node: Node, interpolated: (value: Node) => string | undefined): string | undefined {
  let text = "";
  for (const part of node.namedChildren) {
    if (part.type === "string_start" || part.type === "string_end") continue;
    const value = part.type === "string_content" && part.namedChildren.length === 0 ? part.text
      : part.type === "interpolation" && part.namedChildren.length === 1 ? interpolated(part.namedChildren[0]!) : undefined;
    if (value === undefined) return undefined;
    text += value;
  }
  return text;
}

export function viewMethods(outer: Node): { methods: string[]; isComplete: boolean } | undefined {
  const definition = definitionOf(outer)!;
  if (definition.type === "class_definition") {
    const methods = definition.childForFieldName("body")!.namedChildren
      .flatMap((s) => definitionOf(s)?.childForFieldName("name")!.text ?? []).filter((m) => HTTP_METHODS.has(m));
    const bases = (definition.childForFieldName("superclasses")?.namedChildren ?? []).map((b) => dottedParts(b)?.at(-1) ?? "");
    return methods.length > 0
      ? { methods: [...new Set(methods)].map((m) => m.toUpperCase()), isComplete: bases.every((b) => PLAIN_VIEWS.has(b)) } : undefined;
  }
  for (const decorator of outer.namedChildren.filter((c) => c.type === "decorator")) {
    const target = decorator.namedChildren[0]!;
    const name = dottedParts(target.type === "call" ? target.childForFieldName("function")! : target)?.at(-1);
    if (name === "require_GET" || name === "require_safe") return { methods: ["GET"], isComplete: true };
    if (name === "require_POST") return { methods: ["POST"], isComplete: true };
    if (target.type !== "call" || (name !== "api_view" && name !== "require_http_methods")) continue;
    const methods = (positional(target)[0]?.namedChildren ?? []).flatMap((m) => (m.type === "string" ? stringText(m, () => undefined)?.toUpperCase() ?? [] : []));
    if (methods.length > 0) return { methods, isComplete: true };
  }
  return undefined;
}

function positional(call: Node): Node[] {
  return (call.childForFieldName("arguments")?.namedChildren ?? []).filter((a) => a.type !== "keyword_argument" && a.type !== "comment");
}

function keyword(call: Node, name: string): Node | undefined {
  return call.childForFieldName("arguments")?.namedChildren
    .find((a) => a.type === "keyword_argument" && a.childForFieldName("name")!.text === name)?.childForFieldName("value") ?? undefined;
}

function regexRoute(node: Node | undefined): string | undefined {
  const pattern = node?.type === "string" ? /^[rR]?(["'])(.*)\1$/s.exec(node.text)?.[2] : undefined;
  const route = pattern?.replace(/^\^/, "").replace(/\$$/, "").replace(/\((?!\?[^P])(?:\?P<\w+>)?[^()]*\)/g, "{id}");
  return route !== undefined && !/[\\^$*+?()[\]|]/.test(route) ? route : undefined;
}
