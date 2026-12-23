import type { Node } from "web-tree-sitter";
import { definitionOf, dottedParts, lineOf } from "../analyzers/python";
import type { FlowBody, Statement } from "./flow";
import { tidy } from "./typescriptFlow";

const CATCHES_ALL = new Set(["Exception", "BaseException"]);

export function pythonFlow(root: Node, name: string): FlowBody[] {
  const [symbol, member] = name.split(".") as [string, string | undefined];
  const named = (nodes: Node[], wanted: string) =>
    nodes.flatMap((n) => definitionOf(n) ?? []).filter((d) => d.childForFieldName("name")!.text === wanted);
  const outer = named(root.namedChildren, symbol);
  const definitions = member === undefined ? outer : outer.flatMap((c) => named(c.childForFieldName("body")!.namedChildren, member));
  return definitions.filter((d) => d.type === "function_definition").map((d) => ({
    title: `${d.childForFieldName("name")!.text}${tidy(d.childForFieldName("parameters")!.text)}`,
    line: lineOf(d),
    body: block(d.childForFieldName("body")),
  }));
}

function block(node: Node | null | undefined): Statement[] {
  const statements = (node?.namedChildren ?? []).filter((n) => n.type !== "comment");
  const isDocstring = node?.parent?.type === "function_definition" && statements[0]?.type === "expression_statement" && statements[0].namedChildren[0]?.type === "string";
  return statements.slice(isDocstring ? 1 : 0).flatMap(convert);
}

function clause(node: Node, type: string): Node | undefined {
  return node.namedChildren.find((c) => c.type === type);
}

function bodyOf(node: Node | undefined): Statement[] {
  return block(node?.childForFieldName("body") ?? (node && clause(node, "block")));
}

function convert(node: Node): Statement[] {
  const line = lineOf(node);
  const text = tidy(node.text);
  const field = (name: string) => tidy(node.childForFieldName(name)?.text ?? "");
  switch (node.type) {
    case "pass_statement":
      return [];
    case "if_statement": {
      const branches = node.namedChildren.filter((c) => c.type === "elif_clause");
      const last = clause(node, "else_clause");
      const rest = branches.reduceRight<Statement[]>((otherwise, b) => [{
        kind: "if", text: tidy(b.childForFieldName("condition")!.text), line: lineOf(b), then: block(b.childForFieldName("consequence")), otherwise,
      }], bodyOf(last));
      return [{ kind: "if", text: field("condition"), line, then: block(node.childForFieldName("consequence")), otherwise: rest }];
    }
    case "for_statement":
      return [{ kind: "loop", text: `for ${field("left")} in ${field("right")}`, line, body: bodyOf(node), otherwise: bodyOf(clause(node, "else_clause")), isEach: true }];
    case "while_statement": {
      const isEndless = /^(?:True|1)$/.test(field("condition"));
      return [{ kind: "loop", text: `while ${field("condition")}`, line, body: bodyOf(node), otherwise: bodyOf(clause(node, "else_clause")), isEndless }];
    }
    case "with_statement":
      return [{ kind: "step", text: tidy(node.text.slice(0, node.childForFieldName("body")!.startIndex - node.startIndex)).replace(/:$/, ""), line }, ...bodyOf(node)];
    case "try_statement": {
      const last = clause(node, "finally_clause");
      return [{
        kind: "try", text: "try", line, body: bodyOf(node), otherwise: bodyOf(clause(node, "else_clause")),
        handlers: node.namedChildren.filter((c) => /^except_(?:group_)?clause$/.test(c.type)).map(handler),
        ...(last && { last: bodyOf(last) }),
      }];
    }
    case "match_statement": {
      const cases = (node.childForFieldName("body")?.namedChildren ?? []).filter((c) => c.type === "case_clause").map((c) => {
        const body = c.childForFieldName("consequence")!;
        const label = tidy(c.text.slice(0, body.startIndex - c.startIndex)).replace(/^case\s+|\s*:$/g, "");
        return { label: label === "_" ? "otherwise" : label, isDefault: label === "_", body: block(body) };
      });
      return [{ kind: "switch", text: `match ${field("subject")}`, line, cases, fallsThrough: false }];
    }
    case "return_statement":
      return [{ kind: "exit", exit: "return", text, line }];
    case "raise_statement": {
      const raised = node.namedChildren[0];
      const error = raised && dottedParts(raised.type === "call" ? raised.childForFieldName("function")! : raised)?.at(-1);
      return [{ kind: "exit", exit: "throw", text, line, ...(error && { error }) }];
    }
    case "break_statement":
      return [{ kind: "exit", exit: "break", text, line }];
    case "continue_statement":
      return [{ kind: "exit", exit: "continue", text, line }];
    default: {
      const definition = definitionOf(node);
      if (!definition) return [{ kind: "step", text, line }];
      const isClass = definition.type === "class_definition";
      return [{ kind: "step", text: `define ${isClass ? "class " : ""}${definition.childForFieldName("name")!.text}${isClass ? "" : "()"}`, line }];
    }
  }
}

function handler(node: Node): { label: string; body: Statement[]; catches?: string[] } {
  const body = clause(node, "block");
  const label = tidy(node.text.slice(0, (body?.startIndex ?? node.endIndex) - node.startIndex)).replace(/:$/, "").trim();
  const caught = node.namedChildren.find((c) => c.id !== body?.id && c.type !== "comment");
  const type = caught?.type === "as_pattern" ? caught.namedChildren[0] : caught;
  if (!type) return { label, body: block(body) };
  const names = (type.type === "tuple" ? type.namedChildren : [type]).map((t) => dottedParts(t)?.at(-1) ?? "");
  return { label, body: block(body), ...(!names.some((n) => CATCHES_ALL.has(n)) && { catches: names }) };
}
