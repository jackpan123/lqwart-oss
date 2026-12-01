// @vitest-environment happy-dom
/**
 * LQW-173:Create World 弹框的超时提示(全景 / 3D 两阶段)。
 *
 * 挂真实 CreateWorldDialog(本体与 useJobPoll 都不 mock),只桩 fetch 数据源;
 * fake timers 推进本地计时。桩件与 create-world-close-inflight.test.tsx 同构。
 */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WorldSuiteModels } from '@/shared/blocks/world-suite/data';
import type { WorldEntity } from '@/shared/blocks/world-suite/world-entities';

vi.mock('@/core/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock('@/shared/blocks/world-suite/pano-viewer', () => ({
  PanoViewer: ({ src }: { src: string }) => (
    <div data-testid="pano-viewer-stub" data-src={src} />
  ),
}));
vi.mock('@/shared/blocks/image-suite/asset-url', () => ({
  assetUrl: (key: string) => (key ? `https://media.test/${key}` : null),
}));
const toastSpy = vi.hoisted(() =>
  Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() })
);
vi.mock('sonner', () => ({ toast: toastSpy }));

const { CreateWorldDialog } = await import(
  '@/shared/blocks/world-suite/create-world-dialog'
);

const MODELS: WorldSuiteModels = {
  pano: { slug: 'hunyuan-world-pano', credits: 884 },
  scene: { slug: 'hunyuan-world-3d', credits: 8840 },
  shot: { slug: 'seedream-5-pro-edit', credits: 30 },
  shotCast: null,
};

const SEED = {
  description: 'An origami crane on a quiet table',
  imageUrl: 'https://media.test/library/crane.png',
};

interface Call {
  method: string;
  url: string;
  body: unknown;
}

let container: HTMLDivElement;
let root: Root;
let calls: Call[];
/** jobId → 内核态;测试里改它推动轮询。 */
let jobStates: Record<string, string>;
let jobSeq: number;
let entitySeq: number;

function entityJson(
  id: string,
  overrides: Partial<NonNullable<WorldEntity['world']>> = {},
  name = 'World'
): WorldEntity {
  return {
    id,
    kind: 'world',
    name,
    description: null,
    thumbUrl: overrides.panoR2Key
      ? `https://media.test/${overrides.panoR2Key}`
      : null,
    refs: [],
    backgroundStory: null,
    voiceId: null,
    voiceName: null,
    characterSource: null,
    world: {
      status: 'draft',
      panoR2Key: null,
      sceneR2Key: null,
      sceneContentType: null,
      panoJobId: null,
      sceneJobId: null,
      ...overrides,
    },
    createdAt: 1,
  } as WorldEntity;
}

const json = (data: unknown) =>
  new Response(JSON.stringify({ success: true, data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
  });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  calls = [];
  jobStates = {};
  jobSeq = 0;
  entitySeq = 0;
  toastSpy.mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      const body =
        typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ method, url, body });
      if (url.includes('/api/forms/creations/')) {
        jobSeq += 1;
        const jobId = url.includes('create-3d-world')
          ? `scene-${jobSeq}`
          : `pano-${jobSeq}`;
        jobStates[jobId] = 'RUNNING';
        return json({ jobId, state: 'ACCEPTED' });
      }
      const jobMatch = url.match(/\/api\/jobs\/([^?]+)/);
      if (jobMatch) {
        const jobId = decodeURIComponent(jobMatch[1]);
        const state = jobStates[jobId] ?? 'RUNNING';
        return json({
          state,
          assetRefs: state === 'SUCCEEDED' ? [`gen/${jobId}/a1/o0.png`] : [],
          errorCode: null,
        });
      }
      if (url === '/api/creative-entities' && method === 'POST') {
        entitySeq += 1;
        const b = body as {
          name: string;
          world: { panoR2Key: string; panoJobId: string };
        };
        return json(
          entityJson(
            `new-${entitySeq}`,
            { panoR2Key: b.world.panoR2Key, panoJobId: b.world.panoJobId },
            b.name
          )
        );
      }
      const patchMatch = url.match(/\/api\/creative-entities\/([^?]+)/);
      if (patchMatch && method === 'PATCH') {
        return json(entityJson(decodeURIComponent(patchMatch[1])));
      }
      return new Response(JSON.stringify({}), { status: 200 });
    })
  );
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** 宿主同款:弹框常挂,只切 open;关窗时清 resume / seed(world-suite-home 同构)。 */
const host: { setOpen: (open: boolean) => void } = { setOpen: () => undefined };
function Harness({
  resume,
  initial,
}: {
  resume?: WorldEntity | null;
  initial?: typeof SEED | null;
}) {
  const [open, setOpen] = useState(true);
  host.setOpen = setOpen;
  return (
    <CreateWorldDialog
      open={open}
      onOpenChange={setOpen}
      models={MODELS}
      resume={open ? (resume ?? null) : null}
      initial={open ? (initial ?? null) : null}
    />
  );
}

const q = <T extends Element = HTMLElement>(testId: string) =>
  document.body.querySelector<T>(`[data-testid="${testId}"]`);

async function click(testId: string) {
  await act(async () => {
    q<HTMLButtonElement>(testId)!.click();
  });
}

/** 推进轮询(3s 一拍)并冲掉挂着的 promise。 */
async function tick(ms = 3_000) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

const entityPosts = () =>
  calls.filter(
    (c) => c.method === 'POST' && c.url === '/api/creative-entities'
  );
const sceneSubmits = () =>
  calls.filter((c) => c.url.includes('create-3d-world'));
const panoSubmits = () => calls.filter((c) => c.url.includes('create-pano'));

const { SLOW_DIALOG_HINT } = await import(
  '@/shared/blocks/world-suite/create-world-dialog'
);
const slowHints = () =>
  document.body.querySelectorAll('[data-testid="world-slow-hint"]');

describe('CreateWorldDialog · 超时提示(LQW-173)', () => {
  it('全景阶段:ETA 读 ~9 min;540×1.2 s 无提示,过 540×1.75 s 出提示;成功后提示消失', async () => {
    await act(async () => root.render(<Harness initial={SEED} />));
    await click('world-preview-pano');
    expect(panoSubmits()).toHaveLength(1);
    const dialog = () => q('world-create-dialog')!;
    expect(dialog().textContent).toContain(
      'Generating your 360° panorama… (~9 min)'
    );

    await tick(540 * 1.2 * 1000);
    expect(slowHints()).toHaveLength(0);
    expect(dialog().textContent).not.toContain('Taking longer');

    await tick((540 * 1.75 - 540 * 1.2) * 1000 + 1000);
    expect(slowHints()).toHaveLength(1);
    expect(slowHints()[0].textContent).toBe(SLOW_DIALOG_HINT);
    expect(SLOW_DIALOG_HINT).toBe(
      "Taking longer than usual — still generating. Safe to close, it'll finish and land in your library."
    );
    // 原有 loading 行不变。
    expect(dialog().textContent).toContain(
      'Generating your 360° panorama… (~9 min)'
    );

    jobStates['pano-1'] = 'SUCCEEDED';
    await tick();
    await tick();
    expect(slowHints()).toHaveLength(0);
    expect(sceneSubmits()).toHaveLength(0);
  });

  it('3D 阶段:300×1.2 s 无提示,过 300×1.75 s 出提示;原有 Safe to close 行不变', async () => {
    await act(async () => root.render(<Harness initial={SEED} />));
    await click('world-create-3d');
    jobStates['pano-1'] = 'SUCCEEDED';
    await tick();
    await tick();
    await tick();
    expect(sceneSubmits()).toHaveLength(1);
    const dialog = () => q('world-create-dialog')!;
    expect(dialog().textContent).toContain('Building your 3D world… (~5 min)');
    expect(q('world-build-hint')?.textContent).toBe(
      'Safe to close — it keeps building in your library.'
    );

    // 3D 单 jobId 在第三拍左右挂上;从现在起推 300×1.2 s 仍不到 1.75 倍。
    await tick(300 * 1.2 * 1000);
    expect(slowHints()).toHaveLength(0);

    await tick((300 * 1.75 - 300 * 1.2) * 1000 + 1000);
    expect(slowHints()).toHaveLength(1);
    expect(slowHints()[0].textContent).toBe(SLOW_DIALOG_HINT);
    expect(q('world-build-hint')?.textContent).toBe(
      'Safe to close — it keeps building in your library.'
    );

    jobStates['scene-2'] = 'SUCCEEDED';
    await tick();
    await tick();
    expect(slowHints()).toHaveLength(0);
    expect(q('world-open-cam')).not.toBeNull();
  });
});
