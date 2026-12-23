import assert from "node:assert/strict";
import { before, test } from "node:test";
import { criticalPath } from "../core/criticalPath";
import { buildStructureView } from "../core/diagrams";
import { diffGraphs } from "../core/diff";
import { GraphBuilder } from "../core/graphBuilder";
import { hideTests } from "../core/hideTests";
import type { GraphDiff } from "../core/model";
import { sourceFrom } from "../core/source";
import { buildView, type View } from "../core/view";
import { allAnalyzers } from "./analyzers";

const view = (links: string, { deleted = "", scope = "" } = {}) => {
  const pairs = links.split(" ").map((l) => l.split(">") as [string, string]);
  const keys = [...new Set(pairs.flat())];
  return {
    kind: "architecture", ...(scope && { scope: { kind: "folder", path: scope } }),
    nodes: keys.map((key) => ({ key, path: key, status: "unchanged" })),
    edges: pairs.map(([from, to]) => ({ from, to, status: `${from}>${to}` === deleted ? "deleted" : "unchanged" })),
  } as unknown as View;
};
const path = (...args: Parameters<typeof view>) => criticalPath(view(...args)).join(">");

test("the critical path is the longest chain", () => {
  assert.equal(path("a>b b>c a>c c>d x>d"), "a>b>c>d");
  assert.equal(path("a>b"), "");
  assert.equal(path("a>b b>c c>d", { deleted: "c>d" }), "a>b>c");
});

test("equally long chains are settled by the number of connections", () => {
  assert.equal(path("a>b b>c a>x x>c x>y z>x"), "a>x>c");
});

test("cycles do not stop the search, and the path only follows real arrows", () => {
  assert.equal(path("a>b b>c c>b c>d d>e"), "a>b>c>d>e");
  assert.equal(path("a>b b>a"), "");
  const links = "a>b b>c c>d d>b c>e e>f";
  const found = criticalPath(view(links));
  assert.ok(found.slice(1).every((to, i) => links.split(" ").includes(`${found[i]}>${to}`)));
});

test("tests are left out, unless they are what is open", () => {
  assert.equal(path("a.test.ts>a a>b b>c"), "a>b>c");
  assert.equal(path("tests/x>tests/y tests/y>a", { scope: "tests" }), "tests/x>tests/y>a");
});

let diff: (files: Record<string, string>) => GraphDiff;
before(async () => {
  const builder = new GraphBuilder(await allAnalyzers());
  diff = (files) => {
    const graph = builder.build(sourceFrom(files));
    return diffGraphs(graph, graph);
  };
});

test("hiding tests removes them and their arrows everywhere", () => {
  const all = diff({
    "src/a.ts": 'import { b } from "./b"; export function a() { b(); }', "src/b.ts": "export function b() {}",
    "src/a.test.ts": 'import { a } from "./a"; function check() { a(); }', "tests/test_x.py": "def test_x(): helper()\ndef helper(): pass",
  });
  const hidden = hideTests(all);
  assert.deepEqual(buildView(hidden, { level: "files" }).nodes.map((n) => n.key), ["src/a.ts", "src/b.ts"]);
  assert.deepEqual(buildStructureView(hidden, { level: "files" }).nodes.map((n) => n.label), ["a()", "b()"]);
  assert.equal(all.components.size > hidden.components.size, true);
});
