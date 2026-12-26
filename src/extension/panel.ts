import { basename, relative, sep } from "node:path";
import * as vscode from "vscode";
import { checkPlan } from "../core/plans/check";
import { PLANS_FOLDER, type PlanFile } from "../core/plans/planFile";
import { parseWorkflow, WORKFLOWS_FOLDER, type WorkflowFile } from "../core/workflows/workflowFile";
import { commonFolder, isRelevantPath } from "../core/source";
import { buildClassView, buildDataFlowView, buildFlowView, buildStructureView } from "../core/diagrams";
import { criticalPath } from "../core/criticalPath";
import { errorText } from "../core/errors";
import { hideTests } from "../core/hideTests";
import { mark } from "../core/mermaid";
import { isTestPath } from "../core/roles";
import type { GraphDiff } from "../core/model";
import { buildView, DIAGRAM_KINDS, existingScope, type DiagramKind, type PlanView, type Scope, type View, type ViewLevel, type ViewOptions } from "../core/view";
import type { Analyzer } from "../core/analyzers/analyzer";
import { Architecture, type Snapshot } from "../git/architecture";
import { git } from "../git/git";
import type { HostMessage, WebviewMessage } from "../webview/protocol";
import { pageHtml } from "./pageHtml";
import { handlePlanMessage } from "./planActions";
import { MarkdownFolder } from "./markdownFolder";
import { PlanStore } from "./planStore";
import { handleWorkflowMessage } from "./workflowActions";
import { Scheduler } from "./scheduler";

const COMMITTED_SCHEME = "big-brother-committed";
const UPDATE_DELAY_MS = 300;
const FILES_VIEW_LIMIT = 60;

const NOTICES: Record<Exclude<Snapshot["baseline"], "ready">, string> = {
  "no-git": "This folder is not a git repository, so there is nothing to compare with. Changes are not colored.",
  "no-commit": "There are no commits yet, so there is nothing to compare with. Changes are not colored.",
};

type PlanningMessage = Parameters<typeof handlePlanMessage>[0] | Parameters<typeof handleWorkflowMessage>[0];

export class ArchitecturePanel {
  static current: ArchitecturePanel | undefined;

  static show(context: vscode.ExtensionContext, folder: vscode.WorkspaceFolder, analyzers: readonly Analyzer[], log: vscode.LogOutputChannel): void {
    if (this.current) this.current.panel.reveal();
    else this.current = new ArchitecturePanel(context, folder, analyzers, log);
  }

  private readonly panel: vscode.WebviewPanel;
  private readonly architecture: Architecture;
  private readonly scheduler = new Scheduler(() => this.update(), UPDATE_DELAY_MS);
  private readonly disposables: vscode.Disposable[] = [this.scheduler];
  private readonly planStore: PlanStore;
  private snapshot: Snapshot | undefined;
  private readonly workflowStore: MarkdownFolder<WorkflowFile>;
  private plans: PlanFile[] = [];
  private workflows: WorkflowFile[] = [];
  private level: ViewLevel | undefined;
  private scope: Scope | undefined;
  private hideOutside = false;
  private showMethods = false;
  private testsHidden = false;
  private showCritical = true;
  private kind: DiagramKind = "architecture";
  private flowId: string | undefined;
  private disposed = false;
  private watchesCommits = false;
  private readonly skipped = new Set<string>();

  private constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly folder: vscode.WorkspaceFolder,
    analyzers: readonly Analyzer[],
    private readonly log: vscode.LogOutputChannel,
  ) {
    this.architecture = new Architecture(folder.uri.fsPath, analyzers, (path, reason) => {
      if (this.skipped.has(path)) return;
      this.skipped.add(path);
      this.log.warn(`Skipped ${path}, which cannot be read (${reason})`);
    });
    this.planStore = new PlanStore(folder.uri);
    this.workflowStore = new MarkdownFolder(folder.uri, WORKFLOWS_FOLDER, parseWorkflow);
    const dist = vscode.Uri.joinPath(context.extensionUri, "dist");
    this.panel = vscode.window.createWebviewPanel(
      "bigBrother.architecture",
      `Architecture: ${folder.name}`,
      vscode.ViewColumn.Beside,
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [dist] },
    );
    this.disposables.push(
      this.panel.onDidDispose(() => this.dispose()),
      vscode.workspace.registerTextDocumentContentProvider(COMMITTED_SCHEME, {
        provideTextDocumentContent: (uri) => this.architecture.committedText(uri.path.slice(1)) ?? "",
      }),
      this.panel.webview.onDidReceiveMessage((message: WebviewMessage) => this.receive(message)),
    );
    this.panel.webview.html = pageHtml(this.panel.webview, vscode.Uri.joinPath(dist, "webview.js"), "Architecture");
    this.watchFiles();
    this.watchPlanEdits();
    void this.watchCommits();
  }

  refresh(): void {
    this.scheduler.request(0);
  }

  async delegate(uri: vscode.Uri): Promise<void> {
    if (!this.snapshot) {
      void vscode.window.showInformationMessage("Big Brother is still reading the project. Try again when the diagram appears.");
      return;
    }
    const slug = basename(uri.fsPath, ".md");
    if (uri.fsPath !== vscode.Uri.joinPath(this.folder.uri, PLANS_FOLDER, `${slug}.md`).fsPath) {
      void vscode.window.showWarningMessage(`This plan does not belong to ${this.folder.name}, the project in the diagram.`);
      return;
    }
    await this.changePlan({ type: "plan", action: "delegate", slug });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    ArchitecturePanel.current = undefined;
    for (const d of this.disposables) d.dispose();
    this.panel.dispose();
  }

  private receive(message: WebviewMessage): void {
    switch (message.type) {
      case "ready":
        return this.refresh();
      case "openSource":
        return void this.openSource(message.path, message.line, message.deleted === true);
      case "choose":
        return void (this.kind === "flowchart" ? this.chooseFunction() : this.choosePart());
      case "showFlow":
        return this.showFlow(message.id);
      case "setKind":
        if (!DIAGRAM_KINDS.includes(message.kind)) return;
        if (message.kind === "flowchart" && !this.snapshot?.diff.components.has(this.flowId ?? "")) return void this.chooseFunction();
        this.kind = message.kind;
        break;
      case "navigate":
        this.scope = message.scope;
        if (this.kind === "flowchart") this.kind = "architecture";
        break;
      case "setLevel":
        this.level = message.level;
        break;
      case "setOutside":
        this.hideOutside = message.hidden;
        break;
      case "setMethods":
        this.showMethods = message.shown;
        break;
      case "setTests":
        this.testsHidden = message.hidden;
        break;
      case "setCritical":
        this.showCritical = message.shown;
        break;
      default:
        return void this.changePlan(message);
    }
    this.render();
  }

  private showFlow(id: string): void {
    const kind = this.snapshot?.diff.components.get(id)?.kind;
    if (kind !== "function" && kind !== "method") return;
    this.flowId = id;
    this.kind = "flowchart";
    this.render();
  }

  private async chooseFunction(): Promise<void> {
    const functions = [...(this.snapshot?.diff.components.values() ?? [])]
      .filter((c) => c.kind === "function" || c.kind === "method")
      .filter((c) => !this.scope || c.path === this.scope.path || c.path.startsWith(`${this.scope.path}/`));
    const items = functions.sort((a, b) => Number(a.status === "unchanged") - Number(b.status === "unchanged") || (a.id < b.id ? -1 : 1))
      .map((c) => ({ label: mark(`${c.name}()`, c.status), description: `${c.path}:${c.line}`, id: c.id }));
    const chosen = await vscode.window.showQuickPick(items, {
      title: `Flowchart${this.scope ? ` in ${this.scope.path}` : ""}`, matchOnDescription: true,
      placeHolder: items.length > 0 ? "Choose a function or method. Changed ones come first." : "There are no functions here.",
    });
    if (chosen) this.showFlow(chosen.id);
    else this.render();
  }

  private async choosePart(): Promise<void> {
    const files = [...(this.snapshot?.diff.components.values() ?? [])].filter((c) => c.kind === "file").map((c) => c.path).sort();
    const folders = new Set(files.flatMap((f) => f.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"))));
    const items: (vscode.QuickPickItem & { scope?: Scope })[] = [
      { label: "Whole project" },
      ...[...folders].sort().map((path) => ({ label: `$(folder) ${path}`, scope: { kind: "folder" as const, path } })),
      ...files.map((path) => ({ label: `$(file) ${path}`, scope: { kind: "file" as const, path } })),
    ];
    const chosen = await vscode.window.showQuickPick(items, { title: "Show in the diagram", placeHolder: "Choose a folder or file" });
    if (!chosen) return;
    this.scope = chosen.scope;
    this.render();
  }

  projectFiles(): string[] {
    return [...(this.snapshot?.graph.components.values() ?? [])].filter((c) => c.kind === "file").map((c) => c.path);
  }

  private async readPlans(): Promise<void> {
    [this.plans, this.workflows] = await Promise.all([this.planStore.read(), this.workflowStore.read()]);
  }

  private async changePlan(message: PlanningMessage): Promise<void> {
    if (!this.snapshot) return;
    try {
      await this.readPlans();
      const openBeside = async (uri: vscode.Uri) => {
        await vscode.window.showTextDocument(uri, { viewColumn: this.otherColumn(), preview: false });
      };
      let slug: string | undefined;
      if (message.type === "newWorkflow" || message.type === "workflow") {
        await handleWorkflowMessage(message, { store: this.workflowStore, workflows: this.workflows, files: this.projectFiles(), column: this.otherColumn() });
      } else {
        slug = await handlePlanMessage(message, {
          folder: this.folder, store: this.planStore, plans: this.plans, graph: this.snapshot.graph, openBeside,
          workflowStore: this.workflowStore, workflows: this.workflows,
          storage: this.context.storageUri ?? this.context.globalStorageUri, memory: this.context.workspaceState,
        });
      }
      await this.readPlans();
      this.render();
      if (slug !== undefined) this.post({ type: "selectPlan", slug });
    } catch (error) {
      this.log.error(error instanceof Error ? error : String(error));
      void vscode.window.showErrorMessage(`Big Brother: ${errorText(error)}`);
    }
  }

  private otherColumn(): vscode.ViewColumn {
    return this.panel.viewColumn === vscode.ViewColumn.One ? vscode.ViewColumn.Two : vscode.ViewColumn.One;
  }

  private async openSource(path: string, line: number, deleted: boolean): Promise<void> {
    const file = this.snapshot?.diff.components.get(path);
    if (file?.kind !== "file" || (deleted ? this.architecture.committedText(path) === undefined : file.status === "deleted")) return;
    const uri = deleted && this.snapshot?.commit
      ? vscode.Uri.from({ scheme: COMMITTED_SCHEME, path: `/${path}`, query: this.snapshot.commit })
      : vscode.Uri.joinPath(this.folder.uri, path);
    const position = new vscode.Position(Math.max(0, line - 1), 0);
    try {
      await vscode.window.showTextDocument(uri, {
        viewColumn: this.otherColumn(), selection: new vscode.Range(position, position),
      });
    } catch (error) {
      this.log.warn(`Could not open ${path}: ${errorText(error)}`);
    }
  }

  private watchFiles(): void {
    this.watch(new vscode.RelativePattern(this.folder, "**/*"), (uri) => {
      const path = relative(this.folder.uri.fsPath, uri.fsPath).split(sep).join("/");
      const mayBeFolder = !/\.[^/]+$/.test(path) && !/(?:^|\/)(?:\.git|node_modules)(?:\/|$)/.test(path);
      return isRelevantPath(path) || mayBeFolder || path.endsWith(".gitignore") || path.startsWith(PLANS_FOLDER) || path.startsWith(WORKFLOWS_FOLDER) || path === ".git/HEAD";
    });
  }

  private watchPlanEdits(): void {
    const folders = [PLANS_FOLDER, WORKFLOWS_FOLDER].map((name) => vscode.Uri.joinPath(this.folder.uri, name).fsPath + sep);
    this.disposables.push(vscode.workspace.onDidChangeTextDocument(({ document }) => {
      if (folders.some((folder) => document.uri.fsPath.startsWith(folder))) this.scheduler.request();
    }));
  }

  private async watchCommits(): Promise<void> {
    if (this.watchesCommits) return;
    this.watchesCommits = true;
    try {
      const gitDir = (await git(this.folder.uri.fsPath, ["rev-parse", "--absolute-git-dir"])).trim();
      if (!this.disposed) this.watch(new vscode.RelativePattern(vscode.Uri.file(gitDir), "{HEAD,logs/HEAD}"), () => true);
    } catch {
      this.watchesCommits = false;
      this.log.info("Not a git repository; commits are not watched.");
    }
  }

  private watch(pattern: vscode.RelativePattern, matters: (uri: vscode.Uri) => boolean): void {
    const watcher = vscode.workspace.createFileSystemWatcher(pattern);
    const onEvent = (uri: vscode.Uri) => {
      if (matters(uri)) this.scheduler.request();
    };
    this.disposables.push(watcher, watcher.onDidCreate(onEvent), watcher.onDidChange(onEvent), watcher.onDidDelete(onEvent));
  }

  private async update(): Promise<void> {
    const started = Date.now();
    try {
      this.snapshot = await this.architecture.snapshot();
      if (!this.watchesCommits && this.snapshot.baseline !== "no-git") {
        await this.watchCommits();
        this.scheduler.request();
      }
      await this.readPlans();
      this.render();
      this.log.debug(`Updated in ${Date.now() - started} ms`);
    } catch (error) {
      this.fail(error);
    }
  }

  private render(): void {
    try {
      this.show();
    } catch (error) {
      this.fail(error);
    }
  }

  private fail(error: unknown): void {
    this.log.error(error instanceof Error ? error : String(error));
    this.post({ type: "error", message: `Could not update: ${errorText(error)}` });
  }

  private show(): void {
    if (!this.snapshot) return;
    const { diff, baseline, graph } = this.snapshot;
    const files = [...diff.components.values()].filter((c) => c.kind === "file");
    this.level ??= files.length > FILES_VIEW_LIMIT ? "folders" : "files";
    this.scope = existingScope(diff, this.scope);
    const count = (status: string) => files.filter((f) => f.status === status).length;

    const notice = files.length === 0
      ? "No TypeScript, JavaScript or Python files found in this folder."
      : baseline === "ready" ? undefined : NOTICES[baseline];
    const isInTests = this.scope !== undefined && isTestPath(this.scope.path);
    const shownDiff = this.testsHidden && !isInTests && this.kind !== "flowchart" ? hideTests(diff) : diff;
    const view = this.buildCurrentView(shownDiff, {
      level: this.level, hideOutside: this.hideOutside, showMethods: this.showMethods, ...(this.scope && { scope: this.scope }),
    }, this.plans.map((p) => ("plan" in p ? { ...p, check: checkPlan(p.plan, graph) } : p)));
    if (this.showCritical) view.critical = criticalPath(view);
    const shownNotice = [notice, files.length > 0 ? view.notice : undefined].filter(Boolean).join(" ") || undefined;
    this.post({
      type: "render",
      view,
      workflows: this.workflows,
      moduleRoot: this.scope?.kind === "folder" ? `${this.scope.path}/` : commonFolder(files.map((f) => f.path)),
      counts: {
        files: files.length - count("deleted"),
        added: count("added"),
        modified: count("modified"),
        deleted: count("deleted"),
      },
      ...(shownNotice !== undefined && { notice: shownNotice }),
    });
  }

  private buildCurrentView(diff: GraphDiff, options: ViewOptions, plans: PlanView[]): View {
    if (this.kind === "classes") return buildClassView(diff, options, plans);
    if (this.kind === "dataflow") return buildDataFlowView(diff, options, plans);
    if (this.kind === "structure") return buildStructureView(diff, options, plans);
    if (this.kind === "architecture") return buildView(diff, options, plans);
    const component = diff.components.get(this.flowId ?? "");
    if (!component) {
      return { kind: "flowchart", level: options.level, nodes: [], edges: [], patterns: [], plans, notice: "That function is no longer in the code. Choose another one." };
    }
    const { now, before } = this.architecture.flows(component);
    return buildFlowView(diff, component.id, now, before, options, plans);
  }

  private post(message: HostMessage): void {
    if (!this.disposed) void this.panel.webview.postMessage(message);
  }
}
