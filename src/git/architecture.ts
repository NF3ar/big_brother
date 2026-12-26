import type { Analyzer } from "../core/analyzers/analyzer";
import { diffGraphs } from "../core/diff";
import { GraphBuilder } from "../core/graphBuilder";
import { buildFlow, type Flow } from "../core/flow/flow";
import type { Component, Graph, GraphDiff } from "../core/model";
import type { FileSource } from "../core/source";
import { DiskSource } from "./diskSource";
import { HeadSource, type Baseline } from "./headSource";

export interface Snapshot {
  graph: Graph;
  diff: GraphDiff;
  baseline: Baseline["state"];
  commit?: string;
}

export class Architecture {
  private readonly disk: DiskSource;
  private readonly head: HeadSource;
  private readonly builder: GraphBuilder;
  private baselineSource: FileSource | undefined;
  private currentSource: FileSource | undefined;
  private last: { source: FileSource; snapshot: Snapshot } | undefined;
  private baselineGraph: { commit: string; graph: Graph } | undefined;

  constructor(root: string, private readonly analyzers: readonly Analyzer[], onSkipped?: (path: string, reason: string) => void) {
    this.disk = new DiskSource(root, onSkipped);
    this.head = new HeadSource(root);
    this.builder = new GraphBuilder(analyzers);
  }

  committedText(path: string): string | undefined {
    return this.baselineSource?.get(path)?.text;
  }

  flows({ path, name }: Pick<Component, "path" | "name">): { now: Flow; before: Flow } {
    const analyzer = this.analyzers.find((a) => a.handles(path));
    const read = (source: FileSource | undefined): Flow => {
      const text = source?.get(path)?.text;
      return text === undefined || !analyzer ? { steps: [], links: [] } : buildFlow(analyzer.flow(path, text, name));
    };
    const now = read(this.currentSource);
    return { now, before: this.baselineSource ? read(this.baselineSource) : now };
  }

  async snapshot(): Promise<Snapshot> {
    const baseline = await this.head.read();
    this.baselineSource = baseline.state === "ready" ? baseline.source : undefined;
    const disk = new Map(await this.disk.read(baseline.state !== "no-git"));
    for (const path of this.disk.unreadable) {
      const committed = this.baselineSource?.get(path);
      if (committed) disk.set(path, committed);
    }
    this.currentSource = disk;
    const commit = baseline.state === "ready" ? baseline.commit : undefined;
    const { last } = this;
    if (last && last.snapshot.baseline === baseline.state && last.snapshot.commit === commit && isSameSource(last.source, disk)) return last.snapshot;
    const snapshot = await this.analyze(disk, baseline);
    this.last = { source: disk, snapshot };
    return snapshot;
  }

  private async analyze(disk: FileSource, baseline: Baseline): Promise<Snapshot> {
    await this.builder.prepare(disk);
    const current = this.builder.build(disk, true);
    if (baseline.state !== "ready") {
      this.builder.prune([disk]);
      return { graph: current, diff: diffGraphs(current, undefined), baseline: baseline.state };
    }
    if (this.baselineGraph?.commit !== baseline.commit) {
      await this.builder.prepare(baseline.source);
      this.baselineGraph = { commit: baseline.commit, graph: this.builder.build(baseline.source) };
    }
    this.builder.prune([disk, baseline.source]);
    return { graph: current, diff: diffGraphs(current, this.baselineGraph.graph), baseline: "ready", commit: baseline.commit };
  }
}

function isSameSource(a: FileSource, b: FileSource): boolean {
  return a.size === b.size && [...b].every(([path, { hash }]) => a.get(path)?.hash === hash);
}
