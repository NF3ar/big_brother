import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import type { View } from "../core/view";
import { fadeLabels, lightUp } from "../webview/lightUp";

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
