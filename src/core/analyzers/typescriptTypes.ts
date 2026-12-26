import ts from "typescript";
import type { TypeRef } from "./analyzer";
import type { Binding } from "./typescript";

export type TypeReader = ReturnType<typeof typeReader>;

export function typeReader(file: ts.SourceFile, bindings: ReadonlyMap<string, Binding>) {
  const localTypes = new Set<string>();
  for (const s of file.statements) {
    if (ts.isClassDeclaration(s) || ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) localTypes.add(s.name?.text ?? "default");
  }

  const refOf = (name: ts.Node | undefined): TypeRef | undefined => {
    if (!name) return undefined;
    if (ts.isIdentifier(name)) {
      const binding = bindings.get(name.text);
      if (binding) return { name: binding.symbol ?? "default", specifier: binding.specifier };
      return localTypes.has(name.text) ? { name: name.text } : undefined;
    }
    const [owner, member] = ts.isQualifiedName(name)
      ? [name.left, name.right]
      : ts.isPropertyAccessExpression(name) ? [name.expression, name.name] : [];
    if (!owner || !member || !ts.isIdentifier(owner)) return undefined;
    const binding = bindings.get(owner.text);
    return binding && !binding.symbol ? { name: member.text, specifier: binding.specifier } : undefined;
  };
  const constructed = (e: ts.Expression | undefined): TypeRef | undefined => {
    while (e && ts.isParenthesizedExpression(e)) e = e.expression;
    return e && ts.isNewExpression(e) ? refOf(e.expression) : undefined;
  };
  const heldType = (node: ts.TypeNode | undefined): TypeRef | undefined => {
    if (!node) return undefined;
    if (ts.isParenthesizedTypeNode(node)) return heldType(node.type);
    if (ts.isUnionTypeNode(node)) {
      const real = node.types.filter((t) => t.kind !== ts.SyntaxKind.UndefinedKeyword &&
        !(ts.isLiteralTypeNode(t) && t.literal.kind === ts.SyntaxKind.NullKeyword));
      return real.length === 1 ? heldType(real[0]) : undefined;
    }
    return ts.isTypeReferenceNode(node) ? refOf(node.typeName) : undefined;
  };

  const known = new Map<ts.Node, Map<string, TypeRef | undefined>>();
  const namesIn = (scope: ts.Node): Map<string, TypeRef | undefined> => {
    const cached = known.get(scope);
    if (cached) return cached;
    const names = new Map<string, TypeRef | undefined>();
    known.set(scope, names);
    const take = (name: ts.BindingName, type?: TypeRef): void => {
      if (ts.isIdentifier(name)) names.set(name.text, names.has(name.text) ? undefined : type);
      else for (const e of name.elements) if (ts.isBindingElement(e)) take(e.name);
    };
    const declare = (list: ts.VariableDeclarationList, isItem = false): void => {
      const isFixed = (list.flags & ts.NodeFlags.Const) !== 0;
      for (const d of list.declarations) take(d.name, isItem ? undefined : d.type ? heldType(d.type) : isFixed ? constructed(d.initializer) : undefined);
    };
    if (ts.isFunctionLike(scope)) for (const p of scope.parameters) take(p.name, heldType(p.type));
    if ((ts.isForStatement(scope) || ts.isForOfStatement(scope) || ts.isForInStatement(scope)) && scope.initializer && ts.isVariableDeclarationList(scope.initializer)) {
      declare(scope.initializer, !ts.isForStatement(scope));
    }
    if (ts.isCatchClause(scope) && scope.variableDeclaration) take(scope.variableDeclaration.name);
    if (ts.isBlock(scope) || ts.isSourceFile(scope) || ts.isCaseClause(scope) || ts.isDefaultClause(scope)) {
      for (const s of scope.statements) {
        if (ts.isVariableStatement(s)) declare(s.declarationList);
        else if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name) names.set(s.name.text, undefined);
      }
    }
    return names;
  };
  const typeOfName = (name: ts.Identifier): TypeRef | undefined => {
    for (let n: ts.Node | undefined = name.parent; n; n = n.parent) {
      const names = namesIn(n);
      if (names.has(name.text)) return names.get(name.text);
    }
    return undefined;
  };
  const receiverType = (e: ts.Expression): TypeRef | undefined => (ts.isIdentifier(e) ? typeOfName(e) : constructed(e));

  return { localTypes, refOf, constructed, heldType, receiverType };
}
