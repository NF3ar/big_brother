import ts from "typescript";
import { lazyScope, type Scope } from "./scopes";

export function typescriptScope(node: ts.Node, imports: ReadonlySet<ts.Node>): Scope | undefined {
  return mayDeclareNames(node) ? lazyScope(node.pos, () => new Set(declaredNames(node, imports))) : undefined;
}

function mayDeclareNames(node: ts.Node): boolean {
  return ts.isFunctionLike(node) || ts.isBlock(node) || ts.isModuleBlock(node) || ts.isCaseBlock(node) || ts.isCatchClause(node) ||
    ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node);
}

function declaredNames(node: ts.Node, imports: ReadonlySet<ts.Node>): string[] {
  const ofList = (list: ts.VariableDeclarationList) => list.declarations.filter((d) => !imports.has(d)).flatMap((d) => boundNames(d.name));
  const ofStatements = (statements: readonly ts.Statement[]) => statements.flatMap((s) => {
    if (ts.isVariableStatement(s)) return ofList(s.declarationList);
    return (ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name ? [s.name.text] : [];
  });
  if (ts.isFunctionLike(node)) {
    const own = ts.isFunctionExpression(node) && node.name ? [node.name.text] : [];
    return [...own, ...node.parameters.flatMap((p) => boundNames(p.name))];
  }
  if (ts.isBlock(node) || ts.isModuleBlock(node)) return ofStatements(node.statements);
  if (ts.isCaseBlock(node)) return node.clauses.flatMap((c) => ofStatements(c.statements));
  if (ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)) {
    return node.initializer && ts.isVariableDeclarationList(node.initializer) ? ofList(node.initializer) : [];
  }
  return ts.isCatchClause(node) && node.variableDeclaration ? boundNames(node.variableDeclaration.name) : [];
}

function boundNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text];
  return name.elements.flatMap((e) => (ts.isOmittedExpression(e) ? [] : boundNames(e.name)));
}
