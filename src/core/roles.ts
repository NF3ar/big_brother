export const ROLES = {
  folder: { icon: "📁", color: "#7d8fa9", label: "Folder" },
  testFolder: { icon: "🧪", color: "#d0568f", label: "Tests folder" },
  typescript: { icon: "TS", color: "#1c9fb8", label: "TypeScript" },
  javascript: { icon: "JS", color: "#cf6f1f", label: "JavaScript" },
  python: { icon: "PY", color: "#b39419", label: "Python" },
  test: { icon: "🧪", color: "#d0568f", label: "Test" },
  topLevel: { icon: "▤", color: "#7d8fa9", label: "Top-level code" },
  class: { icon: "Ⓒ", color: "#cf6f1f", label: "Class" },
  abstract: { icon: "Ⓐ", color: "#b39419", label: "Abstract class" },
  interface: { icon: "Ⓘ", color: "#1c9fb8", label: "Interface" },
  function: { icon: "ⓕ", color: "#b455c4", label: "Function" },
  method: { icon: "ⓜ", color: "#d0568f", label: "Method" },
  external: { icon: "☁", color: "#cf6f1f", label: "Outside the project" },
  store: { icon: "🗄", color: "#b39419", label: "Data store" },
  terminal: { icon: "", color: "#7d8fa9", label: "Start or end" },
  step: { icon: "", color: "#1c9fb8", label: "Step" },
  decision: { icon: "", color: "#cf6f1f", label: "Decision" },
  loop: { icon: "", color: "#b455c4", label: "Loop" },
  exit: { icon: "", color: "#d0568f", label: "Return or error" },
} as const;

export type Role = keyof typeof ROLES;

const TEST_FOLDER = /(?:^|\/)(?:tests?|__tests__|specs?|e2e)(?:\/|$)/i;
const TEST_FILE = /\.(?:test|spec)\.[^./]+$|(?:^|\/)(?:test_[^/]*|[^/]*_test|conftest)\.py$/;

export function fileRole(path: string): Role {
  if (TEST_FILE.test(path) || TEST_FOLDER.test(path.slice(0, path.lastIndexOf("/") + 1))) return "test";
  return path.endsWith(".py") ? "python" : /\.[cm]?tsx?$/.test(path) ? "typescript" : "javascript";
}

export function folderRole(path: string): Role {
  return TEST_FOLDER.test(path) ? "testFolder" : "folder";
}
