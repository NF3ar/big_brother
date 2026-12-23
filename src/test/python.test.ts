import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { before, test } from "node:test";
import type { Analyzer } from "../core/analyzers/analyzer";
import { GraphBuilder } from "../core/graphBuilder";
import { isRelevantPath, sourceFrom } from "../core/source";
import { allAnalyzers } from "./analyzers";

let analyzers: Analyzer[];
before(async () => void (analyzers = await allAnalyzers()));

const build = (files: Record<string, string>) => new GraphBuilder(analyzers).build(sourceFrom(files));
const relations = (files: Record<string, string>) => [...build(files).relations.values()].map((r) => `${r.from} ${r.kind} ${r.to}`).sort();
const uses = (files: Record<string, string>) => [...build(files).uses.values()].map((r) => `${r.from} ${r.kind} ${r.to}`).sort();
const patterns = (files: Record<string, string>) => [...build(files).patterns.values()].map((p) => `${p.kind} ${p.name} ${p.confidence}`).sort();
const one = (text: string) => patterns({ "a.py": text });

function fixture(): Record<string, string> {
  const root = join(__dirname, "fixtures/python-app");
  const paths = readdirSync(root, { recursive: true, encoding: "utf8" }).map((p) => p.replaceAll("\\", "/")).filter(isRelevantPath);
  return Object.fromEntries(paths.map((p) => [p, readFileSync(join(root, p), "utf8")]));
}

test("Python fixture gives the expected relations, including one from TypeScript", () => {
  assert.deepEqual(relations(fixture()).filter((r) => !r.includes(" imports ")), [
    "shop/api/server.py calls shop/services/checkout.py#Checkout",
    "shop/api/server.py calls shop/services/payment.py#create_gateway",
    "shop/api/server.py instantiates shop/data/users.py#UserRepository",
    "shop/api/server.py instantiates shop/services/checkout.py#Checkout",
    "shop/data/users.py calls shop/data/database.py#Database",
    "shop/data/users.py instantiates shop/data/database.py#Database",
    "shop/services/checkout.py calls shop/data/users.py#UserRepository",
    "shop/services/checkout.py calls shop/services/payment.py#PaymentGateway",
    "web/client.ts http shop/api/server.py",
  ]);
});

test("Python fixture gives the same patterns as the TypeScript one", () => {
  assert.deepEqual(patterns(fixture()), [
    "adapter StripeAdapter high",
    "factory create_gateway high",
    "injection Checkout high",
    "layered api → services → data medium",
    "observer Signal high",
    "repository UserRepository high",
    "singleton Database high",
  ]);
});

test("resolves relative, aliased, dotted, submodule, wildcard and src imports", () => {
  assert.deepEqual(relations({
    "src/pkg/__init__.py": "from .core import *",
    "src/pkg/core.py": "def run(): pass",
    "src/pkg/sub/__init__.py": "",
    "src/pkg/sub/deep.py": "from .. import core as c\nfrom ...pkg.core import run\nc.run()",
    "tools/main.py": "import pkg.core\nimport pkg.sub.deep as d\nimport os, json\npkg.core.run()",
    "tools/helper.py": "try:\n  from main import x\nexcept ImportError:\n  import missing",
  }), [
    "src/pkg/__init__.py imports src/pkg/core.py",
    "src/pkg/sub/deep.py calls src/pkg/core.py#run",
    "src/pkg/sub/deep.py imports src/pkg/core.py",
    "tools/helper.py imports tools/main.py",
    "tools/main.py calls src/pkg/core.py#run",
    "tools/main.py imports src/pkg/core.py",
    "tools/main.py imports src/pkg/sub/deep.py",
  ]);
});

test("a package does not mistake a neighbour for the standard library", () => {
  assert.deepEqual(relations({ "app/__init__.py": "", "app/logging.py": "", "app/a.py": "import logging" }), []);
});

test("records which class or function uses what, inside and across files", () => {
  assert.deepEqual(uses({
    "a.py": "from b import Base, helper\nclass A(Base):\n  def go(self): helper(); local()\n@helper\ndef local(): return A()\nlocal()",
    "b.py": "class Base: pass\ndef helper(): pass",
  }), [
    "a.py calls a.py#local",
    "a.py imports b.py",
    "a.py#A inherits b.py#Base",
    "a.py#A.go calls a.py#local",
    "a.py#A.go calls b.py#helper",
    "a.py#local calls b.py#helper",
    "a.py#local instantiates a.py#A",
  ]);
});

test("matches Flask and FastAPI routes and events by literal name", () => {
  assert.deepEqual(relations({
    "s.py": 'from flask import Flask, Blueprint\nfrom fastapi import APIRouter\napp = Flask("a")\nbp = Blueprint("b", "b")\nrouter = APIRouter()\napp.register_blueprint(bp)\napp.include_router(router)\n@bp.route("/a", methods=["GET", "POST"])\ndef a(): pass\n@router.get("/b")\ndef b(): pass\n@sio.on("user:new")\ndef c(): pass',
    "c.py": 'client.post("/a?x=1")\nrequests.put("/a")\nsession.get(f"/{x}")\nd.get("/b")',
    "e.py": 'sio.emit("user:new")\nsio.emit("error")',
  }), ["c.py http s.py", "e.py event s.py"]);
});

test("Python look-alikes are rejected", () => {
  assert.deepEqual(one("class A: pass\na = A()"), ["singleton A low"]);
  assert.deepEqual(one("class A: pass\na = A()\nb = A()"), []);
  assert.deepEqual(one("class A:\n  _i = None\n  @classmethod\n  def get(cls):\n    if not cls._i: cls._i = cls()\n    return cls._i"), ["singleton A medium"]);
  assert.deepEqual(one("class A:\n  def __new__(cls, x):\n    return super().__new__(cls)"), []);
  assert.deepEqual(one("from collections import OrderedDict\nclass B: pass\nclass C(B):\n  def __init__(self): self.d = OrderedDict()\n  def a(self): self.d.clear()"), []);
  assert.deepEqual(one("class S:\n  def __init__(self): self.items = []\n  def add(self, x): self.items.append(x)\n  def draw(self):\n    for x in self.items: x.draw()"), []);
  assert.deepEqual(one("class Options: size = 1\nclass A:\n  def __init__(self, o: Options): self.o = o"), []);
  assert.deepEqual(patterns({ "test_a.py": "class A: pass\na = A()", "conftest.py": "class A: pass\na = A()" }), []);
});

test("understands dataclasses, Protocol, Optional and text annotations", () => {
  const dep = "from typing import Optional, Protocol\nfrom dataclasses import dataclass\nclass Dep(Protocol):\n  def run(self): ...\n";
  assert.deepEqual(one(dep + "@dataclass\nclass A:\n  dep: Dep\n  size: int = 1"), ["injection A high"]);
  assert.deepEqual(one(dep + "class A:\n  def __init__(self, dep: Optional['Dep'] = None): self.dep = dep or make()"), ["injection A high"]);
  assert.deepEqual(one(dep + "class A:\n  def __init__(self, dep: 'Dep | None'): self.size = 1"), []);
});

test("unfinished Python is marked stale, and odd text does not break the parser", () => {
  assert.equal(build({ "a.py": "def f(:\n  x" }).components.get("a.py")?.stale, true);
  for (const text of ["", "\n\n", "é = 'ü'\nclass Ñ: pass", "class A(): x: int", "from . import (a,\n b)", "import", "async def f(): await g()"]) build({ "a.py": text });
});
