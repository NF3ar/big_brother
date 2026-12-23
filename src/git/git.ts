import { execFile, spawn } from "node:child_process";

const SAFE = ["-c", "core.fsmonitor=false"];

export class GitError extends Error {}

export function git(cwd: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("git", [...SAFE, ...args], { cwd, maxBuffer: 256 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new GitError(stderr.trim() || error.message));
      else resolve(stdout);
    });
  });
}

export function readBlobs(cwd: string, objectIds: readonly string[]): Promise<Map<string, string>> {
  if (objectIds.length === 0) return Promise.resolve(new Map());
  return new Promise((resolve, reject) => {
    const child = spawn("git", [...SAFE, "cat-file", "--batch"], { cwd });
    const chunks: Buffer[] = [];
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("error", reject);
    child.stdin.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(parseBatch(Buffer.concat(chunks)));
      else reject(new GitError(stderr.trim() || `git cat-file exited with ${code}`));
    });
    child.stdin.end([...new Set(objectIds)].join("\n") + "\n");
  });
}

function parseBatch(output: Buffer): Map<string, string> {
  const blobs = new Map<string, string>();
  let offset = 0;
  while (offset < output.length) {
    const headerEnd = output.indexOf(10, offset);
    if (headerEnd === -1) break;
    const [id, type, size] = output.toString("utf8", offset, headerEnd).split(" ");
    offset = headerEnd + 1;
    if (type === "missing" || size === undefined) continue;
    const end = offset + Number(size);
    blobs.set(id!, output.toString("utf8", offset, end));
    offset = end + 1;
  }
  return blobs;
}
