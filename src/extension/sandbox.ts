import { execFile } from "node:child_process";
import { access, mkdir, realpath, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, isAbsolute, sep } from "node:path";
import { errorText } from "../core/errors";
import { bwrapArguments, hasBlocks, macProfile, mergeBlocks, probeArguments, type Blocks, type SandboxPlan } from "../core/sandbox/sandbox";
import { git } from "../git/git";

export interface Launcher {
  command: string;
  args: string[];
}

export interface SandboxRequest {
  root: string;
  blocks: Blocks;
  protect: readonly string[];
  storage: string;
  name: string;
  platform?: NodeJS.Platform;
}

const MAC_SANDBOX = "/usr/bin/sandbox-exec";
const BWRAP = ["/usr/bin/bwrap", "/usr/local/bin/bwrap", "/bin/bwrap"];

export async function prepareSandbox(request: SandboxRequest): Promise<Launcher> {
  const { storage, name, platform = process.platform } = request;
  const command = await sandboxCommand(platform);
  await mkdir(storage, { recursive: true });
  const emptyFile = join(await realpath(storage), "empty");
  await writeFile(emptyFile, "");
  const plan = await resolveBlocks(request, emptyFile);
  let args: string[];
  if (platform === "darwin") {
    const profile = join(await realpath(storage), `${name}.sb`);
    await writeFile(profile, macProfile(plan));
    args = ["-f", profile];
  } else args = bwrapArguments(plan);
  await probe({ command, args }, plan);
  return { command, args };
}

async function sandboxCommand(platform: NodeJS.Platform): Promise<string> {
  if (platform !== "darwin" && platform !== "linux") {
    throw new Error("Folders can be blocked only on macOS, Linux and WSL2, so this stage was not started");
  }
  for (const path of platform === "darwin" ? [MAC_SANDBOX] : BWRAP) if (await exists(path)) return path;
  throw new Error(platform === "darwin"
    ? "sandbox-exec is missing, so folders cannot be blocked and this stage was not started"
    : "Install bubblewrap (bwrap) to block folders. This stage was not started");
}

async function resolveBlocks({ root, blocks, protect }: SandboxRequest, emptyFile: string): Promise<SandboxPlan> {
  const project = await realpath(root);
  const resolveAll = (paths: readonly string[]) => Promise.all(paths.map((path) => resolveInside(project, path)));
  const noAccess = await resolveAll(blocks.noAccess);
  const readOnly = await resolveAll(blocks.readOnly);
  if (noAccess.length > 0) noAccess.push(...await gitFolders(project));
  for (const path of protect) if (await exists(join(project, path))) readOnly.push(await resolveInside(project, path));
  const merged = mergeBlocks({ noAccess, readOnly });
  if (!hasBlocks(merged)) throw new Error("There is nothing to block");
  const folders: string[] = [];
  for (const path of merged.noAccess) if ((await stat(path)).isDirectory()) folders.push(path);
  return { ...merged, folders, sockets: await outsideSockets(), emptyFile };
}

async function resolveInside(project: string, path: string): Promise<string> {
  const real = await realpath(join(project, path)).catch(() => {
    throw new Error(`${path} does not exist, so it cannot be blocked`);
  });
  const inside = relative(project, real);
  if (inside === "" || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    throw new Error(`${path} leads outside the project, so it cannot be blocked`);
  }
  return real;
}

async function gitFolders(project: string): Promise<string[]> {
  let marker: string | undefined;
  for (let folder = project; marker === undefined; folder = dirname(folder)) {
    if (await exists(join(folder, ".git"))) marker = join(folder, ".git");
    else if (dirname(folder) === folder) return [];
  }
  try {
    const found = await git(project, ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"]);
    return await Promise.all([marker, ...found.trim().split("\n")].map((path) => realpath(path)));
  } catch (error) {
    throw new Error(`Git history could not be blocked: ${errorText(error)}`);
  }
}

async function outsideSockets(): Promise<string[]> {
  const runtime = `/run/user/${process.getuid?.() ?? 0}`;
  const candidates = ["/run/docker.sock", `${runtime}/docker.sock`, `${runtime}/bus`, `${runtime}/systemd/private`];
  const found: string[] = [];
  for (const path of candidates) if (await exists(path)) found.push(path);
  return found;
}

function probe({ command, args }: Launcher, blocks: Blocks): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(command, [...args, "/bin/sh", ...probeArguments(blocks)], { timeout: 15_000 }, (error, stdout, stderr) => {
      const said = stdout.trim();
      if (!error && said === "blocked") resolve();
      else reject(new Error(`The block does not work here, so the stage was not started (${said || stderr.trim() || errorText(error)})`));
    });
  });
}

function exists(path: string): Promise<boolean> {
  return access(path).then(() => true, () => false);
}
