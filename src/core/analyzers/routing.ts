import type { RoutingFacts } from "./analyzer";

const APP_NAME = /^(?:app|application|server)$/;

export function isAppName(name: string): boolean {
  return APP_NAME.test(name);
}

export function addGroup(facts: RoutingFacts, name: string, prefix: string | undefined, isApp: boolean): void {
  const known = facts.groups.find((g) => g.name === name);
  if (!known) facts.groups.push({ name, isApp, ...(prefix !== undefined && { prefix }) });
  else if (known.prefix !== prefix || known.isApp !== isApp) delete known.prefix;
}
