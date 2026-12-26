import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import { typescriptAnalyzer } from "../core/analyzers/typescript";
import { Scheduler } from "../extension/scheduler";
import { Architecture } from "../git/architecture";

function project(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "big-brother-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: root, stdio: "pipe" });
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const commit = () => { git("add", "-A"); git("commit", "-qm", "x"); };
  return { root, git, write, commit };
}

async function statuses(a: Architecture) {
  const { diff, baseline } = await a.snapshot();
  const files = [...diff.components.values()].filter((c) => c.kind === "file").sort((x, y) => (x.path < y.path ? -1 : 1));
  return { baseline, ...Object.fromEntries(files.map((c) => [c.path, c.status])) };
}

test("follows a repository from no git to commit, edits and commit again", async (t) => {
  const p = project(t);
  const a = new Architecture(p.root, [typescriptAnalyzer]);
  p.write("keep.ts", "1");
  p.write("node_modules/dep/index.js", "1");
  assert.deepEqual(await statuses(a), { baseline: "no-git", "keep.ts": "unchanged" });

  p.git("init", "-q");
  assert.deepEqual(await statuses(a), { baseline: "no-commit", "keep.ts": "unchanged" });

  p.write(".gitignore", "secret.ts\n");
  p.write("secret.ts", "1");
  p.write("edit.ts", "1");
  p.write("remove.ts", "1");
  p.write("old name é.ts", "1");
  p.commit();
  p.write("edit.ts", "2");
  p.write("untracked.ts", "1");
  p.write("staged.ts", "1");
  p.git("add", "staged.ts");
  rmSync(join(p.root, "remove.ts"));
  renameSync(join(p.root, "old name é.ts"), join(p.root, "renamed.ts"));
  assert.deepEqual(await statuses(a), {
    baseline: "ready", "edit.ts": "modified", "keep.ts": "unchanged", "old name é.ts": "deleted",
    "remove.ts": "deleted", "renamed.ts": "added", "staged.ts": "added", "untracked.ts": "added",
  });

  p.commit();
  assert.deepEqual(await statuses(a), {
    baseline: "ready", "edit.ts": "unchanged", "keep.ts": "unchanged",
    "renamed.ts": "unchanged", "staged.ts": "unchanged", "untracked.ts": "unchanged",
  });
});

test("a repository's own config cannot start a program", { skip: process.platform === "win32" }, async (t) => {
  const p = project(t);
  const marker = join(p.root, ".git", "started");
  p.git("init", "-q");
  p.write("a.ts", "1");
  p.commit();
  const hook = join(p.root, ".git", "monitor.sh");
  writeFileSync(hook, `#!/bin/sh\ntouch "${marker}"\n`, { mode: 0o755 });
  p.git("config", "core.fsmonitor", hook);
  p.git("ls-files", "--cached", "--others", "--exclude-standard");
  assert.ok(existsSync(marker), "plain git starts the program");
  rmSync(marker);
  await statuses(new Architecture(p.root, [typescriptAnalyzer]));
  assert.ok(!existsSync(marker));
});

test("reuses the snapshot only while the files and the commit stay the same", async (t) => {
  const p = project(t);
  p.git("init", "-q");
  p.write("a.ts", "1");
  p.write("b.ts", "1");
  p.commit();
  const a = new Architecture(p.root, [typescriptAnalyzer]);
  const first = await a.snapshot();
  assert.equal(await a.snapshot(), first);

  p.write("a.ts", "2");
  const edited = await a.snapshot();
  assert.notEqual(edited, first);
  assert.equal(edited.diff.components.get("a.ts")?.status, "modified");
  assert.equal(await a.snapshot(), edited);

  p.commit();
  const committed = await a.snapshot();
  assert.equal(committed.diff.components.get("a.ts")?.status, "unchanged");

  p.write("b.ts", "2");
  await a.snapshot();
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    chmodSync(join(p.root, "b.ts"), 0);
    assert.equal((await a.snapshot()).diff.components.get("b.ts")?.status, "unchanged");
  }
  rmSync(join(p.root, "b.ts"), { force: true });
  assert.equal((await a.snapshot()).diff.components.get("b.ts")?.status, "deleted");
});

test("a workspace inside a larger repository sees only its own files", async (t) => {
  const p = project(t);
  p.git("init", "-q");
  p.write("outside.ts", "1");
  p.write("app/a.ts", "1");
  p.commit();
  p.write("app/a.ts", "2");
  assert.deepEqual(await statuses(new Architecture(join(p.root, "app"), [typescriptAnalyzer])), { baseline: "ready", "a.ts": "modified" });
});

test("scheduler runs during constant requests, never overlaps, and catches late requests", async () => {
  let runs = 0;
  let active = 0;
  const scheduler = new Scheduler(async () => {
    assert.equal(++active, 1);
    await new Promise((r) => setTimeout(r, 15));
    active--;
    runs++;
  }, 20);
  const spam = setInterval(() => scheduler.request(), 5);
  await new Promise((r) => setTimeout(r, 200));
  clearInterval(spam);
  assert.ok(runs >= 2, `ran ${runs} times`);
  scheduler.dispose();
});
