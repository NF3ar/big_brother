import { isRelevantPath, MAX_FILE_BYTES, sourceText, type FileSource } from "../core/source";
import { git, readBlobs } from "./git";

export type Baseline =
  | { state: "ready"; commit: string; source: FileSource }
  | { state: "no-git" }
  | { state: "no-commit" };

export class HeadSource {
  private cached: Extract<Baseline, { state: "ready" }> | undefined;

  constructor(private readonly root: string) {}

  async read(): Promise<Baseline> {
    const commit = await headCommit(this.root);
    if (commit === undefined) return { state: await isInGitRepo(this.root) ? "no-commit" : "no-git" };
    if (this.cached?.commit !== commit) {
      this.cached = { state: "ready", commit, source: await readCommit(this.root, commit) };
    }
    return this.cached;
  }
}

async function headCommit(root: string): Promise<string | undefined> {
  try {
    const [isInside, commit] = (await git(root, ["rev-parse", "--is-inside-work-tree", "HEAD^{commit}"])).split("\n");
    return isInside === "true" ? commit : undefined;
  } catch {
    return undefined;
  }
}

export async function isInGitRepo(root: string): Promise<boolean> {
  try {
    return (await git(root, ["rev-parse", "--is-inside-work-tree"])).trim() === "true";
  } catch {
    return false;
  }
}

async function readCommit(root: string, commit: string): Promise<FileSource> {
  const listing = await git(root, ["ls-tree", "-r", "-l", "-z", commit]);
  const ids = new Map<string, string>();
  for (const entry of listing.split("\0")) {
    const match = /^(\d+) blob (\w+) +(\d+)\t([\s\S]+)$/.exec(entry);
    if (!match) continue;
    const [, mode, id, size, path] = match;
    const isSymlink = mode === "120000";
    if (!isSymlink && Number(size) <= MAX_FILE_BYTES && isRelevantPath(path!)) ids.set(path!, id!);
  }
  const blobs = await readBlobs(root, [...ids.values()]);
  const source = new Map();
  for (const [path, id] of ids) {
    const text = blobs.get(id);
    if (text !== undefined) source.set(path, sourceText(text));
  }
  return source;
}
