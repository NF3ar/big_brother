import { realpath } from "node:fs/promises";
import { join, sep } from "node:path";

export async function ownFolder(root: string, name: string): Promise<string> {
  const project = await realpath(root);
  let folder = root;
  for (const part of name.split("/")) {
    folder = join(folder, part);
    const real = await realpath(folder).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (real !== undefined && !real.startsWith(project.endsWith(sep) ? project : project + sep)) {
      throw new Error(`${name} is a link to a place outside the project, so it is not used`);
    }
  }
  return folder;
}
