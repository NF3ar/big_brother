import type { WorkflowFile } from "../core/workflows/workflowFile";
import { create, createButton } from "./dom";
import type { WebviewMessage, WorkflowAction } from "./protocol";

export class WorkflowList {
  private workflows: WorkflowFile[] = [];
  private selected: string | undefined;

  constructor(private readonly root: HTMLElement, private readonly send: (message: WebviewMessage) => void) {}

  show(workflows: WorkflowFile[]): void {
    this.workflows = workflows;
    this.render();
  }

  private render(): void {
    const active = this.root.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.id : undefined;
    const children: HTMLElement[] = [create("h2", "", "Workflows")];
    if (this.workflows.length === 0) children.push(create("p", "", "A workflow splits the work into stages, such as tests, then build. Each stage can lose access to folders."));
    for (const file of this.workflows) {
      const button = createButton("pattern", "", () => {
        this.selected = this.selected === file.slug ? undefined : file.slug;
        this.render();
      });
      button.dataset.id = file.slug;
      button.setAttribute("aria-pressed", String(file.slug === this.selected));
      button.append(create("span", "", "workflow" in file ? file.workflow.name : file.slug),
        create("span", "", "workflow" in file ? `${file.workflow.stages.length} ${file.workflow.stages.length === 1 ? "stage" : "stages"}` : "unreadable"));
      children.push(button);
      if (file.slug === this.selected) children.push(this.details(file));
    }
    const add = createButton("", "New workflow", () => this.send({ type: "newWorkflow" }));
    add.dataset.id = "new workflow";
    const actions = create("div", "actions padded");
    actions.append(add);
    this.root.replaceChildren(...children, actions);
    if (active !== undefined) {
      [...this.root.querySelectorAll<HTMLElement>("[data-id]")].find((e) => e.dataset.id === active)?.focus({ preventScroll: true });
    }
  }

  private details(file: WorkflowFile): HTMLElement {
    const details = create("div", "details");
    details.append("workflow" in file
      ? create("div", "", file.workflow.stages.map((s) => s.id).join(" → "))
      : create("div", "error-text", file.error));
    const actions = create("div", "actions");
    const add = (label: string, action: WorkflowAction) => {
      const button = createButton("", label, () => this.send({ type: "workflow", action, slug: file.slug }));
      button.dataset.id = `${file.slug} ${action}`;
      actions.append(button);
    };
    add("Design", "design");
    add("Edit as Markdown", "edit");
    add("Delete", "delete");
    details.append(actions);
    return details;
  }
}
