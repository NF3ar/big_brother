import type { Node } from "web-tree-sitter";
import { lazyScope, type Scope } from "./scopes";

const COMPREHENSIONS = new Set(["list_comprehension", "set_comprehension", "dictionary_comprehension", "generator_expression"]);
const PATTERNS = new Set(["pattern_list", "tuple_pattern", "list_pattern", "list_splat_pattern", "dictionary_splat_pattern", "as_pattern_target"]);

export function isComprehension(type: string): boolean {
  return COMPREHENSIONS.has(type);
}

export function pythonScope(node: Node, type: string): Scope | undefined {
  if (isComprehension(type)) return lazyScope(node.startIndex, () => loopNames(node));
  if (type !== "function_definition" && type !== "lambda") return undefined;
  return lazyScope(node.startIndex, () => functionNames(node));
}

function loopNames(node: Node): Set<string> {
  return new Set(node.namedChildren.filter((c) => c.type === "for_in_clause").flatMap((c) => targets(c.childForFieldName("left"))));
}

function functionNames(node: Node): Set<string> {
  const names = new Set((node.childForFieldName("parameters")?.namedChildren ?? []).flatMap((p) =>
    targets(p.type === "identifier" || PATTERNS.has(p.type) ? p : p.childForFieldName("name") ?? p.namedChildren[0] ?? null)));
  if (node.type === "lambda") return names;
  const { counts, imported, outer } = assignedNames(node.childForFieldName("body")!);
  for (const name of counts.keys()) if (!imported.has(name) && !outer.has(name)) names.add(name);
  return names;
}

export function assignedNames(body: Node): { counts: Map<string, number>; imported: Set<string>; outer: Set<string> } {
  const counts = new Map<string, number>();
  const imported = new Set<string>();
  const outer = new Set<string>();
  const add = (names: string[]) => names.forEach((n) => counts.set(n, (counts.get(n) ?? 0) + 1));
  const visit = (node: Node): void => {
    for (const child of node.namedChildren) {
      const { type } = child;
      if (type === "lambda") continue;
      if (type === "function_definition" || type === "class_definition") {
        add(targets(child.childForFieldName("name")));
        continue;
      }
      if (type === "assignment" || type === "augmented_assignment" || type === "for_statement") add(targets(child.childForFieldName("left")));
      else if (type === "named_expression") add(targets(child.childForFieldName("name")));
      else if (type === "as_pattern_target") add(targets(child));
      else if (type === "global_statement" || type === "nonlocal_statement") child.namedChildren.forEach((n) => outer.add(n.text));
      else if (type === "import_statement" || type === "import_from_statement") {
        for (const item of child.namedChildren) imported.add(item.childForFieldName("alias")?.text ?? item.text.split(".")[0]!);
      }
      visit(child);
    }
  };
  visit(body);
  return { counts, imported, outer };
}

function targets(node: Node | null): string[] {
  if (!node) return [];
  const { type } = node;
  if (type === "identifier") return [node.text];
  return PATTERNS.has(type) ? node.namedChildren.flatMap(targets) : [];
}
