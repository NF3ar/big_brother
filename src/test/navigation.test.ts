import assert from "node:assert/strict";
import { test } from "node:test";
import { typescriptAnalyzer } from "../core/analyzers/typescript";
import { diffGraphs } from "../core/diff";
import { GraphBuilder } from "../core/graphBuilder";
import { toMermaid } from "../core/mermaid";
import { checkPlan } from "../core/plans/check";
import type { Plan } from "../core/plans/planFile";
import { sourceFrom } from "../core/source";
import { buildView, existingScope, type Scope, type View } from "../core/view";

const build = (files: Record<string, string>) => new GraphBuilder([typescriptAnalyzer]).build(sourceFrom(files));
const base = {
  "src/app.ts": 'import { run } from "./core/run"; run();',
  "src/core/run.ts": 'import { log } from "../util/log"; import type { T } from "../util/types";\nexport interface Job {}\nexport class Runner implements Job { go() { log(); step(); } }\nfunction step() {}\nexport function run() { new Runner(); }',
  "src/core/deep/a.ts": 'import { b } from "./b"; b();',
  "src/core/deep/b.ts": 'export function b() {}',
  "src/util/log.ts": "export function log() {}",
  "src/util/types.ts": "export interface T {}",
  "src/other/x.ts": "",
};
const view = (scope: Scope | undefined, now: Record<string, string> = base, hideOutside = false) =>
  buildView(diffGraphs(build(now), build(base)), { level: "folders", hideOutside, ...(scope && { scope }) });
const nodes = (v: View) => v.nodes.map((n) => `${n.label}${n.isOutside ? " <outside>" : ""}${n.status === "unchanged" ? "" : ` ${n.status}`}`);
const edges = (v: View) => v.edges.map((e) => `${e.from} ${e.kinds.join("+")} ${e.to}${e.status === "unchanged" ? "" : ` ${e.status}`}`);
const core: Scope = { kind: "folder", path: "src/core" };
const run: Scope = { kind: "file", path: "src/core/run.ts" };

test("a folder shows its files, its folders, and what they connect to", () => {
  const v = view(core);
  assert.deepEqual(nodes(v), ["deep (2 files)", "run.ts", "src <outside>", "src/util <outside>"]);
  assert.deepEqual(edges(v), ["src calls src/core/run.ts", "src/core/run.ts calls src/util"]);
  assert.deepEqual(v.nodes.map((n) => n.opens?.path), ["src/core/deep", "src/core/run.ts", "src", "src/util"]);
  assert.deepEqual(nodes(view(core, base, true)), ["deep (2 files)", "run.ts"]);
});

test("a file shows its classes, interfaces and functions with their links", () => {
  const v = view(run);
  assert.deepEqual(nodes(v), ["Job (interface)", "Runner", "run()", "step()", "app.ts <outside>", "log.ts <outside>", "types.ts <outside>"]
    .toSpliced(4, 0, "(top-level code)").sort(byInside));
  assert.deepEqual(edges(v), [
    "src/app.ts calls src/core/run.ts#run",
    "src/core/run.ts imports src/util/types.ts",
    "src/core/run.ts#Runner inherits src/core/run.ts#Job",
    "src/core/run.ts#Runner calls src/core/run.ts#step",
    "src/core/run.ts#Runner calls src/util/log.ts",
    "src/core/run.ts#run instantiates src/core/run.ts#Runner",
  ]);
  assert.equal(v.nodes.find((n) => n.label === "Runner")?.source?.line, 3);
});
const byInside = (a: string, b: string) => Number(a.includes("<")) - Number(b.includes("<")) || Number(b.startsWith("(")) - Number(a.startsWith("("));

test("inside a file, only the symbols that changed are colored", () => {
  const text = base["src/core/run.ts"].replace("function step() {}", "function step() { return 1; }")
    .replace("export function run() { new Runner(); }", "export function start() { step(); }");
  const v = view(run, { ...base, "src/core/run.ts": text });
  const changed = nodes(v).filter((n) => /added|modified|deleted/.test(n));
  assert.deepEqual(changed, ["run() deleted", "start() added", "step() modified"]);
  const topLevel = nodes(view(run, { ...base, "src/core/run.ts": base["src/core/run.ts"] + "\nrun();" })).filter((n) => /modified/.test(n));
  assert.deepEqual(topLevel, ["(top-level code) modified"]);
  assert.ok(edges(v).includes("src/core/run.ts#start calls src/core/run.ts#step added"));
  assert.ok(edges(v).includes("src/core/run.ts#run instantiates src/core/run.ts#Runner deleted"));
});

test("a scope survives deletion until commit, then falls back to what is left", () => {
  const { "src/core/run.ts": _, ...without } = base;
  assert.deepEqual(existingScope(diffGraphs(build(without), build(base)), run), run);
  assert.deepEqual(existingScope(diffGraphs(build(without), build(without)), run), core);
  assert.equal(existingScope(diffGraphs(build({ "z.ts": "" }), undefined), run), undefined);
  assert.deepEqual(existingScope(diffGraphs(build(base), undefined), { kind: "folder", path: "src/cor" }), { kind: "folder", path: "src" });
});

test("patterns and plans follow the scope", () => {
  const files = { "a/s.ts": "export class S { private static i = new S(); private constructor() {} }", "b/x.ts": "" };
  const graph = build(files);
  const plan: Plan = { slug: "p", kind: "module", name: "P", path: "a/p", status: "draft", connections: [{ to: "a/s.ts" }] };
  const at = (scope?: Scope) => {
    const v = buildView(diffGraphs(graph, undefined), { level: "files", ...(scope && { scope }) }, [{ slug: "p", plan, check: checkPlan(plan, graph) }]);
    return [v.patterns[0]!.nodes, v.nodes.filter((n) => n.isPlanned).length, v.edges.filter((e) => e.isPlanned).length];
  };
  assert.deepEqual(at(), [["a/s.ts"], 1, 1]);
  assert.deepEqual(at({ kind: "folder", path: "a" }), [["a/s.ts"], 1, 1]);
  assert.deepEqual(at({ kind: "file", path: "a/s.ts" }), [["a/s.ts#S"], 0, 0]);
  assert.deepEqual(at({ kind: "folder", path: "b" }), [[], 0, 0]);
});

test("re-exports lead to the declaration", () => {
  const g = build({ "a.ts": 'import { x } from "./lib"; x();', "lib/index.ts": 'export * from "./x";', "lib/x.ts": "export function x() {}" });
  assert.deepEqual([...g.relations.values()].map((r) => `${r.from} ${r.kind} ${r.to}`).sort(),
    ["a.ts calls lib/x.ts#x", "a.ts imports lib/index.ts", "lib/index.ts imports lib/x.ts"]);
});

test("scoped diagrams group what is inside and set the outside apart", () => {
  const text = toMermaid(view(core));
  assert.match(text, /subgraph g0\["#128193; src\/core"\]/);
  assert.match(text, /\["#128193; src\/util"\]:::outside/);
  assert.match(text, /classDef outside/);
});
