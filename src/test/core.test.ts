import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { before, test } from "node:test";
import { JSDOM } from "jsdom";
import { typescriptAnalyzer } from "../core/analyzers/typescript";
import { diffGraphs } from "../core/diff";
import { GraphBuilder } from "../core/graphBuilder";
import type { Graph } from "../core/model";
import { toMermaid } from "../core/mermaid";
import { isRelevantPath, sourceFrom } from "../core/source";
import { buildView } from "../core/view";

const build = (files: Record<string, string>) => new GraphBuilder([typescriptAnalyzer]).build(sourceFrom(files));
const relations = (g: Graph) => [...g.relations.values()].map((r) => `${r.from} ${r.kind} ${r.to}`).sort();
const diagram = (now: Record<string, string>, base: Record<string, string>, level: "files" | "folders" = "files") =>
  toMermaid(buildView(diffGraphs(build(now), build(base)), { level }));

let parseMermaid: (text: string) => Promise<unknown>;
before(async () => {
  const { window } = new JSDOM("");
  Object.assign(globalThis, { window, document: window.document });
  const mermaid = (await import("mermaid")).default;
  parseMermaid = (text) => mermaid.parse(text);
});

function fixture(name: string): Record<string, string> {
  const root = join(__dirname, "fixtures", name);
  const paths = readdirSync(root, { recursive: true, encoding: "utf8" }).map((p) => p.replaceAll("\\", "/"));
  return Object.fromEntries(paths.filter(isRelevantPath).map((p) => [p, readFileSync(join(root, p), "utf8")]));
}

test("fixture project gives the expected relations", () => {
  assert.deepEqual(relations(build(fixture("ts-app"))), [
    "src/api/server.ts calls src/services/mailer.ts#startMailer",
    "src/api/server.ts calls src/services/userService.ts#UserService",
    "src/api/server.ts imports src/services/mailer.ts",
    "src/api/server.ts imports src/services/userService.ts",
    "src/api/server.ts instantiates src/services/userService.ts#UserService",
    "src/services/mailer.ts imports src/services/events.ts",
    "src/services/userService.ts calls src/data/userRepository.ts#UserRepository",
    "src/services/userService.ts calls src/services/events.ts",
    "src/services/userService.ts event src/services/mailer.ts",
    "src/services/userService.ts imports src/data/userRepository.ts",
    "src/services/userService.ts imports src/services/events.ts",
    "src/services/userService.ts instantiates src/data/userRepository.ts#UserRepository",
    "src/ui/signup.ts http src/api/server.ts",
  ].concat("src/services/mailer.ts calls src/services/events.ts").sort());
});

test("resolves require, dynamic import, index files, JSX, inheritance and extended tsconfig paths", () => {
  const g = build({
    "tsconfig.base.json": '{ "compilerOptions": { "paths": { "~/*": ["./lib/*"] } } }',
    "app/tsconfig.json": '{ // comment\n "extends": "../tsconfig.base.json" }',
    "app/main.tsx": 'import { Box } from "~/box"; import * as util from "../util"; const x = <Box/>; util.go();',
    "lib/box.tsx": 'import { Base } from "./base"; export class Box extends Base {}',
    "lib/base.js": 'const { go } = require("../util"); go(); import("./lazy.mjs");',
    "lib/lazy.mjs": "",
    "util/index.ts": 'export function go() {} import "react"; import "./missing";',
  });
  assert.deepEqual(relations(g), [
    "app/main.tsx calls lib/box.tsx#Box",
    "app/main.tsx calls util/index.ts#go",
    "app/main.tsx imports lib/box.tsx",
    "app/main.tsx imports util/index.ts",
    "lib/base.js calls util/index.ts#go",
    "lib/base.js imports lib/lazy.mjs",
    "lib/base.js imports util/index.ts",
    "lib/box.tsx imports lib/base.js",
    "lib/box.tsx inherits lib/base.js",
  ]);
});

test("does not link generic events or different HTTP methods", () => {
  const g = build({
    "a.ts": 'x.emit("error"); fetch("/u"); fetch("/v", { method: m });',
    "b.ts": 'x.on("error", f); app.post("/u", f); app.get("/v", f);',
  });
  assert.deepEqual(relations(g), []);
});

test("diff reports added, modified and deleted, and ignores moved lines and CRLF", () => {
  const base = { "a.ts": 'import "./b";\n', "b.ts": "1;\n", "gone.ts": 'import "./b";\n', "crlf.ts": "1;\n2;\n" };
  const now = { "a.ts": '\n\nimport "./b"; import "./new";\n', "b.ts": "1;\n", "new.ts": "", "crlf.ts": "1;\r\n2;\r\n" };
  const d = diffGraphs(build(now), build(base));
  assert.deepEqual(Object.fromEntries([...d.components].map(([k, c]) => [k, c.status])), {
    "a.ts": "modified", "b.ts": "unchanged", "crlf.ts": "unchanged", "new.ts": "added", "gone.ts": "deleted",
  });
  assert.deepEqual([...d.relations.values()].map((r) => `${r.from}>${r.to} ${r.status}`).sort(), [
    "a.ts>b.ts unchanged", "a.ts>new.ts added", "gone.ts>b.ts deleted",
  ]);
});

test("without a baseline nothing is colored", () => {
  const d = diffGraphs(build({ "a.ts": "" }), undefined);
  assert.equal(d.components.get("a.ts")?.status, "unchanged");
});

test("a file with syntax errors keeps its last good relations and is marked stale", () => {
  const builder = new GraphBuilder([typescriptAnalyzer]);
  const files = (a: string) => sourceFrom({ "a.ts": a, "b.ts": "" });
  builder.build(files('import "./b";'), true);
  const broken = builder.build(files('import "./b'), true);
  assert.deepEqual(relations(broken), ["a.ts imports b.ts"]);
  assert.equal(broken.components.get("a.ts")?.stale, true);
  assert.deepEqual(relations(builder.build(files(""), true)), []);
});

test("Mermaid output is stable and marks each status", () => {
  const base = { "src/a.ts": 'import "./gone";', "src/gone.ts": "" };
  const now = { "src/a.ts": 'import "./new";', "src/new.ts": "" };
  assert.equal(diagram(now, base), `flowchart LR
  subgraph g0["#128193; src"]
    n0["[~] TS a.ts"]:::modified
    n1["[-] TS gone.ts"]:::deleted
    n2["[+] TS new.ts"]:::added
  end
  style g0 stroke:#7d8fa9
  n0 -.->|"[-] imports"| n1
  n0 -->|"[+] imports"| n2
  classDef added fill:#1a7f37,stroke:#2ea043,color:#ffffff,stroke-width:2px
  linkStyle 1 stroke:#2ea043,stroke-width:2px
  classDef modified fill:#0969da,stroke:#388bfd,color:#ffffff,stroke-width:2px
  classDef deleted fill:#b62324,stroke:#f85149,color:#ffffff,stroke-width:2px,stroke-dasharray:5 5
  linkStyle 0 stroke:#f85149,stroke-width:2px,stroke-dasharray:5 5
  classDef role_typescript stroke:#1c9fb8,stroke-width:2px
  class n0,n1,n2 role_typescript
`);
});

test("folder view combines the status of its files", () => {
  const text = diagram({ "a/x.ts": "", "a/y.ts": "", "n/z.ts": "" }, { "a/x.ts": "", "d/q.ts": "" }, "folders");
  assert.match(text, /\[~\] #128193; a \(2 files\)"\]:::modified/);
  assert.match(text, /\[\+\] #128193; n \(1 file\)"\]:::added/);
  assert.match(text, /\[-\] #128193; d \(0 files\)"\]:::deleted/);
});

test("Mermaid accepts every diagram, including hostile file names", async () => {
  const odd = { 'we"ird/[id]/`x`|;<b>.ts': 'import "./end";', 'we"ird/[id]/end.ts': "", "end/__init__.ts": "", "ü/#1.ts": "" };
  for (const level of ["files", "folders"] as const) {
    await parseMermaid(diagram(fixture("ts-app"), {}, level));
    await parseMermaid(diagram({}, fixture("ts-app"), level));
    await parseMermaid(diagram(odd, {}, level));
    await parseMermaid(diagram({}, {}, level));
    const changed = buildView(diffGraphs(build(fixture("ts-app")), build(odd)), { level });
    await parseMermaid(toMermaid(changed, new Set([changed.nodes[0]!.key])));
  }
});

test("ignores dependencies, build output and generated files", () => {
  assert.deepEqual(
    ["a.ts", "node_modules/a.ts", "x/dist/a.js", "a.d.ts", "a.min.js", "a.css", "tsconfig.json", "b.cjs"].filter(isRelevantPath),
    ["a.ts", "tsconfig.json", "b.cjs"],
  );
});
