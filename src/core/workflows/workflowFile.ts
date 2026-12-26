import { isMap, parseDocument, type YAMLMap, type YAMLSeq } from "yaml";
import { errorText } from "../errors";
import { readHarness, type Harness } from "../providers";
import type { Blocks } from "../sandbox/sandbox";
import { blockOf, isRecord, isSlug, readPaths, settingsText, slugify, withoutBlock, writeBlock } from "../settingsBlock";

export const WORKFLOWS_FOLDER = ".big-brother/workflows";

export interface Stage extends Harness, Blocks {
  id: string;
  next?: string[];
  instructions: string;
}

export interface Workflow {
  slug: string;
  name: string;
  instructions: string;
  stages: Stage[];
}

export type WorkflowFile = { slug: string; workflow: Workflow } | { slug: string; error: string };

export interface StageChange {
  id?: string;
  provider?: string | null;
  model?: string | null;
  permissions?: string | null;
  noAccess?: string[];
  readOnly?: string[];
  instructions?: string;
}

export type WorkflowEdit =
  | { type: "rename"; name: string }
  | { type: "instructions"; text: string }
  | { type: "add" }
  | { type: "remove"; id: string }
  | { type: "move"; id: string; by: -1 | 1 }
  | { type: "update"; id: string; set: StageChange }
  | { type: "connect" | "disconnect"; from: string; to: string };

const KEYS: readonly string[] = ["id", "provider", "model", "permissions", "noAccess", "readOnly", "next"];

export function parseWorkflow(slug: string, text: string): WorkflowFile {
  try {
    if (!isSlug(slug)) throw new Error("The file name may only contain a-z, 0-9 and single dashes");
    return { slug, workflow: readWorkflow(slug, text) };
  } catch (error) {
    return { slug, error: errorText(error) };
  }
}

function readWorkflow(slug: string, text: string): Workflow {
  const data: unknown = blockOf(text).document.toJS();
  if (!isRecord(data)) throw new Error("The settings block is empty");
  const { name, stages, ...rest } = data;
  const extra = Object.keys(rest)[0];
  if (extra !== undefined) throw new Error(`Unknown setting ${extra}. Blocks and harness settings belong to a stage`);
  if (typeof name !== "string" || !name.trim()) throw new Error("name is missing");
  if (!Array.isArray(stages) || stages.length === 0) throw new Error("stages must list at least one stage");
  const read = (stages as unknown[]).map(readStage);
  const ids = read.map((s) => s.id);
  const twice = ids.find((id, i) => ids.indexOf(id) !== i);
  if (twice !== undefined) throw new Error(`Two stages are called ${twice}`);
  for (const stage of read) {
    const unknown = stage.next?.find((id) => !ids.includes(id));
    if (unknown !== undefined) throw new Error(`Stage ${stage.id}: next names ${unknown}, which is not a stage`);
  }
  const sections = sectionsOf(bodyOf(text), ids);
  const textOf = (id: string | undefined) => {
    const found = sections.filter((s) => s.id === id);
    if (found.length > 1) throw new Error(`There are two sections called ${id}`);
    return found[0]?.text.trim() ?? "";
  };
  return {
    slug, name: name.trim(), instructions: textOf(undefined),
    stages: read.map((stage) => ({ ...stage, instructions: textOf(stage.id) })),
  };
}

function readStage(value: unknown, index: number): Omit<Stage, "instructions"> {
  if (!isRecord(value) || typeof value.id !== "string" || !isSlug(value.id)) {
    throw new Error(`Stage ${index + 1}: give it an id that uses only a-z, 0-9 and single dashes`);
  }
  const { id, next } = value;
  try {
    const extra = Object.keys(value).find((key) => !KEYS.includes(key));
    if (extra !== undefined) throw new Error(`unknown setting ${extra}`);
    if (next != null && !(Array.isArray(next) && next.every((n) => typeof n === "string"))) throw new Error("next must be a list of stages");
    return {
      id, ...readHarness(value),
      noAccess: readPaths(value.noAccess, "noAccess"), readOnly: readPaths(value.readOnly, "readOnly"),
      ...(next != null && { next: [...new Set(next as string[])] }),
    };
  } catch (error) {
    throw new Error(`Stage ${id}: ${errorText(error)}`);
  }
}

export function nextStages({ stages }: Pick<Workflow, "stages">, id: string): string[] {
  const index = stages.findIndex((s) => s.id === id);
  if (index === -1) return [];
  return stages[index]!.next ?? stages.slice(index + 1, index + 2).map((s) => s.id);
}

export function newWorkflowText(name: string, tests: readonly string[] = []): string {
  const document = parseDocument("{}");
  document.contents = document.createNode({
    name,
    stages: [
      { id: "tests" },
      { id: "build", ...(tests.length > 0 && { noAccess: tests }) },
      { id: "verify", ...(tests.length > 0 && { readOnly: tests }), next: ["build"] },
    ],
  }) as never;
  return `---
${settingsText(document)}---
Follow the project's own instructions. If something is unclear, ask before you start.

## tests
Write tests for what the plan describes. Do not write the code itself.
List under Notes how the code will be called, because the next stage may not be able to read the tests.

## build
Write the code the plan describes. Tests already exist and may be out of reach; do not write replacements.

## verify
Run the tests and compare the code with the plan. Do not fix anything.
List every problem under Notes, so that the build stage can continue from there.
`;
}

export function editWorkflow(text: string, edit: WorkflowEdit): string {
  const { document, match } = blockOf(text);
  const workflow = readWorkflow("workflow", text);
  const list = document.get("stages", true) as YAMLSeq;
  const ids = workflow.stages.map((s) => s.id);
  let sections = sectionsOf(bodyOf(text), ids);
  const at = (id: string) => {
    const index = list.items.findIndex((item) => isMap(item) && item.get("id") === id);
    const node = list.items[index];
    if (!isMap(node)) throw new Error(`There is no stage ${id}`);
    return { index, node };
  };
  const setList = (node: YAMLMap, key: string, values: readonly string[]) => node.set(key, document.createNode([...values], { flow: true }));
  const setText = (id: string | undefined, value: string, known: readonly string[]) => {
    if (sectionsOf(value, known).some((s) => s.id !== undefined)) throw new Error("Instructions cannot contain a heading with the name of a stage");
    const body = value.trim() === "" ? "\n" : `\n${value.trim()}\n\n`;
    const section = sections.find((s) => s.id === id);
    if (section) section.text = body;
    else sections.push({ id, heading: `## ${id}`, text: body });
  };

  switch (edit.type) {
    case "rename":
      if (!edit.name.trim()) throw new Error("Give the workflow a name");
      document.set("name", edit.name.trim());
      break;
    case "instructions":
      setText(undefined, edit.text, ids);
      break;
    case "add": {
      const id = slugify("stage", new Set(ids));
      list.flow = false;
      list.add(document.createNode({ id }));
      sections.push({ id, heading: `## ${id}`, text: "\n" });
      break;
    }
    case "remove": {
      const { index } = at(edit.id);
      if (ids.length === 1) throw new Error("A workflow needs at least one stage");
      list.items.splice(index, 1);
      sections = sections.filter((s) => s.id !== edit.id);
      for (const { id, next } of workflow.stages) {
        if (id !== edit.id && next?.includes(edit.id)) setList(at(id).node, "next", next.filter((n) => n !== edit.id));
      }
      break;
    }
    case "move": {
      const { index } = at(edit.id);
      const target = index + edit.by;
      if (target < 0 || target >= list.items.length) break;
      const [item] = list.items.splice(index, 1);
      list.items.splice(target, 0, item);
      break;
    }
    case "connect":
    case "disconnect": {
      const { node } = at(edit.from);
      at(edit.to);
      const next = nextStages(workflow, edit.from).filter((id) => id !== edit.to);
      setList(node, "next", edit.type === "connect" ? [...next, edit.to] : next);
      break;
    }
    case "update": {
      const { node } = at(edit.id);
      const { id: newId, instructions, noAccess, readOnly, ...harness } = edit.set;
      for (const key of ["provider", "model", "permissions"] as const) {
        const value = harness[key];
        if (value === null) node.delete(key);
        else if (value !== undefined) node.set(key, value);
      }
      if (harness.provider === null) for (const key of ["model", "permissions"]) node.delete(key);
      for (const [key, paths] of Object.entries({ noAccess, readOnly })) {
        if (paths?.length === 0) node.delete(key);
        else if (paths) setList(node, key, readPaths(paths, key));
      }
      const id = newId ?? edit.id;
      if (id !== edit.id) {
        if (!isSlug(id)) throw new Error("A stage name may only contain a-z, 0-9 and single dashes");
        if (ids.includes(id)) throw new Error(`There is already a stage called ${id}`);
        if (sections.some((s) => sectionsOf(s.text, [id]).some((inner) => inner.id === id))) {
          throw new Error(`The instructions already contain a heading called ${id}`);
        }
        node.set("id", id);
        for (const stage of workflow.stages) {
          if (stage.next?.includes(edit.id)) setList(at(stage.id).node, "next", stage.next.map((n) => (n === edit.id ? id : n)));
        }
        for (const section of sections) if (section.id === edit.id) Object.assign(section, { id, heading: `## ${id}` });
      }
      if (instructions !== undefined) setText(id, instructions, [...ids.filter((i) => i !== edit.id), id]);
    }
  }

  const body = sections.map((s) => (s.heading === undefined ? s.text : `${s.heading}\n${s.text.replace(/^\n/, "")}`)).join("");
  const eol = match[1]!.endsWith("\r\n") ? "\r\n" : "\n";
  const result = writeBlock(document, match) + (eol === "\n" ? body : body.replaceAll("\n", eol));
  readWorkflow("workflow", result);
  return result;
}

interface Section {
  id: string | undefined;
  heading?: string;
  text: string;
}

function bodyOf(text: string): string {
  return withoutBlock(text).replace(/\r\n/g, "\n");
}

function sectionsOf(body: string, ids: readonly string[]): Section[] {
  const sections: Section[] = [{ id: undefined, text: "" }];
  let fence: string | undefined;
  const lines = body.split("\n");
  lines.forEach((line, i) => {
    const text = i < lines.length - 1 ? `${line}\n` : line;
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (mark && fence === undefined) fence = mark[1]!;
    else if (mark && mark[1]!.startsWith(fence!) && !mark[2]!.trim()) fence = undefined;
    const name = fence === undefined ? /^##[ \t]+(.+?)[ \t]*$/.exec(line)?.[1] : undefined;
    if (name !== undefined && ids.includes(name)) sections.push({ id: name, heading: line, text: "" });
    else sections.at(-1)!.text += text;
  });
  return sections;
}
