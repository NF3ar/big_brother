import { realpath } from "node:fs/promises";
import { join, sep } from "node:path";
import { PLANS_FOLDER } from "../core/plans/planFile";

export async function planFolder(root: string): Promise<string> {
  const project = await realpath(root);
  let folder = root;
  for (const part of PLANS_FOLDER.split("/")) {
    folder = join(folder, part);
    const real = await realpath(folder).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (real !== undefined && !real.startsWith(project.endsWith(sep) ? project : project + sep)) {
      throw new Error(`${PLANS_FOLDER} is a link to a place outside the project, so plans are not used`);
    }
  }
  return folder;
}
