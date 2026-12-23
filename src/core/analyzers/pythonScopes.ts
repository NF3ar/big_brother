import type { Node } from "web-tree-sitter";
import { lazyScope, type Scope } from "./scopes";

const COMPREHENSIONS = new Set(["list_comprehension", "set_comprehension", "dictionary_comprehension", "generator_expression"]);
const PATTERNS = new Set(["pattern_list", "tuple_pattern", "list_pattern", "list_splat_pattern", "dictionary_splat_pattern", "as_pattern_target"]);

export function isComprehension(node: Node): boolean {
  return COMPREHENSIONS.has(node.type);
}

export function pythonScope(node: Node): Scope | undefined {
  if (isComprehension(node)) return lazyScope(node.startIndex, () => loopNames(node));
  if (node.type !== "function_definition" && node.type !== "lambda") return undefined;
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
      if (child.type === "lambda") continue;
      if (child.type === "function_definition" || child.type === "class_definition") {
        add(targets(child.childForFieldName("name")));
        continue;
      }
      if (child.type === "assignment" || child.type === "augmented_assignment" || child.type === "for_statement") add(targets(child.childForFieldName("left")));
      else if (child.type === "named_expression") add(targets(child.childForFieldName("name")));
      else if (child.type === "as_pattern_target") add(targets(child));
      else if (child.type === "global_statement" || child.type === "nonlocal_statement") child.namedChildren.forEach((n) => outer.add(n.text));
      else if (child.type === "import_statement" || child.type === "import_from_statement") {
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
  if (node.type === "identifier") return [node.text];
  return PATTERNS.has(node.type) ? node.namedChildren.flatMap(targets) : [];
}
