import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { editWorkflow, parseWorkflow } from "../core/workflows/workflowFile";
import { WorkflowEditor } from "../webview/workflow/editor";
import { arrowsOf } from "../webview/workflow/layout";
import type { EditorMessage } from "../webview/workflow/protocol";

const TEXT = "---\nname: Careful\nstages:\n  - id: tests\n  - id: build\n    provider: claude\n    noAccess: [src/test]\n  - id: verify\n    next: [build]\n---\nAll\n\n## build\nWrite it\n";

function open(text = TEXT) {
  const { window } = new JSDOM('<div id="editor"></div>');
  Object.assign(globalThis, { window, document: window.document });
  const root = window.document.querySelector<HTMLElement>("#editor")!;
  const sent: EditorMessage[] = [];
  const editor = new WorkflowEditor(root, (message) => sent.push(message));
  let current = text;
  editor.show(parseWorkflow("careful", current));
  const field = <T extends HTMLElement = HTMLInputElement>(id: string) => {
    const found = [...root.querySelectorAll<T>("[data-id]")].find((e) => e.dataset.id === id);
    assert.ok(found, id);
    return found;
  };
  const change = (element: HTMLElement) => element.dispatchEvent(new window.Event("change", { bubbles: true }));
  const applyLast = () => {
    const message = sent.at(-1)!;
    assert.equal(message.type, "edit");
    if (message.type === "edit") current = editWorkflow(current, message.edit);
    editor.show(parseWorkflow("careful", current));
    return parseWorkflow("careful", current);
  };
  return { root, sent, editor, field, change, applyLast };
}

test("the form changes a stage and stays on it when it is renamed", () => {
  const { root, sent, field, change, applyLast } = open();
  field("stage build").click();
  assert.equal(field("build provider").value, "claude");
  field("build model").value = "opus";
  change(field("build model"));
  assert.deepEqual(sent.at(-1), { type: "edit", edit: { type: "update", id: "build", set: { model: "opus" } } });
  applyLast();
  field("build id").value = "code";
  change(field("build id"));
  const file = applyLast();
  assert.ok("workflow" in file);
  assert.deepEqual(file.workflow.stages.map((s) => [s.id, s.model, s.next]), [["tests", undefined, undefined], ["code", "opus", undefined], ["verify", undefined, ["code"]]]);
  assert.equal(field("code instructions").value, "Write it");
  assert.match(root.textContent!, /\[no access\] src\/test/);
});

test("without a provider, model and permissions cannot be chosen", () => {
  const { field } = open();
  field("stage tests").click();
  assert.equal(field<HTMLSelectElement>("tests provider").selectedOptions[0]!.textContent, "Choose at start");
  assert.ok(field("tests model").matches(":disabled"));
});

test("stages are connected with checkboxes, and an added stage is selected", () => {
  const { root, sent, field, change, applyLast } = open();
  field("stage tests").click();
  assert.equal(field("tests next build").checked, true);
  field("tests next build").checked = false;
  change(field("tests next build"));
  assert.deepEqual(sent.at(-1), { type: "edit", edit: { type: "disconnect", from: "tests", to: "build" } });
  applyLast();
  assert.match(root.textContent!, /the workflow ends here/);
  [...root.querySelectorAll("button")].find((b) => b.textContent === "Add stage")!.click();
  applyLast();
  assert.ok(field("stage id"));
});

test("text that is being typed survives a change from outside", () => {
  const { editor, field } = open();
  field("stage build").click();
  field("build instructions").focus();
  field("build instructions").value = "half a sent";
  editor.show(parseWorkflow("careful", TEXT.replace("name: Careful", "name: Other")));
  assert.equal(field("build instructions").value, "half a sent");
  assert.equal(document.activeElement, field("build instructions"));
});

test("a broken file shows the reason and a way to the Markdown", () => {
  const { root, sent } = open("---\nname: x\n---\n");
  assert.match(root.textContent!, /at least one stage/);
  root.querySelector("button")!.click();
  assert.deepEqual(sent, [{ type: "openText" }]);
});

test("arrows follow next: down to the following stage, back on the left", () => {
  const file = parseWorkflow("careful", TEXT);
  assert.ok("workflow" in file);
  const arrows = arrowsOf(file.workflow);
  assert.deepEqual(arrows.map((a) => [a.from, a.to]), [["tests", "build"], ["build", "verify"], ["verify", "build"]]);
  assert.match(arrows[0]!.path, /^M230,.* L230,/);
  assert.match(arrows[2]!.path, /^M110,.* C\d+,/);
});
