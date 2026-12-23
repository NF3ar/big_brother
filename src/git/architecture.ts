import type { Analyzer } from "../core/analyzers/analyzer";
import { diffGraphs } from "../core/diff";
import { GraphBuilder } from "../core/graphBuilder";
import type { Graph, GraphDiff } from "../core/model";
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
  private baselineGraph: { commit: string; graph: Graph } | undefined;

  constructor(root: string, analyzers: readonly Analyzer[], onSkipped?: (path: string, reason: string) => void) {
    this.disk = new DiskSource(root, onSkipped);
    this.head = new HeadSource(root);
    this.builder = new GraphBuilder(analyzers);
  }

  committedText(path: string): string | undefined {
    return this.baselineSource?.get(path)?.text;
  }

  async snapshot(): Promise<Snapshot> {
    const baseline = await this.head.read();
    this.baselineSource = baseline.state === "ready" ? baseline.source : undefined;
    const disk = new Map(await this.disk.read(baseline.state !== "no-git"));
    for (const path of this.disk.unreadable) {
      const committed = this.baselineSource?.get(path);
      if (committed) disk.set(path, committed);
    }
    const current = this.builder.build(disk, true);
    if (baseline.state !== "ready") {
      this.builder.prune([disk]);
      return { graph: current, diff: diffGraphs(current, undefined), baseline: baseline.state };
    }
    if (this.baselineGraph?.commit !== baseline.commit) {
      this.baselineGraph = { commit: baseline.commit, graph: this.builder.build(baseline.source) };
    }
    this.builder.prune([disk, baseline.source]);
    return { graph: current, diff: diffGraphs(current, this.baselineGraph.graph), baseline: "ready", commit: baseline.commit };
  }
}
