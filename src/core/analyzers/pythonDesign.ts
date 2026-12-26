import type { Node } from "web-tree-sitter";
import type { Signature, Visibility } from "../model";
import { hashText } from "../source";
import type { ConstructorParameterFact, DesignFacts, FieldFact, MethodFact, TypeFact, TypeRef } from "./analyzer";
import { basesOf, definitionOf, dottedParts, lineOf, type PythonNames } from "./python";
import { parametersOf, walk, type PythonTypes } from "./pythonTypes";

const ADDERS = new Set(["append", "add", "insert"]);

export function pythonDesignFacts(root: Node, types: PythonTypes, names: PythonNames): DesignFacts {
  const facts: DesignFacts = { types: [], functions: [], instances: [], exports: [], constructions: [] };
  const top = root.namedChildren.map((node) => ({ node, definition: definitionOf(node) }));
  const { refOf, constructed, held, textRef } = types;

  const mentioned = (node: Node | null | undefined): TypeRef[] => {
    if (!node) return [];
    const { type } = node;
    if (type === "string") return textRef(node);
    const own = type === "identifier" || type === "attribute" ? refOf(node) : undefined;
    return own ? [own] : type === "attribute" ? [] : node.namedChildren.flatMap(mentioned);
  };
  const typeTextOf = (node: Node | null | undefined) => node?.text.replace(/\s+/g, " ").replace(/^(["'])(.*)\1$/, "$2");
  const signatureOf = (definition: Node, isBound: boolean): Signature => {
    const declared = typeTextOf(definition.childForFieldName("return_type"));
    const takes = parametersOf(definition).map((p) => p.name).slice(isBound ? 1 : 0);
    if (declared) return { takes, ...(!/^(?:None|NoReturn|Never)$/.test(declared) && { gives: declared }) };
    let hasResult = false as boolean;
    walk(definition.childForFieldName("body")!, (n, type) => {
      if (type === "return_statement" && n.namedChildren[0] && n.namedChildren[0].type !== "none") hasResult = true;
    });
    return { takes, ...(hasResult && { hasResult }) };
  };

  const returnedInstances = (body: Node, own?: string): TypeRef[] => {
    const locals = new Map<string, TypeRef>();
    const found: TypeRef[] = [];
    const made = (node: Node | null | undefined): TypeRef | undefined =>
      own && node?.type === "call" && node.childForFieldName("function")!.text === "cls" ? { name: own } : constructed(node);
    const take = (node: Node): void => {
      const ref = made(node) ?? (node.type === "identifier" ? locals.get(node.text) : undefined);
      if (ref) found.push(ref);
      else if (node.type === "conditional_expression") [node.namedChildren[0]!, node.namedChildren[2]!].forEach(take);
      else if (["boolean_operator", "parenthesized_expression", "await"].includes(node.type)) node.namedChildren.forEach(take);
    };
    walk(body, (n, type) => {
      if (type === "assignment") {
        const ref = made(n.childForFieldName("right"));
        const left = n.childForFieldName("left")!;
        if (ref && left.type === "identifier") locals.set(left.text, ref);
      }
      if (type === "return_statement" && n.namedChildren[0]) take(n.namedChildren[0]);
    });
    return found;
  };

  const classFact = (outer: Node, node: Node): TypeFact => {
    const name = node.childForFieldName("name")!.text;
    const body = node.childForFieldName("body")!;
    const decorators = decoratorNames(outer);
    const isDataclass = decorators.includes("dataclass");
    const baseNames = basesOf(node).map((b) => dottedParts(b)?.at(-1));
    const fields = new Map<string, FieldFact>();
    const methods: MethodFact[] = [];
    let parameters: ConstructorParameterFact[] = [];
    let controlsCreation = false;
    let hasAbstractMethod = false;

    const setField = (field: string, line: number, isStatic: boolean, type: TypeRef | undefined, declared?: Node | null, isCreated = false) => {
      const known = fields.get(field) ?? { name: field, line, isStatic, visibility: visibilityOf(field) };
      const typeText = typeTextOf(declared);
      const mentions = mentioned(declared);
      fields.set(field, {
        ...known, ...(type && !known.type && { type }), ...(isCreated && { isCreated }),
        ...(typeText && !known.typeText && { typeText, ...(mentions.length > 0 && { mentions }) }),
      });
    };

    for (const statement of body.namedChildren) {
      const assignment = statement.type === "expression_statement" ? statement.namedChildren[0] : undefined;
      if (assignment?.type === "assignment") {
        const left = assignment.childForFieldName("left")!;
        if (left.type !== "identifier") continue;
        const type = held(assignment.childForFieldName("type")) ?? constructed(assignment.childForFieldName("right"));
        setField(left.text, lineOf(assignment), !isDataclass, type, assignment.childForFieldName("type"), constructed(assignment.childForFieldName("right")) !== undefined);
        if (isDataclass && assignment.childForFieldName("type")) {
          parameters.push({ name: left.text, line: lineOf(assignment), isStored: true, ...(type && { type }) });
        }
        continue;
      }
      const method = definitionOf(statement);
      if (method?.type !== "function_definition") continue;
      const methodName = method.childForFieldName("name")!.text;
      const marks = decoratorNames(statement);
      hasAbstractMethod ||= marks.includes("abstractmethod");
      const args = parametersOf(method);
      const methodBody = method.childForFieldName("body")!;

      if (methodName === "__init__") {
        parameters = args.slice(1).map((p) => {
          const type = held(p.type);
          return { name: p.name, line: lineOf(p.node), isStored: false, ...(type && { type }) };
        });
      } else {
        methods.push({
          name: methodName, line: lineOf(method),
          isStatic: marks.includes("staticmethod") || marks.includes("classmethod"),
          isPublic: !methodName.startsWith("_") && !marks.some((m) => ["property", "cached_property", "setter"].includes(m)),
          visibility: visibilityOf(methodName), ...(marks.includes("abstractmethod") && { isAbstract: true }),
          signature: signatureOf(method, !marks.includes("staticmethod")),
          creates: returnedInstances(methodBody, name),
          parameterTypes: args.flatMap((p) => mentioned(p.type)),
          resultTypes: mentioned(method.childForFieldName("return_type")),
          ...fieldUse(methodBody, new Set(args.map((p) => p.name))),
        });
      }

      walk(methodBody, (n, type) => {
        if (type !== "assignment") return;
        const target = dottedParts(n.childForFieldName("left")!);
        if (target?.length !== 2) return;
        const [owner, field] = target as [string, string];
        if (owner !== "self" && owner !== "cls" && owner !== name) return;
        const right = n.childForFieldName("right");
        const value = right?.type === "boolean_operator" ? right.childForFieldName("left") : right;
        const parameter = methodName === "__init__" && value?.type === "identifier"
          ? parameters.find((p) => p.name === value.text) : undefined;
        if (parameter) parameter.isStored = true;
        const callee = right?.type === "call" ? right.childForFieldName("function")!.text : "";
        const isOwn = callee === "cls" || callee === name || (methodName === "__new__" && /(?:^super\(.*\)|^object)\.__new__$/.test(callee));
        if (isOwn && methodName === "__new__") controlsCreation = true;
        setField(field, lineOf(n), owner !== "self",
          held(n.childForFieldName("type")) ?? parameter?.type ?? (isOwn ? { name } : constructed(right)),
          n.childForFieldName("type") ?? (parameter && args.find((p) => p.name === parameter.name)?.type), isOwn || constructed(right) !== undefined);
      });
    }

    const isProtocol = baseNames.includes("Protocol");
    return {
      name, kind: isProtocol ? "interface" : "class", line: lineOf(node), hash: hashText(outer.text),
      isAbstract: isProtocol || hasAbstractMethod || baseNames.includes("ABC") || /metaclass\s*=\s*(?:abc\.)?ABCMeta/.test(node.childForFieldName("superclasses")?.text ?? ""),
      isExported: !name.startsWith("_"), controlsCreation, parameters, methods, decorators,
      bases: basesOf(node).flatMap((b) => refOf(b) ?? []),
      fields: [...fields.values()],
      ...(baseNames.some((b) => b && /^(?:Str|Int)?Enum$|^(?:Int)?Flag$/.test(b)) && { stereotype: "enumeration" }),
      ...(isDataclass && { stereotype: "dataclass" }),
    };
  };

  for (const { node, definition } of top) {
    if (definition?.type === "class_definition") facts.types.push(classFact(node, definition));
    else if (definition) {
      facts.functions.push({
        name: definition.childForFieldName("name")!.text, line: lineOf(definition), hash: hashText(node.text),
        signature: signatureOf(definition, false), creates: returnedInstances(definition.childForFieldName("body")!),
      });
    } else if (node.type === "expression_statement" && node.namedChildren[0]?.type === "assignment") {
      const left = node.namedChildren[0].childForFieldName("left")!;
      const type = constructed(node.namedChildren[0].childForFieldName("right"));
      if (type && left.type === "identifier" && !left.text.startsWith("_")) facts.instances.push({ name: left.text, line: lineOf(node), type });
    }
  }
  for (const [exported, { specifier, symbol }] of names.bindings) {
    if (symbol) facts.exports.push({ exported, name: symbol, specifier });
  }
  for (const node of root.descendantsOfType("import_from_statement")) {
    if (!node.namedChildren.some((c) => c.type === "wildcard_import")) continue;
    facts.exports.push({ exported: "*", name: "*", specifier: `${node.childForFieldName("module_name")!.text} import *` });
  }
  for (const call of root.descendantsOfType("call")) {
    const type = constructed(call);
    if (type) facts.constructions.push({ type, line: lineOf(call) });
  }
  return facts;
}

function visibilityOf(name: string): Visibility {
  return /^_(?!_.*__$)/.test(name) ? "private" : "public";
}

function decoratorNames(outer: Node): string[] {
  return outer.namedChildren.filter((c) => c.type === "decorator").flatMap((d) => {
    const target = d.namedChildren[0]!;
    return dottedParts(target.type === "call" ? target.childForFieldName("function")! : target)?.at(-1) ?? [];
  });
}

function fieldUse(body: Node, parameters: ReadonlySet<string>): Pick<MethodFact, "delegatesTo" | "addsTo" | "notifies"> {
  const aliases = new Map<string, string>();
  const delegatesTo = new Set<string>();
  const addsTo = new Set<string>();
  const notifies = new Map<string, boolean>();
  const isParameter = (n: Node | null | undefined) => n?.type === "identifier" && parameters.has(n.text) && n.text !== "self";

  const fieldOf = (n: Node | null | undefined): string | undefined => {
    if (!n) return undefined;
    if (n.type === "identifier") return aliases.get(n.text);
    if (n.type === "attribute") {
      const owner = n.childForFieldName("object")!;
      return owner.text === "self" ? n.childForFieldName("attribute")!.text : fieldOf(owner);
    }
    if (n.type === "subscript") return fieldOf(n.childForFieldName("value"));
    if (n.type === "call") {
      const callee = n.childForFieldName("function")!;
      const isCopy = callee.type === "identifier" && ["list", "tuple", "set", "reversed"].includes(callee.text);
      return fieldOf(isCopy ? n.childForFieldName("arguments")?.namedChildren[0] : callee);
    }
    return undefined;
  };

  walk(body, (n, type) => {
    if (type === "assignment") {
      const left = n.childForFieldName("left")!;
      const right = n.childForFieldName("right");
      const field = fieldOf(right);
      if (left.type === "identifier" && field) aliases.set(left.text, field);
      if (left.type === "subscript" && isParameter(right)) {
        const target = fieldOf(left);
        if (target) addsTo.add(target);
      }
    }
    if (type === "for_statement") {
      const item = n.childForFieldName("left")!;
      const field = fieldOf(n.childForFieldName("right"));
      if (field && item.type === "identifier") {
        for (const call of n.childForFieldName("body")!.descendantsOfType("call")) {
          const callee = call.childForFieldName("function")!;
          const direct = callee.type === "identifier" && callee.text === item.text;
          const viaMethod = callee.type === "attribute" && callee.childForFieldName("object")!.text === item.text;
          if (direct || viaMethod) notifies.set(field, direct || notifies.get(field) === true);
        }
      }
    }
    if (type === "call") {
      const callee = n.childForFieldName("function")!;
      if (callee.type !== "attribute") return;
      const owner = callee.childForFieldName("object")!;
      if (owner.type === "attribute" && owner.childForFieldName("object")!.text === "self") delegatesTo.add(owner.childForFieldName("attribute")!.text);
      const field = fieldOf(owner);
      if (field && ADDERS.has(callee.childForFieldName("attribute")!.text) &&
        (n.childForFieldName("arguments")?.namedChildren ?? []).some(isParameter)) addsTo.add(field);
    }
  });
  return {
    delegatesTo: [...delegatesTo], addsTo: [...addsTo],
    notifies: [...notifies].map(([field, direct]) => ({ field, direct })),
  };
}
