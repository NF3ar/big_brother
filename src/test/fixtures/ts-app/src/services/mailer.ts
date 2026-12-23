import { bus } from "./events";
export function startMailer() {
  bus.on("user:registered", (user) => console.log("welcome", user.name));
}
