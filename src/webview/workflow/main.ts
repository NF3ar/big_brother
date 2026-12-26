import { WorkflowEditor } from "./editor";
import type { EditorHostMessage, EditorMessage } from "./protocol";

declare function acquireVsCodeApi(): { postMessage(message: EditorMessage): void };

const STYLE = `
  html, body { height: 100%; margin: 0; padding: 0; }
  body, #editor { display: flex; flex-direction: column; }
  body { --lit: #ffc83d; color: var(--vscode-foreground); font: var(--vscode-font-size) var(--vscode-font-family); }
  body:is(.vscode-light, .vscode-high-contrast-light) { --lit: #b35900; }
  #editor { flex: 1; min-height: 0; }
  header { display: flex; gap: 8px; padding: 6px 12px; border-bottom: 1px solid var(--vscode-panel-border, #8884); }
  main { flex: 1; min-height: 0; display: flex; }
  [hidden] { display: none !important; }
  button, select { font: inherit; padding: 3px 8px; border: 1px solid var(--vscode-dropdown-border, #8888); color: var(--vscode-dropdown-foreground); background: var(--vscode-dropdown-background); }
  button:disabled, select:disabled { opacity: 0.5; }
  :is(button, select, input, textarea):focus-visible { outline: 1px solid var(--lit); }
  input, textarea { font: inherit; padding: 4px 6px; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, #8888); }
  textarea { min-height: 130px; resize: vertical; font-family: var(--vscode-editor-font-family); }
  .message { padding: 6px 12px; background: var(--vscode-inputValidation-errorBackground); }
  .broken { padding: 16px; }
  .flow { flex: 1; position: relative; overflow: auto; }
  .stage { position: absolute; }
  .box { width: 100%; height: 100%; box-sizing: border-box; display: flex; flex-direction: column; gap: 3px; padding: 8px 10px; text-align: left; cursor: pointer;
    color: var(--vscode-foreground); background: var(--vscode-editorWidget-background); border: 1px solid #8888; }
  .box > * { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .box span { font-size: smaller; }
  .box[aria-pressed="true"] { border: 2px solid var(--lit); padding: 7px 9px; }
  .handle { position: absolute; left: calc(50% - 7px); bottom: -7px; width: 12px; height: 12px; border-radius: 50%; border: 1px solid var(--vscode-foreground); background: var(--vscode-button-background); cursor: crosshair; touch-action: none; }
  .arrow { fill: none; stroke: var(--vscode-descriptionForeground); stroke-width: 1.5; }
  .arrow.lit { stroke: var(--lit); stroke-width: 2.5; }
  marker path { fill: context-stroke; }
  .form { width: 320px; flex: none; box-sizing: border-box; overflow-y: auto; display: flex; flex-direction: column; gap: 10px; padding: 12px; border-left: 1px solid var(--vscode-panel-border, #8884); }
  .form > * { flex: none; }
  .form h2 { margin: 0; font-size: 1.1em; }
  .form p, small { margin: 0; color: var(--vscode-descriptionForeground); }
  .form label:not(.check) { display: grid; gap: 3px; }
  fieldset { display: grid; gap: 5px; justify-items: start; margin: 0; padding: 6px 10px 10px; border: 1px solid var(--vscode-panel-border, #8884); overflow-wrap: anywhere; }
  .actions { display: flex; flex-wrap: wrap; gap: 5px; }
  .link { padding: 0; border: none; background: none; color: var(--vscode-textLink-foreground); cursor: pointer; }
`;

const vscode = acquireVsCodeApi();
const style = document.createElement("style");
style.textContent = STYLE;
const root = document.createElement("div");
root.id = "editor";
document.body.append(style, root);
const editor = new WorkflowEditor(root, (message) => vscode.postMessage(message));
window.addEventListener("message", ({ data }: MessageEvent<EditorHostMessage>) => {
  if (data.type === "workflow") editor.show(data.file);
  else editor.refuse(data.message);
});
vscode.postMessage({ type: "ready" });
