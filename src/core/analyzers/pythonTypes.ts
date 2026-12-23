import type { Node } from "web-tree-sitter";
import type { TypeRef } from "./analyzer";
import { definitionOf, dottedParts, isConstructor, resolveName, type PythonNames } from "./python";

const LANGUAGE_MODULES = /^(?:typing|typing_extensions|abc|collections|dataclasses|enum|logging|threading|queue|asyncio|pathlib|datetime|decimal|uuid)(?:\.|$)/;
const SCOPES = new Set(["function_definition", "lambda", "module"]);
const BINDERS = new Set(["for_statement", "for_in_clause", "as_pattern", "named_expression", "augmented_assignment", "global_statement", "nonlocal_statement",
  "delete_statement", "import_statement", "import_from_statement", "pattern_list", "tuple_pattern", "case_pattern"]);

export type PythonTypes = ReturnType<typeof pythonTypes>;

export function pythonTypes(root: Node, names: PythonNames) {
  const localTypes = new Set(root.namedChildren.map(definitionOf).filter((d) => d?.type === "class_definition").map((d) => d!.childForFieldName("name")!.text));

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

  const known = new Map<number, Map<string, TypeRef | undefined>>();
  const namesIn = (scope: Node): Map<string, TypeRef | undefined> => {
    const cached = known.get(scope.id);
    if (cached) return cached;
    const found = new Map<string, TypeRef | undefined>();
    known.set(scope.id, found);
    if (scope.childForFieldName("parameters")) for (const p of parametersOf(scope)) found.set(p.name, held(p.type));
    const body = scope.type === "module" ? scope : scope.childForFieldName("body");
    if (body) {
      walk(body, (n, type) => {
        if (type === "assignment") {
          const left = n.childForFieldName("left")!;
          if (left.type !== "identifier") return;
          const ref = held(n.childForFieldName("type")) ?? constructed(n.childForFieldName("right"));
          found.set(left.text, found.has(left.text) ? undefined : ref);
        } else if (BINDERS.has(type)) {
          const target = type === "as_pattern" ? n.namedChildren.at(-1) : n.childForFieldName("left") ?? n.childForFieldName("name") ?? n;
          for (const name of target?.type === "identifier" ? [target] : target?.descendantsOfType("identifier") ?? []) found.set(name.text, undefined);
        }
      });
    }
    return found;
  };
  const receiverType = (node: Node): TypeRef | undefined => {
    if (node.type !== "identifier") return constructed(node);
    for (let n = node.parent; n; n = n.parent) {
      if (!SCOPES.has(n.type)) continue;
      const found = namesIn(n);
      if (found.has(node.text)) return found.get(node.text);
    }
    return undefined;
  };

  return { localTypes, refOf, constructed, held, textRef, receiverType };
}

export function walk(node: Node, visit: (node: Node, type: string) => void): void {
  for (const child of node.namedChildren) {
    const { type } = child;
    if (type === "function_definition" || type === "class_definition" || type === "lambda") continue;
    visit(child, type);
    walk(child, visit);
  }
}

export function parametersOf(method: Node): { name: string; type: Node | null; node: Node }[] {
  return (method.childForFieldName("parameters")?.namedChildren ?? []).flatMap((node) => {
    const name = node.type === "identifier" ? node : node.childForFieldName("name") ?? node.namedChildren[0];
    return name?.type === "identifier" ? [{ name: name.text, type: node.childForFieldName("type"), node }] : [];
  });
}
