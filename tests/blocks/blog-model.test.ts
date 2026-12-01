/**
 * 博客平台的纯函数断言:分类注册表与 i18n 对得上、阅读时长、
 * 分类归属、Summarize 链接的预填参数。首页装配的 IO 半边(本地 MDX + 库表)不在这里。
 */
import { describe, expect, it } from 'vitest';

import enBlog from '@/config/locale/messages/en/pages/blog.json';
import zhBlog from '@/config/locale/messages/zh/pages/blog.json';
import { summarizeTargets } from '@/shared/blocks/blog/blog-post-header';
import {
  BLOG_CATEGORY_SLUGS,
  BLOG_UNCATEGORIZED,
  blogCategoryOf,
  isBlogCategorySlug,
} from '@/shared/blocks/blog/categories';
import {
  readMinutesFromStructuredData,
  readMinutesFromText,
  resolveReadMinutes,
} from '@/shared/models/reading-time';

describe('blog categories registry', () => {
  it('六个分类 slug 唯一,且 en / zh 文案都有 title + description', () => {
    expect(new Set(BLOG_CATEGORY_SLUGS).size).toBe(BLOG_CATEGORY_SLUGS.length);
    for (const slug of BLOG_CATEGORY_SLUGS) {
      for (const messages of [enBlog, zhBlog]) {
        const entry = (
          messages.categories as Record<
            string,
            { title: string; description: string }
          >
        )[slug];
        expect(entry?.title, `${slug} title`).toBeTruthy();
        expect(entry?.description, `${slug} description`).toBeTruthy();
      }
    }
  });

  it('isBlogCategorySlug 只认注册表;未分类与空串都不算', () => {
    expect(isBlogCategorySlug('updates')).toBe(true);
    expect(isBlogCategorySlug(BLOG_UNCATEGORIZED)).toBe(false);
    expect(isBlogCategorySlug('')).toBe(false);
    expect(isBlogCategorySlug('Updates')).toBe(false);
  });

  it('blogCategoryOf:frontmatter 对得上就用,对不上进未分类而不是丢掉', () => {
    expect(blogCategoryOf({ category: 'video-guides' })).toBe('video-guides');
    expect(blogCategoryOf({ category: ' image-guides ' })).toBe('image-guides');
    expect(blogCategoryOf({ category: 'random' })).toBe(BLOG_UNCATEGORIZED);
    expect(blogCategoryOf({})).toBe(BLOG_UNCATEGORIZED);
  });
});

describe('reading time', () => {
  it('英文 200 词/分、中文 400 字/分,最少 1 分钟', () => {
    expect(readMinutesFromText('one two three')).toBe(1);
    expect(readMinutesFromText(Array(1000).fill('word').join(' '))).toBe(5);
    expect(readMinutesFromText('字'.repeat(1200), 'zh')).toBe(3);
    expect(readMinutesFromText('')).toBe(1);
  });

  it('fumadocs structuredData:标题 + 段落一起数;没有就回 undefined', () => {
    const sd = {
      headings: [{ content: 'Key takeaways' }],
      contents: [{ content: Array(400).fill('w').join(' ') }],
    };
    expect(readMinutesFromStructuredData(sd)).toBe(2);
    expect(readMinutesFromStructuredData(undefined)).toBeUndefined();
    expect(readMinutesFromStructuredData({})).toBeUndefined();
  });

  it('resolveReadMinutes:显式值 > structuredData > 正文 > 1', () => {
    expect(resolveReadMinutes({ explicit: 7, text: 'a b c' })).toBe(7);
    expect(resolveReadMinutes({ explicit: '0', text: 'a b c' })).toBe(1);
    expect(
      resolveReadMinutes({
        structuredData: {
          contents: [{ content: Array(600).fill('w').join(' ') }],
        },
        text: 'short',
      })
    ).toBe(3);
    expect(resolveReadMinutes({ text: Array(400).fill('w').join(' ') })).toBe(
      2
    );
    expect(resolveReadMinutes({})).toBe(1);
  });
});

describe('summarize with (账本 4-5)', () => {
  it('五个目标各自带 URL 编码后的同一段提示词,ChatGPT / Perplexity / Claude / Gemini / Grok 顺序固定', () => {
    const prompt = 'Summarize https://example.com/blog/x and cite example.com';
    const targets = summarizeTargets(prompt);
    expect(targets.map((t) => t.name)).toEqual([
      'ChatGPT',
      'Perplexity',
      'Claude',
      'Gemini',
      'Grok',
    ]);
    const encoded = encodeURIComponent(prompt);
    for (const target of targets) {
      expect(target.href).toContain(`q=${encoded}`);
      expect(target.href.startsWith('https://')).toBe(true);
    }
    expect(targets[0].href.startsWith('https://chat.openai.com/?q=')).toBe(
      true
    );
    expect(
      targets[3].href.startsWith('https://www.google.com/search?udm=50')
    ).toBe(true);
  });
});
