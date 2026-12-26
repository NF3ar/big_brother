export interface Provider {
  id: string;
  name: string;
  command: string;
  models: readonly string[];
  permissions: readonly { id: string; label: string }[];
}

export interface Harness {
  provider?: string;
  model?: string;
  permissions?: string;
}

export const PROVIDERS: readonly Provider[] = [{
  id: "claude",
  name: "Claude Code",
  command: "claude",
  models: ["fable", "opus", "sonnet", "haiku"],
  permissions: [
    { id: "manual", label: "Ask before changes" },
    { id: "acceptEdits", label: "Accept file changes" },
    { id: "plan", label: "Plan only, no changes" },
  ],
}];

export function readHarness({ provider, model, permissions }: Record<string, unknown>): Harness {
  if (provider == null) {
    if (model != null || permissions != null) throw new Error("model and permissions need a provider");
    return {};
  }
  const known = PROVIDERS.find((p) => p.id === provider);
  if (!known) throw new Error(`provider must be ${PROVIDERS.map((p) => p.id).join(" or ")}`);
  const chosenModel = known.models.find((m) => m === model);
  if (model != null && !chosenModel) throw new Error(`model must be one of ${known.models.join(", ")}`);
  const mode = known.permissions.find((p) => p.id === permissions)?.id;
  if (permissions != null && !mode) throw new Error(`permissions must be one of ${known.permissions.map((p) => p.id).join(", ")}`);
  return { provider: known.id, ...(chosenModel && { model: chosenModel }), ...(mode && { permissions: mode }) };
}

export function commandFor(harness: Harness, prompt: string): string {
  const { provider, model, permissions } = readHarness({ ...harness });
  const known = PROVIDERS.find((p) => p.id === provider);
  if (!known) throw new Error("Choose a provider first");
  if (!/^[\w ./,:-]+$/.test(prompt)) throw new Error("The prompt contains characters that are not safe in a terminal");
  return [
    known.command, ...(model ? ["--model", model] : []), ...(permissions ? ["--permission-mode", permissions] : []), `"${prompt}"`,
  ].join(" ");
}

export function harnessText({ provider, model, permissions }: Harness): string {
  const known = PROVIDERS.find((p) => p.id === provider);
  if (!known) return "provider chosen at start";
  return [known.name, model, known.permissions.find((p) => p.id === permissions)?.label.toLowerCase()].filter(Boolean).join(", ");
}
