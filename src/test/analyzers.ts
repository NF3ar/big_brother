import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createPythonAnalyzer } from "../core/analyzers/python";
import { typescriptAnalyzer } from "../core/analyzers/typescript";

const modules = join(__dirname, "../../node_modules");

export async function allAnalyzers() {
  return [typescriptAnalyzer, await createPythonAnalyzer({
    runtime: readFileSync(join(modules, "web-tree-sitter/web-tree-sitter.wasm")),
    grammar: readFileSync(join(modules, "tree-sitter-python/tree-sitter-python.wasm")),
  })];
}
