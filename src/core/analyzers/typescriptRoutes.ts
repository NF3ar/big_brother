import ts from "typescript";
import type { NameRef, RoutingFacts } from "./analyzer";
import { HTTP_METHODS } from "./channels";
import { addGroup, isAppName } from "./routing";
import type { Scopes } from "./scopes";
import type { Binding } from "./typescript";

const APP_FACTORIES = new Set(["express", "fastify", "Fastify", "Hono"]);
const ROUTER_FACTORIES = new Set(["Router", "KoaRouter"]);

export class TypescriptRoutes {
  readonly facts: RoutingFacts = { groups: [], routes: [], mounts: [] };
  private readonly constants = new Map<string, string>();

  constructor(
    private readonly file: ts.SourceFile,
    private readonly bindings: ReadonlyMap<string, Binding>,
    private readonly scopes: Scopes,
    private readonly requiredModule: (call: ts.CallExpression) => string | undefined,
  ) {
    for (const s of file.statements) {
      if (!ts.isVariableStatement(s) || !(s.declarationList.flags & ts.NodeFlags.Const)) continue;
      for (const d of s.declarationList.declarations) {
        const value = d.initializer && this.text(d.initializer);
        if (ts.isIdentifier(d.name) && value !== undefined) this.constants.set(d.name.text, value);
      }
    }
  }

  visit(node: ts.Node, owner: string | undefined): void {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) this.visitVariable(node.name.text, node.initializer);
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) this.visitCall(node, node.expression, owner);
  }

  refTo(node: ts.Expression): NameRef | undefined {
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) return this.refTo(node.expression);
    if (ts.isIdentifier(node)) {
      const binding = this.scopes.isLocal(node.text) ? undefined : this.bindings.get(node.text);
      return binding ? { specifier: binding.specifier, names: [binding.symbol ?? "default"] } : { names: [this.scopes.uniqueName(node.text)] };
    }
    if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && !this.scopes.isLocal(node.expression.text)) {
      const binding = this.bindings.get(node.expression.text);
      return binding && { specifier: binding.specifier, names: [...(binding.symbol ? [binding.symbol] : []), node.name.text] };
    }
    if (!ts.isCallExpression(node)) return undefined;
    const specifier = this.requiredModule(node);
    if (specifier !== undefined) return { specifier, names: ["default"] };
    const isKoaMount = ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "routes";
    return isKoaMount && ts.isPropertyAccessExpression(node.expression) ? this.refTo(node.expression.expression) : undefined;
  }

  private visitVariable(name: string, value: ts.Expression): void {
    if (!ts.isCallExpression(value) && !ts.isNewExpression(value)) return;
    const callee = value.expression;
    const factory = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
    const isApp = APP_FACTORIES.has(factory);
    if (!isApp && !ROUTER_FACTORIES.has(factory)) return;
    const mayHavePrefix = ts.isNewExpression(value) && (value.arguments?.length ?? 0) > 0;
    addGroup(this.facts, this.scopes.uniqueName(name), mayHavePrefix ? undefined : "", isApp);
  }

  private visitCall(call: ts.CallExpression, callee: ts.PropertyAccessExpression, owner: string | undefined): void {
    const method = callee.name.text;
    const object = callee.expression;
    const holder = ts.isIdentifier(object) ? object.text : ts.isPropertyAccessExpression(object) ? object.name.text : "";
    const group = this.refTo(object);
    const [first, ...rest] = call.arguments;
    if (!first) return;
    const mount = (node: ts.Expression, prefix: string | undefined) => {
      const child = this.refTo(node);
      if (!child) return;
      this.facts.mounts.push({ child, isInApp: isAppName(holder), replacesPrefix: false, ...(group && { parent: group }), ...(prefix !== undefined && { prefix }) });
    };

    const path = this.text(first);
    if (method === "use") {
      if (path !== undefined) return rest.forEach((r) => mount(r, path));
      mount(first, "");
      const isMiddleware = ts.isCallExpression(first) || ts.isArrowFunction(first) || ts.isFunctionExpression(first);
      return rest.forEach((r) => mount(r, isMiddleware ? "" : undefined));
    }
    if (method === "route" && rest[0]) return mount(rest[0], path);
    if (!HTTP_METHODS.has(method) || !path?.startsWith("/")) return;
    const line = this.file.getLineAndCharacterOfPosition(call.getStart(this.file)).line + 1;
    this.facts.routes.push({ path, methods: [method.toUpperCase()], isInApp: isAppName(holder), line, ...(group && { group }), ...(owner && { owner }) });
  }

  private text(node: ts.Expression): string | undefined {
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isIdentifier(node)) return this.scopes.isLocal(node.text) ? undefined : this.constants.get(node.text);
    if (ts.isTemplateExpression(node)) {
      let text = node.head.text;
      for (const span of node.templateSpans) {
        const value = this.text(span.expression);
        if (value === undefined) return undefined;
        text += value + span.literal.text;
      }
      return text;
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = this.text(node.left);
      const right = this.text(node.right);
      return left === undefined || right === undefined ? undefined : left + right;
    }
    return undefined;
  }
}
