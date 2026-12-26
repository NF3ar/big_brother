import type { RelationKind } from "../core/model";
import type { Blocks } from "../core/sandbox/sandbox";
import type { WorkflowFile } from "../core/workflows/workflowFile";
import type { DiagramKind, Scope, View, ViewLevel } from "../core/view";

export interface RenderMessage {
  type: "render";
  view: View;
  workflows: WorkflowFile[];
  moduleRoot: string;
  counts: { files: number; added: number; modified: number; deleted: number };
  notice?: string;
}

export type PlanAction = "edit" | "delegate" | "done" | "reopen" | "delete";

export type WorkflowAction = "design" | "edit" | "delete";

export type HostMessage = RenderMessage | { type: "selectPlan"; slug: string } | { type: "error"; message: string };
export type WebviewMessage =
  | { type: "ready" }
  | { type: "setLevel"; level: ViewLevel }
  | { type: "navigate"; scope?: Scope }
  | { type: "setKind"; kind: DiagramKind }
  | { type: "choose" }
  | { type: "showFlow"; id: string }
  | { type: "setOutside"; hidden: boolean }
  | { type: "setMethods"; shown: boolean }
  | { type: "setTests"; hidden: boolean }
  | { type: "setCritical"; shown: boolean }
  | { type: "openSource"; path: string; line: number; deleted?: boolean }
  | { type: "createModule"; name: string; path: string }
  | { type: "describeChange"; path: string }
  | { type: "connect" | "disconnect"; slug: string; direction: "to" | "from"; path: string; kind?: RelationKind }
  | { type: "plan"; action: PlanAction; slug: string }
  | { type: "stage"; slug: string; stage: string }
  | { type: "block"; slug: string; access: keyof Blocks }
  | { type: "unblock"; slug: string; path: string }
  | { type: "newWorkflow" }
  | { type: "workflow"; action: WorkflowAction; slug: string };
