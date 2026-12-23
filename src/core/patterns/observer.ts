import type { Evidence, Participant, Pattern } from "../model";
import { pattern, typeParticipant, type PatternContext } from "./context";

const SUBSCRIBE_NAME = /^(?:subscribe|on|once|observe|attach|register|listen|watch)(?![a-z])|listener|observer|subscriber/i;

export function observers(context: PatternContext): Pattern[] {
  return [...subjects(context), ...events(context)];
}

function subjects(context: PatternContext): Pattern[] {
  return context.types.flatMap((type) => {
    const { fact, file } = type;
    for (const subscribe of fact.methods) {
      for (const field of subscribe.addsTo) {
        const notify = fact.methods.find((m) => m.notifies.some((n) => n.field === field));
        if (!notify) continue;
        const direct = notify.notifies.some((n) => n.field === field && n.direct);
        if (!direct && !SUBSCRIBE_NAME.test(subscribe.name)) continue;
        return [pattern("observer", fact.name, { id: type.id, hash: fact.hash }, direct ? "high" : "medium",
          [typeParticipant(type, "subject")], [
            { text: `${subscribe.name}() adds to "${field}"`, path: file.path, line: subscribe.line },
            { text: `${notify.name}() calls everything in "${field}"`, path: file.path, line: notify.line },
          ])];
      }
    }
    return [];
  });
}

function events(context: PatternContext): Pattern[] {
  const byName = new Map<string, { send: Evidence[]; receive: Evidence[] }>();
  for (const { path, facts } of context.files) {
    for (const c of facts.channels) {
      if (c.kind !== "event") continue;
      const entry = byName.get(c.name) ?? { send: [], receive: [] };
      entry[c.role].push({ text: c.role === "send" ? "Emits it" : "Listens for it", path, line: c.line });
      byName.set(c.name, entry);
    }
  }
  return [...byName].filter(([, e]) => e.send.length > 0 && e.receive.length > 0).map(([name, e]) => {
    const participants = (list: Evidence[], role: string): Participant[] =>
      [...new Set(list.map((x) => x.path))].map((path) => ({ name: path.slice(path.lastIndexOf("/") + 1), role, path }));
    return pattern("observer", `"${name}"`, { id: `event ${name}`, hash: "" }, "medium",
      [...participants(e.send, "emitter"), ...participants(e.receive, "listener")], [...e.send, ...e.receive]);
  });
}
