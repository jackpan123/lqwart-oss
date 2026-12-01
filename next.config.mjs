import { fileURLToPath } from 'node:url';
import bundleAnalyzer from '@next/bundle-analyzer';
import { initOpenNextCloudflareForDev } from '@opennextjs/cloudflare';
import { createMDX } from 'fumadocs-mdx/next';
import createNextIntlPlugin from 'next-intl/plugin';

import { migrationJournalHash, releaseSha } from './scripts/release/fingerprint.mjs';

const local = (path) => fileURLToPath(new URL(path, import.meta.url));

// wrangler.jsonc declares a Hyperdrive binding; its local emulation needs a
// connection string even when nothing connects during build. Override this
// placeholder to talk to a real database from `next dev`.
process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ??= 'postgres://build:build@localhost:5/build';

// Makes Cloudflare bindings (Hyperdrive, R2, …) available to `next dev`.
initOpenNextCloudflareForDev();

const withMDX = createMDX();
const withBundleAnalyzer = bundleAnalyzer({ enabled: process.env.ANALYZE === 'true' });
const withNextIntl = createNextIntlPlugin({ requestConfig: './src/core/i18n/request.ts' });

/*
 * Release fingerprint, computed once per build and inlined for /api/version.
 * `env` values are compile-time replacements that reach any module reading
 * them, client code included, so only non-secret values belong here.
 */
const releaseEnv = {
  LQWART_RELEASE_SHA: releaseSha(),
  LQWART_MIGRATION_JOURNAL_HASH: migrationJournalHash(),
};

// The Gaussian-splat renderer (several MB with inline WASM) only runs in the
// browser; keeping it out of the server graph keeps the Worker under 10 MB.
const SPARK_SHIM = './src/shims/spark-unavailable.ts';
// Resend lazily imports this renderer (and through it, prettier); we send HTML ourselves.
const EMAIL_RENDER_SHIM = './src/shims/react-email-render-unavailable.ts';

/** @type {import('next').NextConfig} */
const nextConfig = {
  // OpenNext adapts the standalone output to the workerd runtime.
  output: 'standalone',
  reactStrictMode: false,
  reactCompiler: true,
  pageExtensions: ['ts', 'tsx', 'js', 'jsx', 'md', 'mdx'],
  env: releaseEnv,

  images: {
    remotePatterns: [{ protocol: 'https', hostname: '*' }],
    deviceSizes: [640, 750, 828, 1080, 1200, 1920, 2048, 3840],
    imageSizes: [16, 32, 48, 64, 96, 128, 256, 384],
    qualities: [60, 70, 75],
  },

  async headers() {
    return [
      // Files under public/imgs are content-addressed in practice; cache them for a year.
      { source: '/imgs/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] },
      // Social sign-in popups must keep window.opener after visiting the provider.
      { source: '/:path*', headers: [{ key: 'Cross-Origin-Opener-Policy', value: 'same-origin-allow-popups' }] },
    ];
  },

  /*
   * Pure server packages (no React, no implicit peers) that Next would
   * otherwise copy into every route chunk. Externalising them saves about
   * 1 MB of Worker size. Database drivers are on this list, so verify any
   * change against a real database in `opennextjs-cloudflare preview`.
   */
  serverExternalPackages: ['drizzle-orm', 'postgres', 'zod'],

  turbopack: {
    resolveAlias: {
      // Only the `node` condition is replaced; browser builds get the real package.
      '@sparkjsdev/spark': { node: SPARK_SHIM },
      '@react-email/render': EMAIL_RENDER_SHIM,
    },
  },

  webpack(config, { isServer }) {
    config.resolve.alias['@react-email/render$'] = local(EMAIL_RENDER_SHIM);
    if (isServer) config.resolve.alias['@sparkjsdev/spark$'] = local(SPARK_SHIM);
    return config;
  },

  experimental: {
    turbopackFileSystemCacheForDev: true,
    // mdxRs stays off: it is incompatible with fumadocs-mdx.
  },

  // `pnpm typecheck` runs in CI; skipping it here keeps `next build` within
  // the memory limits of hosted build machines.
  typescript: { ignoreBuildErrors: true },
};

export default withBundleAnalyzer(withNextIntl(withMDX(nextConfig)));
