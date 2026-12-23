import ts from "typescript";
import type { FlowBody, Statement } from "./flow";

type Body = ts.Block | ts.Expression;

export function typescriptFlow(path: string, text: string, name: string): FlowBody[] {
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const [symbol, member] = name.split(".") as [string, string | undefined];
  const found: FlowBody[] = [];
  const lineOf = (node: ts.Node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
  const textOf = (node: ts.Node) => tidy(node.getText(file));
  const take = (title: string, node: ts.Node, parameters: readonly ts.ParameterDeclaration[], body: Body | undefined) => {
    if (!body) return;
    found.push({ title: `${title}(${parameters.map((p) => p.name.getText(file)).join(", ")})`, line: lineOf(node), body: bodyOf(body) });
  };
  const takeMember = (body: ts.ClassLikeDeclaration) => {
    for (const m of body.members) {
      const own = ts.isConstructorDeclaration(m) ? "constructor" : m.name?.getText(file);
      if (own !== member) continue;
      const prefix = ts.isGetAccessor(m) ? "get " : ts.isSetAccessor(m) ? "set " : "";
      if (ts.isMethodDeclaration(m) || ts.isAccessor(m) || ts.isConstructorDeclaration(m)) take(prefix + own, m, m.parameters, m.body);
      else if (ts.isPropertyDeclaration(m) && m.initializer && isFunction(m.initializer)) take(own!, m, m.initializer.parameters, m.initializer.body);
    }
  };
  for (const s of file.statements) {
    if (ts.isClassDeclaration(s) && (s.name?.text ?? "default") === symbol) takeMember(s);
    else if (ts.isFunctionDeclaration(s) && !member && (s.name?.text ?? "default") === symbol) take(symbol, s, s.parameters, s.body);
    else if (ts.isVariableStatement(s)) {
      for (const d of s.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || d.name.text !== symbol || !d.initializer) continue;
        if (ts.isClassExpression(d.initializer)) takeMember(d.initializer);
        else if (!member && isFunction(d.initializer)) take(symbol, d, d.initializer.parameters, d.initializer.body);
      }
    }
  }
  return found;

  function bodyOf(body: Body): Statement[] {
    if (ts.isBlock(body)) return body.statements.flatMap((s) => convert(s));
    return [{ kind: "exit", exit: "return", text: `return ${textOf(body)}`, line: lineOf(body) }];
  }

  function convert(s: ts.Statement | undefined, label?: string): Statement[] {
    if (!s || ts.isEmptyStatement(s) || ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) return [];
    if (ts.isBlock(s)) return s.statements.flatMap((x) => convert(x));
    if (ts.isLabeledStatement(s)) return convert(s.statement, s.label.text);
    const line = lineOf(s);
    const named = label !== undefined ? { label } : {};
    if (ts.isIfStatement(s)) return [{ kind: "if", text: textOf(s.expression), line, then: convert(s.thenStatement), otherwise: convert(s.elseStatement) }];
    if (ts.isForOfStatement(s) || ts.isForInStatement(s)) {
      const item = ts.isVariableDeclarationList(s.initializer) ? s.initializer.declarations.map(textOf).join(", ") : textOf(s.initializer);
      const word = ts.isForInStatement(s) ? "in" : "of";
      return [{ kind: "loop", text: `for ${item} ${word} ${textOf(s.expression)}`, line, body: convert(s.statement), isEach: true, ...named }];
    }
    if (ts.isForStatement(s)) {
      const parts = [s.initializer, s.condition, s.incrementor].map((p) => (p ? textOf(p) : ""));
      const isEndless = !s.condition || isTrue(s.condition);
      return [{ kind: "loop", text: `for ${parts.join("; ")}`, line, body: convert(s.statement), isEach: true, isEndless, ...named }];
    }
    if (ts.isWhileStatement(s) || ts.isDoStatement(s)) {
      return [{ kind: "loop", text: `while ${textOf(s.expression)}`, line, body: convert(s.statement), isEndless: isTrue(s.expression), runsFirst: ts.isDoStatement(s), ...named }];
    }
    if (ts.isSwitchStatement(s)) {
      const cases = s.caseBlock.clauses.map((c) => ({
        label: ts.isCaseClause(c) ? textOf(c.expression) : "otherwise", isDefault: ts.isDefaultClause(c), body: c.statements.flatMap((x) => convert(x)),
      }));
      return [{ kind: "switch", text: textOf(s.expression), line, cases, fallsThrough: true, ...named }];
    }
    if (ts.isTryStatement(s)) {
      const handlers = s.catchClause ? [{ label: "on error", body: convert(s.catchClause.block) }] : [];
      return [{ kind: "try", text: "try", line, body: convert(s.tryBlock), handlers, otherwise: [], ...(s.finallyBlock && { last: convert(s.finallyBlock) }) }];
    }
    if (ts.isReturnStatement(s)) return [{ kind: "exit", exit: "return", text: textOf(s), line }];
    if (ts.isThrowStatement(s)) return [{ kind: "exit", exit: "throw", text: textOf(s), line }];
    if (ts.isBreakStatement(s) || ts.isContinueStatement(s)) {
      return [{ kind: "exit", exit: ts.isBreakStatement(s) ? "break" : "continue", text: textOf(s), line, ...(s.label && { label: s.label.text }) }];
    }
    if (ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) {
      return [{ kind: "step", text: `define ${ts.isClassDeclaration(s) ? "class " : ""}${s.name?.text ?? ""}${ts.isClassDeclaration(s) ? "" : "()"}`, line }];
    }
    return [{ kind: "step", text: textOf(s), line }];
  }
}

export function tidy(text: string): string {
  return text.replace(/\s+/g, " ").trim().replace(/;$/, "");
}

function isTrue(e: ts.Expression): boolean {
  return e.kind === ts.SyntaxKind.TrueKeyword;
}

function isFunction(e: ts.Expression): e is ts.ArrowFunction | ts.FunctionExpression {
  return ts.isArrowFunction(e) || ts.isFunctionExpression(e);
}
