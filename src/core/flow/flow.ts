export type StepKind = "start" | "end" | "step" | "decision" | "loop" | "exit";

export interface FlowStep {
  kind: StepKind;
  text: string;
  line: number;
}

export interface FlowLink {
  from: number;
  to: number;
  label?: string;
}

export interface Flow {
  steps: FlowStep[];
  links: FlowLink[];
}

interface Handler {
  label: string;
  body: Statement[];
  catches?: string[];
}

export type Statement = { text: string; line: number } & (
  | { kind: "step" }
  | { kind: "if"; then: Statement[]; otherwise: Statement[] }
  | { kind: "loop"; body: Statement[]; otherwise?: Statement[]; isEach?: boolean; isEndless?: boolean; runsFirst?: boolean; label?: string }
  | { kind: "switch"; cases: { label: string; body: Statement[]; isDefault: boolean }[]; fallsThrough: boolean; label?: string }
  | { kind: "try"; body: Statement[]; handlers: Handler[]; otherwise: Statement[]; last?: Statement[] }
  | { kind: "exit"; exit: ExitKind; label?: string; error?: string }
);

type ExitKind = "return" | "throw" | "break" | "continue";

export interface FlowBody {
  title: string;
  line: number;
  body: Statement[];
}

type Ends = { from: number; label?: string }[];
type Leaving = { exit: ExitKind; label?: string; error?: string };
type Layer =
  | { kind: "loop"; label?: string; breaks: Ends; continues: Ends }
  | { kind: "switch"; label?: string; breaks: Ends }
  | { kind: "catch"; handlers: (Handler & { entry: Ends })[] }
  | { kind: "finally"; entry: Ends; leaving: Leaving[] };

export function buildFlow(bodies: readonly FlowBody[]): Flow {
  const flow: Flow = { steps: [], links: [] };
  for (const { title, line, body } of bodies) {
    const finished: Ends = [];
    const start = add("start", title, line, []);
    finished.push(...sequence(body, [{ from: start }], [], finished));
    if (finished.length > 0) add("end", "End", line, finished);
  }
  return flow;

  function connect(ends: Ends, to: number): void {
    for (const { from, label } of ends) {
      if (flow.links.some((l) => l.from === from && l.to === to && l.label === label)) continue;
      flow.links.push({ from, to, ...(label !== undefined && { label }) });
    }
  }

  function add(kind: StepKind, text: string, line: number, ends: Ends): number {
    const id = flow.steps.push({ kind, text, line }) - 1;
    connect(ends, id);
    return id;
  }

  function sequence(statements: readonly Statement[], ends: Ends, layers: readonly Layer[], finished: Ends): Ends {
    return statements.reduce((before, s) => statement(s, before, layers, finished), ends);
  }

  function statement(s: Statement, ends: Ends, layers: readonly Layer[], finished: Ends): Ends {
    const inside = (body: readonly Statement[], from: Ends, ...added: Layer[]) => sequence(body, from, [...layers, ...added], finished);
    switch (s.kind) {
      case "step":
        return [{ from: add("step", s.text, s.line, ends) }];
      case "if": {
        const at = add("decision", s.text, s.line, ends);
        return [...inside(s.then, [{ from: at, label: "yes" }]), ...inside(s.otherwise, [{ from: at, label: "no" }])];
      }
      case "loop": {
        const layer: Layer & { kind: "loop" } = { kind: "loop", breaks: [], continues: [], ...(s.label && { label: s.label }) };
        if (s.runsFirst) {
          const top = add("loop", "repeat", s.line, ends);
          const after = inside(s.body, [{ from: top }], layer);
          const test = add("decision", s.text, s.line, [...after, ...layer.continues]);
          connect([s.isEndless ? { from: test } : { from: test, label: "yes" }], top);
          return [...(s.isEndless ? [] : [{ from: test, label: "no" }]), ...layer.breaks];
        }
        const at = add("loop", s.text, s.line, ends);
        const enter = s.isEndless ? { from: at } : { from: at, label: s.isEach ? "next" : "yes" };
        connect([...inside(s.body, [enter], layer), ...layer.continues], at);
        const leave = s.isEndless ? [] : [{ from: at, label: s.isEach ? "done" : "no" }];
        return [...inside(s.otherwise ?? [], leave), ...layer.breaks];
      }
      case "switch": {
        const at = add("decision", s.text, s.line, ends);
        const layer: Layer & { kind: "switch" } = { kind: "switch", breaks: [], ...(s.label && { label: s.label }) };
        const out: Ends = [];
        let above: Ends = [];
        for (const c of s.cases) {
          const after = inside(c.body, [{ from: at, label: c.label }, ...above], ...(s.fallsThrough ? [layer] : []));
          if (s.fallsThrough) above = after;
          else out.push(...after);
        }
        return [...out, ...above, ...layer.breaks, ...(s.cases.some((c) => c.isDefault) ? [] : [{ from: at, label: "otherwise" }])];
      }
      case "try": {
        const at = add("step", "try", s.line, ends);
        const last: (Layer & { kind: "finally" })[] = s.last ? [{ kind: "finally", entry: [], leaving: [] }] : [];
        const handlers = s.handlers.map((h) => ({ ...h, entry: [{ from: at, label: h.label }] as Ends }));
        const tried = inside(s.body, [{ from: at }], ...last, { kind: "catch", handlers });
        const normal = inside(s.otherwise, tried, ...last);
        for (const h of handlers) normal.push(...inside(h.body, h.entry, ...last));
        if (!s.last) return normal;
        const { entry, leaving } = last[0]!;
        if (handlers.length === 0) {
          entry.push({ from: at, label: "on error" });
          leaving.push({ exit: "throw" });
        }
        const after = inside(s.last, [...normal, ...entry]);
        const seen = new Set<string>();
        for (const l of leaving) {
          const key = JSON.stringify(l);
          if (seen.has(key)) continue;
          seen.add(key);
          leave(l, after.map((e) => ({ ...e, label: `after ${l.exit === "throw" ? "an error" : l.exit}` })), layers, true, finished, s.line);
        }
        return normal.length > 0 ? after : [];
      }
      case "exit": {
        const { exit } = s;
        const from = exit === "return" || exit === "throw" ? [{ from: add("exit", s.text, s.line, ends) }] : ends;
        leave({ exit, ...(s.label && { label: s.label }), ...(s.error && { error: s.error }) }, from, layers, false, finished, s.line);
        return [];
      }
    }
  }

  function leave(leaving: Leaving, ends: Ends, layers: readonly Layer[], isResumed: boolean, finished: Ends, line: number): void {
    const { exit, label, error } = leaving;
    for (const layer of [...layers].reverse()) {
      if (layer.kind === "finally") {
        layer.entry.push(...ends);
        layer.leaving.push(leaving);
        return;
      }
      if (layer.kind === "catch") {
        if (exit !== "throw") continue;
        for (const h of layer.handlers) {
          const isCaught = !h.catches || (error !== undefined && h.catches.includes(error));
          h.entry.push(...(isCaught ? ends : ends.map((e) => ({ ...e, label: "if it matches" }))));
          if (isCaught) return;
        }
      } else if (exit === "break" || exit === "continue") {
        if (label !== undefined ? layer.label !== label : exit === "continue" && layer.kind === "switch") continue;
        if (exit === "break") layer.breaks.push(...ends);
        else if (layer.kind === "loop") layer.continues.push(...ends);
        return;
      }
    }
    if (!isResumed) return;
    if (exit === "throw") add("exit", "The error continues", line, ends);
    else finished.push(...ends);
  }
}
