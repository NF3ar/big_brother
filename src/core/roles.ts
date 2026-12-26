const DOCUMENT = "M3.5 1.5h6l3 3v10h-9zM9.5 1.5v3h3";
const PACKAGE = "M1.5 4.5v-3h6v3M1.5 4.5h13v10h-13z";
const TERMINAL = "M5 4.5h6a3.5 3.5 0 0 1 0 7h-6a3.5 3.5 0 0 1 0-7z";

export const ICON_SIZE = 16;

export const ROLES = {
  folder: { icon: PACKAGE, color: "#7d8fa9", label: "Folder (package)" },
  testFolder: { icon: `${PACKAGE}M5 9.5l2 2 4-4`, color: "#d0568f", label: "Tests folder" },
  typescript: { icon: DOCUMENT, color: "#1c9fb8", label: "TypeScript file" },
  javascript: { icon: DOCUMENT, color: "#cf6f1f", label: "JavaScript file" },
  python: { icon: DOCUMENT, color: "#b39419", label: "Python file" },
  test: { icon: `${DOCUMENT}M5.5 10l1.8 1.8 3.2-3.8`, color: "#d0568f", label: "Test file" },
  topLevel: { icon: `${DOCUMENT}M5.5 8h5M5.5 11h5`, color: "#7d8fa9", label: "Top-level code" },
  class: { icon: "M2.5 1.5h11v13h-11zM2.5 5.5h11M2.5 10h11", color: "#cf6f1f", label: "Class" },
  abstract: { icon: "M2.5 1.5h11v13h-11zM2.5 5h11M5.7 13l2.3-6 2.3 6M6.6 11h2.8", color: "#b39419", label: "Abstract class" },
  interface: { icon: "M8 1.5a4 4 0 1 0 .01 0zM8 9.5v5M4.5 14.5h7", color: "#1c9fb8", label: "Interface" },
  function: {
    icon: "M4.5 1.5h7a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-7a3 3 0 0 1-3-3v-7a3 3 0 0 1 3-3zM10.5 4.5c-2-.6-2.5.5-2.7 2L7 11.7M5.5 7.5h4.5",
    color: "#b455c4", label: "Function",
  },
  method: { icon: "M2.5 1.5h11v13h-11zM2.5 5h11M6.5 7.3c-1.2 1.3-1.2 3.9 0 5.2M9.5 7.3c1.2 1.3 1.2 3.9 0 5.2", color: "#d0568f", label: "Method" },
  actor: { icon: "M8 1.2a2 2 0 1 0 .01 0zM8 5.2v5.3M4 7h8M8 10.5l-3 4M8 10.5l3 4", color: "#cf6f1f", label: "Outside user (actor)" },
  external: { icon: "M1.5 5l3-3h10v9l-3 3h-10zM1.5 5h10v9M11.5 5l3-3", color: "#cf6f1f", label: "Outside service (node)" },
  store: { icon: "M2.5 3.5c0-2.6 11-2.6 11 0v9c0 2.6-11 2.6-11 0zM2.5 3.5c0 2.6 11 2.6 11 0", color: "#b39419", label: "Data store" },
  terminal: { icon: TERMINAL, color: "#7d8fa9", label: "Start or end" },
  step: { icon: "M1.5 4.5h13v7h-13z", color: "#1c9fb8", label: "Step" },
  decision: { icon: "M8 1.5l6.5 6.5L8 14.5 1.5 8z", color: "#cf6f1f", label: "Decision" },
  loop: { icon: "M4.5 3.5h7L15 8l-3.5 4.5h-7L1 8z", color: "#b455c4", label: "Loop" },
  exit: { icon: TERMINAL, color: "#d0568f", label: "Return or error" },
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

export function isFolderRole(role: Role | undefined): boolean {
  return role === "folder" || role === "testFolder";
}

export function isTestPath(path: string): boolean {
  return TEST_FOLDER.test(path) || TEST_FILE.test(path);
}
