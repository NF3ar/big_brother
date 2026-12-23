import type { PlanView } from "../core/view";
import { create, createButton } from "./dom";
import type { PlanAction, WebviewMessage } from "./protocol";

export class PlanList {
  private plans: PlanView[] = [];
  private selected: string | undefined;

  constructor(private readonly root: HTMLElement, private readonly send: (message: WebviewMessage) => void) {}

  show(plans: PlanView[]): void {
    const isDone = (p: PlanView) => "plan" in p && p.plan.status === "done";
    this.plans = [...plans.filter((p) => !isDone(p)), ...plans.filter(isDone)];
    this.render();
  }

  select(slug: string | undefined): void {
    this.selected = slug;
    this.render();
    this.root.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
  }

  private render(): void {
    const active = this.root.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.id : undefined;
    const children: HTMLElement[] = [create("h2", "", "Plans")];
    if (this.plans.length === 0) children.push(create("p", "", "Nothing planned. Use New module, or select code in the graph to describe a change."));
    for (const p of this.plans) {
      children.push(this.item(p));
      if (p.slug === this.selected) children.push(this.details(p));
    }
    this.root.replaceChildren(...children);
    if (active !== undefined) {
      [...this.root.querySelectorAll<HTMLElement>("[data-id]")].find((e) => e.dataset.id === active)?.focus({ preventScroll: true });
    }
  }

  private item(p: PlanView): HTMLElement {
    const button = createButton("pattern", "", () => this.select(p.slug === this.selected ? undefined : p.slug));
    button.setAttribute("aria-pressed", String(p.slug === this.selected));
    button.dataset.id = p.slug;
    const name = create("span");
    name.append(create("span", "plan" in p && p.plan.status !== "done" ? "status plan" : "", "plan" in p ? p.plan.name : p.slug));
    button.append(name, create("span", "", summary(p)));
    return button;
  }

  private details(p: PlanView): HTMLElement {
    const details = create("div", "details");
    const actions = create("div", "actions");
    const add = (label: string, action: PlanAction) => {
      const button = createButton("", label, () => this.send({ type: "plan", action, slug: p.slug }));
      button.dataset.id = `${p.slug} ${action}`;
      actions.append(button);
    };
    if ("error" in p) {
      details.append(create("div", "error-text", p.error));
      add("Edit", "edit");
    } else {
      const { plan, check } = p;
      const what = plan.kind === "module"
        ? check.built ? `${check.files} ${check.files === 1 ? "file" : "files"} in ${plan.path}` : `No code in ${plan.path} yet`
        : check.built ? `${plan.path} has changed` : `${plan.path} has not changed${plan.status === "draft" ? " (not handed over yet)" : ""}`;
      details.append(create("div", "", `${tick(check.built)} ${what}`));
      for (const { connection, built } of check.connections) {
        const direction = connection.to === undefined ? "from" : "to";
        const path = (connection.to ?? connection.from)!;
        const row = create("div", "", `${tick(built)} ${direction === "to" ? "uses" : "used by"} ${path}${connection.kind ? ` (${connection.kind})` : ""} `);
        if (plan.status !== "done") {
          const remove = createButton("link", "remove", () => this.send({
            type: "disconnect", slug: p.slug, direction, path, ...(connection.kind && { kind: connection.kind }),
          }));
          remove.setAttribute("aria-label", `Remove connection ${direction} ${path}`);
          row.append(remove);
        }
        details.append(row);
      }
      details.append(create("small", "", "Checks that the pieces exist and connect, not that they work."));
      add("Edit", "edit");
      if (plan.status === "done") add("Reopen", "reopen");
      else {
        add("Copy prompt", "copy");
        add("Build with Claude Code", "build");
        add("Mark done", "done");
      }
    }
    add("Delete", "delete");
    details.append(actions);
    return details;
  }
}

function tick(done: boolean): string {
  return done ? "✓" : "○";
}

function summary(p: PlanView): string {
  if ("error" in p) return "unreadable";
  if (p.plan.status !== "building") return p.plan.status;
  const parts = [p.check.built, ...p.check.connections.map((c) => c.built)];
  return `building ${parts.filter(Boolean).length}/${parts.length}`;
}
