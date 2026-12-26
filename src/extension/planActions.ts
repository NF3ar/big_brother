import * as vscode from "vscode";
import { baseName, type Graph } from "../core/model";
import { fingerprint, isUnder } from "../core/plans/check";
import { isDescribed, projectPath, type Plan, type PlanEdit, type PlanFile } from "../core/plans/planFile";
import { promptFor } from "../core/plans/prompt";
import type { PlanAction, WebviewMessage } from "../webview/protocol";
import type { PlanStore } from "./planStore";

export interface PlanContext {
  folder: vscode.WorkspaceFolder;
  store: PlanStore;
  plans: readonly PlanFile[];
  graph: Graph;
  openBeside(uri: vscode.Uri): Promise<void>;
}

type Agent = "claude" | "other";

const AGENTS: readonly (vscode.QuickPickItem & { agent: Agent })[] = [
  { label: "Claude Code", detail: "Starts in a terminal. Needs the claude command.", agent: "claude" },
  { label: "Another agent", detail: "Copies the prompt, so you can paste it to any agent.", agent: "other" },
];

type PlanMessage = Extract<WebviewMessage, { type: "createModule" | "describeChange" | "connect" | "disconnect" | "plan" }>;

export async function handlePlanMessage(message: PlanMessage, context: PlanContext): Promise<string | undefined> {
  const { store, plans, graph } = context;
  const active = plans.flatMap((p) => ("plan" in p && p.plan.status !== "done" ? [p.plan] : []));
  const isCode = (path: string) => [...graph.components.values()].some((c) => isUnder(c.path, path));

  switch (message.type) {
    case "createModule": {
      const name = message.name.trim();
      const path = projectPath(message.path);
      if (!name) return refuse("Give the module a name.");
      if (!path) return refuse("The folder must be inside the project.");
      if (isCode(path)) return refuse(`${path} already has code. Select it in the graph and choose "Describe a change".`);
      if (active.some((p) => p.path === path)) return refuse(`There is already a plan for ${path}.`);
      return open(await store.create({ kind: "module", name, path }));
    }
    case "describeChange": {
      const path = projectPath(message.path);
      if (!path || !isCode(path)) return refuse("That code no longer exists.");
      const existing = active.find((p) => p.path === path);
      return open(existing?.slug ?? await store.create({ kind: "change", name: `Change ${baseName(path)}`, path }));
    }
    case "connect":
    case "disconnect": {
      const plan = find(message.slug);
      const path = projectPath(message.path);
      if (!plan || !path) return undefined;
      const connection = message.direction === "to" ? { to: path } : { from: path };
      const exists = plan.connections.some((c) => c.to === connection.to && c.from === connection.from);
      if (message.type === "disconnect") await store.edit(plan.slug, { remove: { ...connection, ...(message.kind && { kind: message.kind }) } });
      else if (!exists && path !== plan.path && (isCode(path) || active.some((p) => p.path === path))) {
        await store.edit(plan.slug, { add: connection });
      }
      return plan.slug;
    }
    case "plan": {
      const file = plans.find((p) => p.slug === message.slug);
      return file && act(message.action, file);
    }
  }

  function find(slug: string): Plan | undefined {
    return active.find((p) => p.slug === slug);
  }

  async function open(slug: string): Promise<string> {
    await context.openBeside(await store.uri(slug));
    return slug;
  }

  async function act(action: PlanAction, file: PlanFile): Promise<string | undefined> {
    const { slug } = file;
    if (action === "edit") return open(slug);
    if (action === "delete") {
      const answer = await vscode.window.showWarningMessage(
        `Delete the plan "${"plan" in file ? file.plan.name : slug}"?`,
        { modal: true, detail: "The file moves to the trash. Code is not affected." }, "Delete");
      if (answer === "Delete") await store.delete(slug);
      return undefined;
    }
    if (!("plan" in file)) return refuse(`${slug}.md cannot be read: ${file.error}`);
    if (action === "done") await store.edit(slug, { status: "done" });
    else if (action === "reopen") await store.edit(slug, { status: "draft" });
    else if (file.plan.status === "done") return refuse(`"${file.plan.name}" is marked done. Reopen it first.`);
    else await handOff(file.plan);
    return slug;
  }

  async function handOff(plan: Plan): Promise<void> {
    if (!isDescribed(await store.text(plan.slug))) {
      const answer = await vscode.window.showWarningMessage(
        `"${plan.name}" has no description yet, so the agent would have to guess.`, "Describe it", "Continue anyway");
      if (answer === "Describe it") await open(plan.slug);
      if (answer !== "Continue anyway") return;
    }
    const chosen = await vscode.window.showQuickPick(AGENTS, {
      title: `Delegate "${plan.name}"`, placeHolder: "Choose an agent",
    });
    if (!chosen) return;
    const start: PlanEdit = plan.status === "building" ? {} : {
      status: "building",
      ...(plan.kind === "change" && { fingerprint: fingerprint(plan.path, graph) }),
    };
    await store.edit(plan.slug, start, true);
    const prompt = promptFor(plan.slug);
    if (chosen.agent === "other") {
      await vscode.env.clipboard.writeText(prompt);
      void vscode.window.showInformationMessage(`Copied. Paste it to your agent: ${prompt}`);
    } else {
      const terminal = vscode.window.createTerminal({ name: `Build ${plan.slug}`, cwd: context.folder.uri });
      terminal.show();
      terminal.sendText(`claude "${prompt}"`);
    }
  }
}

function refuse(reason: string): undefined {
  void vscode.window.showWarningMessage(reason);
  return undefined;
}
