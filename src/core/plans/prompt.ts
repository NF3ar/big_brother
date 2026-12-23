import { isSlug, PLANS_FOLDER } from "./planFile";

export function promptFor(slug: string): string {
  if (!isSlug(slug)) throw new Error(`Not a plan: ${slug}`);
  return `Read ${PLANS_FOLDER}/${slug}.md and build what it describes.`;
}
