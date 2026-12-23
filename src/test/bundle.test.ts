import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { build } from "esbuild";

const root = join(__dirname, "../..");

test("the Python parser still loads after bundling", async () => {
  const options = join(root, "esbuild.options.mjs");
  const { extensionHost } = await import(options);
  const dir = mkdtempSync(join(tmpdir(), "big-brother-"));
  try {
    const outfile = join(dir, "python.js");
    await build({ ...extensionHost, absWorkingDir: root, entryPoints: ["src/core/analyzers/python.ts"], outfile, logLevel: "silent" });
    const { createPythonAnalyzer } = createRequire(outfile)(outfile);
    const analyzer = await createPythonAnalyzer({
      runtime: readFileSync(join(root, "node_modules/web-tree-sitter/web-tree-sitter.wasm")),
      grammar: readFileSync(join(root, "node_modules/tree-sitter-python/tree-sitter-python.wasm")),
    });
    assert.equal(analyzer.parse("a.py", "class A: pass").symbols[0].name, "A");
  } finally {
    rmSync(dir, { recursive: true });
  }
});
