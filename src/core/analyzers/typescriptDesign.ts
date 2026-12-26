import ts from "typescript";
import { hashText } from "../source";
import type { ConstructorParameterFact, DesignFacts, ExportFact, FieldFact, MethodFact, TypeFact, TypeRef } from "./analyzer";
import type { Signature, Visibility } from "../model";
import type { Binding } from "./typescript";
import type { TypeReader } from "./typescriptTypes";

type Callable = ts.MethodDeclaration | ts.FunctionDeclaration | ts.ArrowFunction | ts.FunctionExpression;

export function designFacts(file: ts.SourceFile, bindings: ReadonlyMap<string, Binding>, types: TypeReader): DesignFacts {
  const facts: DesignFacts = { types: [], functions: [], instances: [], exports: [], constructions: [] };
  const { localTypes, refOf, constructed, heldType } = types;

  const lineOf = (node: ts.Node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
  const hashOf = (node: ts.Node) => hashText(node.getText(file));

  const mentionedTypes = (node: ts.TypeNode | undefined): TypeRef[] => {
    const found: TypeRef[] = [];
    const visit = (n: ts.Node): void => {
      const ref = ts.isTypeReferenceNode(n) ? refOf(n.typeName) : undefined;
      if (ref) found.push(ref);
      ts.forEachChild(n, visit);
    };
    if (node) visit(node);
    return found;
  };

  const typeTextOf = (node: ts.TypeNode | undefined) => node?.getText(file).replace(/\s+/g, " ");
  const heldTypes = (node: ts.TypeNode | undefined): TypeRef[] => {
    if (!node || ts.isFunctionTypeNode(node)) return [];
    const own = ts.isTypeReferenceNode(node) ? refOf(node.typeName) : undefined;
    const inner: TypeRef[] = [];
    ts.forEachChild(node, (c) => void (ts.isTypeNode(c) && inner.push(...heldTypes(c))));
    return [...(own ? [own] : []), ...inner];
  };
  const details = (node: ts.TypeNode | undefined, member: ts.Node): Pick<FieldFact, "typeText" | "visibility" | "mentions"> => {
    const typeText = typeTextOf(node);
    const mentions = heldTypes(node);
    return { visibility: visibilityOf(member), ...(typeText && { typeText }), ...(mentions.length > 0 && { mentions }) };
  };
  const signatureOf = (callable: ts.SignatureDeclaration & { body?: ts.Node }): Signature => {
    const declared = typeTextOf(callable.type)?.replace(/^Promise<(.*)>$/, "$1");
    const gives = declared && !/^(?:void|undefined|never)$|^asserts /.test(declared) ? declared : undefined;
    return {
      takes: callable.parameters.filter((p) => p.name.getText(file) !== "this").map((p) => p.name.getText(file).replace(/\s+/g, " ")),
      ...(gives && { gives }), ...(!callable.type && callable.body && returnsValue(callable.body) && { hasResult: true }),
    };
  };

  const returnedInstances = (callable: Callable): TypeRef[] => {
    const locals = new Map<string, TypeRef>();
    const found: TypeRef[] = [];
    const take = (e: ts.Expression): void => {
      if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isAwaitExpression(e)) take(e.expression);
      else if (ts.isConditionalExpression(e)) { take(e.whenTrue); take(e.whenFalse); }
      else if (ts.isBinaryExpression(e)) { take(e.left); take(e.right); }
      else {
        const ref = constructed(e) ?? (ts.isIdentifier(e) ? locals.get(e.text) : undefined);
        if (ref) found.push(ref);
      }
    };
    const visit = (n: ts.Node): void => {
      if (ts.isFunctionLike(n) || ts.isClassLike(n)) return;
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) {
        const ref = constructed(n.initializer);
        if (ref) locals.set(n.name.text, ref);
      }
      if (ts.isReturnStatement(n) && n.expression) take(n.expression);
      ts.forEachChild(n, visit);
    };
    const { body } = callable;
    if (body && ts.isBlock(body)) ts.forEachChild(body, visit);
    else if (body) take(body);
    return found;
  };

  const methodFact = (name: string, line: number, member: ts.ClassElement, callable: Callable): MethodFact => ({
    name, line,
    isStatic: has(member, ts.SyntaxKind.StaticKeyword),
    isPublic: isPublic(member),
    visibility: visibilityOf(member),
    ...(has(member, ts.SyntaxKind.AbstractKeyword) && { isAbstract: true }),
    signature: signatureOf(callable),
    creates: returnedInstances(callable),
    parameterTypes: callable.parameters.flatMap((p) => mentionedTypes(p.type)),
    resultTypes: mentionedTypes(callable.type),
    ...fieldUse(callable),
  });

  const classFact = (node: ts.ClassLikeDeclaration, name: string, isExported: boolean): TypeFact => {
    const fields = new Map<string, FieldFact>();
    const methods: MethodFact[] = [];
    let parameters: ConstructorParameterFact[] = [];
    let controlsCreation = false;

    for (const member of node.members) {
      if (ts.isConstructorDeclaration(member)) {
        controlsCreation = !isPublic(member);
        parameters = member.parameters.filter((p) => ts.isIdentifier(p.name)).map((p) => {
          const type = heldType(p.type);
          const isStored = ts.isParameterPropertyDeclaration(p, member);
          const fact = { name: p.name.getText(file), line: lineOf(p), isStored, ...(type && { type }) };
          if (isStored) fields.set(fact.name, { name: fact.name, line: fact.line, isStatic: false, ...(type && { type }), ...details(p.type, p) });
          return fact;
        });
      } else if (ts.isMethodDeclaration(member) && (member.body || has(member, ts.SyntaxKind.AbstractKeyword))) {
        methods.push(methodFact(member.name.getText(file), lineOf(member), member, member));
      } else if (ts.isPropertyDeclaration(member)) {
        const name = member.name.getText(file);
        const value = member.initializer;
        if (value && (ts.isArrowFunction(value) || ts.isFunctionExpression(value))) {
          methods.push(methodFact(name, lineOf(member), member, value));
          continue;
        }
        const type = heldType(member.type) ?? constructed(value);
        fields.set(name, {
          name, line: lineOf(member), isStatic: has(member, ts.SyntaxKind.StaticKeyword), ...(type && { type }),
          ...details(member.type, member), ...(constructed(value) && { isCreated: true }),
        });
      }
    }

    const visit = (n: ts.Node): void => {
      if (ts.isBinaryExpression(n) && ASSIGNMENTS.has(n.operatorToken.kind) && ts.isPropertyAccessExpression(n.left)) {
        const owner = n.left.expression;
        const onClass = ts.isIdentifier(owner) && owner.text === name;
        if (owner.kind === ts.SyntaxKind.ThisKeyword || onClass) {
          const fieldName = n.left.name.text;
          const parameter = ts.isIdentifier(n.right) && insideConstructor(n)
            ? parameters.find((p) => p.name === (n.right as ts.Identifier).text) : undefined;
          if (parameter) parameter.isStored = true;
          const made = constructed(n.right);
          const type = parameter?.type ?? made;
          const field = fields.get(fieldName) ?? { name: fieldName, line: lineOf(n), isStatic: onClass };
          fields.set(fieldName, { ...field, ...(type && !field.type && { type }), ...(made && { isCreated: true }) });
        }
      }
      ts.forEachChild(n, visit);
    };
    node.members.forEach(visit);

    return {
      name, kind: "class", line: lineOf(node), hash: hashOf(node), isExported, controlsCreation, parameters, methods,
      isAbstract: has(node, ts.SyntaxKind.AbstractKeyword),
      bases: (node.heritageClauses ?? []).flatMap((c) => c.types).flatMap((t) => refOf(t.expression) ?? []),
      decorators: (ts.canHaveDecorators(node) ? ts.getDecorators(node) ?? [] : []).map((d) => {
        const e = ts.isCallExpression(d.expression) ? d.expression.expression : d.expression;
        return e.getText(file);
      }),
      fields: [...fields.values()],
    };
  };

  const interfaceFact = (node: ts.InterfaceDeclaration | ts.TypeAliasDeclaration, members: readonly ts.TypeElement[]): TypeFact => ({
    name: node.name.text, kind: "interface", line: lineOf(node), hash: hashOf(node),
    isAbstract: true, isExported: isExported(node), controlsCreation: false, decorators: [], parameters: [],
    fields: members.filter(ts.isPropertySignature).filter((m) => !(m.type && ts.isFunctionTypeNode(m.type)))
      .map((m) => ({ name: m.name.getText(file), line: lineOf(m), isStatic: false, ...details(m.type, m) })),
    bases: ts.isInterfaceDeclaration(node)
      ? (node.heritageClauses ?? []).flatMap((c) => c.types).flatMap((t) => refOf(t.expression) ?? []) : [],
    methods: members
      .filter((m) => ts.isMethodSignature(m) || (ts.isPropertySignature(m) && m.type !== undefined && ts.isFunctionTypeNode(m.type)))
      .map((m) => ({
        name: m.name!.getText(file), line: lineOf(m), isStatic: false, isPublic: true, isAbstract: true,
        signature: signatureOf(ts.isMethodSignature(m) ? m : (m as ts.PropertySignature).type as ts.FunctionTypeNode),
        creates: [], parameterTypes: [], resultTypes: [], delegatesTo: [], addsTo: [], notifies: [],
      })),
  });

  for (const s of file.statements) {
    const exported = isExported(s);
    const isDefault = has(s, ts.SyntaxKind.DefaultKeyword);
    if (ts.isClassDeclaration(s)) {
      const name = s.name?.text ?? "default";
      facts.types.push(classFact(s, name, exported));
      if (isDefault) facts.exports.push({ exported: "default", name });
    } else if (ts.isInterfaceDeclaration(s)) facts.types.push(interfaceFact(s, s.members));
    else if (ts.isTypeAliasDeclaration(s) && ts.isTypeLiteralNode(s.type)) facts.types.push(interfaceFact(s, s.type.members));
    else if (ts.isFunctionDeclaration(s) && s.body) {
      facts.functions.push({ name: s.name?.text ?? "default", line: lineOf(s), hash: hashOf(s), signature: signatureOf(s), creates: returnedInstances(s) });
      if (isDefault) facts.exports.push({ exported: "default", name: s.name?.text ?? "default" });
    } else if (ts.isVariableStatement(s)) {
      for (const d of s.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer) continue;
        const value = d.initializer;
        const name = d.name.text;
        if (ts.isArrowFunction(value) || ts.isFunctionExpression(value)) {
          facts.functions.push({ name, line: lineOf(d), hash: hashOf(d), signature: signatureOf(value), creates: returnedInstances(value) });
        } else if (ts.isClassExpression(value)) {
          localTypes.add(name);
          facts.types.push(classFact(value, name, exported));
        }
        const type = constructed(value);
        if (type) facts.instances.push({ name, line: lineOf(d), type });
      }
    } else if (ts.isExportAssignment(s)) {
      if (ts.isIdentifier(s.expression)) facts.exports.push(localExport("default", s.expression.text, bindings));
      const type = constructed(s.expression);
      if (type) {
        facts.instances.push({ name: "default", line: lineOf(s), type });
        facts.exports.push({ exported: "default", name: "default" });
      }
    } else if (ts.isExpressionStatement(s) && ts.isBinaryExpression(s.expression) && s.expression.left.getText(file) === "module.exports" && ts.isIdentifier(s.expression.right)) {
      facts.exports.push(localExport("default", s.expression.right.text, bindings));
    } else if (ts.isExportDeclaration(s)) {
      const specifier = s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier) ? s.moduleSpecifier.text : undefined;
      if (!s.exportClause) {
        if (specifier !== undefined) facts.exports.push({ exported: "*", name: "*", specifier });
      } else if (ts.isNamedExports(s.exportClause)) {
        for (const e of s.exportClause.elements) {
          const name = (e.propertyName ?? e.name).text;
          facts.exports.push(specifier === undefined
            ? localExport(e.name.text, name, bindings) : { exported: e.name.text, name, specifier });
        }
      }
    }
  }

  const exportedLocally = new Set(facts.exports.filter((e) => e.specifier === undefined).map((e) => e.name));
  for (const t of facts.types) t.isExported ||= exportedLocally.has(t.name);
  const exportedNames = new Set(file.statements.filter((s) => ts.isVariableStatement(s) && isExported(s))
    .flatMap((s) => (s as ts.VariableStatement).declarationList.declarations.map((d) => d.name.getText(file))));
  facts.instances = facts.instances.filter((i) => exportedNames.has(i.name) || exportedLocally.has(i.name));

  const visitNew = (n: ts.Node): void => {
    const type = ts.isNewExpression(n) ? constructed(n) : undefined;
    if (type) facts.constructions.push({ type, line: lineOf(n) });
    ts.forEachChild(n, visitNew);
  };
  visitNew(file);
  return facts;
}

const ASSIGNMENTS = new Set([
  ts.SyntaxKind.EqualsToken, ts.SyntaxKind.QuestionQuestionEqualsToken, ts.SyntaxKind.BarBarEqualsToken,
]);
const ADDERS = new Set(["push", "add", "set", "unshift"]);

function localExport(exported: string, name: string, bindings: ReadonlyMap<string, Binding>): ExportFact {
  const binding = bindings.get(name);
  return binding ? { exported, name: binding.symbol ?? "*", specifier: binding.specifier } : { exported, name };
}

function fieldUse(callable: Callable): Pick<MethodFact, "delegatesTo" | "addsTo" | "notifies"> {
  const parameters = new Set(callable.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : "")));
  const aliases = new Map<string, string>();
  const delegatesTo = new Set<string>();
  const addsTo = new Set<string>();
  const notifies = new Map<string, boolean>();

  const fieldOf = (e: ts.Expression): string | undefined => {
    if (ts.isPropertyAccessExpression(e)) {
      return e.expression.kind === ts.SyntaxKind.ThisKeyword ? e.name.text : fieldOf(e.expression);
    }
    if (ts.isIdentifier(e)) return aliases.get(e.text);
    if (ts.isBinaryExpression(e)) return fieldOf(e.left);
    if (ts.isArrayLiteralExpression(e)) {
      const first = e.elements[0];
      return first && ts.isSpreadElement(first) ? fieldOf(first.expression) : undefined;
    }
    if (ts.isElementAccessExpression(e) || ts.isCallExpression(e) || ts.isParenthesizedExpression(e) || ts.isNonNullExpression(e)) {
      return fieldOf(e.expression);
    }
    return undefined;
  };
  const noteItemCalls = (body: ts.Node, item: string, field: string): void => {
    const visit = (n: ts.Node): void => {
      if (ts.isCallExpression(n)) {
        const direct = ts.isIdentifier(n.expression) && n.expression.text === item;
        const viaMethod = ts.isPropertyAccessExpression(n.expression) &&
          ts.isIdentifier(n.expression.expression) && n.expression.expression.text === item;
        if (direct || viaMethod) notifies.set(field, direct || notifies.get(field) === true);
      }
      ts.forEachChild(n, visit);
    };
    visit(body);
  };

  const visit = (n: ts.Node): void => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
      const field = fieldOf(n.initializer);
      if (field) aliases.set(n.name.text, field);
    }
    if (ts.isForOfStatement(n) && ts.isVariableDeclarationList(n.initializer)) {
      const item = n.initializer.declarations[0]?.name;
      const field = fieldOf(n.expression);
      if (field && item && ts.isIdentifier(item)) noteItemCalls(n.statement, item.text, field);
    }
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const { expression: owner, name } = n.expression;
      if (ts.isPropertyAccessExpression(owner) && owner.expression.kind === ts.SyntaxKind.ThisKeyword) delegatesTo.add(owner.name.text);
      const field = fieldOf(owner);
      if (field && ADDERS.has(name.text) && n.arguments.some((a) => ts.isIdentifier(a) && parameters.has(a.text))) addsTo.add(field);
      const callback = n.arguments[0];
      if (field && name.text === "forEach" && callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) {
        const item = callback.parameters[0]?.name;
        if (item && ts.isIdentifier(item)) noteItemCalls(callback.body, item.text, field);
      }
    }
    ts.forEachChild(n, visit);
  };
  if (callable.body) visit(callable.body);
  return {
    delegatesTo: [...delegatesTo], addsTo: [...addsTo],
    notifies: [...notifies].map(([field, direct]) => ({ field, direct })),
  };
}

function returnsValue(body: ts.Node): boolean {
  if (!ts.isBlock(body)) return !ts.isCallExpression(body);
  const visit = (n: ts.Node): boolean =>
    (ts.isReturnStatement(n) && n.expression !== undefined) || (!ts.isFunctionLike(n) && !ts.isClassLike(n) && ts.forEachChild(n, visit) === true);
  return visit(body);
}

function visibilityOf(node: ts.Node): Visibility {
  const name = (node as ts.NamedDeclaration).name;
  if (has(node, ts.SyntaxKind.PrivateKeyword) || (name && ts.isPrivateIdentifier(name))) return "private";
  return has(node, ts.SyntaxKind.ProtectedKeyword) ? "protected" : "public";
}

function has(node: ts.Node, kind: ts.SyntaxKind): boolean {
  return ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind);
}

function isExported(node: ts.Node): boolean {
  return has(node, ts.SyntaxKind.ExportKeyword);
}

function isPublic(member: ts.ClassElement): boolean {
  return !has(member, ts.SyntaxKind.PrivateKeyword) && !has(member, ts.SyntaxKind.ProtectedKeyword) &&
    !(member.name && ts.isPrivateIdentifier(member.name));
}

function insideConstructor(node: ts.Node): boolean {
  for (let n: ts.Node | undefined = node; n; n = n.parent) {
    if (ts.isConstructorDeclaration(n)) return true;
    if (ts.isClassElement(n)) return false;
  }
  return false;
}
