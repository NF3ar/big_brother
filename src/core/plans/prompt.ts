import { isSlug } from "../settingsBlock";
import { WORKFLOWS_FOLDER } from "../workflows/workflowFile";
import { PLANS_FOLDER } from "./planFile";

export interface StageRef {
  workflow: string;
  stage: string;
}

export function promptFor(slug: string, at?: StageRef): string {
  if (!isSlug(slug)) throw new Error(`Not a plan: ${slug}`);
  const plan = `${PLANS_FOLDER}/${slug}.md`;
  if (!at) return `Read ${plan} and build what it describes.`;
  if (!isSlug(at.workflow) || !isSlug(at.stage)) throw new Error(`Not a stage: ${at.workflow} ${at.stage}`);
  return `Read ${plan} for what is wanted. Then read ${WORKFLOWS_FOLDER}/${at.workflow}.md and do only the stage ${at.stage}: ` +
    "follow its section and the instructions for every stage. " +
    "When you finish, write what the next stage needs to know under a Notes heading at the end of the plan.";
}
