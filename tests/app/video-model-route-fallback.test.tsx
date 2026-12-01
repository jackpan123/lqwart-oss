/**
 * 视频工具 `[model]` 路由段对不上时的回落(LQW-150)。
 *
 * 大小写的段一律 200、落与裸路由同一个默认面、不重定向。这里钉三件事:
 *
 *    undefined。
 * ② 五个 `[model]` 页(create-video 另见 create-video-runtime-entry.test.tsx):
 *    未知段 / 大小写变体渲染默认条,已知段不变,池空仍 notFound。
 * ③ animate-video 的别名跳转仍先于回落。
 */
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  defaultVideoModel,
  findVideoModelBySegment,
  resolveVideoModelSegment,
} from '@/shared/blocks/video-suite/model-route';

class NotFoundSignal extends Error {
  constructor() {
    super('NEXT_NOT_FOUND');
  }
}
class RedirectSignal extends Error {
  constructor() {
    super('NEXT_REDIRECT');
  }
}

const notFound = vi.fn(() => {
  throw new NotFoundSignal();
});
const redirect = vi.fn((_args: unknown) => {
  throw new RedirectSignal();
});

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  notFound: () => notFound(),
}));
vi.mock('next-intl/server', () => ({ setRequestLocale: vi.fn() }));
vi.mock('@/core/i18n/navigation', () => ({
  redirect: (args: unknown) => redirect(args),
  getPathname: vi.fn(),
}));

type Row = { slug: string; routeSlug: string };
const row = (slug: string, routeSlug: string): Row => ({ slug, routeSlug });

const pools = {
  edit: [] as Row[],
  motion: [] as Row[],
  lipsync: [] as Row[],
  replace: [] as Row[],
  i2v: [] as Row[],
};

vi.mock('@/shared/models/video-catalog', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchEditVideoCatalog: vi.fn(async () => pools.edit),
  fetchMotionSyncCatalog: vi.fn(async () => pools.motion),
  fetchLipSyncCatalog: vi.fn(async () => pools.lipsync),
  fetchReplaceCharacterCatalog: vi.fn(async () => pools.replace),
  fetchVideoModelCatalog: vi.fn(async () => pools.i2v),
}));

const { VideoWorkbench } = await import(
  '@/shared/blocks/video-suite/workbench'
);
const modifyVideo = (
  await import('@/app/[locale]/(app)/suite/modify-video/[model]/page')
).default;
const motionSync = (
  await import('@/app/[locale]/(app)/suite/motion-sync/[model]/page')
).default;
const lipSync = (
  await import('@/app/[locale]/(app)/suite/lip-sync/[model]/page')
).default;
const replaceCharacter = (
  await import('@/app/[locale]/(app)/suite/replace-character/[model]/page')
).default;
const animateVideo = (
  await import('@/app/[locale]/(app)/suite/animate-video/[model]/page')
).default;

const asElement = (node: ReactNode): ReactElement<Record<string, unknown>> => {
  if (!isValidElement(node)) throw new Error('expected a React element');
  return node as ReactElement<Record<string, unknown>>;
};

type PageFn = (args: {
  params: Promise<{ locale: string; model: string }>;
}) => Promise<ReactNode>;

const render = async (page: PageFn, model: string) =>
  asElement(await page({ params: Promise.resolve({ locale: 'en', model }) }));

beforeEach(() => {
  notFound.mockClear();
  redirect.mockClear();
  // 默认条故意不放池首,核「按 DEFAULT_* 找」而不是「取池首」。
  pools.edit = [
    row('kling-o1-edit', 'kling-O1'),
    row('gemini-omni-flash-edit', 'gemini-omni-flash'),
    row('wan-2.7-edit', 'wan2-7'),
  ];
  pools.motion = [
    row('kling-2.6-motion', 'kling2-6'),
    row('kling-3-motion', 'kling-v3'),
  ];
  pools.lipsync = [
    row('kling-avatar', 'kling-avatar'),
    row('creatify-aurora', 'creatify-aurora'),
  ];
  pools.replace = [
    row('kling-o1-actor', 'kling-O1'),
    row('house-replace-character-body', 'house-replace-character-body'),
  ];
  pools.i2v = [
    row('seedance-2.0', 'byte-plus-seedance-2'),
    row('kling-3-omni-video', 'kling-3-omni'),
    row('ltx-2.5', 'ltx2-5'),
  ];
});

/* ① 共用小函数 */

describe('model-route.ts', () => {
  const pool = [row('a', 'alpha'), row('b', 'beta')];

  it('逐字匹配,区分大小写', () => {
    expect(findVideoModelBySegment(pool, 'beta')?.slug).toBe('b');
    expect(findVideoModelBySegment(pool, 'Beta')).toBeUndefined();
  });

  it('默认条:默认段在池里用它,否则池首,池空 undefined', () => {
    expect(defaultVideoModel(pool, 'beta')?.slug).toBe('b');
    expect(defaultVideoModel(pool, 'gone')?.slug).toBe('a');
    expect(defaultVideoModel([], 'beta')).toBeUndefined();
  });

  it('resolve:对得上用那条,对不上落默认条', () => {
    expect(resolveVideoModelSegment(pool, 'alpha', 'beta')?.slug).toBe('a');
    expect(resolveVideoModelSegment(pool, 'ALPHA', 'beta')?.slug).toBe('b');
    expect(resolveVideoModelSegment([], 'alpha', 'beta')).toBeUndefined();
  });
});

/* ② 五个 [model] 页 */

const cases: Array<{
  name: string;
  page: PageFn;
  pool: keyof typeof pools;
  unknown: string[];
  fallback: string;
  known: [string, string];
}> = [
  {
    name: 'modify-video',
    page: modifyVideo as PageFn,
    pool: 'edit',
    unknown: ['zzz-unknown', 'kling-o1'],
    fallback: 'gemini-omni-flash-edit',
    known: ['kling-O1', 'kling-o1-edit'],
  },
  {
    name: 'motion-sync',
    page: motionSync as PageFn,
    pool: 'motion',
    unknown: ['zzz-unknown', 'KLING-V3'],
    fallback: 'kling-3-motion',
    known: ['kling2-6', 'kling-2.6-motion'],
  },
  {
    name: 'lip-sync',
    page: lipSync as PageFn,
    pool: 'lipsync',
    unknown: ['zzz-unknown'],
    fallback: 'creatify-aurora',
    known: ['kling-avatar', 'kling-avatar'],
  },
  {
    name: 'replace-character',
    page: replaceCharacter as PageFn,
    pool: 'replace',
    unknown: ['zzz-unknown'],
    fallback: 'house-replace-character-body',
    known: ['kling-O1', 'kling-o1-actor'],
  },
  {
    name: 'animate-video',
    page: animateVideo as PageFn,
    pool: 'i2v',
    unknown: ['zzz-unknown', 'KLING-3-OMNI'],
    fallback: 'kling-3-omni-video',
    known: ['byte-plus-seedance-2', 'seedance-2.0'],
  },
];

describe.each(cases)('$name/[model]', (c) => {
  it('未知段 / 大小写变体 → 默认条,不 notFound、不跳', async () => {
    for (const segment of c.unknown) {
      const element = await render(c.page, segment);
      expect(element.type).toBe(VideoWorkbench);
      expect(element.props.models).toBe(pools[c.pool]);
      expect(element.props.activeSlug).toBe(c.fallback);
    }
    expect(notFound).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

  it('已知段不变', async () => {
    const element = await render(c.page, c.known[0]);
    expect(element.props.activeSlug).toBe(c.known[1]);
  });

  it('默认段不在池里 → 池首', async () => {
    pools[c.pool] = pools[c.pool].filter((entry) => entry.slug !== c.fallback);
    const element = await render(c.page, 'zzz-unknown');
    expect(element.props.activeSlug).toBe(pools[c.pool][0].slug);
  });

  it('池空 → 仍 notFound', async () => {
    pools[c.pool] = [];
    await expect(render(c.page, 'zzz-unknown')).rejects.toBeInstanceOf(
      NotFoundSignal
    );
  });
});

/* ③ 别名先于回落 */

describe('animate-video/[model] 别名', () => {
  it('ltx2-3 仍跳 ltx2-5', async () => {
    await expect(
      render(animateVideo as PageFn, 'ltx2-3')
    ).rejects.toBeInstanceOf(RedirectSignal);
    expect(redirect).toHaveBeenCalledWith({
      href: '/suite/animate-video/ltx2-5',
      locale: 'en',
    });
  });

  it('别名目标不在池里 → 落默认条', async () => {
    pools.i2v = pools.i2v.filter((entry) => entry.routeSlug !== 'ltx2-5');
    const element = await render(animateVideo as PageFn, 'ltx2-3');
    expect(element.props.activeSlug).toBe('kling-3-omni-video');
    expect(redirect).not.toHaveBeenCalled();
  });
});

/* create-video 旧路径(闸关)池空 */

describe('create-video 旧路径', () => {
  it('池空时未知段仍 notFound', async () => {
    const { renderCreateVideoEntry } = await import(
      '@/shared/blocks/runtime-workbench/create-video-entry'
    );
    const deps = {
      gate: vi.fn(async () => ({ enabled: false, decisions: [] })),
      loadLegacyModels: vi.fn(async () => []),
      loadSnapshot: vi.fn(),
      resolveRoute: vi.fn(),
      redirect: vi.fn(() => {
        throw new RedirectSignal();
      }),
      notFound: vi.fn(() => {
        throw new NotFoundSignal();
      }),
      pathnameFor: vi.fn(),
      logError: vi.fn(),
      releaseSha: vi.fn(() => 'x'),
    } as unknown as Parameters<typeof renderCreateVideoEntry>[1];
    await expect(
      renderCreateVideoEntry(
        { locale: 'en', requestedModel: 'zzz-unknown' },
        deps
      )
    ).rejects.toBeInstanceOf(NotFoundSignal);
  });
});
