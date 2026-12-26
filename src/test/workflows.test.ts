import assert from "node:assert/strict";
import { test } from "node:test";
import { editPlanBlock, parsePlan } from "../core/plans/planFile";
import { promptFor } from "../core/plans/prompt";
import { commandFor, harnessText } from "../core/providers";
import { testPaths } from "../core/workflows/testPaths";
import { editWorkflow, newWorkflowText, nextStages, parseWorkflow, type Workflow, type WorkflowEdit } from "../core/workflows/workflowFile";

const read = (text: string): Workflow => {
  const file = parseWorkflow("careful", text);
  if ("error" in file) throw new Error(file.error);
  return file.workflow;
};
const withStages = (stages: string, body = "") => `---\nname: W\nstages:\n${stages}\n---\n${body}`;
const errorOf = (text: string) => {
  const file = parseWorkflow("careful", text);
  return "error" in file ? file.error : undefined;
};
const editAll = (text: string, ...edits: WorkflowEdit[]) => edits.reduce(editWorkflow, text);

test("a new workflow locks the tests after they are written and leaves the provider open", () => {
  const workflow = read(newWorkflowText("Tests first", ["src/test"]));
  assert.deepEqual(workflow.stages.map(({ id, provider, noAccess, readOnly }) => ({ id, provider, noAccess, readOnly })), [
    { id: "tests", provider: undefined, noAccess: [], readOnly: [] },
    { id: "build", provider: undefined, noAccess: ["src/test"], readOnly: [] },
    { id: "verify", provider: undefined, noAccess: [], readOnly: ["src/test"] },
  ]);
  assert.match(workflow.instructions, /^Follow the project/);
  assert.match(workflow.stages[1]!.instructions, /^Write the code/);
});

test("next is the following stage unless it is given", () => {
  const w = read(withStages("  - id: a\n  - id: b\n    next: [a, c]\n  - id: c\n  - id: d\n    next: []"));
  assert.deepEqual(["a", "b", "c", "d", "gone"].map((id) => nextStages(w, id)), [["b"], ["a", "c"], ["d"], [], []]);
});

test("mistakes that could weaken a workflow are errors", () => {
  const cases: [string, RegExp][] = [
    ["  - id: a\n    noAcess: [x]", /unknown setting noAcess/],
    ["  - id: a\n    noAccess: src", /must be a list/],
    ["  - id: a\n    noAccess: [../x]", /inside the project/],
    ["  - id: a\n    noAccess: ['**/*.test.ts']", /does not support patterns/],
    ["  - id: a\n    provider: other", /provider must be claude/],
    ["  - id: a\n    model: opus", /need a provider/],
    ["  - id: a\n    provider: claude\n    model: 'opus; rm'", /model must be one of/],
    ["  - id: a\n    provider: claude\n    permissions: bypassPermissions", /permissions must be one of/],
    ["  - id: a\n    next: [b]", /not a stage/],
    ["  - id: a\n  - id: a", /Two stages/],
    ["  - id: A b", /give it an id/],
  ];
  for (const [stages, message] of cases) assert.match(errorOf(withStages(stages)) ?? "", message);
  assert.match(errorOf("---\nname: W\nnoAccess: [x]\nstages: [{id: a}]\n---\n") ?? "", /belong to a stage/);
  assert.match(errorOf(withStages("  - id: a", "## a\nx\n## a\ny")) ?? "", /two sections/);
});

test("only headings that name a stage start a section", () => {
  const w = read(withStages("  - id: a\n  - id: b", "All\n## Other\nstill all\n## a\nx\n```\n## b\n```\n### b\n## b\ny"));
  assert.equal(w.instructions, "All\n## Other\nstill all");
  assert.deepEqual(w.stages.map((s) => s.instructions), ["x\n```\n## b\n```\n### b", "y"]);
});

test("edits change one thing and keep the rest, including line endings and comments", () => {
  const text = withStages("  # why\n  - id: a\n  - id: b\n    next: [a]", "All\n\n## a\nfirst\n\n## b\nsecond\n");
  assert.equal(editAll(text, { type: "update", id: "a", set: { noAccess: ["src/test"] } }),
    text.replace("  - id: a\n", "  - id: a\n    noAccess: [src/test]\n"));
  const renamed = read(editAll(text, { type: "update", id: "a", set: { id: "start", instructions: "changed" } }));
  assert.deepEqual(renamed.stages.map((s) => [s.id, s.instructions, s.next]), [["start", "changed", undefined], ["b", "second", ["start"]]]);
  const crlf = editAll(text.replaceAll("\n", "\r\n"), { type: "update", id: "b", set: { instructions: "one\ntwo" } });
  assert.doesNotMatch(crlf, /[^\r]\n/);
  assert.match(crlf, /# why/);
  assert.equal(read(crlf).stages[1]!.instructions, "one\ntwo");
});

test("stages can be added, connected, moved and removed", () => {
  const text = withStages("  - id: a\n  - id: b", "## a\nx\n");
  const added = editAll(text, { type: "add" }, { type: "connect", from: "stage", to: "a" }, { type: "connect", from: "a", to: "stage" });
  assert.deepEqual(read(added).stages.map((s) => [s.id, s.next]), [["a", ["b", "stage"]], ["b", undefined], ["stage", ["a"]]]);
  assert.deepEqual(nextStages(read(editAll(text, { type: "disconnect", from: "a", to: "b" })), "a"), []);
  assert.deepEqual(read(editAll(added, { type: "move", id: "stage", by: -1 })).stages.map((s) => s.id), ["a", "stage", "b"]);
  const removed = read(editAll(added, { type: "remove", id: "a" }));
  assert.deepEqual(removed.stages.map((s) => [s.id, s.next]), [["b", undefined], ["stage", []]]);
  assert.doesNotMatch(editAll(added, { type: "remove", id: "a" }), /## a/);
});

test("edits that would break the file are refused", () => {
  const text = withStages("  - id: a\n  - id: b", "## a\nx\n## c\ny");
  const refuse = (edit: WorkflowEdit, message: RegExp) => assert.throws(() => editWorkflow(text, edit), message);
  refuse({ type: "update", id: "a", set: { id: "b" } }, /already a stage/);
  refuse({ type: "update", id: "a", set: { id: "No" } }, /only contain/);
  refuse({ type: "update", id: "b", set: { id: "c" } }, /already contain a heading/);
  refuse({ type: "update", id: "a", set: { instructions: "hi\n## b\n" } }, /heading/);
  refuse({ type: "update", id: "a", set: { model: "opus" } }, /need a provider/);
  refuse({ type: "remove", id: "gone" }, /no stage/);
  assert.throws(() => editAll(text, { type: "remove", id: "a" }, { type: "remove", id: "b" }), /at least one/);
});

test("the command contains only fixed words and slugs", () => {
  const prompt = promptFor("mail", { workflow: "careful", stage: "build" });
  assert.match(prompt, /plans\/mail\.md .*workflows\/careful\.md .*stage build/);
  assert.equal(commandFor({ provider: "claude", model: "opus", permissions: "acceptEdits" }, prompt),
    `claude --model opus --permission-mode acceptEdits "${prompt}"`);
  assert.throws(() => commandFor({}, prompt), /Choose a provider/);
  assert.throws(() => commandFor({ provider: "claude", permissions: "bypassPermissions" }, prompt));
  assert.throws(() => commandFor({ provider: "claude" }, 'x" $(id)'), /not safe/);
  assert.throws(() => promptFor("mail", { workflow: "careful", stage: "a; b" }), /Not a stage/);
  assert.equal(harnessText({}), "provider chosen at start");
});

test("a plan remembers its stage and its own blocks", () => {
  const text = "---\nkind: module\nname: Mail\npath: src/mail\n---\nbody\n";
  const edit = (value: string, change: Parameters<typeof editPlanBlock>[1]) => {
    const { block, replaces } = editPlanBlock(value, change);
    return block + value.slice(replaces);
  };
  const plan = (value: string) => {
    const file = parsePlan("mail", value);
    if ("error" in file) throw new Error(file.error);
    return file.plan;
  };
  const at = { workflow: "careful", stage: "build" };
  const one = edit(edit(text, { at }), { block: { path: "src/test", access: "readOnly" } });
  assert.deepEqual([plan(one).stage, plan(one).readOnly], ["build", ["src/test"]]);
  const two = edit(one, { block: { path: "src/test", access: "noAccess" }, at: null });
  assert.deepEqual([plan(two).stage, plan(two).readOnly, plan(two).noAccess], [undefined, undefined, ["src/test"]]);
  assert.equal(edit(two, { unblock: "src/test" }), text.replace("path: src/mail\n", "path: src/mail\n"));
  assert.ok("error" in parsePlan("mail", text.replace("path:", "readonly: [x]\npath:")));
});

test("test paths are the outermost folders that hold only tests", () => {
  assert.deepEqual(testPaths(["src/a.ts", "src/test/a.test.ts", "src/test/deep/b.test.ts", "src/b.test.ts"]), ["src/b.test.ts", "src/test"]);
});
