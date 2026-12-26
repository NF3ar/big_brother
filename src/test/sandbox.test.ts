import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { bwrapArguments, macProfile, mergeBlocks, type Blocks } from "../core/sandbox/sandbox";
import { prepareSandbox } from "../extension/sandbox";

const available = process.platform === "darwin" || (process.platform === "linux" && existsSync("/usr/bin/bwrap"));
const skip = available ? false : "this system has no sandbox";

function project(t: TestContext) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "big-brother-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = join(base, "project");
  mkdirSync(join(root, "src/test"), { recursive: true });
  mkdirSync(join(root, ".big-brother/workflows"), { recursive: true });
  writeFileSync(join(root, "src/test/a.ts"), "secret\n");
  writeFileSync(join(root, "src/code.ts"), "code\n");
  writeFileSync(join(root, ".big-brother/workflows/w.md"), "workflow\n");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: root });
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "first");
  const prepare = (blocks: Partial<Blocks>) => prepareSandbox({
    root, blocks: { noAccess: [], readOnly: [], ...blocks }, protect: [".big-brother/workflows"], storage: join(base, "storage"), name: "mail-build",
  });
  const runner = async (blocks: Partial<Blocks>) => {
    const { command, args } = await prepare(blocks);
    return (script: string) => {
      const { status, stdout } = spawnSync(command, [...args, "/bin/sh", "-c", script], { cwd: root, encoding: "utf8" });
      return { ok: status === 0, stdout };
    };
  };
  return { base, root, git, prepare, runner };
}

const CHANGES = [
  "echo x >> src/test/a.ts", "echo x > src/test/new.ts", "rm -f src/test/a.ts", "mv src/test moved", "chmod 777 src/test/a.ts",
  "ln src/test/a.ts link.ts", "ln -s src/test s && echo x >> s/a.ts",
  `"${process.execPath}" -e "require('fs').appendFileSync('src/test/a.ts', 'x')"`,
];

test("no access hides a folder and its git history from every process", { skip }, async (t) => {
  const { root, runner } = project(t);
  const run = await runner({ noAccess: ["src/test"] });
  for (const script of [
    "cat src/test/a.ts", "cp src/test/a.ts copy.ts && cat copy.ts", "ln -s src/test r; cat r/a.ts", "git show HEAD:src/test/a.ts",
    "mv src away; cat away/test/a.ts; mv away src",
    `"${process.execPath}" -e "console.log(require('fs').readFileSync('src/test/a.ts', 'utf8'))"`,
  ]) assert.doesNotMatch(run(script).stdout, /secret/, script);
  for (const script of CHANGES) {
    run(script);
    assert.equal(readFileSync(join(root, "src/test/a.ts"), "utf8"), "secret\n", script);
    assert.equal(existsSync(join(root, "src/test/new.ts")), false, script);
  }
  assert.ok(run("echo more >> src/code.ts && echo n > src/new.ts && cat src/code.ts").ok);
});

test("read only allows reading and git, but no change", { skip }, async (t) => {
  const { root, runner } = project(t);
  const run = await runner({ readOnly: ["src/test"] });
  assert.equal(run("cat src/test/a.ts").stdout, "secret\n");
  assert.equal(run("git show HEAD:src/test/a.ts").stdout, "secret\n");
  for (const script of CHANGES) {
    assert.equal(run(script).ok, false, script);
    assert.equal(readFileSync(join(root, "src/test/a.ts"), "utf8"), "secret\n", script);
  }
  assert.equal(run("echo x >> .big-brother/workflows/w.md").ok, false);
  assert.ok(run("echo more >> src/code.ts").ok);
});

test("a single file can be blocked, and links are followed", { skip }, async (t) => {
  const { root, runner } = project(t);
  symlinkSync(join(root, "src/test"), join(root, "linked"));
  const run = await runner({ noAccess: ["src/code.ts"], readOnly: ["linked"] });
  assert.equal(run("cat src/code.ts").stdout, "");
  assert.equal(run("echo x >> src/test/a.ts").ok, false);
});

test("history is hidden in a linked worktree too", { skip }, async (t) => {
  const { base, git } = project(t);
  const root = join(base, "tree");
  git("worktree", "add", "-q", root);
  const { command, args } = await prepareSandbox({
    root, blocks: { noAccess: ["src/test"], readOnly: [] }, protect: [], storage: join(base, "storage"), name: "tree",
  });
  const { stdout } = spawnSync(command, [...args, "git", `--git-dir=${join(base, "project/.git")}`, "show", "HEAD:src/test/a.ts"], { cwd: root, encoding: "utf8" });
  assert.equal(stdout, "");
});

test("a block that cannot be enforced is refused", async (t) => {
  const { base, root, prepare } = project(t);
  if (available) {
    await assert.rejects(prepare({ noAccess: ["src/tset"] }), /does not exist/);
    symlinkSync(base, join(root, "out"));
    await assert.rejects(prepare({ noAccess: ["out"] }), /outside the project/);
  }
  await assert.rejects(prepareSandbox({
    root, blocks: { noAccess: ["src/test"], readOnly: [] }, protect: [], storage: join(base, "s"), name: "x", platform: "win32",
  }), /only on macOS, Linux and WSL2/);
});

test("the stricter block wins", () => {
  assert.deepEqual(mergeBlocks({ noAccess: ["a/b"], readOnly: ["a"] }, { noAccess: ["c", "a/b/x"], readOnly: ["c/d", "a/b"] }),
    { noAccess: ["a/b", "c"], readOnly: ["a"] });
});

test("paths cannot break out of the profile or the arguments", () => {
  const plan = { noAccess: ['/p/x"))(allow file-read* (subpath "/'], readOnly: ["/p/--bind"], folders: ["/p/f"], sockets: [], emptyFile: "/s/empty" };
  assert.ok(macProfile(plan).includes('(subpath "/p/x\\"))(allow file-read* (subpath \\"/")'));
  assert.throws(() => macProfile({ ...plan, noAccess: ["/p/a\nb"] }), /cannot be used/);
  const args = bwrapArguments({ ...plan, noAccess: ["/p/f", "/p/file"] });
  assert.deepEqual(args.slice(args.indexOf("--ro-bind")), [
    "--ro-bind", "/p/--bind", "/p/--bind", "--perms", "0555", "--tmpfs", "/p/f", "--remount-ro", "/p/f", "--ro-bind", "/s/empty", "/p/file",
  ]);
});
