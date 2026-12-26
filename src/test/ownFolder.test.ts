import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ownFolder } from "../extension/ownFolder";

test("Big Brother's own folders may not lead outside the project", async (t) => {
  const base = mkdtempSync(join(tmpdir(), "big-brother-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const folderIn = (name: string, prepare: (root: string) => void) => {
    const root = join(base, name);
    mkdirSync(root);
    prepare(root);
    return ownFolder(root, ".big-brother/plans");
  };
  mkdirSync(join(base, "project-other/plans"), { recursive: true });
  const other = join(base, "project-other");

  assert.equal(await folderIn("new", () => undefined), join(base, "new/.big-brother/plans"));
  assert.equal(await folderIn("plain", (root) => mkdirSync(join(root, ".big-brother/plans"), { recursive: true })), join(base, "plain/.big-brother/plans"));
  await folderIn("inside", (root) => {
    mkdirSync(join(root, "docs/plans"), { recursive: true });
    symlinkSync(join(root, "docs"), join(root, ".big-brother"));
  });
  await assert.rejects(folderIn("project", (root) => symlinkSync(other, join(root, ".big-brother"))), /outside the project/);
  await assert.rejects(folderIn("deep", (root) => {
    mkdirSync(join(root, ".big-brother"));
    symlinkSync(join(other, "plans"), join(root, ".big-brother/plans"));
  }), /outside the project/);
});
