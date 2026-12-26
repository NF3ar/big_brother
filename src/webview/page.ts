import { PLAN_STYLE, STATUS_STYLE } from "../core/mermaid";

const swatch = (status: keyof typeof STATUS_STYLE, label: string) =>
  `<span class="legend"><i style="background:${STATUS_STYLE[status].fill}"></i>${label} (${STATUS_STYLE[status].marker}) <b id="${status}">0</b></span>`;

export const PAGE = `
<style>
  html, body { height: 100%; margin: 0; padding: 0; overflow: hidden; }
  body { display: flex; flex-direction: column; color: var(--vscode-foreground); font: var(--vscode-font-size) var(--vscode-font-family); }
  header { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; padding: 6px 12px; border-bottom: 1px solid var(--vscode-panel-border, #8884); }
  button, select { font: inherit; padding: 3px 8px; border-radius: 0; border: 1px solid var(--vscode-dropdown-border, transparent);
    color: var(--vscode-dropdown-foreground); background: var(--vscode-dropdown-background); }
  button:focus-visible, select:focus-visible { outline: 1px solid var(--vscode-focusBorder); }
  .legend { display: inline-flex; align-items: center; gap: 5px; }
  button[aria-pressed="true"] { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
  .switch { display: inline-flex; }
  .legend i { width: 11px; height: 11px; }
  [hidden] { display: none !important; }
  #key { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 16px; padding: 5px 12px; font-size: smaller; border-top: 1px solid var(--vscode-panel-border, #8884); }
  #key .critical-line { width: 22px; height: 4px; background: var(--critical); }
  #key svg { width: 17px; height: 17px; }
  #key .note { white-space: pre-wrap; color: var(--vscode-descriptionForeground); }
  #message { padding: 6px 12px; color: var(--vscode-foreground); background: var(--vscode-editorWidget-background); border-left: 3px solid var(--vscode-focusBorder); }
  #message.error { background: var(--vscode-inputValidation-errorBackground); }
  [data-style="graph"] #viewport, [data-style="diagram"] #graph { display: none; }
  #graph { flex: 1; min-height: 0; width: 0; height: 100%; touch-action: none; }
  #viewport { flex: 1; min-height: 0; overflow: hidden; cursor: grab; touch-action: none; }
  #trail { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 4px 16px; padding: 5px 12px; border-bottom: 1px solid var(--vscode-panel-border, #8884); }
  #trail-options { display: flex; flex-wrap: wrap; gap: 4px 16px; }
  #trail [aria-current] { color: inherit; font-weight: 600; }
  #trail input, header input { vertical-align: -2px; margin: 0 4px 0 0; }
  main { flex: 1; min-height: 0; display: flex; position: relative; }
  #selection, #module-form { position: absolute; padding: 10px; background: var(--vscode-editorWidget-background);
    border: 1px solid var(--vscode-editorWidget-border, #8888); }
  #selection { left: 12px; bottom: 12px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  #module-form { width: 250px; display: grid; gap: 8px; }
  #module-form label { display: grid; gap: 3px; }
  input { font: inherit; padding: 4px 6px; color: var(--vscode-input-foreground); background: var(--vscode-input-background);
    border: 1px solid var(--vscode-input-border, #8888); }
  input:focus { outline: 1px solid var(--vscode-focusBorder); }
  #viewport, #graph { min-width: 0; }
  #side { width: 270px; flex: none; overflow-y: auto; box-sizing: border-box; padding: 0 0 12px;
    border-left: 1px solid var(--vscode-panel-border, #8884); }
  #side h2 { margin: 12px 12px 2px; font-size: 11px; font-weight: 600; text-transform: uppercase; color: var(--vscode-descriptionForeground); }
  #side p { margin: 12px; color: var(--vscode-descriptionForeground); }
  .pattern, .link { background: none; border: none; color: inherit; text-align: left; cursor: pointer; }
  .pattern { display: flex; gap: 8px; width: 100%; padding: 4px 12px; }
  .pattern:hover { background: var(--vscode-list-hoverBackground) !important; }
  .pattern[aria-pressed="true"] { background: var(--vscode-list-activeSelectionBackground) !important; color: var(--vscode-list-activeSelectionForeground) !important; }
  .pattern span:first-child { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .columns { position: sticky; top: 0; z-index: 1; display: flex; justify-content: space-between; font-weight: 600; padding: 8px 12px; background: var(--vscode-editor-background);
    border-bottom: 1px solid var(--vscode-panel-border, #8884); }
  .info { width: 15px; height: 15px; padding: 0; border: 1px solid currentColor; border-radius: 50%; background: none;
    color: var(--vscode-descriptionForeground); font: italic 600 10px/1 Georgia, serif; vertical-align: 1px; cursor: help; }
  .tooltip { display: none; position: absolute; top: calc(100% - 4px); right: 12px; left: 12px; padding: 6px 8px; font-weight: normal;
    color: var(--vscode-editorHoverWidget-foreground); background: var(--vscode-editorHoverWidget-background);
    border: 1px solid var(--vscode-editorHoverWidget-border, #8888); }
  .columns:has(.info:hover, .info:focus-visible) .tooltip { display: block; }
  .confidence.medium { opacity: 0.8; }
  .confidence.low { opacity: 0.6; font-style: italic; }
  .status { padding: 0 4px; color: #fff; }
  .status.plan { background: ${PLAN_STYLE.fill}; }
  .error-text { color: var(--vscode-errorForeground); }
  .actions { display: flex; flex-wrap: wrap; gap: 5px; }
  .actions.padded { margin: 4px 12px; }
  .actions button { padding: 2px 7px; }
  .details { margin: 2px 12px 8px; padding-left: 10px; border-left: 2px solid var(--vscode-focusBorder); }
  .details div { margin: 4px 0; overflow-wrap: anywhere; }
  .details small { color: var(--vscode-descriptionForeground); }
  .link { display: inline; padding: 0; font-size: smaller; color: var(--vscode-textLink-foreground); overflow-wrap: anywhere; }
  #trail .link { font-size: inherit; }
  .link:hover { text-decoration: underline; }
  #viewport.dragging { cursor: grabbing; }
  #diagram { width: max-content; transform-origin: 0 0; }
  #diagram svg { display: block; user-select: none; }
  body { --lit: #ffc83d; --critical: #ff8c1a; --folder: #3a4354; }
  body.vscode-light, body.vscode-high-contrast-light { --lit: #b35900; --critical: #d9480f; --folder: #d5dce8; }
  #diagram g.edge.critical { stroke: var(--critical); }
  #diagram g.edge.critical path:not(.marker) { stroke-width: 4px; }
  #diagram g.edge.critical:not(:has(path[stroke]:not(.marker))) .marker { fill: var(--critical); }
  #diagram g.edgeLabel.critical rect { stroke: var(--critical); stroke-width: 2px; }
  #diagram g.node.critical > :is(rect, polygon, circle, path):not(.uml-icon) { stroke: var(--critical) !important; stroke-width: 3px !important; }
  #diagram .critical-step circle { fill: var(--critical); stroke: none; }
  #diagram .critical-step text { fill: #000; font-size: 10px; font-weight: 700; }
  body:is(.vscode-light, .vscode-high-contrast-light) #diagram .critical-step text { fill: #fff; }
  #diagram g.node:is(.role_folder, .role_testFolder):not(.added, .modified, .deleted, .planned, .outside) > rect:not(.uml-tab) { fill: var(--folder) !important; }
  #diagram g.node, #diagram [data-folder] { cursor: pointer; }
  #diagram [data-folder]:hover > rect { stroke: var(--vscode-focusBorder) !important; stroke-width: 2px; }
  #diagram [data-folder]:hover text { text-decoration: underline; }
  #diagram.has-selection :is(g.edge, g.edgeLabel):not(.lit, .near, .pointed) { opacity: 0.15; }
  #diagram.busy:not(.has-selection) :is(g.edge, g.edgeLabel):not(.changed, .pointed, .critical) { opacity: 0.22; }
  #diagram g.edge.pointed path:not(.marker) { stroke-width: 3px; }
  #diagram .lit { opacity: 1 !important; }
  #diagram g.node.lit { filter: drop-shadow(0 0 7px var(--lit)); }
  #diagram g.node.lit :is(rect, polygon, circle, path):not(.uml-icon) { stroke: var(--lit) !important; stroke-width: 3px !important; }
  #diagram g.edge.lit { stroke: var(--lit); filter: drop-shadow(0 0 3px var(--lit)); }
  #diagram g.edge.lit path:not(.marker) { stroke-width: 3.5px !important; }
  #diagram g.edge.lit:not(:has(path[stroke]:not(.marker))) .marker { fill: var(--lit); }
  #diagram g.edgeLabel.lit rect { stroke: var(--lit); stroke-width: 2px; }
  #diagram g.edge.lit .marker.extension { fill: none !important; stroke: var(--lit); }
  #diagram svg rect:not(.role_terminal > *, .role_exit > *) { rx: 0; ry: 0; }
  #diagram[data-kind="dataflow"] g.node rect { rx: 20px; ry: 20px; }
  #diagram[data-kind="dataflow"] g.node:is(.role_external, .role_actor) rect { rx: 0; ry: 0; }
  #diagram[data-kind="classes"] .member.method:hover { text-decoration: underline; }
</style>
<header>
  <label>View <select id="kind">
    <option value="architecture">Architecture</option><option value="classes">UML classes</option><option value="flowchart">Flowchart</option>
    <option value="dataflow">Data flow (DFD)</option><option value="structure">Structure chart</option></select></label>
  <button id="choose" type="button" hidden></button>
  <span id="style-switch" class="switch" role="group" aria-label="View">
    <button id="show-diagram" type="button">Diagram</button><button id="show-graph" type="button">Graph</button>
  </span>
  <label id="level-label">Show <select id="level"><option value="folders">Folders</option><option value="files">Files</option></select></label>
  <label id="tests-label"><input id="tests" type="checkbox"> Hide tests</label>
  <label id="critical-label" title="The longest chain in this diagram where each box relies on the next. Tests are left out."><input id="critical" type="checkbox" checked> Critical path</label>
  <button id="fit" type="button">Fit</button>
  <button id="new-module" type="button">New module</button>
  <button id="toggle-side" type="button" aria-expanded="true" aria-controls="side">Plans <b id="plan-count">0</b>, Patterns <b id="pattern-count">0</b></button>
  <span><b id="files">0</b> files</span>
  ${swatch("added", "Added")}${swatch("modified", "Modified")}${swatch("deleted", "Deleted")}
</header>
<nav id="trail" aria-label="Location" hidden><span id="trail-steps"></span>
  <span id="trail-options"><label id="methods-label"><input id="methods" type="checkbox"> Show methods</label>
  <label id="outside-label"><input id="outside" type="checkbox" checked> Show connections to the rest of the project</label></span></nav>
<div id="message" role="status" hidden></div>
<main>
<div id="viewport"><div id="diagram"></div></div>
<canvas id="graph" role="img" aria-label="Graph of the architecture. The Diagram view shows the same content as text."></canvas>
<aside id="side"><section id="plans" aria-label="Plans"></section><section id="workflows" aria-label="Workflows"></section><section id="patterns" aria-label="Patterns"></section></aside>
<div id="selection" hidden></div>
<form id="module-form" hidden>
  <label>Module name <input id="module-name" maxlength="80" autocomplete="off"></label>
  <label>Folder <input id="module-path" maxlength="200" autocomplete="off" spellcheck="false"></label>
  <div><button type="submit">Create and describe</button> <button id="module-cancel" type="button">Cancel</button></div>
</form>
</main>
<footer id="key" aria-label="Key" hidden></footer>`;
