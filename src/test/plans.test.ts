import assert from "node:assert/strict";
import { before, test } from "node:test";
import { JSDOM } from "jsdom";
import { typescriptAnalyzer } from "../core/analyzers/typescript";
import { diffGraphs } from "../core/diff";
import { GraphBuilder } from "../core/graphBuilder";
import { toMermaid } from "../core/mermaid";
import { checkPlan, fingerprint } from "../core/plans/check";
import { editPlanBlock, isDescribed, newPlanText, parsePlan, type Plan, type PlanEdit } from "../core/plans/planFile";
import { promptFor } from "../core/plans/prompt";
import { isSlug, projectPath, slugify } from "../core/settingsBlock";
import { sourceFrom } from "../core/source";
import { buildView } from "../core/view";
import { parseWorkflow } from "../core/workflows/workflowFile";
import { PlanList } from "../webview/planList";
import type { WebviewMessage } from "../webview/protocol";

const build = (files: Record<string, string>) => new GraphBuilder([typescriptAnalyzer]).build(sourceFrom(files));
const edit = (text: string, change: PlanEdit) => {
  const { block, replaces } = editPlanBlock(text, change);
  return block + text.slice(replaces);
};
const plan = (over: Partial<Plan> = {}): Plan =>
  ({ slug: "mail", kind: "module", name: "Mail", path: "src/mail", status: "draft", connections: [], ...over });
const read = (text: string): Plan => {
  const file = parsePlan("mail", text);
  if ("error" in file) throw new Error(file.error);
  return file.plan;
};

let parseMermaid: (text: string) => Promise<unknown>;
before(async () => {
  const { window } = new JSDOM("");
  Object.assign(globalThis, { window, document: window.document });
  const mermaid = (await import("mermaid")).default;
  parseMermaid = (text) => mermaid.parse(text);
});

test("a new plan can be read back, whatever its name", () => {
  for (const name of ["Mail", 'a: "b" #c', "- x", "yes", "123", "---", "ü 'q'", "{a}"]) {
    assert.deepEqual(read(newPlanText({ kind: "module", name, path: "src/mail" })), plan({ name }));
  }
});

test("edits keep comments, unknown settings, the description and line endings", () => {
  for (const eol of ["\n", "\r\n"]) {
    const text = ["---", "# mine", "kind: module", "name: Mail # why", "path: src/mail", "owner: me", "connections:", "  - to: a.ts # keep",
      "---", "## What it should do", "Send --- mail", "---", "end"].join(eol);
    const next = edit(edit(text, { add: { from: "b.ts" } }), { status: "building" });
    assert.deepEqual(read(next).connections, [{ to: "a.ts" }, { from: "b.ts" }]);
    assert.equal(read(next).status, "building");
    for (const kept of ["# mine", "# why", "owner: me", "# keep"]) assert.ok(next.includes(kept), kept);
    assert.ok(next.endsWith(["---", "## What it should do", "Send --- mail", "---", "end"].join(eol)));
    assert.equal(next.replaceAll("\r\n", "").includes("\n"), eol === "\n");
    assert.deepEqual(read(edit(next, { remove: { to: "a.ts" } })).connections, [{ from: "b.ts" }]);
  }
});

test("connections can be added to a new plan and removed again", () => {
  const text = newPlanText({ kind: "module", name: "Mail", path: "src/mail" });
  const added = edit(text, { add: { to: "a.ts" } });
  assert.match(added, /connections:\n {2}- to: a\.ts\n---/);
  assert.equal(edit(added, { remove: { to: "a.ts" } }), text);
});

test("broken files give a reason", () => {
  const error = (text: string, slug = "mail") => {
    const file = parsePlan(slug, text);
    return "error" in file ? file.error : "none";
  };
  const block = (extra: string) => `---\nkind: module\nname: A\npath: src/a\n${extra}\n---\n`;
  assert.match(error("hello"), /settings block/);
  assert.match(error("---\nkind: [\n---\n"), /./);
  assert.match(error("---\nkind: other\n---\n"), /kind/);
  assert.match(error(block("status: nope")), /status/);
  assert.match(error(block("connections:\n  - to: a\n    from: b")), /Connection 1/);
  assert.match(error(block("connections:\n  - to: ../x")), /inside the project/);
  assert.match(error("---\nkind: module\nname: A\npath: /etc\n---\n"), /path/);
  assert.match(error(block(""), "a$(x)"), /file name/);
  assert.equal(error(block("")), "none");
});

test("slugs are safe and unique; paths stay inside the project", () => {
  assert.equal(slugify("Émail  Sender!"), "email-sender");
  assert.equal(slugify("a", new Set(["a", "a-2"])), "a-3");
  for (const name of ['"; rm -rf ~ #', "$(x)", "../../x", "日本", "", "-".repeat(80), "a".repeat(49) + " b"]) assert.ok(isSlug(slugify(name)), name);
  for (const bad of ["", "../x", "a/../../x", "/etc", "C:\\x", ".", ".git/hooks", ".big-brother/x", "a\nb"]) assert.equal(projectPath(bad), undefined, bad);
  assert.equal(projectPath("./src//mail/"), "src/mail");
});

test("knows whether the user described anything", () => {
  const text = newPlanText({ kind: "module", name: "Mail", path: "src/mail" });
  assert.equal(isDescribed(text), false);
  assert.equal(isDescribed(text.replace("## Done when\n", "## Done when\nIt sends")), true);
});

test("check follows a module from nothing to complete, and respects direction", () => {
  const p = plan({ connections: [{ to: "src/log.ts" }, { from: "src/api" }, { to: "src/log.ts", kind: "event" }] });
  const check = (files: Record<string, string>) => {
    const c = checkPlan(p, build({ "src/log.ts": "export function log() {}", "src/api/a.ts": "", ...files }));
    return [c.built, ...c.connections.map((x) => x.built)];
  };
  assert.deepEqual(check({}), [false, false, false, false]);
  assert.deepEqual(check({ "src/mailer/x.ts": "" }), [false, false, false, false]);
  assert.deepEqual(check({ "src/mail/x.ts": 'import "../api/a";' }), [true, false, false, false]);
  assert.deepEqual(check({ "src/mail/x.ts": 'import "../log";', "src/api/a.ts": 'import "../mail/x";' }), [true, true, true, false]);
});

test("a change is built when the code differs from handoff, whatever is committed", () => {
  const before = build({ "src/a.ts": "1", "src/b.ts": "1" });
  const p = plan({ kind: "change", path: "src/a.ts" });
  assert.equal(checkPlan(p, before).built, false);
  p.fingerprint = fingerprint(p.path, before);
  assert.equal(checkPlan(p, build({ "src/a.ts": "1", "src/b.ts": "2" })).built, false);
  assert.equal(checkPlan(p, build({ "src/a.ts": "2", "src/b.ts": "1" })).built, true);
});

test("views show plans until done, merge them with real folders, and Mermaid accepts them", async () => {
  const files = { "src/log/l.ts": "", "src/api/a.ts": "" };
  const connected = plan({ connections: [{ to: "src/log/l.ts" }, { from: "src/api" }, { to: "src/other" }, { to: "gone.ts" }] });
  const other = plan({ slug: "other", name: 'O"ther', path: "src/other" });
  const change = plan({ slug: "fix", kind: "change", name: "Fix", path: "src/log/l.ts" });
  const view = (level: "files" | "folders", plans: Plan[], code: Record<string, string> = files) => {
    const graph = build(code);
    return buildView(diffGraphs(graph, undefined), { level }, plans.map((p) => ({ slug: p.slug, plan: p, check: checkPlan(p, graph) })));
  };
  const planned = (v: ReturnType<typeof view>) => ({
    nodes: v.nodes.filter((n) => n.plan).map((n) => `${n.key} ${n.plan}${n.isPlanned ? " planned" : ""}`),
    edges: v.edges.filter((e) => e.isPlanned).map((e) => `${e.from} > ${e.to}`),
  });
  const all = [connected, other, change];
  assert.deepEqual(planned(view("files", all)), {
    nodes: ["src/log/l.ts fix", "plan:mail mail planned", "plan:other other planned"],
    edges: ["plan:mail > src/log/l.ts", "plan:mail > plan:other"],
  });
  assert.deepEqual(planned(view("folders", all)).edges, ["plan:mail > src/log", "src/api > plan:mail", "plan:mail > plan:other"]);
  assert.deepEqual(planned(view("folders", [connected], { ...files, "src/mail/m.ts": 'import "../log/l";' })), {
    nodes: ["src/mail mail"], edges: ["src/api > src/mail"],
  });
  assert.deepEqual(planned(view("files", [{ ...connected, status: "done" }])), { nodes: [], edges: [] });
  for (const level of ["files", "folders"] as const) {
    const text = toMermaid(view(level, all));
    assert.match(text, /\["\[plan\] Mail"\]:::planned/);
    await parseMermaid(text);
  }
});

test("the prompt is safe inside double quotes and refuses anything but a slug", () => {
  assert.equal(promptFor("mail"), "Read .big-brother/plans/mail.md and build what it describes.");
  assert.doesNotMatch(promptFor("mail"), /["'$`\\!]/);
  assert.throws(() => promptFor('x"; rm'));
});

test("a plan can be delegated from the list until it is done", () => {
  const { window } = new JSDOM('<section id="plans"></section>');
  window.Element.prototype.scrollIntoView = () => undefined;
  Object.assign(globalThis, { window, document: window.document });
  const root = window.document.querySelector<HTMLElement>("#plans")!;
  const sent: WebviewMessage[] = [];
  const list = new PlanList(root, (message) => sent.push(message));
  const button = () => [...root.querySelectorAll("button")].find((b) => b.textContent === "Delegate to agent");
  const show = (status: Plan["status"]) =>
    list.show([{ slug: "mail", plan: plan({ status }), check: checkPlan(plan({ status }), build({})) }]);
  show("draft");
  list.select("mail");
  button()!.click();
  assert.deepEqual(sent, [{ type: "plan", action: "delegate", slug: "mail" }]);
  show("done");
  assert.equal(button(), undefined);
});

test("a plan in a workflow offers its next stages and shows its blocks", () => {
  const { window } = new JSDOM('<section id="plans"></section>');
  window.Element.prototype.scrollIntoView = () => undefined;
  Object.assign(globalThis, { window, document: window.document });
  const root = window.document.querySelector<HTMLElement>("#plans")!;
  const sent: WebviewMessage[] = [];
  const list = new PlanList(root, (message) => sent.push(message));
  const workflow = parseWorkflow("careful", "---\nname: Careful\nstages:\n  - id: tests\n  - id: build\n    next: [verify, tests]\n  - id: verify\n---\n");
  const show = (over: Partial<Plan>) => {
    const p = plan({ status: "building", workflow: "careful", noAccess: ["src/test"], ...over });
    list.show([{ slug: "mail", plan: p, check: checkPlan(p, build({})) }], [workflow]);
  };
  const labels = () => [...root.querySelectorAll(".actions button")].map((b) => b.textContent!).filter((l) => /^(Next|Run)/.test(l));
  show({ stage: "build" });
  list.select("mail");
  assert.deepEqual(labels(), ["Next: verify", "Next: tests", "Run build again"]);
  assert.match(root.textContent!, /Stage build of Careful/);
  assert.match(root.textContent!, /\[no access\] src\/test/);
  root.querySelector<HTMLElement>('[data-id="mail next verify"]')!.click();
  assert.deepEqual(sent, [{ type: "stage", slug: "mail", stage: "verify" }]);
  show({ stage: "verify" });
  assert.deepEqual(labels(), ["Run verify again"]);
  show({ stage: "gone" });
  assert.deepEqual(labels(), []);
  assert.match(root.textContent!, /no longer in the workflow/);
});
