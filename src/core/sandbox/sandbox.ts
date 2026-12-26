import { isUnder } from "../plans/check";

export interface Blocks {
  noAccess: string[];
  readOnly: string[];
}

export interface SandboxPlan extends Blocks {
  folders: readonly string[];
  sockets: readonly string[];
  emptyFile: string;
}

export const NO_BLOCKS: Blocks = { noAccess: [], readOnly: [] };

const MAC_OUTSIDE_HELP = `(deny appleevent-send)
(deny lsopen)
(deny network-outbound (remote unix-socket (path-regex #"/docker[^/]*\\.sock$")) (remote unix-socket (path-regex #"/tmux-[0-9]+/")))`;

const PROBE = `while [ $# -gt 0 ]; do
  if [ "$1" = none ] && [ "$( (ls -A "$2/"; head -c 1 "$2") 2>/dev/null | wc -c)" -ne 0 ]; then echo "can still be read: $2"; exit 1; fi
  if mkdir "$2/.big-brother-probe" 2>/dev/null; then rmdir "$2/.big-brother-probe"; echo "can still be changed: $2"; exit 1; fi
  if (: >> "$2") 2>/dev/null; then echo "can still be changed: $2"; exit 1; fi
  shift 2
done
echo blocked`;

export function hasBlocks({ noAccess, readOnly }: Blocks): boolean {
  return noAccess.length + readOnly.length > 0;
}

export function mergeBlocks(...all: readonly Blocks[]): Blocks {
  const noAccess = outermost(all.flatMap((b) => b.noAccess));
  const readOnly = outermost(all.flatMap((b) => b.readOnly)).filter((path) => !noAccess.some((n) => isUnder(path, n)));
  return { noAccess, readOnly };
}

export function macProfile(plan: SandboxPlan): string {
  const parents = [...new Set([...plan.noAccess, ...plan.readOnly].flatMap(parentsOf))].sort();
  return [
    "(version 1)",
    "(allow default)",
    MAC_OUTSIDE_HELP,
    ...plan.readOnly.map((path) => `(deny file-write* (subpath ${quote(path)}))`),
    ...plan.noAccess.map((path) => `(deny file-read* file-write* (subpath ${quote(path)}))`),
    ...parents.map((path) => `(deny file-write-unlink (literal ${quote(path)}))`),
    "",
  ].join("\n");
}

export function bwrapArguments({ noAccess, readOnly, folders, sockets, emptyFile }: SandboxPlan): string[] {
  const isFolder = new Set(folders);
  return [
    "--dev-bind", "/", "/",
    "--unshare-pid", "--proc", "/proc", "--die-with-parent",
    ...readOnly.flatMap((path) => ["--ro-bind", path, path]),
    ...noAccess.flatMap((path) => isFolder.has(path)
      ? ["--perms", "0555", "--tmpfs", path, "--remount-ro", path]
      : ["--ro-bind", emptyFile, path]),
    ...sockets.flatMap((path) => ["--ro-bind", emptyFile, path]),
  ];
}

export function probeArguments({ noAccess, readOnly }: Blocks): string[] {
  return ["-c", PROBE, "probe", ...noAccess.flatMap((path) => ["none", path]), ...readOnly.flatMap((path) => ["read", path])];
}

function outermost(paths: readonly string[]): string[] {
  const sorted = [...new Set(paths)].sort();
  return sorted.filter((path) => !sorted.some((other) => other !== path && isUnder(path, other)));
}

function parentsOf(path: string): string[] {
  const parts = path.split("/").slice(1, -1);
  return parts.map((_, i) => `/${parts.slice(0, i + 1).join("/")}`);
}

function quote(path: string): string {
  if (/[\u0000-\u001f\u007f]/.test(path)) throw new Error("A blocked path contains a character that cannot be used");
  return `"${path.replace(/[\\"]/g, "\\$&")}"`;
}
