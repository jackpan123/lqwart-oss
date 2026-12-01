'use client';

import { useMemo } from 'react';
import MarkdownIt from 'markdown-it';

import { cn } from '@/shared/lib/utils';

/** Anchor id for a heading: lower-case letters, digits and CJK, other runs collapsed to "-". */
export function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9一-鿿]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Only operator-authored files (content/posts) reach this renderer, so inline HTML stays enabled.
const markdown = new MarkdownIt({ html: true, linkify: true, breaks: true });

markdown.renderer.rules.heading_open = (tokens, idx, options, _env, self) => {
  const inline = tokens[idx + 1];
  if (inline?.type === 'inline') tokens[idx].attrSet('id', slugifyHeading(inline.content));
  return self.renderToken(tokens, idx, options);
};

markdown.renderer.rules.link_open = (tokens, idx, options, _env, self) => {
  const link = tokens[idx];
  if (/^https?:\/\//i.test(link.attrGet('href') ?? '')) {
    link.attrSet('target', '_blank');
    link.attrSet('rel', 'noopener nofollow');
  }
  return self.renderToken(tokens, idx, options);
};

/** Renders Markdown to HTML; styling comes from the surrounding container (e.g. `.prose-blog`). */
export function MarkdownPreview({ content, className }: { content: string; className?: string }) {
  const html = useMemo(() => (content ? markdown.render(content) : ''), [content]);
  return <div className={cn(className)} dangerouslySetInnerHTML={{ __html: html }} />;
}
