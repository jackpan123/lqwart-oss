import type { TOCItemType as FumadocsTOCItemType } from 'fumadocs-core/server';
import { slug } from 'github-slugger';

export type TOCItemType = FumadocsTOCItemType;

/**
 * Builds a table of contents from markdown headings. Heading ids use
 * github-slugger, which matches what rehype-slug generates for the page.
 */
export function generateTOC(markdown: string): TOCItemType[] {
  if (!markdown) return [];
  const items: TOCItemType[] = [];
  for (const line of markdown.split('\n')) {
    const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (!heading) continue;
    const title = heading[2];
    items.push({ title, url: `#${slug(title)}`, depth: heading[1].length });
  }
  return items;
}
