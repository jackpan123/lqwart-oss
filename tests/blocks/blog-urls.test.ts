/**
 * 博客 URL / hreflang:默认语言不带前缀,zh 带 `/zh`,x-default 指默认语言。
 */
import { describe, expect, it } from 'vitest';

import { envConfigs } from '@/config';
import { defaultLocale, locales } from '@/config/locale';
import {
  blogAbsoluteUrl,
  blogAlternateLanguages,
} from '@/shared/blocks/blog/urls';

describe('blog urls', () => {
  it('blogAbsoluteUrl:默认语言不带前缀,其他语言带 /<locale>', () => {
    expect(blogAbsoluteUrl(defaultLocale, '/blog')).toBe(
      `${envConfigs.app_url}/blog`
    );
    expect(blogAbsoluteUrl('zh', '/blog/x')).toBe(
      `${envConfigs.app_url}/zh/blog/x`
    );
    expect(blogAbsoluteUrl('', '/blog')).toBe(`${envConfigs.app_url}/blog`);
  });

  it('blogAlternateLanguages:每种语言一份 + x-default = 默认语言', () => {
    const languages = blogAlternateLanguages('/blog/category/updates');
    for (const locale of locales) {
      expect(languages[locale]).toBe(
        blogAbsoluteUrl(locale, '/blog/category/updates')
      );
    }
    expect(languages['x-default']).toBe(
      blogAbsoluteUrl(defaultLocale, '/blog/category/updates')
    );
    expect(Object.keys(languages)).toHaveLength(locales.length + 1);
  });
});
