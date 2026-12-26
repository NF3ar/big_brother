import { copyFile, mkdir } from "node:fs/promises";
import * as esbuild from "esbuild";
import { extensionHost } from "./esbuild.options.mjs";

const production = process.argv.includes("--production");
const common = { bundle: true, minify: production, sourcemap: !production, logLevel: "info" };

const builds = [
  {
    ...common,
    entryPoints: ["src/extension/extension.ts"],
    outfile: "dist/extension.js",
    ...extensionHost,
  },
  {
    ...common,
    entryPoints: { webview: "src/webview/main.ts", workflow: "src/webview/workflow/main.ts" },
    outdir: "dist",
    platform: "browser",
    format: "iife",
    target: "es2022",
  },
];

await mkdir("dist", { recursive: true });
await Promise.all([
  copyFile("node_modules/web-tree-sitter/web-tree-sitter.wasm", "dist/web-tree-sitter.wasm"),
  copyFile("node_modules/tree-sitter-python/tree-sitter-python.wasm", "dist/tree-sitter-python.wasm"),
]);

if (process.argv.includes("--watch")) {
  for (const build of builds) await (await esbuild.context(build)).watch();
} else {
  await Promise.all(builds.map((build) => esbuild.build(build)));
}
