import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, test } from "node:test";
import { diffGraphs } from "../core/diff";
import { GraphBuilder } from "../core/graphBuilder";
import { nodeText } from "../core/mermaid";
import type { Graph } from "../core/model";
import { checkPlan } from "../core/plans/check";
import { editPlanBlock, parsePlan, type Plan } from "../core/plans/planFile";
import { sourceFrom } from "../core/source";
import { buildView, type Scope } from "../core/view";
import { Architecture } from "../git/architecture";
import { allAnalyzers } from "./analyzers";

let build: (files: Record<string, string>) => Graph;
before(async () => {
  const analyzers = await allAnalyzers();
  build = (files) => new GraphBuilder(analyzers).build(sourceFrom(files), true);
});
const uses = (files: Record<string, string>) => [...build(files).uses.values()].filter((u) => u.kind !== "imports").map((u) => `${u.from} ${u.kind} ${u.to}`).sort();
const http = (files: Record<string, string>) => uses(files).filter((u) => u.includes(" http "));
const requests = (...paths: string[]) => ({ "web.ts": paths.map((p, i) => `function r${i}() { fetch("${p}"); }`).join("\n") });
const view = (now: Record<string, string>, base: Record<string, string>, scope: Scope, showMethods = false) =>
  buildView(diffGraphs(build(now), build(base)), { level: "files", scope, showMethods });
const labels = (v: ReturnType<typeof view>) => v.nodes.map((n) => `${nodeText(n)}${n.status === "unchanged" ? "" : ` ${n.status}`}`);
const FAST = "from fastapi import APIRouter, FastAPI\n";

test("a router named like a client does not send requests", () => {
  assert.deepEqual(http({
    "users.py": 'from flask import Blueprint\napi = Blueprint("u", __name__, url_prefix="/users")\n@api.get("/")\ndef users(): ...',
    "main.py": 'from flask import Flask\nfrom users import api\napp = Flask("x")\napp.register_blueprint(api)\n@app.get("/")\ndef home(): ...',
    "extra.py": 'from users import api\n@api.get("/more")\ndef more(): ...\napi.get("/")',
    ...requests("/users", "/users/more"),
  }), ["web.ts#r0 http users.py#users", "web.ts#r1 http extra.py#more"]);
  assert.deepEqual(http({
    "r.ts": 'import { Router } from "express"; export const api = Router(); api.get("/", h);',
    "s.ts": 'import express from "express"; import { api } from "./r"; const app = express(); app.get("/", h); app.use("/v1", api); api.get("/x", h);',
    ...requests("/v1", "/v1/x"),
  }), ["web.ts#r0 http r.ts", "web.ts#r1 http s.ts"]);
});

test("routes on a router that is not understood are left out", () => {
  const route = '@router.get("/a")\ndef a(): ...';
  assert.deepEqual(http({ "s.py": `from lib import make\nrouter = make("/v2")\n${route}`, ...requests("/a", "/v2/a") }), []);
  assert.deepEqual(http({ "s.py": `${FAST}class R:\n  def __init__(self):\n    self.router = APIRouter(prefix="/v2")\n    self.router.get("/a")(self.a)`, ...requests("/a") }), []);
  assert.deepEqual(http({ "u.py": `${FAST}router = APIRouter()\n${route}`, "m.py": `${FAST}import u\napp = FastAPI()\nfor r in [u.router]:\n  app.include_router(r, prefix="/api")`, ...requests("/a") }), []);
  assert.deepEqual(http({ "s.py": 'def setup(app):\n  @app.get("/a")\n  def a(): ...', ...requests("/a") }), ["web.ts#r0 http s.py#setup"]);
});

test("Django routes need a known root, and translated URLs keep their language part", () => {
  const files = {
    "config/__init__.py": "", "config/settings.py": 'ROOT_URLCONF = "config.urls"',
    "config/urls.py": 'from django.conf.urls.i18n import i18n_patterns\nfrom django.urls import include, path\nurlpatterns = i18n_patterns(path("a/", include("shop.urls")))',
    "shop/__init__.py": "", "shop/views.py": "def b(r): ...",
    "shop/urls.py": 'from django.urls import path\nfrom . import views\nurlpatterns = [path("b", views.b)]',
    "web.ts": 'function x() { fetch(`/${lang}/a/b`); }\nfunction y() { fetch("/b"); }\nfunction z() { fetch("/a/b"); }',
  };
  assert.deepEqual(http(files), ["web.ts#x http shop/views.py#b"]);
  const both = { ...files, "config/urls.py": files["config/urls.py"].replace('urls")))', 'urls")), prefix_default_language=False)') };
  assert.deepEqual(http(both), ["web.ts#x http shop/views.py#b", "web.ts#z http shop/views.py#b"]);
  assert.deepEqual(http({ ...files, "config/settings.py": "" }), []);
});

test("a prefix constant counts only when it has one value and is not hidden by a local name", () => {
  const app = (setup: string) => ({ "s.py": `${FAST}${setup}\napp = FastAPI()\napp.include_router(router)\n@router.get("/a")\ndef a(): ...`, ...requests("/api/a", "/api/v1/a") });
  assert.deepEqual(http(app('P = "/api"\nrouter = APIRouter(prefix=P)')), ["web.ts#r0 http s.py#a"]);
  assert.deepEqual(http(app('P = "/api"\nP += "/v1"\nrouter = APIRouter(prefix=P)')), []);
  assert.deepEqual(http(app('P = "/api"\nif x:\n  P = "/b"\nrouter = APIRouter(prefix=P)')), []);
  assert.deepEqual(http(app('P = "/api"\ndef f():\n  global P\n  P = "/b"\nrouter = APIRouter(prefix=P)')), []);
  assert.deepEqual(http({ "s.py": `${FAST}P = "/api"\ndef mk(P):\n  app = FastAPI()\n  router = APIRouter(prefix=P)\n  @router.get("/a")\n  def a(): ...\n  app.include_router(router)`, ...requests("/api/a") }), []);
});

test("routers with the same name are kept apart by function", () => {
  const make = (name: string, route: string) => `def ${name}():\n  app = FastAPI()\n  router = APIRouter(prefix="/${name}")\n  @router.get("/${route}")\n  def h(): ...\n  app.include_router(router)\n`;
  assert.deepEqual(http({ "s.py": FAST + make("one", "a") + make("two", "b"), ...requests("/one/a", "/two/b", "/one/b") }),
    ["web.ts#r0 http s.py#one", "web.ts#r1 http s.py#two"]);
  assert.deepEqual(http({ "s.py": `${FAST}app = FastAPI()\nif x:\n  router = APIRouter(prefix="/a")\nelse:\n  router = APIRouter(prefix="/b")\n@router.get("/c")\ndef c(): ...\napp.include_router(router)`, ...requests("/a/c", "/b/c") }), []);
});

test("Express routers get the prefix they are mounted under", () => {
  const app = (mount: string) => ({
    "app.js": `const express = require("express"); const users = require("./users"); const API = "/api"; const app = express(); ${mount}`,
    "users.js": 'const express = require("express"); const router = express.Router(); router.get("/x", h); module.exports = router;',
    ...requests("/x", "/api/x"),
  });
  assert.deepEqual(http(app('app.use("/api", users);')), ["web.ts#r1 http users.js"]);
  assert.deepEqual(http(app("app.use(API, auth(), users);")), ["web.ts#r1 http users.js"]);
  assert.deepEqual(http(app('app.use("/api", require("./users"));')), ["web.ts#r1 http users.js"]);
  assert.deepEqual(http(app("app.use(users);")), ["web.ts#r0 http users.js"]);
  assert.deepEqual(http(app("app.use(config.prefix, users);")), []);
  assert.deepEqual(http(app("")), []);
});

test("a file that is nested too deeply does not stop the others", () => {
  const long = Array(20_000).fill("'a'").join("+");
  for (const path of ["big.ts", "big.py"]) {
    const files = { [path]: `x = ${long}`, "a.ts": "export function a() {}" };
    const graph = build(files);
    assert.ok(graph.components.has("a.ts#a"));
    const node = buildView(diffGraphs(graph, undefined), { level: "files" }).nodes.find((n) => n.key === path)!;
    assert.equal(nodeText(node), `${path.endsWith(".py") ? "PY" : "TS"} ${path} (too complex to analyze)`);
  }
});

test("adding the first method or deleting the last leaves the class uncolored", () => {
  const pairs = [["a.ts", "class A { x=1; }", "class A { x=1; m(){} }"], ["a.py", "class A:\n  x = 1", "class A:\n  x = 1\n  def m(self): ..."]] as const;
  for (const [path, without, withOne] of pairs) {
    const scope: Scope = { kind: "file", path };
    assert.deepEqual(labels(view({ [path]: withOne }, { [path]: without }, scope, true)), ["Ⓒ A", "[+] ⓜ A.m() added"]);
    assert.deepEqual(labels(view({ [path]: without }, { [path]: withOne }, scope, true)), ["Ⓒ A", "[-] ⓜ A.m() deleted"]);
  }
});

test("a default-exported function is found by its name", () => {
  assert.deepEqual(uses({
    "App.tsx": "export default function App() { return null; }", "main.tsx": 'import Root from "./App"; function go() { Root(); }',
  }), ["main.tsx#go calls App.tsx#App"]);
});

test("a local name hides an import or a symbol, but a local import does not", () => {
  const py = (body: string) => uses({ "user.py": "def save(): ...", "a.py": `import user\nfrom user import save\n${body}` });
  assert.deepEqual(py("def f(user): user.save()"), []);
  assert.deepEqual(py("def f():\n  save = 1\n  save()"), []);
  assert.deepEqual(py("def f(): return [save() for save in xs]"), []);
  assert.deepEqual(py("def f(x=save()): ..."), ["a.py#f calls user.py#save"]);
  assert.deepEqual(py("def f():\n  from user import save\n  save()"), ["a.py#f calls user.py#save"]);
  assert.deepEqual(py("def f():\n  user.save()"), ["a.py#f calls user.py#save"]);
  const ts = (body: string) => uses({ "b.ts": "export function b() {}", "a.ts": `import { b } from "./b"; function load() {}\n${body}` });
  assert.deepEqual(ts("function f(load: () => void, { b }: any) { load(); b(); }"), []);
  assert.deepEqual(ts("function f() { { const b = 1 as any; b(); } b(); for (const load of xs) load(); }"), ["a.ts#f calls b.ts#b"]);
  assert.deepEqual(ts("class C { m(b: any) { b(); [1].map((load: any) => load()); } }"), []);
  assert.deepEqual(uses({ "b.js": "exports.b = 1; function b() {}", "a.js": 'function f() { const { b } = require("./b"); b(); }' }), ["a.js#f calls b.js#b"]);
});

test("fetch reads a quoted method and gives up on a computed one", () => {
  const files = (options: string) => ({ "s.ts": 'function g(app) { app.get("/x", h); }\nfunction p(app) { app.post("/x", h); }', "c.ts": `fetch("/x", ${options});` });
  assert.deepEqual(http(files('{ "method": "POST" }')), ["c.ts http s.ts#p"]);
  assert.deepEqual(http(files("{ [k]: 'POST' }")), []);
});

test("aliases from referenced tsconfig files are followed for the files they cover", () => {
  const files = {
    "tsconfig.json": '{"files":[],"references":[{"path":"./tsconfig.app.json"},{"path":"./tsconfig.node.json"}]}',
    "tsconfig.app.json": '{"compilerOptions":{"paths":{"@/*":["./src/*"]}},"include":["src"]}',
    "tsconfig.node.json": '{"compilerOptions":{"paths":{"@/*":["./tools/*"]}},"include":["tools"]}',
    "src/a.ts": 'import { b } from "@/b"; b();', "src/b.ts": "export function b() {}",
    "tools/a.ts": 'import { b } from "@/b"; b();', "tools/b.ts": "export function b() {}",
  };
  assert.deepEqual(uses(files), ["src/a.ts calls src/b.ts#b", "tools/a.ts calls tools/b.ts#b"]);
});

test("a changed or broken file never looks untouched from inside", () => {
  const scope: Scope = { kind: "file", path: "a.ts" };
  const base = { "a.ts": "export const x = 1; function f() {}" };
  assert.deepEqual(labels(view({ "a.ts": "export const x = 2; function f() {}" }, base, scope)), ["[~] ▤ (top-level code) modified", "ⓕ f()"]);
  assert.ok(labels(view({ "a.ts": "function f({" }, base, scope)).some((l) => l.includes("(syntax error)")));
  assert.deepEqual(labels(view(base, base, scope)), ["ⓕ f()"]);
  assert.deepEqual(labels(view({ "a.ts": "function f() {}" }, {}, scope)), ["[+] ⓕ f() added"]);
});

test("a built module is marked on its files instead of drawn again", () => {
  const plan: Plan = { slug: "b", kind: "module", name: "Billing", path: "src/a/billing", status: "building", connections: [] };
  const files = { "src/a/billing/deep/x.ts": "", "src/a/billing/y.ts": "", "src/other/z.ts": "" };
  const marked = (code: Record<string, string>, level: "files" | "folders", scope?: Scope) => {
    const graph = build(code);
    const v = buildView(diffGraphs(graph, undefined), { level, ...(scope && { scope }) }, [{ slug: "b", plan, check: checkPlan(plan, graph) }]);
    return v.nodes.filter((n) => n.plan).map((n) => `${n.path ?? "planned"}`);
  };
  assert.deepEqual(marked(files, "files"), ["src/a/billing/deep/x.ts", "src/a/billing/y.ts"]);
  assert.deepEqual(marked(files, "folders"), ["src/a/billing", "src/a/billing/deep"]);
  assert.deepEqual(marked(files, "files", { kind: "folder", path: "src" }), ["src/a"]);
  assert.deepEqual(marked(files, "files", { kind: "folder", path: "src/other" }), []);
  assert.deepEqual(marked({ "src/other/z.ts": "" }, "files"), ["planned"]);
});

test("layers are found next to files outside the source folder", () => {
  const layers = {
    "src/ui/a.ts": 'import { b } from "../services/b"; b();', "src/services/b.ts": 'import { c } from "../data/c"; export function b() { c(); }',
    "src/data/c.ts": "export function c() {}",
  };
  const kinds = (files: Record<string, string>) => [...build(files).patterns.values()].filter((p) => p.kind === "layered").map((p) => p.participants.map((x) => x.path));
  const expected = [["src/ui", "src/services", "src/data"]];
  assert.deepEqual(kinds(layers), expected);
  assert.deepEqual(kinds({ ...layers, "vite.config.ts": "export default {}", "scripts/run.ts": "" }), expected);
  assert.deepEqual(kinds({ ...layers, "main.ts": 'import "./src/ui/a";' }), expected);
});

test("removing a connection leaves another one to the same path", () => {
  const text = "---\nkind: module\nname: A\npath: a\nstatus: draft\nconnections:\n  - to: b\n    kind: calls\n    note: keep\n  - to: b\n    kind: event\n  - to: b\n---\n";
  const after = (kind?: "event" | "calls") => {
    const file = parsePlan("a", editPlanBlock(text, { remove: { to: "b", ...(kind && { kind }) } }).block);
    assert.ok("plan" in file);
    return file.plan.connections;
  };
  assert.deepEqual(after("event"), [{ to: "b", kind: "calls", note: "keep" }, { to: "b" }]);
  assert.deepEqual(after(), [{ to: "b", kind: "calls", note: "keep" }, { to: "b", kind: "event" }]);
});

test("files and folders that cannot be read are skipped, and never shown as deleted", async (t) => {
  if (process.getuid?.() === 0) return t.skip("root can read everything");
  const root = mkdtempSync(join(tmpdir(), "big-brother-"));
  t.after(() => {
    chmodSync(join(root, "locked"), 0o700);
    rmSync(root, { recursive: true, force: true });
  });
  mkdirSync(join(root, "locked"));
  writeFileSync(join(root, "a.ts"), "1");
  writeFileSync(join(root, "b.ts"), "1");
  chmodSync(join(root, "locked"), 0);
  const skipped: string[] = [];
  const architecture = new Architecture(root, await allAnalyzers(), (path) => skipped.push(path));
  assert.deepEqual([...(await architecture.snapshot()).graph.components.keys()], ["a.ts", "b.ts"]);
  assert.deepEqual(skipped, ["locked"]);
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: root, stdio: "pipe" });
  git("init", "-q");
  git("add", "a.ts", "b.ts");
  git("commit", "-qm", "x");
  chmodSync(join(root, "b.ts"), 0);
  const { diff } = await architecture.snapshot();
  assert.equal(diff.components.get("b.ts")?.status, "unchanged");
  assert.deepEqual(skipped.slice(-1), ["b.ts"]);
});
