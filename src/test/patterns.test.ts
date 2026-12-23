import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { typescriptAnalyzer } from "../core/analyzers/typescript";
import { diffGraphs } from "../core/diff";
import { GraphBuilder } from "../core/graphBuilder";
import { toMermaid } from "../core/mermaid";
import { sourceFrom } from "../core/source";
import { buildView, patternViews, type ViewNode } from "../core/view";

const build = (files: Record<string, string>) => new GraphBuilder([typescriptAnalyzer]).build(sourceFrom(files));
const found = (files: Record<string, string>) =>
  [...build(files).patterns.values()].map((p) => `${p.kind} ${p.name} ${p.confidence}`).sort();
const one = (text: string) => found({ "a.ts": text });

function fixture(): Record<string, string> {
  const root = join(__dirname, "fixtures/patterns-app");
  const paths = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((p) => p.endsWith(".ts"));
  return Object.fromEntries(paths.map((p) => [p.replaceAll("\\", "/"), readFileSync(join(root, p), "utf8")]));
}

test("finds each pattern in the fixture project, and nothing else", () => {
  assert.deepEqual(found(fixture()), [
    "adapter StripeAdapter high",
    "factory createGateway high",
    "injection Checkout high",
    "layered api → services → data medium",
    "observer Signal high",
    "repository UserRepository high",
    "singleton Database high",
  ]);
});

test("evidence points at the code", () => {
  const p = build(fixture()).patterns.get("singleton:src/data/database.ts#Database")!;
  assert.deepEqual(p.evidence.map((e) => `${e.path}:${e.line}`), ["src/data/database.ts:2", "src/data/database.ts:1"]);
});

test("singleton: accepts module instances, rejects named constants and classes created elsewhere", () => {
  assert.deepEqual(one("class A { x() {} } export const a = new A();"), ["singleton A medium"]);
  assert.deepEqual(one("class A {} const a = new A(); export { a };"), ["singleton A medium"]);
  assert.deepEqual(one("export class A {} export default new A();"), ["singleton A low"]);
  assert.deepEqual(one("class A { static #one = new A(); static get() { return A.#one; } }"), ["singleton A medium"]);
  assert.deepEqual(one("class A {} const a = new A();"), []);
  assert.deepEqual(one("class A {} export const a = new A(), b = new A();"), []);
  assert.deepEqual(one("class C { static Red = new C(); static Blue = new C(); }"), []);
  assert.deepEqual(found({ "a.ts": "export class A {} export const a = new A();", "b.ts": 'import { A } from "./a"; new A();' }), []);
});

test("adapter: rejects decorators, plain subclasses and classes that only use a dependency", () => {
  const types = "interface T { a(): void; b(): void } class Old { x() {} y() {} } ";
  assert.deepEqual(one(types + "class New implements T { private o = new Old(); a() { this.o.x(); } b() { this.o.y(); } }"), ["adapter New medium"]);
  assert.deepEqual(one(types + "class New implements T { private o; constructor(o: Old) { this.o = o; } a() { this.o.x(); } b() {} }"),
    ["adapter New low", "injection New medium"]);
  assert.deepEqual(one(types + "class Log implements T { constructor(private t: T) {} a() { this.t.a(); } b() { this.t.b(); } }"), ["injection Log high"]);
  assert.deepEqual(one(types + "class PaymentAdapter implements T { a() {} b() {} }"), []);
  assert.deepEqual(one(types + "class Holder { private o = new Old(); a() { this.o.x(); } }"), []);
});

test("factory: needs a choice of classes or a creator name", () => {
  const types = "class A {} class B {} class MyError {} ";
  assert.deepEqual(one(types + "export const pick = (x: boolean) => x ? new A() : new B();"), ["factory pick medium"]);
  assert.deepEqual(one(types + "function createA() { const a = new A(); return a; }"), ["factory createA low"]);
  assert.deepEqual(one(types + "function other() { return new A(); } function createdAt() { return new A(); }"), []);
  assert.deepEqual(one(types + "function createMap() { return new Map(); } function makeError() { return new MyError(); }"), []);
  assert.deepEqual(one(types + "function createX() { list.map(() => { return new A(); }); }"), []);
});

test("observer: finds keyed listeners and events, rejects collections of objects", () => {
  assert.deepEqual(one(`class Bus { private m = new Map<string, any>();
    on(e: string, f: any) { const set = this.m.get(e) ?? new Set(); set.add(f); }
    emit(e: string) { this.m.get(e)?.forEach((f: any) => f()); } }`), ["observer Bus high"]);
  assert.deepEqual(one(`class Scene { shapes = []; add(s) { this.shapes.push(s); } draw() { for (const s of this.shapes) s.draw(); } }`), []);
  assert.deepEqual(one(`class Subject { list = []; attach(o) { this.list.push(o); } run() { for (const o of this.list) o.update(); } }`), ["observer Subject medium"]);
  assert.deepEqual(found({ "a.ts": 'bus.emit("user:new")', "b.ts": 'bus.on("user:new", f)' }), ['observer "user:new" medium']);
  assert.deepEqual(found({ "a.ts": 'bus.emit("user:new")' }), []);
});

test("repository: rejects services, caches and classes that only read", () => {
  const user = "interface User { id: string } ";
  assert.deepEqual(one(user + "class Users { find(): User {} save(u: User) {} }"), ["repository Users low"]);
  assert.deepEqual(one("interface UserRepository { find(): void; save(): void }"), ["repository UserRepository medium"]);
  assert.deepEqual(one(user + "class UserService { getUser(): User {} createUser(u: User) {} }"), []);
  assert.deepEqual(one("class UserRepository { find() {} }"), []);
  assert.deepEqual(one("class Lru { get() {} set() {} delete() {} clear() {} }"), []);
});

test("injection: ignores plain data and unused parameters", () => {
  const types = "interface Options { size: number } class Dep { run() {} } ";
  assert.deepEqual(one(types + "class A { constructor(private o: Options) {} }"), []);
  assert.deepEqual(one(types + "class A { constructor(d: Dep) { d.run(); } }"), []);
  assert.deepEqual(one(types + "@Injectable() class A { constructor(private d: Dep) {} }"), ["injection A high"]);
});

test("layered: needs three levels and no cycle", () => {
  const files = {
    "src/ui/a.ts": 'import "../services/b";', "src/services/b.ts": 'import "../data/c";', "src/data/c.ts": "", "src/main.ts": 'import "./ui/a";',
  };
  assert.deepEqual(found(files), ["layered ui → services → data high"]);
  assert.deepEqual(found({ ...files, "src/data/c.ts": 'import "../ui/a";' }), []);
  assert.deepEqual(found({ ...files, "src/services/b.ts": "" }), []);
});

test("types are followed through index files; tests are not part of the design", () => {
  const files = {
    "lib/dep.ts": "export default class Dep { run() {} }",
    "lib/index.ts": 'export { default as Dep } from "./dep"; export * from "./loop";',
    "lib/loop.ts": 'export * from "./index";',
    "a.ts": 'import { Dep, Missing } from "./lib"; class A { constructor(private d: Dep, private m: Missing) {} }',
  };
  assert.deepEqual(found(files), ["injection A medium"]);
  assert.deepEqual(found({ "a.test.ts": "class A {} export const a = new A();", "tests/b.ts": "class A {} export const a = new A();" }), []);
});

test("patterns are colored like the code", () => {
  const base = fixture();
  const now = { ...base };
  delete now["src/services/signals.ts"];
  now["src/data/database.ts"] = "\n" + now["src/data/database.ts"]!.replace('"query"', '"q"').replace("[sql]", "[sql, 1]");
  now["src/data/config.ts"] = "class Config {} export const config = new Config();";
  now["src/data/userRepository.ts"] = "\n\n" + now["src/data/userRepository.ts"];
  const { patterns } = buildView(diffGraphs(build(now), build(base)), { level: "files" });
  assert.deepEqual(Object.fromEntries(patterns.map((p) => [p.name, p.status])), {
    "api → services → data": "unchanged", Config: "added", Database: "modified", Signal: "deleted",
    StripeAdapter: "unchanged", createGateway: "unchanged", UserRepository: "unchanged", Checkout: "unchanged",
  });
});

test("a pattern names its nodes at both levels, and focus dims the rest", () => {
  const diff = diffGraphs(build(fixture()), undefined);
  const nodes = (level: "files" | "folders") => buildView(diff, { level }).patterns.find((p) => p.kind === "injection")!.nodes;
  assert.deepEqual(nodes("files"), ["src/data/userRepository.ts", "src/services/checkout.ts", "src/services/payment.ts"]);
  assert.deepEqual(nodes("folders"), ["src/data", "src/services"]);
  const text = toMermaid(buildView(diff, { level: "folders" }), new Set(nodes("folders")));
  assert.match(text, /class n0 dimmed/);
  assert.match(text, /linkStyle 0,1 opacity:0\.15\n/);
});

test("a pattern marks its boxes in drawing order, by name and by folder", () => {
  const graph = build(fixture());
  const diff = diffGraphs(graph, undefined);
  const nodes = ["src/services/payment.ts", "src/data", "src/data/database.ts", "src/database", "src/api/server.ts"]
    .map((path): ViewNode => ({ key: path, path, label: path, status: "unchanged", stale: false }));
  const views = patternViews(diff, nodes, (path) => path);
  const nodesOf = (kind: string) => views.find((p) => p.kind === kind)!.nodes;
  assert.deepEqual(nodesOf("layered"), ["src/services/payment.ts", "src/data", "src/data/database.ts", "src/api/server.ts"]);
  assert.deepEqual(nodesOf("singleton"), ["src/data/database.ts"]);
});

test("preparing first gives the same graph as building at once", async () => {
  const source = sourceFrom(fixture());
  const builder = new GraphBuilder([typescriptAnalyzer]);
  await builder.prepare(source);
  assert.deepEqual(builder.build(source), new GraphBuilder([typescriptAnalyzer]).build(source));
});
