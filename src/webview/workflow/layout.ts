import { nextStages, type Workflow } from "../../core/workflows/workflowFile";

export const BOX = { width: 240, height: 78, gap: 44, side: 110, top: 16 };

export interface Arrow {
  from: string;
  to: string;
  path: string;
}

export function topOf(index: number): number {
  return BOX.top + index * (BOX.height + BOX.gap);
}

export function arrowsOf(workflow: Pick<Workflow, "stages">): Arrow[] {
  const ids = workflow.stages.map((s) => s.id);
  return ids.flatMap((from, i) => nextStages(workflow, from).map((to) => ({ from, to, path: pathBetween(i, ids.indexOf(to)) })));
}

function pathBetween(from: number, to: number): string {
  if (to === from + 1) {
    const x = BOX.side + BOX.width / 2;
    return `M${x},${topOf(from) + BOX.height} L${x},${topOf(to)}`;
  }
  const forward = to > from;
  const x = forward ? BOX.side + BOX.width : BOX.side;
  const bend = (forward ? 1 : -1) * Math.min(BOX.side - 12, 28 + 16 * Math.abs(to - from));
  const start = topOf(from) + BOX.height * (forward ? 0.65 : 0.35);
  const end = topOf(to) + BOX.height * (forward ? 0.35 : 0.65);
  return `M${x},${start} C${x + bend},${start} ${x + bend},${end} ${x},${end}`;
}
