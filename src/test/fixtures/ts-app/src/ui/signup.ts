export function signup(name: string) {
  return fetch("/api/users", { method: "POST", body: JSON.stringify({ name }) });
}
