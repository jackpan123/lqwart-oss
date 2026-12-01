import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { createElement } from 'react';
import { transform } from 'esbuild';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { expect, it } from 'vitest';

it('keeps the theme startup script executable after Worker minification', async () => {
  const require = createRequire(import.meta.url);
  const config = ts.parseConfigFileTextToJson(
    'wrangler.jsonc',
    readFileSync(new URL('../../wrangler.jsonc', import.meta.url), 'utf8')
  ).config;
  // Use the real dependency and the final Worker's esbuild settings. The
  // provider serializes a function with toString(), outside its bundle scope.
  const { code } = await transform(
    readFileSync(require.resolve('next-themes'), 'utf8'),
    {
      minify: config.minify,
      keepNames: config.keep_names ?? true,
      format: 'cjs',
    }
  );
  const module = { exports: {} as typeof import('next-themes') };
  runInNewContext(code, { module, exports: module.exports, require });
  const html = renderToStaticMarkup(
    createElement(module.exports.ThemeProvider, {
      attribute: 'class',
      defaultTheme: 'dark',
      forcedTheme: 'dark',
    })
  );
  const script = html.match(/<script[^>]*>([\s\S]*?)<\/script>/)?.[1];
  if (!script) throw new Error('theme startup script missing');
  const classes = new Set<string>();
  const style = { colorScheme: '' };
  runInNewContext(script, {
    document: {
      documentElement: {
        classList: {
          add: (value: string) => classes.add(value),
          remove: (...values: string[]) =>
            values.forEach((value) => classes.delete(value)),
        },
        style,
      },
    },
  });
  expect(classes.has('dark')).toBe(true);
  expect(style.colorScheme).toBe('dark');
});
