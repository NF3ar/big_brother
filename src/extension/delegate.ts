import * as vscode from "vscode";
import type { Graph } from "../core/model";
import { fingerprint } from "../core/plans/check";
import { blocksOf, type Plan } from "../core/plans/planFile";
import { promptFor } from "../core/plans/prompt";
import { commandFor, harnessText, PROVIDERS, type Harness } from "../core/providers";
import { hasBlocks, mergeBlocks, type Blocks } from "../core/sandbox/sandbox";
import { nextStages, WORKFLOWS_FOLDER, type Workflow, type WorkflowFile } from "../core/workflows/workflowFile";
import { agentTerminals, startAgent, wasStartedHere } from "./agentTerminals";
import type { MarkdownFolder } from "./markdownFolder";
import type { PlanStore } from "./planStore";
import { prepareSandbox, type Launcher } from "./sandbox";

export interface DelegateContext {
  folder: vscode.WorkspaceFolder;
  store: PlanStore;
  workflowStore: MarkdownFolder<WorkflowFile>;
  workflows: readonly WorkflowFile[];
  graph: Graph;
  storage: vscode.Uri;
  memory: vscode.Memento;
}

type Item = vscode.QuickPickItem & { start?: () => Promise<void> };

export async function chooseAgent(plan: Plan, context: DelegateContext): Promise<void> {
  const own = blocksOf(plan);
  const current = currentWorkflow(plan, context.workflows);
  const items: Item[] = [
    ...(current ? [
      separator(`Workflow ${current.name}`),
      ...nextStages(current, plan.stage!).map((id) => stageItem(`Next: ${id}`, current, id)),
      stageItem(`Run again: ${plan.stage}`, current, plan.stage!),
    ] : []),
    separator("One run"),
    ...PROVIDERS.map((p) => ({ label: p.name, detail: `Starts in a terminal. Needs the ${p.command} command.`, start: () => run(plan, { provider: p.id }, context) })),
    {
      label: "Another agent",
      detail: hasBlocks(own) ? "Not available: Big Brother cannot block folders for an agent it does not start." : "Copies the prompt, so you can paste it to any agent.",
      start: () => copy(plan, context),
    },
    ...(context.workflows.length > 0 ? [separator("Workflows")] : []),
    ...context.workflows.map((file) => "workflow" in file
      ? { ...stageItem(file.workflow.name, file.workflow, file.workflow.stages[0]!.id), description: file.workflow.stages.map((s) => s.id).join(" → ") }
      : { label: file.slug, detail: `Cannot be used: ${file.error}`, start: () => Promise.reject(new Error(`${file.slug}.md: ${file.error}`)) }),
  ];
  const chosen = await vscode.window.showQuickPick(items, { title: `Delegate "${plan.name}"`, placeHolder: "Choose an agent or a workflow" });
  await chosen?.start?.();

  function stageItem(label: string, workflow: Workflow, id: string): Item {
    const stage = workflow.stages.find((s) => s.id === id)!;
    return {
      label, detail: [`${id}: ${harnessText(stage)}`, ...blockLines(mergeBlocks(own, stage))].join(" · "),
      start: () => runStage(plan, workflow, id, context),
    };
  }
}

export async function startStage(plan: Plan, stage: string, context: DelegateContext): Promise<void> {
  const workflow = currentWorkflow(plan, context.workflows);
  if (!workflow || (stage !== plan.stage && !nextStages(workflow, plan.stage!).includes(stage))) {
    throw new Error(`${stage} is not a stage that can start now`);
  }
  await runStage(plan, workflow, stage, context);
}

function currentWorkflow(plan: Plan, workflows: readonly WorkflowFile[]): Workflow | undefined {
  const file = workflows.find((w) => w.slug === plan.workflow);
  return file && "workflow" in file && file.workflow.stages.some((s) => s.id === plan.stage) ? file.workflow : undefined;
}

async function runStage(plan: Plan, workflow: Workflow, id: string, context: DelegateContext): Promise<void> {
  await run(plan, workflow.stages.find((s) => s.id === id)!, context, { workflow, stage: id });
}

async function run(plan: Plan, wanted: Harness & Partial<Blocks>, context: DelegateContext, at?: { workflow: Workflow; stage: string }): Promise<void> {
  const { folder, memory } = context;
  const { slug } = plan;
  const harness = wanted.provider === undefined ? await chooseProvider(at?.stage ?? plan.name) : wanted;
  if (!harness) return;
  const blocks = mergeBlocks(blocksOf(plan), blocksOf(wanted));
  const blocked = hasBlocks(blocks);
  const running = agentTerminals(slug);
  const known = [
    ...blockKeys("plan", blocksOf(plan)),
    ...(at ? at.workflow.stages.flatMap((s) => blockKeys(`${at.workflow.slug} ${s.id}`, s)) : []),
  ];
  const memoryKey = `blocks:${slug}`;
  const remembered = memory.get<string[]>(memoryKey, []);
  const isCompared = (key: string) => key.startsWith("plan:") || (at !== undefined && key.startsWith(`${at.workflow.slug} `));
  const removed = remembered.filter((key) => isCompared(key) && !known.includes(key));
  if (at || blocked || running.length > 0 || removed.length > 0) {
    const detail = [
      harnessText(harness),
      ...blockLines(blocks),
      ...(blocks.noAccess.length > 0 ? ["Git is not available to the agent, because its history contains the blocked files."] : []),
      ...(removed.length > 0 ? [`Warning: blocks were removed since the last start: ${removed.join("; ")}`] : []),
      ...(running.length > 0 ? [`This closes ${running.map((t) => `"${t.name}"`).join(", ")}, so that agent loses its access.`] : []),
      ...(running.length === 0 && blocked && plan.status === "building" && !wasStartedHere(slug)
        ? ["Close any agent that still works on this plan. Blocks do not apply to agents that are already running."] : []),
    ].join("\n");
    if (await vscode.window.showInformationMessage(`Start ${at ? `${at.stage} for ` : ""}"${plan.name}"?`, { modal: true, detail }, "Start") !== "Start") return;
  }
  const ref = at && { workflow: at.workflow.slug, stage: at.stage };
  const command = commandFor(harness, promptFor(slug, ref));
  const launcher: Launcher | undefined = blocked ? await prepareSandbox({
    root: folder.uri.fsPath, blocks, protect: [WORKFLOWS_FOLDER], storage: context.storage.fsPath, name: `${slug}-${at?.stage ?? "run"}`,
  }) : undefined;
  if (at) await context.workflowStore.save(at.workflow.slug);
  await begin(plan, context, ref);
  await memory.update(memoryKey, [...remembered.filter((key) => !isCompared(key)), ...known]);
  for (const terminal of agentTerminals(slug)) terminal.dispose();
  startAgent(slug, at?.stage, command, folder.uri, launcher);
}

async function copy(plan: Plan, context: DelegateContext): Promise<void> {
  if (hasBlocks(blocksOf(plan))) throw new Error("This plan blocks folders, and Big Brother cannot enforce that for an agent it does not start");
  const prompt = promptFor(plan.slug);
  await begin(plan, context);
  await vscode.env.clipboard.writeText(prompt);
  void vscode.window.showInformationMessage(`Copied. Paste it to your agent: ${prompt}`);
}

async function begin(plan: Plan, { store, graph }: DelegateContext, at?: { workflow: string; stage: string }): Promise<void> {
  await store.edit(plan.slug, {
    at: at ?? null,
    ...(plan.status !== "building" && {
      status: "building",
      ...(plan.kind === "change" && { fingerprint: fingerprint(plan.path, graph) }),
    }),
  }, true);
}

async function chooseProvider(what: string): Promise<Harness | undefined> {
  const chosen = await vscode.window.showQuickPick(PROVIDERS.map((p) => ({ label: p.name, detail: `Needs the ${p.command} command.`, id: p.id })), {
    title: `Provider for ${what}`, placeHolder: "Choose who does this",
  });
  return chosen && { provider: chosen.id };
}

function blockLines({ noAccess, readOnly }: Blocks): string[] {
  return [
    ...(noAccess.length > 0 ? [`No access: ${noAccess.join(", ")}`] : []),
    ...(readOnly.length > 0 ? [`Read only: ${readOnly.join(", ")}`] : []),
  ];
}

function blockKeys(owner: string, { noAccess, readOnly }: Blocks): string[] {
  return [...noAccess.map((p) => `${owner}: no access to ${p}`), ...readOnly.map((p) => `${owner}: read only ${p}`)];
}

function separator(label: string): Item {
  return { label, kind: vscode.QuickPickItemKind.Separator };
}
