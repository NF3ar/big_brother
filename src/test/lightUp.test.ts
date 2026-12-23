import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { lightUp } from "../webview/lightUp";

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
  lightUp(svg, "n2");
  assert.deepEqual(lit(), ["L_n2_n1_0", "L_n2_n1_0", "n2"]);
  lightUp(svg, undefined);
  assert.deepEqual(lit(), []);
});
