import type { Node } from "web-tree-sitter";
import { hashText } from "../source";
import type { ConstructorParameterFact, DesignFacts, FieldFact, MethodFact, TypeFact, TypeRef } from "./analyzer";
import { basesOf, definitionOf, dottedParts, isConstructor, lineOf, resolveName, type PythonNames } from "./python";

const LANGUAGE_MODULES = /^(?:typing|typing_extensions|abc|collections|dataclasses|enum|logging|threading|queue|asyncio|pathlib|datetime|decimal|uuid)(?:\.|$)/;
const ADDERS = new Set(["append", "add", "insert"]);

export function pythonDesignFacts(root: Node, names: PythonNames): DesignFacts {
  const facts: DesignFacts = { types: [], functions: [], instances: [], exports: [], constructions: [] };
  const top = root.namedChildren.map((node) => ({ node, definition: definitionOf(node) }));
  const localTypes = new Set(top.filter((t) => t.definition?.type === "class_definition").map((t) => t.definition!.childForFieldName("name")!.text));

  const refOf = (node: Node | null | undefined): TypeRef | undefined => {
    if (!node) return undefined;
    if (node.type === "identifier" && localTypes.has(node.text)) return { name: node.text };
    const target = resolveName(node, names);
    const name = target && (target.member ?? target.symbol);
    return name && !LANGUAGE_MODULES.test(target.specifier.split(" import ")[0]!) ? { name, specifier: target.specifier } : undefined;
  };
  const constructed = (node: Node | null | undefined): TypeRef | undefined => {
    if (node?.type !== "call") return undefined;
    const callee = node.childForFieldName("function")!;
    return isConstructor(callee) ? refOf(callee) : undefined;
  };

  const mentioned = (node: Node | null | undefined): TypeRef[] => {
    if (!node) return [];
    if (node.type === "string") return textRef(node);
    const own = node.type === "identifier" || node.type === "attribute" ? refOf(node) : undefined;
    return own ? [own] : node.type === "attribute" ? [] : node.namedChildren.flatMap(mentioned);
  };
  const textRef = (node: Node): TypeRef[] => {
    const name = node.text.replace(/^["']|["']$/g, "");
    const binding = names.bindings.get(name);
    if (localTypes.has(name)) return [{ name }];
    return binding?.symbol ? [{ name: binding.symbol, specifier: binding.specifier }] : [];
  };
  const held = (node: Node | null | undefined): TypeRef | undefined => {
    if (!node) return undefined;
    if (node.type === "type") return held(node.namedChildren[0]);
    if (node.type === "string") return textRef(node)[0];
    if (node.type === "identifier" || node.type === "attribute") return refOf(node);
    if (node.type === "binary_operator") {
      const sides = [node.childForFieldName("left")!, node.childForFieldName("right")!].filter((n) => n.type !== "none");
      return sides.length === 1 ? held(sides[0]) : undefined;
    }
    if (node.type === "generic_type" || node.type === "subscript") {
      const outer = node.namedChildren[0]!;
      const wrapper = dottedParts(outer)?.at(-1);
      if (wrapper !== "Optional" && wrapper !== "Annotated" && wrapper !== "Final") return refOf(outer);
      const inner = node.namedChildren[1];
      return held(inner?.type === "type_parameter" ? inner.namedChildren[0] : inner);
    }
    return undefined;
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
    walk(body, (n) => {
      if (n.type === "assignment") {
        const ref = made(n.childForFieldName("right"));
        const left = n.childForFieldName("left")!;
        if (ref && left.type === "identifier") locals.set(left.text, ref);
      }
      if (n.type === "return_statement" && n.namedChildren[0]) take(n.namedChildren[0]);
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

    const setField = (field: string, line: number, isStatic: boolean, type: TypeRef | undefined) => {
      const known = fields.get(field) ?? { name: field, line, isStatic };
      fields.set(field, { ...known, ...(type && !known.type && { type }) });
    };

    for (const statement of body.namedChildren) {
      const assignment = statement.type === "expression_statement" ? statement.namedChildren[0] : undefined;
      if (assignment?.type === "assignment") {
        const left = assignment.childForFieldName("left")!;
        if (left.type !== "identifier") continue;
        const type = held(assignment.childForFieldName("type")) ?? constructed(assignment.childForFieldName("right"));
        setField(left.text, lineOf(assignment), !isDataclass, type);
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
          creates: returnedInstances(methodBody, name),
          parameterTypes: args.flatMap((p) => mentioned(p.type)),
          resultTypes: mentioned(method.childForFieldName("return_type")),
          ...fieldUse(methodBody, new Set(args.map((p) => p.name))),
        });
      }

      walk(methodBody, (n) => {
        if (n.type !== "assignment") return;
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
          held(n.childForFieldName("type")) ?? parameter?.type ?? (isOwn ? { name } : constructed(right)));
      });
    }

    const isProtocol = baseNames.includes("Protocol");
    return {
      name, kind: isProtocol ? "interface" : "class", line: lineOf(node), hash: hashText(outer.text),
      isAbstract: isProtocol || hasAbstractMethod || baseNames.includes("ABC") || /metaclass\s*=\s*(?:abc\.)?ABCMeta/.test(node.childForFieldName("superclasses")?.text ?? ""),
      isExported: !name.startsWith("_"), controlsCreation, parameters, methods, decorators,
      bases: basesOf(node).flatMap((b) => refOf(b) ?? []),
      fields: [...fields.values()],
    };
  };

  for (const { node, definition } of top) {
    if (definition?.type === "class_definition") facts.types.push(classFact(node, definition));
    else if (definition) {
      facts.functions.push({
        name: definition.childForFieldName("name")!.text, line: lineOf(definition), hash: hashText(node.text),
        creates: returnedInstances(definition.childForFieldName("body")!),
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

function walk(node: Node, visit: (node: Node) => void): void {
  for (const child of node.namedChildren) {
    if (["function_definition", "class_definition", "lambda"].includes(child.type)) continue;
    visit(child);
    walk(child, visit);
  }
}

function decoratorNames(outer: Node): string[] {
  return outer.namedChildren.filter((c) => c.type === "decorator").flatMap((d) => {
    const target = d.namedChildren[0]!;
    return dottedParts(target.type === "call" ? target.childForFieldName("function")! : target)?.at(-1) ?? [];
  });
}

function parametersOf(method: Node): { name: string; type: Node | null; node: Node }[] {
  return method.childForFieldName("parameters")!.namedChildren.flatMap((node) => {
    const name = node.type === "identifier" ? node : node.childForFieldName("name") ?? node.namedChildren[0];
    return name?.type === "identifier" ? [{ name: name.text, type: node.childForFieldName("type"), node }] : [];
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

  walk(body, (n) => {
    if (n.type === "assignment") {
      const left = n.childForFieldName("left")!;
      const right = n.childForFieldName("right");
      const field = fieldOf(right);
      if (left.type === "identifier" && field) aliases.set(left.text, field);
      if (left.type === "subscript" && isParameter(right)) {
        const target = fieldOf(left);
        if (target) addsTo.add(target);
      }
    }
    if (n.type === "for_statement") {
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
    if (n.type === "call") {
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
