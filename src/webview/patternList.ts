import { mark, STATUS_STYLE } from "../core/mermaid";
import type { PatternKind } from "../core/model";
import { create, createButton } from "./dom";
import type { PatternView } from "../core/view";

const TITLES: Record<PatternKind, string> = {
  layered: "Layered",
  singleton: "Singleton",
  adapter: "Adapter",
  factory: "Factory",
  observer: "Observer / Event",
  repository: "Repository",
  injection: "Dependency injection",
};

const CONFIDENCE_HELP = "How sure the detection is. High: strong evidence. Medium: likely. Low: a hint, check the code.";

interface Actions {
  selected(): void;
  openSource(path: string, line: number, deleted: boolean): void;
}

export class PatternList {
  private patterns: PatternView[] = [];
  private selectedId: string | undefined;

  constructor(private readonly root: HTMLElement, private readonly actions: Actions) {}

  get focus(): ReadonlySet<string> | undefined {
    const selected = this.patterns.find((p) => p.id === this.selectedId);
    return selected && selected.nodes.length > 0 ? new Set(selected.nodes) : undefined;
  }

  show(patterns: PatternView[]): void {
    this.patterns = patterns;
    if (!patterns.some((p) => p.id === this.selectedId)) this.selectedId = undefined;
    this.render();
  }

  private render(): void {
    const { scrollTop } = this.root;
    const focusedId = this.root.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.id : undefined;
    const children: HTMLElement[] = [];
    let kind: PatternKind | undefined;
    for (const p of this.patterns) {
      if (p.kind !== kind) children.push(create("h2", "", TITLES[p.kind]));
      kind = p.kind;
      children.push(this.item(p));
      if (p.id === this.selectedId) children.push(this.details(p));
    }
    if (children.length === 0) children.push(create("p", "", "No known patterns found."));
    else children.unshift(header());
    this.root.replaceChildren(...children);
    this.root.scrollTop = scrollTop;
    if (focusedId !== undefined) {
      [...this.root.querySelectorAll<HTMLElement>("[data-id]")].find((e) => e.dataset.id === focusedId)?.focus({ preventScroll: true });
    }
  }

  private item(p: PatternView): HTMLElement {
    const button = create("button", "pattern");
    button.setAttribute("type", "button");
    button.setAttribute("aria-pressed", String(p.id === this.selectedId));
    button.dataset.id = p.id;
    const name = create("span");
    const label = create("span", p.status === "unchanged" ? "" : "status", mark(p.name, p.status));
    if (p.status !== "unchanged") label.style.background = STATUS_STYLE[p.status].fill;
    name.append(label);
    button.append(name, create("span", `confidence ${p.confidence}`, p.confidence));
    button.addEventListener("click", () => {
      this.selectedId = p.id === this.selectedId ? undefined : p.id;
      this.render();
      this.actions.selected();
    });
    return button;
  }

  private details(p: PatternView): HTMLElement {
    const details = create("div", "details");
    if (p.nodes.length === 0) details.append(create("small", "", "Not part of what is shown now. Go to Project to see it."));
    for (const { name, role } of p.participants) {
      const line = create("div", "", `${name} `);
      line.append(create("small", "", role));
      details.append(line);
    }
    for (const { text, path, line } of p.evidence) {
      const row = create("div", "", text);
      row.append(document.createElement("br"));
      const isDeleted = p.status === "deleted";
      row.append(createButton("link", `${path}:${line}${isDeleted ? " (last commit)" : ""}`, () => this.actions.openSource(path, line, isDeleted)));
      details.append(row);
    }
    return details;
  }
}

function header(): HTMLElement {
  const header = create("div", "columns");
  const help = create("button", "info", "i");
  help.type = "button";
  help.dataset.id = "confidence help";
  help.setAttribute("aria-label", "What confidence means");
  help.setAttribute("aria-describedby", "confidence-help");
  const tooltip = create("div", "tooltip", CONFIDENCE_HELP);
  tooltip.id = "confidence-help";
  tooltip.setAttribute("role", "tooltip");
  const confidence = create("span", "", "Confidence ");
  confidence.append(help);
  header.append(create("span", "", "Pattern"), confidence, tooltip);
  return header;
}
