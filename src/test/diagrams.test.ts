import assert from "node:assert/strict";
import { before, test } from "node:test";
import { JSDOM } from "jsdom";
import type { Analyzer } from "../core/analyzers/analyzer";
import { buildClassView, buildDataFlowView, buildFlowView, buildStructureView } from "../core/diagrams";
import { diffGraphs } from "../core/diff";
import { buildFlow } from "../core/flow/flow";
import { GraphBuilder } from "../core/graphBuilder";
import type { GraphDiff } from "../core/model";
import { edgeText, groupFolders, nodeText, toMermaid } from "../core/mermaid";
import { fileRole, folderRole, ROLES } from "../core/roles";
import { sourceFrom } from "../core/source";
import { buildView, type Scope, type View } from "../core/view";
import { allAnalyzers } from "./analyzers";

type Files = Record<string, string>;
let analyzers: Analyzer[];
let diff: (now: Files, base?: Files) => GraphDiff;
let parse: (text: string) => Promise<unknown>;
before(async () => {
  analyzers = await allAnalyzers();
  const builder = new GraphBuilder(analyzers);
  diff = (now, base = now) => diffGraphs(builder.build(sourceFrom(now)), builder.build(sourceFrom(base)));
  const { window } = new JSDOM("");
  Object.assign(globalThis, { window, document: window.document });
  const mermaid = (await import("mermaid")).default;
  parse = (text) => mermaid.parse(text);
});
const whole = { level: "files" as const };
const within = (kind: Scope["kind"], path: string) => ({ ...whole, scope: { kind, path } });
const show = async (view: View) => {
  await parse(toMermaid(view));
  const label = new Map(view.nodes.map((n) => [n.key, n.label]));
  return {
    nodes: view.nodes.map(nodeText),
    edges: view.edges.map((e) => `${label.get(e.from)} ${e.line ? `${e.line} ` : ""}> ${label.get(e.to)}${edgeText(e) ? `: ${edgeText(e)}` : ""}`),
    members: Object.fromEntries(view.nodes.filter((n) => n.members).map((n) => [n.label, n.members!.map((m) => `${m.sign}${m.text}${m.suffix}${m.status === "unchanged" ? "" : ` ${m.status}`}`)])),
  };
};

const SHOP: Files = {
  "repo.ts": `export interface User { id: string; tags: Map<string, User[]> }
export interface Store { find(id: string): User | undefined; save(user: User): Promise<void> }
export class UserRepository implements Store {
  static count = 0;
  #rows = new Map<string, User>();
  find(id: string): User | undefined { return this.#rows.get(id); }
  async save(user: User): Promise<void> { this.#rows.set(user.id, user); }
}`,
  "service.ts": `import { UserRepository, type Store, type User } from "./repo";
export abstract class Base { protected abstract run(): void; protected log(text: string) { return text; } }
export class Mailer { send(to: string) { fetch("https://mail.example.com/v1/send?x=1", { method: "POST" }); } }
export class Service extends Base {
  private mailer = new Mailer();
  constructor(private readonly store: Store) { super(); }
  run(): void { this.register("a"); }
  register(id: string): User | undefined { this.mailer.send(id); return this.store.find(id); }
}
export function main() { new Service(new UserRepository()).run(); }`,
};

test("class diagram: members, inheritance, holding, owning and using", async () => {
  const { nodes, edges, members } = await show(buildClassView(diff(SHOP), whole));
  assert.deepEqual(nodes, ["Store", "User", "UserRepository", "Base", "Mailer", "Service"]);
  assert.deepEqual(edges, [
    "User holds > User: tags",
    "UserRepository implements > Store",
    "Service holds > Store: store",
    "Service extends > Base",
    "Service owns > Mailer: mailer",
  ]);
  assert.deepEqual(members, {
    Store: ["+find(id): User | undefined*", "+save(user)*"],
    User: ["+id: string", "+tags: Map<string, User[]>"],
    UserRepository: ["+count$", "-#rows", "+find(id): User | undefined", "+save(user)"],
    Base: ["#run()*", "#log(text)"],
    Mailer: ["+send(to)"],
    Service: ["-mailer", "-store: Store", "+create(store)", "+run()", "+register(id): User | undefined"],
  });
});

test("class diagram: Python classes, and changes to single members", async () => {
  const base = {
    "a.py": `from abc import ABC, abstractmethod
from dataclasses import dataclass
from enum import Enum
class Color(Enum):
  RED = 1
@dataclass
class Item:
  name: str
  color: Color
class Gateway(ABC):
  @abstractmethod
  def pay(self, amount: int) -> bool: ...
class Cart(Gateway):
  def __init__(self, gateway: Gateway):
    self.items: list[Item] = []
    self._gateway = gateway
  def pay(self, amount: int) -> bool:
    return self._gateway.pay(amount)
  @staticmethod
  def empty(): return 1`,
  };
  const { nodes, edges, members } = await show(buildClassView(diff(base), whole));
  assert.deepEqual(nodes, ["Cart", "Color", "Gateway", "Item"]);
  assert.deepEqual(edges, ["Cart extends > Gateway", "Cart holds > Gateway: _gateway", "Cart holds > Item: items", "Item holds > Color: color"]);
  assert.deepEqual(members["Cart"], ["+items: list[Item]", "-_gateway: Gateway", "+create(gateway)", "+pay(amount): bool", "+empty()$"]);
  assert.deepEqual(members["Gateway"], ["+pay(amount): bool*"]);
  const now = { "a.py": base["a.py"].replace("return self._gateway.pay(amount)", "return True").replace("  name: str", "  name: str\n  size: int").replace("  def empty(): return 1", "  def full(): return 1") };
  const changed = await show(buildClassView(diff(now, base), whole));
  assert.deepEqual(changed.members["Item"], ["+name: str", "+size: int added", "+color: Color"]);
  assert.deepEqual(changed.members["Cart"], ["+items: list[Item]", "-_gateway: Gateway", "+create(gateway)", "+pay(amount): bool modified", "+full()$ added", "+empty()$ deleted"]);
});

test("class diagram: a scope shows related outside classes without members", async () => {
  const view = buildClassView(diff(SHOP), within("file", "service.ts"));
  assert.deepEqual(view.nodes.filter((n) => n.isOutside).map((n) => [n.label, n.members]), [["Store", undefined], ["UserRepository", undefined]].slice(0, 1));
  assert.equal(buildClassView(diff(SHOP), { ...within("file", "service.ts"), hideOutside: true }).nodes.length, 3);
});

test("structure chart: calls from the top down, with what is passed and returned", async () => {
  const { nodes, edges } = await show(buildStructureView(diff(SHOP), whole));
  assert.equal(nodes[0], "main()");
  assert.deepEqual(edges.sort(), [
    "Service > Mailer", "Service.register() > Mailer.send(): ↓ to", "Service.register() > Store", "Service.run() > Service.register(): ↓ id  ↑ User | undefined",
    "main() > Service: ↓ store", "main() > Service.run()", "main() > UserRepository",
  ].sort());
  const outside = buildStructureView(diff(SHOP), within("file", "repo.ts"));
  assert.deepEqual(outside.nodes.map((n) => [n.label, n.isOutside === true]), [["Service.register()", true], ["main()", true], ["Store", false], ["UserRepository", false]]);
  const many: Files = {};
  for (let i = 0; i < 130; i++) many[`m${i % 3}.ts`] = (many[`m${i % 3}.ts`] ?? "") + `export function f${i}() { ${i > 2 ? `f${i - 3}();` : ""} }\n`;
  many["main.ts"] = 'import { f129 } from "./m0"; f129();';
  const big = buildStructureView(diff(many), whole);
  assert.deepEqual([big.nodes.map((n) => n.label), big.notice?.slice(0, 18)], [["main.ts", "m0.ts"], "Too many functions"]);
});

test("data flow: outside systems, stores, requests and unread data", async () => {
  const files: Files = {
    "api.py": `from fastapi import FastAPI
import redis
import requests
from users import UserRepository
app = FastAPI()
cache = redis.Redis()
@app.get("/users/{id}")
def show(id: str) -> dict:
  return load(id)
@app.post("/buy")
def buy(id: str): ...
def load(id: str) -> dict:
  cache.get(id)
  requests.get("https://api.stripe.com/v1/charges")
  with open("a.txt", "w") as f: f.write(id)
  open("b.txt")
  return UserRepository().find(id)
def tick(): idle()
def idle(): pass`,
    "users.py": "class User: ...\nclass UserRepository:\n  def find(self, id: str) -> User: ...\n  def save(self, user: User) -> None: ...",
    "web.ts": 'import { readFileSync } from "node:fs";\nexport async function get(id: string) { return fetch(`/users/${id}`); }\nexport const conf = () => readFileSync("x");\nlocalStorage.setItem("token", "1");',
  };
  const { nodes, edges } = await show(buildDataFlowView(diff(files), within("file", "api.py")));
  assert.deepEqual(nodes, ["(top-level code)", "buy()", "load()", "show()", "HTTP client", "api.stripe.com", "Files", "Redis", "UserRepository", "web.ts"]);
  assert.ok(edges.includes("web.ts > show(): GET /users/{}"));
  assert.ok(edges.includes("HTTP client > buy(): POST /buy"));
  assert.ok(edges.includes("load() > api.stripe.com: GET /v1/charges"));
  assert.ok(edges.includes("load() > Files") && edges.includes("Files > load()"));
  assert.ok(edges.includes("show() > load(): id") && edges.includes("load() > show(): dict"));
  assert.ok(!edges.some((e) => e.includes("idle")));
  const all = await show(buildDataFlowView(diff(files), whole));
  assert.ok(all.edges.includes("Files > web.ts") && all.edges.includes("web.ts > Browser storage: token"));
  assert.ok(all.edges.includes("api.py twoWay > Redis"), all.edges.join("\n"));
  const added = buildDataFlowView(diff(files, { ...files, "web.ts": "" }), whole);
  assert.equal(added.nodes.find((n) => n.label === "Browser storage")?.status, "added");
});

test("flowchart: added, changed and removed steps", async () => {
  const flow = (text: string) => buildFlow(analyzers[0]!.flow("a.ts", text, "f"));
  const before = "export function f(x) { log(x); if (x > 1) { a(); } b(); return 1; }";
  const after = "export function f(x) { if (x > 2) { a(); } b(); c(); return 1; }";
  const view = buildFlowView(diff({ "a.ts": after }, { "a.ts": before }), "a.ts#f", flow(after), flow(before), whole);
  const shown = await show(view);
  assert.deepEqual(shown.nodes, ["f(x)", "[~] x > 2", "a()", "b()", "[+] c()", "return 1", "[-] log(x)"]);
  assert.deepEqual(view.edges.filter((e) => e.status === "added").map((e) => `${e.from} ${e.to}`), ["step:0 step:1", "step:3 step:4", "step:4 step:5"]);
  assert.equal(shown.edges.at(-1), "f(x) removed > log(x): removed");
  const gone = buildFlowView(diff({ "a.ts": "" }, { "a.ts": before }), "a.ts#f", flow(""), flow(before), whole);
  assert.ok(gone.nodes.every((n) => n.status === "deleted"));
});

test("text from the code cannot break a diagram", async () => {
  const text = 'class A { "x;y" = 1; m = new Map<string, () => void>(); go(a: { b: "%%{init}%%" }): `a${string}` | "}" { if (a.b === "\\"]--> `<b>" ) { x("%% note"); } return "end"; } }';
  const d = diff({ "a.ts": text });
  await show(buildClassView(d, whole));
  await show(buildFlowView(d, "a.ts#A.go", buildFlow(analyzers[0]!.flow("a.ts", text, "A.go")), { steps: [], links: [] }, whole));
});

test("file and folder types", () => {
  assert.deepEqual(["a.ts", "a.jsx", "a.py", "a.test.ts", "tests/a.py", "test_a.py", "contest.ts"].map(fileRole), ["typescript", "javascript", "python", "test", "test", "test", "typescript"]);
  assert.deepEqual(["src", "src/tests", "latest"].map(folderRole), ["folder", "testFolder", "folder"]);
});

test("folder boxes can be opened, but not the project root or a file's own box", () => {
  const files: Files = { "main.ts": 'import { a } from "./src/a"; export function m() { a(); }', "src/a.ts": 'import { b } from "./git/b"; export function a() { b(); }', "src/git/b.ts": "export function b() {}" };
  assert.deepEqual(groupFolders(buildView(diff(files), whole)), [undefined, "src", "src/git"]);
  assert.deepEqual(groupFolders(buildView(diff(files), within("file", "src/a.ts"))), [undefined, undefined, "src/git"]);
});

test("structure chart: many arrows also lead to the simpler chart", () => {
  const files: Files = {};
  for (let i = 0; i < 16; i++) {
    const others = Array.from({ length: i }, (_, j) => j);
    files[`p${i % 2}/f${i}.ts`] = others.map((j) => `import { f${j} } from "../p${j % 2}/f${j}";`).join("\n") + `\nexport function f${i}() { ${others.map((j) => `f${j}();`).join(" ")} }`;
  }
  const view = buildStructureView(diff(files), whole);
  assert.deepEqual([view.nodes.map((n) => n.label), view.notice?.slice(0, 28)], [["p0", "p1"], "Too many functions and files"]);
  const inside = buildStructureView(diff(files), within("folder", "p0"));
  assert.deepEqual(inside.nodes.filter((n) => n.isOutside).map((n) => n.label), ["p1"]);
  assert.equal(inside.nodes.filter((n) => !n.isOutside).length, 8);
});

test("every type of box has its own look", () => {
  const looks = Object.values(ROLES).map((r) => r.icon + r.color);
  assert.equal(new Set(looks).size, looks.length);
  assert.ok(Object.values(ROLES).every((r) => /^M[\d.,\s\-a-zA-Z]+$/.test(r.icon)));
});

test("a structure chart with many starting points runs left to right", () => {
  const files = (count: number): Files => ({ "a.ts": Array.from({ length: count }, (_, i) => `export function f${i}() { end(); }`).join("\n") + "\nfunction end() {}" });
  assert.match(toMermaid(buildStructureView(diff(files(8)), whole)), /^flowchart TD/);
  assert.match(toMermaid(buildStructureView(diff(files(9)), whole)), /^flowchart LR/);
});
