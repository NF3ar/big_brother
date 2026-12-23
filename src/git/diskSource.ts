import { lstat, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { isIgnoredDir, isRelevantPath, MAX_FILE_BYTES, sourceText, type FileSource, type SourceText } from "../core/source";
import { git } from "./git";

export class DiskSource {
  private cache = new Map<string, { stamp: string; source: SourceText }>();

  readonly unreadable = new Set<string>();

  constructor(private readonly root: string, private readonly onSkipped: (path: string, reason: string) => void = () => undefined) {}

  async read(inGitRepo: boolean): Promise<FileSource> {
    const paths = inGitRepo ? await listWithGit(this.root) : await listByWalking(this.root, (path, reason) => this.onSkipped(path, reason));
    this.unreadable.clear();
    const next = new Map<string, { stamp: string; source: SourceText }>();
    const queue = paths.filter(isRelevantPath);
    const worker = async () => {
      for (let path = queue.pop(); path !== undefined; path = queue.pop()) {
        const entry = await this.readOne(path);
        if (entry) next.set(path, entry);
      }
    };
    await Promise.all(Array.from({ length: 32 }, worker));
    this.cache = next;
    return new Map([...next].map(([path, { source }]) => [path, source]));
  }

  private async readOne(path: string) {
    const absolute = join(this.root, path);
    try {
      const stat = await lstat(absolute);
      if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return undefined;
      const stamp = `${stat.mtimeMs}:${stat.ctimeMs}:${stat.size}:${stat.ino}`;
      const cached = this.cache.get(path);
      if (cached?.stamp === stamp) return cached;
      return { stamp, source: sourceText(await readFile(absolute, "utf8")) };
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (isGone(code)) return undefined;
      if (isForbidden(code)) {
        this.unreadable.add(path);
        this.onSkipped(path, code!);
        return undefined;
      }
      throw error;
    }
  }
}

async function listWithGit(root: string): Promise<string[]> {
  const output = await git(root, ["ls-files", "--cached", "--others", "--exclude-standard", "-z"]);
  return [...new Set(output.split("\0").filter(Boolean))];
}

async function listByWalking(root: string, onSkipped: (path: string, reason: string) => void): Promise<string[]> {
  const found: string[] = [];
  const entriesOf = async (dir: string) => {
    try {
      return await readdir(join(root, dir), { withFileTypes: true });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (dir === "" || !(isGone(code) || isForbidden(code))) throw error;
      if (isForbidden(code)) onSkipped(dir, code!);
      return [];
    }
  };
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await entriesOf(dir)) {
      const path = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory() && !isIgnoredDir(entry.name)) await walk(path);
      else if (entry.isFile()) found.push(path);
    }
  };
  await walk("");
  return found;
}

function isGone(code: string | undefined): boolean {
  return code === "ENOENT" || code === "ENOTDIR";
}

function isForbidden(code: string | undefined): boolean {
  return code === "EACCES" || code === "EPERM";
}
