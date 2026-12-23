import type { View } from "../core/view";

export function viewKey({ level, scope, hasMethods }: View): string {
  return scope ? `${scope.kind} ${scope.path}${hasMethods ? " methods" : ""}` : level;
}
