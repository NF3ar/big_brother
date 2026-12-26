import type { Blocks } from "../../core/sandbox/sandbox";
import type { WorkflowEdit, WorkflowFile } from "../../core/workflows/workflowFile";

export type EditorHostMessage = { type: "workflow"; file: WorkflowFile } | { type: "refused"; message: string };
export type EditorMessage =
  | { type: "ready" }
  | { type: "edit"; edit: WorkflowEdit }
  | { type: "choosePath"; id: string; access: keyof Blocks }
  | { type: "openText" };
