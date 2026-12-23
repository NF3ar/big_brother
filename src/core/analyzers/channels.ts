export const SEND_EVENT = new Set(["emit", "dispatchEvent"]);
export const RECEIVE_EVENT = new Set(["on", "once", "addEventListener", "addListener"]);
export const GENERIC_EVENTS = new Set([
  "error", "data", "end", "close", "open", "finish", "message", "connect", "connection",
  "disconnect", "exit", "ready", "change", "click", "input", "load", "submit",
]);
export const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete"]);
export const HTTP_CLIENTS = /^(?:axios|http|httpClient|api|apiClient|client|ky|got|requests|httpx|session)$/;

const ADDRESS = /^https?:\/\/([^/?#\0]+)([^?#]*)/;

export function outsideAddress(text: string): { host: string; path: string } | undefined {
  const found = ADDRESS.exec(text);
  return found ? { host: found[1]!, path: normalRoute(found[2]!.replaceAll(UNKNOWN, "{}")) } : undefined;
}

export const UNKNOWN = "\0";

export function routePath(text: string): string | undefined {
  if (!text.startsWith("/")) return undefined;
  const path = text.replace(/[?#].*$/s, "");
  const segments = path.split("/").map((s) => (s === UNKNOWN ? "{}" : s));
  return segments.some((s) => s.includes(UNKNOWN)) ? undefined : normalRoute(segments.join("/"));
}

export function normalRoute(route: string): string {
  const segments = route.split("/").filter(Boolean).map((s) => (/^(?:\{[^{}]*\}|<[^<>]*>|:\w+)$/.test(s) ? "{}" : s));
  return `/${segments.join("/")}`;
}
