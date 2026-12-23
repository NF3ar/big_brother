import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import type { View } from "../core/view";
import { fadeLabels, lightUp, markBusy, pointAt } from "../webview/lightUp";

test("lights up the selected box and only the arrows that start from it", () => {
  const { window } = new JSDOM(`<svg>
    <g class="edgePaths"><g data-id="L_n1_n2_0"></g><g data-id="L_n1_n10_0"></g><g data-id="L_n10_n1_0"></g><g data-id="L_n2_n1_0"></g></g>
    <g><g data-id="L_n1_n2_0"></g><g data-id="L_n2_n1_0"></g></g>
    <g><g class="node" data-id="n1"></g><g class="node" data-id="n2"></g><g class="node" data-id="n10"></g></g></svg>`);
  const svg = window.document.querySelector("svg")!;
  const lit = () => [...svg.querySelectorAll<SVGElement>(".lit")].map((e) => e.dataset.id);
  lightUp(svg, "n1");
  assert.deepEqual(lit(), ["L_n1_n2_0", "L_n1_n10_0", "L_n1_n2_0", "n1"]);
  assert.equal(svg.querySelector(".edgePaths")!.lastElementChild!.getAttribute("data-id"), "L_n1_n10_0");
  assert.deepEqual([...svg.querySelectorAll<SVGElement>(".near")].map((e) => e.dataset.id), ["L_n10_n1_0", "L_n2_n1_0", "L_n2_n1_0"]);
  assert.ok(svg.classList.contains("has-selection"));
  lightUp(svg, "n2");
  assert.deepEqual(lit(), ["L_n2_n1_0", "L_n2_n1_0", "n2"]);
  lightUp(svg, undefined);
  assert.deepEqual(lit(), []);
  assert.equal(svg.querySelectorAll(".near").length + Number(svg.classList.contains("has-selection")), 0);
});

test("fades the whole label of an arrow outside the selected pattern", () => {
  const { window } = new JSDOM(`<svg><g class="edgeLabel" data-id="L_n0_n1_0"></g><g class="edgeLabel" data-id="L_n1_n2_0"></g></svg>`);
  const svg = window.document.querySelector("svg")!;
  const view = { nodes: [{ key: "a" }, { key: "b" }, { key: "c" }] } as unknown as View;
  const faded = () => [...svg.querySelectorAll<SVGElement>("g")].map((g) => g.style.opacity);
  fadeLabels(svg, view, undefined);
  assert.deepEqual(faded(), ["", ""]);
  fadeLabels(svg, view, new Set(["a", "b"]));
  assert.deepEqual(faded(), ["", "0.2"]);
});

test("a busy diagram keeps changed arrows apart, and pointing at a box finds its arrows", () => {
  const nodes = Array.from({ length: 30 }, (_, i) => ({ key: `k${i}` }));
  const edges = nodes.slice(1).map((n, i) => ({ from: "k0", to: n.key, status: i === 4 ? "added" : "unchanged" }));
  const { window } = new JSDOM(`<div>${edges.map((_, i) => `<g data-id="L_n0_n${i + 1}_0"></g>`).join("")}</div>`);
  const diagram = window.document.querySelector("div")!;
  const having = (name: string) => [...diagram.querySelectorAll<HTMLElement>(`.${name}`)].map((e) => e.dataset.id);
  markBusy(diagram, { kind: "structure", nodes, edges } as unknown as View);
  assert.ok(diagram.classList.contains("busy"));
  assert.deepEqual(having("changed"), ["L_n0_n5_0"]);
  pointAt(diagram, "n2");
  assert.deepEqual(having("pointed"), ["L_n0_n2_0"]);
  pointAt(diagram, undefined);
  assert.deepEqual(having("pointed"), []);
  markBusy(diagram, { kind: "structure", nodes, edges: edges.slice(0, 5) } as unknown as View);
  assert.ok(!diagram.classList.contains("busy"));
});
