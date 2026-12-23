export function lightUp(diagram: Element, nodeId: string | undefined): void {
  for (const lit of diagram.querySelectorAll(".lit")) lit.classList.remove("lit");
  if (nodeId === undefined) return;
  for (const part of diagram.querySelectorAll<SVGElement>("[data-id]")) {
    const id = part.dataset.id!;
    if (id === nodeId || id.startsWith(`L_${nodeId}_`)) part.classList.add("lit");
  }
  for (const arrow of diagram.querySelectorAll(".edgePaths > .lit")) arrow.parentElement!.append(arrow);
}
