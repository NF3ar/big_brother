import * as vscode from "vscode";
import { baseName } from "../core/model";
import { isUnder } from "../core/plans/check";
import { isDescribed, newPlanText, type Plan, type PlanFile } from "../core/plans/planFile";
import { projectPath } from "../core/settingsBlock";
import type { PlanAction, WebviewMessage } from "../webview/protocol";
import { choosePath } from "./choosePath";
import { chooseAgent, startStage, type DelegateContext } from "./delegate";

export interface PlanContext extends DelegateContext {
  plans: readonly PlanFile[];
  openBeside(uri: vscode.Uri): Promise<void>;
}

type PlanMessage = Extract<WebviewMessage, { type: "createModule" | "describeChange" | "connect" | "disconnect" | "plan" | "stage" | "block" | "unblock" }>;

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
      return open(await create({ kind: "module", name, path }));
    }
    case "describeChange": {
      const path = projectPath(message.path);
      if (!path || !isCode(path)) return refuse("That code no longer exists.");
      const existing = active.find((p) => p.path === path);
      return open(existing?.slug ?? await create({ kind: "change", name: `Change ${baseName(path)}`, path }));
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
    case "stage": {
      const plan = find(message.slug);
      if (plan) await startStage(plan, message.stage, context);
      return plan?.slug;
    }
    case "block": {
      const plan = find(message.slug);
      if (!plan) return undefined;
      const files = [...graph.components.values()].filter((c) => c.kind === "file").map((c) => c.path);
      const path = await choosePath(context.folder, files, message.access === "noAccess" ? "No access for agents" : "Read only for agents");
      if (path) await store.edit(plan.slug, { block: { path, access: message.access } });
      return plan.slug;
    }
    case "unblock": {
      const plan = find(message.slug);
      if (plan) await store.edit(plan.slug, { unblock: message.path });
      return plan?.slug;
    }
    case "plan": {
      const file = plans.find((p) => p.slug === message.slug);
      return file && act(message.action, file);
    }
  }

  function find(slug: string): Plan | undefined {
    return active.find((p) => p.slug === slug);
  }

  function create(plan: Pick<Plan, "kind" | "name" | "path">): Promise<string> {
    return store.create(plan.name, newPlanText(plan));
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
    else if (action === "reopen") await store.edit(slug, { status: "draft", at: null });
    else if (file.plan.status === "done") return refuse(`"${file.plan.name}" is marked done. Reopen it first.`);
    else if (await isReady(file.plan)) await chooseAgent(file.plan, context);
    return slug;
  }

  async function isReady(plan: Plan): Promise<boolean> {
    if (isDescribed(await store.text(plan.slug))) return true;
    const answer = await vscode.window.showWarningMessage(
      `"${plan.name}" has no description yet, so the agent would have to guess.`, "Describe it", "Continue anyway");
    if (answer === "Describe it") await open(plan.slug);
    return answer === "Continue anyway";
  }
}

function refuse(reason: string): undefined {
  void vscode.window.showWarningMessage(reason);
  return undefined;
}
