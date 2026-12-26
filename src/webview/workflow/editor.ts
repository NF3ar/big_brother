import { harnessText, PROVIDERS } from "../../core/providers";
import { nextStages, type Stage, type StageChange, type Workflow, type WorkflowFile } from "../../core/workflows/workflowFile";
import { create, createButton } from "../dom";
import { arrowsOf, BOX, topOf } from "./layout";
import type { EditorMessage } from "./protocol";

const SVG = "http://www.w3.org/2000/svg";
const BLOCKS = [
  { access: "noAccess", title: "No access", mark: "[no access]", help: "The agent can neither read nor change these. It cannot use git either, because the history contains them." },
  { access: "readOnly", title: "Read only", mark: "[read only]", help: "The agent can read and run these, but not change them." },
] as const;

export class WorkflowEditor {
  private workflow: Workflow | undefined;
  private selected: string | undefined;
  private readonly message = create("div", "message");
  private readonly flow = create("div", "flow");
  private readonly form = create("form", "form");

  constructor(private readonly root: HTMLElement, private readonly send: (message: EditorMessage) => void) {
    this.message.setAttribute("role", "status");
    this.message.hidden = true;
    this.form.addEventListener("submit", (e) => e.preventDefault());
  }

  show(file: WorkflowFile): void {
    this.refuse(undefined);
    if ("error" in file) {
      this.workflow = undefined;
      const box = create("div", "broken");
      box.append(create("p", "", `This workflow cannot be read: ${file.error}`), createButton("", "Open as Markdown", () => this.send({ type: "openText" })));
      this.root.replaceChildren(box);
      return;
    }
    const before = this.workflow?.stages.map((s) => s.id);
    this.workflow = file.workflow;
    const ids = file.workflow.stages.map((s) => s.id);
    const added = before ? ids.filter((id) => !before.includes(id)) : [];
    if (added.length === 1) this.selected = added[0];
    else if (this.selected !== undefined && !ids.includes(this.selected)) this.selected = undefined;
    this.render();
  }

  refuse(message: string | undefined): void {
    this.message.hidden = message === undefined;
    this.message.textContent = message ?? "";
  }

  private select(id: string | undefined): void {
    this.selected = id;
    this.render();
  }

  private render(): void {
    const { workflow } = this;
    if (!workflow) return;
    const typing = this.typing();
    const header = create("header");
    header.append(
      createButton("", "Add stage", () => this.send({ type: "edit", edit: { type: "add" } })),
      createButton("", "Open as Markdown", () => this.send({ type: "openText" })),
    );
    this.drawFlow(workflow);
    const stage = workflow.stages.find((s) => s.id === this.selected);
    this.form.replaceChildren(...(stage ? this.stageFields(workflow, stage) : this.workflowFields(workflow)));
    const main = create("main");
    main.append(this.flow, this.form);
    this.root.replaceChildren(header, this.message, main);
    this.resume(typing);
  }

  private typing() {
    const active = document.activeElement as (HTMLElement & { value?: string; defaultValue?: string; selectionStart?: number | null }) | null;
    if (!active || !this.root.contains(active) || active.dataset.id === undefined) return undefined;
    const isText = active.tagName === "TEXTAREA" || active.tagName === "INPUT" && active.getAttribute("type") === null;
    return { id: active.dataset.id, draft: isText && active.value !== active.defaultValue ? active.value : undefined, caret: isText ? active.selectionStart : undefined };
  }

  private resume(typing: ReturnType<WorkflowEditor["typing"]>): void {
    if (!typing) return;
    const field = [...this.root.querySelectorAll<HTMLInputElement>("[data-id]")].find((e) => e.dataset.id === typing.id);
    if (!field) return;
    if (typing.draft !== undefined) field.value = typing.draft;
    field.focus({ preventScroll: true });
    if (typing.caret != null) field.setSelectionRange(typing.caret, typing.caret);
  }

  private drawFlow(workflow: Workflow): void {
    const height = topOf(workflow.stages.length);
    const width = BOX.width + 2 * BOX.side;
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("width", String(width));
    svg.setAttribute("height", String(height));
    svg.setAttribute("aria-hidden", "true");
    svg.innerHTML = '<defs><marker id="tip" viewBox="0 0 10 10" refX="9" refY="5" markerUnits="userSpaceOnUse" markerWidth="11" markerHeight="11" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z"/></marker></defs>';
    const addPath = (d: string, className: string) => {
      const path = document.createElementNS(SVG, "path");
      path.setAttribute("d", d);
      path.setAttribute("class", className);
      path.setAttribute("marker-end", "url(#tip)");
      svg.append(path);
      return path;
    };
    for (const { from, to, path } of arrowsOf(workflow)) addPath(path, from === this.selected || to === this.selected ? "arrow lit" : "arrow");
    const boxes = workflow.stages.map((stage, i) => {
      const box = create("div", "stage");
      box.dataset.stage = stage.id;
      box.style.cssText = `left:${BOX.side}px;top:${topOf(i)}px;width:${BOX.width}px;height:${BOX.height}px`;
      const button = createButton("box", "", () => this.select(this.selected === stage.id ? undefined : stage.id));
      button.dataset.id = `stage ${stage.id}`;
      button.setAttribute("aria-pressed", String(stage.id === this.selected));
      const next = nextStages(workflow, stage.id);
      button.setAttribute("aria-label", `Stage ${stage.id}. ${next.length > 0 ? `Then ${next.join(" or ")}` : "Ends here"}`);
      button.append(create("b", "", `${i + 1}. ${stage.id}`), create("span", "", harnessText(stage)));
      const blocks = BLOCKS.filter(({ access }) => stage[access].length > 0).map(({ access, mark }) => `${mark} ${stage[access].join(", ")}`);
      if (blocks.length > 0) button.append(create("span", "blocks", blocks.join(" ")));
      const handle = create("span", "handle");
      handle.title = "Drag to the stage that can come next";
      handle.addEventListener("pointerdown", (e) => this.drag(e, stage.id, i, addPath));
      box.append(button, handle);
      return box;
    });
    this.flow.replaceChildren(svg, ...boxes);
    this.flow.style.minWidth = `${width}px`;
  }

  private drag(start: PointerEvent, from: string, index: number, addPath: (d: string, className: string) => SVGPathElement): void {
    start.preventDefault();
    const origin = this.flow.getBoundingClientRect();
    const [x, y] = [BOX.side + BOX.width / 2, topOf(index) + BOX.height];
    const line = addPath(`M${x},${y} L${x},${y}`, "arrow lit");
    const move = (e: PointerEvent) => line.setAttribute("d", `M${x},${y} L${e.clientX - origin.left},${e.clientY - origin.top}`);
    const stop = () => {
      line.remove();
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", stop);
    };
    const end = (e: PointerEvent) => {
      stop();
      const to = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-stage]")?.dataset.stage;
      if (to !== undefined && to !== from) this.send({ type: "edit", edit: { type: "connect", from, to } });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", stop);
  }

  private workflowFields(workflow: Workflow): HTMLElement[] {
    return [
      create("h2", "", "Workflow"),
      textField("name", "Name", workflow.name, (name) => this.send({ type: "edit", edit: { type: "rename", name } })),
      textField("instructions", "Instructions for every stage", workflow.instructions, (text) => this.send({ type: "edit", edit: { type: "instructions", text } }), true),
      create("p", "", "Select a stage to change it. Drag from the dot under a stage to another stage to connect them."),
    ];
  }

  private stageFields(workflow: Workflow, stage: Stage): HTMLElement[] {
    const { id } = stage;
    const key = (name: string) => `${id} ${name}`;
    const set = (change: StageChange) => this.send({ type: "edit", edit: { type: "update", id, set: change } });
    const provider = PROVIDERS.find((p) => p.id === stage.provider);
    const next = nextStages(workflow, id);
    const index = workflow.stages.indexOf(stage);
    const others = workflow.stages.filter((s) => s.id !== id);

    const after = create("fieldset");
    after.append(create("legend", "", "After this stage, offer"));
    for (const other of others) {
      const box = create("input");
      box.type = "checkbox";
      box.checked = next.includes(other.id);
      box.dataset.id = key(`next ${other.id}`);
      box.addEventListener("change", () => this.send({ type: "edit", edit: { type: box.checked ? "connect" : "disconnect", from: id, to: other.id } }));
      const label = create("label", "check");
      label.append(box, ` ${other.id}`);
      after.append(label);
    }
    if (next.length === 0) after.append(create("small", "", "Nothing: the workflow ends here."));

    const actions = create("div", "actions");
    const action = (label: string, onClick: () => void, disabled = false) => {
      const button = createButton("", label, onClick);
      button.dataset.id = key(label);
      button.disabled = disabled;
      actions.append(button);
    };
    action("Move up", () => this.send({ type: "edit", edit: { type: "move", id, by: -1 } }), index === 0);
    action("Move down", () => this.send({ type: "edit", edit: { type: "move", id, by: 1 } }), index === workflow.stages.length - 1);
    action("Remove stage", () => this.send({ type: "edit", edit: { type: "remove", id } }), others.length === 0);
    action("Workflow settings", () => this.select(undefined));

    return [
      create("h2", "", `Stage ${index + 1}`),
      textField(key("id"), "Name", id, (value) => set({ id: value.trim() })),
      textField(key("instructions"), "Instructions", stage.instructions, (instructions) => set({ instructions }), true),
      selectField(key("provider"), "Provider", stage.provider, "Choose at start", PROVIDERS.map((p) => ({ id: p.id, label: p.name })), (value) => set({ provider: value })),
      selectField(key("model"), "Model", stage.model, "Provider's default", (provider?.models ?? []).map((m) => ({ id: m, label: m })), (value) => set({ model: value }), !provider),
      selectField(key("permissions"), "Permissions", stage.permissions, "Provider's default", provider?.permissions ?? [], (value) => set({ permissions: value }), !provider),
      ...BLOCKS.map(({ access, title, help }) => {
        const group = create("fieldset");
        group.append(create("legend", "", title));
        for (const path of stage[access]) {
          const row = create("div", "", `${path} `);
          const remove = createButton("link", "remove", () => set({ [access]: stage[access].filter((p) => p !== path) }));
          remove.setAttribute("aria-label", `Remove ${title.toLowerCase()} block on ${path}`);
          row.append(remove);
          group.append(row);
        }
        const add = createButton("", "Add folder or file…", () => this.send({ type: "choosePath", id, access }));
        add.dataset.id = key(`add ${access}`);
        group.append(add, create("small", "", help));
        return group;
      }),
      after,
      actions,
    ];
  }
}

function textField(id: string, label: string, value: string, onChange: (value: string) => void, long = false): HTMLElement {
  const field = create(long ? "textarea" : "input") as HTMLInputElement | HTMLTextAreaElement;
  field.defaultValue = value;
  field.dataset.id = id;
  field.spellcheck = long;
  field.addEventListener("change", () => onChange(field.value));
  return labelled(label, field);
}

function selectField(
  id: string, label: string, value: string | undefined, none: string,
  options: readonly { id: string; label: string }[], onChange: (value: string | null) => void, disabled = false,
): HTMLElement {
  const field = create("select");
  for (const option of [{ id: "", label: none }, ...options]) {
    const item = create("option", "", option.label);
    item.value = option.id;
    field.append(item);
  }
  field.value = value ?? "";
  field.disabled = disabled;
  field.dataset.id = id;
  field.addEventListener("change", () => onChange(field.value || null));
  return labelled(label, field);
}

function labelled(text: string, field: HTMLElement): HTMLElement {
  const label = create("label", "", text);
  label.append(field);
  return label;
}
