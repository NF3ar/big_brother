import assert from "node:assert/strict";
import { before, test } from "node:test";
import { diffGraphs } from "../core/diff";
import { GraphBuilder } from "../core/graphBuilder";
import type { Graph } from "../core/model";
import { sourceFrom } from "../core/source";
import { buildView } from "../core/view";
import { allAnalyzers } from "./analyzers";

let build: (files: Record<string, string>) => Graph;
before(async () => {
  const builder = new GraphBuilder(await allAnalyzers());
  build = (files) => builder.build(sourceFrom(files));
});
const uses = (files: Record<string, string>) => [...build(files).uses.values()].filter((u) => u.kind !== "imports").map((u) => `${u.from} ${u.kind} ${u.to}`).sort();
const view = (now: Record<string, string>, base: Record<string, string>, path: string, showMethods: boolean) =>
  buildView(diffGraphs(build(now), build(base)), { level: "files", scope: { kind: "file", path }, showMethods });
const show = (v: ReturnType<typeof view>) => [
  v.nodes.map((n) => `${n.label}${n.status === "unchanged" ? "" : ` ${n.status}`}`),
  v.edges.map((e) => `${e.from.split("#")[1] ?? e.from} > ${e.to.split("#")[1] ?? e.to}${e.status === "unchanged" ? "" : ` ${e.status}`}`),
];

test("TypeScript methods, including inherited, private, static and field calls", () => {
  assert.deepEqual(uses({
    "base.ts": "export class Base { protected log() {} }",
    "repo.ts": "export interface Store { put(): void }\nexport class Repo { save() {} static open() { return new Repo(); } }",
    "a.ts": `import { Base } from "./base"; import { Repo, type Store } from "./repo";
class A extends Base {
  constructor(private repo: Repo, private store: Store) { super(); this.start(); }
  start = () => { this.#hidden(); this.log(); };
  #hidden() { this.repo.save(); this.store.put(); this.unknown(); this.repo.missing(); }
  log() { super.log(); Repo.open(); A.make(); [1].map(() => this.start()); }
  static make() { return new A(null!, null!); }
  other() { const o = { f() { this.start(); }, g: () => this.start() }; function f() { this.log(); } return function () { this.log(); }; }
}`,
  }), [
    "a.ts#A inherits base.ts#Base",
    "a.ts#A.constructor calls a.ts#A.start",
    "a.ts#A.log calls a.ts#A.make",
    "a.ts#A.log calls a.ts#A.start",
    "a.ts#A.log calls base.ts#Base.log",
    "a.ts#A.log calls repo.ts#Repo.open",
    "a.ts#A.make instantiates a.ts#A",
    "a.ts#A.other calls a.ts#A.start",
    "a.ts#A.private hidden calls repo.ts#Repo",
    "a.ts#A.private hidden calls repo.ts#Repo.save",
    "a.ts#A.private hidden calls repo.ts#Store",
    "a.ts#A.start calls a.ts#A.log",
    "a.ts#A.start calls a.ts#A.private hidden",
    "repo.ts#Repo.open instantiates repo.ts#Repo",
  ]);
});

test("Python methods, including inherited, super and typed fields", () => {
  assert.deepEqual(uses({
    "base.py": "class Base:\n  def log(self): ...",
    "repo.py": "class Repo:\n  def save(self): ...\n  @classmethod\n  def open(cls): cls.check()\n  @staticmethod\n  def check(): ...",
    "a.py": "from base import Base\nfrom repo import Repo\nclass A(Base):\n  def __init__(self, repo: Repo, other):\n    self.repo = repo\n    self.other = other\n  def go(self):\n    self.repo.save()\n    self.other.save()\n    self.log()\n    self.nothing()\n    Repo.open()\n  def log(self): super().log()",
  }), [
    "a.py#A inherits base.py#Base",
    "a.py#A.go calls a.py#A.log",
    "a.py#A.go calls repo.py#Repo.open",
    "a.py#A.go calls repo.py#Repo.save",
    "a.py#A.log calls base.py#Base.log",
    "repo.py#Repo.open calls repo.py#Repo.check",
  ]);
});

const code = "export class A { x = 1; one() { this.two(); help(); } two() {} three() {} }\nfunction help() {}";

test("methods appear only with the option, grouped by class", () => {
  const files = { "a.ts": code };
  assert.deepEqual(show(view(files, files, "a.ts", false)), [["A", "help()"], ["A > help"]]);
  const v = view(files, files, "a.ts", true);
  assert.deepEqual(show(v), [["A", "A.one()", "A.three()", "A.two()", "help()"], ["A.one > A.two", "A.one > help"]]);
  assert.deepEqual(v.nodes.map((n) => n.group), ["class A", "class A", "class A", "class A", "a.ts"]);
  assert.equal(v.nodes[1]!.parent, "a.ts#A");
});

test("with methods, only the method that changed is colored, and moving a call leaves the class link alone", () => {
  const moved = { "a.ts": code.replace(" help();", "").replace("three() {}", "three() { help(); }") };
  const base = { "a.ts": code };
  assert.deepEqual(show(view(moved, base, "a.ts", true)), [
    ["A", "A.one() modified", "A.three() modified", "A.two()", "help()"],
    ["A.one > A.two", "A.one > help deleted", "A.three > help added"],
  ]);
  assert.deepEqual(show(view(moved, base, "a.ts", false)), [["A modified", "help()"], ["A > help"]]);
  assert.deepEqual(show(view({ "a.ts": code.replace("x = 1", "x = 2") }, base, "a.ts", true))[0], ["A modified", "A.one()", "A.three()", "A.two()", "help()"]);
});

test("a getter with its setter is one method, in both languages", () => {
  const names = (files: Record<string, string>) => [...build(files).components.values()].filter((c) => c.kind === "method").map((c) => c.name);
  assert.deepEqual(names({ "a.ts": "class A { get x() { return 1; } set x(v) {} }" }), ["A.x"]);
  assert.deepEqual(names({ "a.py": "class A:\n  @property\n  def x(self): ...\n  @x.setter\n  def x(self, v): ..." }), ["A.x"]);
});
