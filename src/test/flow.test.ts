import assert from "node:assert/strict";
import { before, test } from "node:test";
import type { Analyzer } from "../core/analyzers/analyzer";
import { buildFlow } from "../core/flow/flow";
import { allAnalyzers } from "./analyzers";

let analyzers: Analyzer[];
before(async () => {
  analyzers = await allAnalyzers();
});
const flow = (path: string, text: string, symbol = "f") => {
  const { steps, links } = buildFlow(analyzers.find((a) => a.handles(path))!.flow(path, text, symbol));
  return links.map((l) => `${steps[l.from]!.text} >${l.label ? ` ${l.label} >` : ""} ${steps[l.to]!.text}`);
};

test("branches, loops, break and continue", () => {
  const expected = ["f(xs) > for x of xs", "for x of xs > next > x < 0", "x < 0 > no > x > 9", "x > 9 > no > use(x)",
    "use(x) > for x of xs", "x < 0 > yes > for x of xs", "for x of xs > done > return 1", "x > 9 > yes > return 1"];
  assert.deepEqual(flow("a.ts", `function f(xs: number[]) {
    for (const x of xs) { if (x < 0) continue; if (x > 9) { break; } use(x); }
    return 1; }`), expected);
  assert.deepEqual(flow("a.py", `def f(xs):
    """Docs."""
    for x in xs:
        if x < 0:
            continue
        if x > 9:
            break
        use(x)
    return 1`), expected.map((e) => e.replaceAll("x of xs", "x in xs")));
});

test("endless, do-while and labelled loops", () => {
  assert.deepEqual(flow("a.ts", "const f = () => { while (true) { if (done()) return; } }"),
    ["f() > while true", "while true > done()", "done() > yes > return", "done() > no > while true"]);
  assert.deepEqual(flow("a.ts", "function f() { do { a(); } while (b); c(); }"),
    ["f() > repeat", "repeat > a()", "a() > while b", "while b > yes > repeat", "while b > no > c()", "c() > End"]);
  assert.deepEqual(flow("a.ts", "function f() { out: for (const a of as) for (const b of bs) if (b) break out; else continue out; }"),
    ["f() > for a of as", "for a of as > next > for b of bs", "for b of bs > next > b", "for b of bs > done > for a of as",
      "b > no > for a of as", "for a of as > done > End", "b > yes > End"]);
});

test("switch falls through in TypeScript and not in Python", () => {
  assert.deepEqual(flow("a.ts", "function f(x) { switch (x) { case 1: case 2: a(); case 3: b(); break; default: c(); } }"),
    ["f(x) > x", "x > 2 > a()", "x > 1 > a()", "x > 3 > b()", "a() > b()", "x > otherwise > c()", "c() > End", "b() > End"]);
  assert.deepEqual(flow("a.py", "def f(x):\n  match x:\n    case 1: a()\n    case [y] if y: b()\n  c()"),
    ["f(x) > match x", "match x > 1 > a()", "match x > [y] if y > b()", "a() > c()", "b() > c()", "match x > otherwise > c()", "c() > End"]);
});

test("errors go to the handler that catches them, and finally always runs", () => {
  assert.deepEqual(flow("a.ts", "function f() { try { if (x) throw new E(); return a(); } catch (e) { b(); } finally { c(); } d(); }"),
    ["f() > try", "try > x", "x > yes > throw new E()", "x > no > return a()", "try > on error > b()", "throw new E() > b()",
      "b() > c()", "return a() > c()", "c() > d()", "c() > after return > End", "d() > End"]);
  assert.deepEqual(flow("a.py", `def f():
  try:
    raise KeyError("x")
  except (ValueError, OSError):
    a()
  except KeyError as e:
    b()
  except Exception:
    c()
  else:
    d()`), ["f() > try", "try > raise KeyError(\"x\")", "try > except (ValueError, OSError) > a()", "raise KeyError(\"x\") > if it matches > a()",
    "try > except KeyError as e > b()", "raise KeyError(\"x\") > b()", "try > except Exception > c()", "d() > End", "a() > End", "b() > End", "c() > End"]);
  assert.deepEqual(flow("a.py", "def f():\n  try:\n    a()\n  finally:\n    b()"),
    ["f() > try", "try > a()", "a() > b()", "try > on error > b()", "b() > after an error > The error continues", "b() > End"]);
});

test("elif, loop else, with, nested definitions and expression bodies", () => {
  assert.deepEqual(flow("a.py", `def f(a):
  def g(): return 2
  with open(a) as h:
    for x in h:
      if x: break
      elif a: return
    else:
      n()`), ["f(a) > define g()", "define g() > with open(a) as h", "with open(a) as h > for x in h", "for x in h > next > x", "x > no > a", "a > yes > return",
    "a > no > for x in h", "for x in h > done > n()", "n() > End", "x > yes > End"]);
  assert.deepEqual(flow("a.ts", "const f = (a) => a + 1;"), ["f(a) > return a + 1"]);
});

test("methods, constructors, accessors and private names", () => {
  const text = "class A { constructor(b) { this.b = b; } get v() { return 1; } set v(x) { s(x); } #p() { q(); } r = () => { t(); }; }";
  assert.deepEqual(flow("a.ts", text, "A.constructor"), ["constructor(b) > this.b = b", "this.b = b > End"]);
  assert.deepEqual(flow("a.ts", text, "A.v"), ["get v() > return 1", "set v(x) > s(x)", "s(x) > End"]);
  assert.deepEqual(flow("a.ts", text, "A.#p"), ["#p() > q()", "q() > End"]);
  assert.deepEqual(flow("a.ts", text, "A.r"), ["r() > t()", "t() > End"]);
  assert.deepEqual(flow("a.py", "class A:\n  @x\n  def m(self): a()", "A.m"), ["m(self) > a()", "a() > End"]);
  assert.deepEqual(flow("a.ts", text, "A.missing"), []);
});
