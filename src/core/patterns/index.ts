import type { Graph, Pattern } from "../model";
import { adapters } from "./adapter";
import { PatternContext, type AnalyzedFile } from "./context";
import { factories } from "./factory";
import { injections } from "./injection";
import { layers } from "./layered";
import { observers } from "./observer";
import { repositories } from "./repository";
import { singletons } from "./singleton";

const DETECTORS = [singletons, adapters, factories, observers, repositories, injections, layers];

export function detectPatterns(files: AnalyzedFile[], graph: Graph): Map<string, Pattern> {
  const context = new PatternContext(files, graph);
  return new Map(DETECTORS.flatMap((detect) => detect(context)).map((p) => [p.id, p]));
}
