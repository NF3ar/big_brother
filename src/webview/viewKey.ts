import type { View } from "../core/view";

export function viewKey({ kind, flow, level, scope, hasMethods }: View): string {
  const prefix = kind === "architecture" ? "" : `${kind} ${flow?.id ?? ""} `;
  return prefix + (scope ? `${scope.kind} ${scope.path}${hasMethods ? " methods" : ""}` : level);
}
