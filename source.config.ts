import { defineConfig, defineDocs } from 'fumadocs-mdx/config';

/** MDX collections: user guide, static pages, blog posts and release notes. */
export const docs = defineDocs({ dir: 'content/docs' });
export const pages = defineDocs({ dir: 'content/pages' });
export const posts = defineDocs({ dir: 'content/posts' });
export const logs = defineDocs({ dir: 'content/logs' });

export default defineConfig({
  mdxOptions: {
    rehypeCodeOptions: {
      themes: { light: 'github-light', dark: 'github-dark' },
      // Unknown fence languages render as plain text instead of failing.
      defaultLanguage: 'plaintext',
    },
  },
});
