import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import type { View, ViewNode } from "../core/view";

test("a graph that changes during a drag keeps the node and comes to rest", async () => {
  const { window } = new JSDOM('<canvas id="c"></canvas>');
  Object.assign(globalThis, {
    window, document: window.document, getComputedStyle: window.getComputedStyle, devicePixelRatio: 1,
    matchMedia: () => ({ matches: false }), requestAnimationFrame: () => 1,
    ResizeObserver: class { observe() {} },
  });
  const canvas = window.document.querySelector("canvas")!;
  const captured = new Set<number>();
  Object.assign(canvas, {
    getContext: () => ({}), setPointerCapture: (id: number) => captured.add(id), hasPointerCapture: (id: number) => captured.has(id),
  });
  const { GraphView } = await import("../webview/graphView");
  const none = () => undefined;
  const graph = new GraphView(canvas, { selected: none, opened: none, placed: none, connected: none });
  const node = (key: string): ViewNode => ({ key, label: key, status: "unchanged", stale: false });
  const view = (...keys: string[]): View => ({ kind: "architecture", level: "files", patterns: [], plans: [], nodes: keys.map(node), edges: [] });
  const inside = graph as unknown as {
    nodes: { view: ViewNode; x: number; y: number; fx?: number | null }[]; x: number;
    simulation: { alphaTarget(): number; stop(): void };
  };
  const fire = (type: string, x = 0, y = 0) =>
    canvas.dispatchEvent(Object.assign(new window.MouseEvent(type, { clientX: x, clientY: y, button: 0 }), { pointerId: 1 }));
  const startDrag = () => {
    const { x, y } = inside.nodes[0]!;
    fire("pointerdown", x, y);
    fire("pointermove", x + 20, y);
    fire("pointermove", x + 40, y);
  };
  const release = () => {
    captured.clear();
    fire("lostpointercapture");
  };

  graph.show(view("a", "b"));
  startDrag();
  assert.equal(inside.simulation.alphaTarget(), 0.2);
  graph.show(view("a", "b", "c"));
  fire("pointermove", 300, 300);
  assert.equal(inside.nodes[0]!.fx, 300);
  assert.equal(inside.x, 0);
  release();
  assert.equal(inside.simulation.alphaTarget(), 0);
  assert.equal(inside.nodes[0]!.fx, null);

  startDrag();
  graph.show(view("b", "c"));
  fire("pointermove", 500, 500);
  assert.equal(inside.x, 0);
  assert.equal(inside.simulation.alphaTarget(), 0);
  release();
  inside.simulation.stop();
});
