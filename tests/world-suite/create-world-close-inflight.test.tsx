// @vitest-environment happy-dom
/**
 * LQW-137:Create World 弹框「全景还在生成时关窗就丢活」。
 *
 * 关窗后在跑的全景仍要落进 World Draft;关窗即放弃自动建 3D(绝不提交
 * create-3d-world);弹框一直开着的老路径(一步直出)不变;全景阶段不再说
 * "Safe to close";在跑时 resume 别的草稿不串、再发起一单不让旧单失联。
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

describe('CreateWorldDialog · 关窗后在跑全景(LQW-137)', () => {
  it('Preview 后关窗、job 成功 → POST /api/creative-entities 恰好一次,提示含 World Draft', async () => {
    await act(async () => root.render(<Harness initial={SEED} />));
    await click('world-preview-pano');
    expect(panoSubmits()).toHaveLength(1);
    expect(document.body.textContent).toContain(
      'Generating your 360° panorama'
    );

    await click('world-create-close');
    expect(q('world-create-dialog')).toBeNull();
    expect(toastSpy).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(toastSpy.mock.calls[0])).toContain('World Draft');

    await tick();
    expect(entityPosts()).toHaveLength(0);
    jobStates['pano-1'] = 'SUCCEEDED';
    await tick();
    await tick();

    const posts = entityPosts();
    expect(posts).toHaveLength(1);
    const body = posts[0].body as {
      world: { status: string; panoJobId: string; panoR2Key: string };
    };
    expect(body.world.status).toBe('draft');
    expect(body.world.panoJobId).toBe('pano-1');
    expect(body.world.panoR2Key).toBe('gen/pano-1/a1/o0.png');
    expect(sceneSubmits()).toHaveLength(0);
  });

  it('Create 3D World 后关窗、job 成功 → 建了草稿,没有任何 create-3d-world 请求', async () => {
    await act(async () => root.render(<Harness initial={SEED} />));
    await click('world-create-3d');
    expect(panoSubmits()).toHaveLength(1);

    await click('world-create-close');
    jobStates['pano-1'] = 'SUCCEEDED';
    await tick();
    await tick();
    await tick();

    expect(entityPosts()).toHaveLength(1);
    expect(
      (entityPosts()[0].body as { world: { status: string } }).world.status
    ).toBe('draft');
    expect(sceneSubmits()).toHaveLength(0);
    // 落库后没有任何把它改成 building 的 PATCH。
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0);
  });

  it('弹框一直开着的 Create 3D World → 全景成功后 create-3d-world 恰好一次(老行为)', async () => {
    await act(async () => root.render(<Harness initial={SEED} />));
    await click('world-create-3d');
    jobStates['pano-1'] = 'SUCCEEDED';
    await tick();
    await tick();
    await tick();

    expect(entityPosts()).toHaveLength(1);
    expect(sceneSubmits()).toHaveLength(1);
    const patches = calls.filter((c) => c.method === 'PATCH');
    expect(patches).toHaveLength(1);
    expect(patches[0].url).toBe('/api/creative-entities/new-1');
    expect(
      (patches[0].body as { world: { status: string } }).world.status
    ).toBe('building');
  });

  it('全景阶段文案不含 "Safe to close",3D 已提交(sceneBusy)阶段含', async () => {
    await act(async () => root.render(<Harness initial={SEED} />));
    await click('world-create-3d');
    const dialog = () => q('world-create-dialog')!;
    expect(dialog().textContent).not.toContain('Safe to close');
    expect(q('world-build-hint')?.textContent).toContain('World Draft');
    expect(q('world-build-hint')?.textContent).toContain('won’t start');

    jobStates['pano-1'] = 'SUCCEEDED';
    await tick();
    await tick();
    await tick();
    expect(sceneSubmits()).toHaveLength(1);
    expect(dialog().textContent).toContain(
      'Safe to close — it keeps building in your library.'
    );
  });

  it('在跑时 resume 另一个实体 → 那个实体不被 PATCH,全景落成它自己的新实体', async () => {
    await act(async () => root.render(<Harness initial={SEED} />));
    await click('world-preview-pano');
    await click('world-create-close');

    const other = entityJson(
      'world-a',
      { panoR2Key: 'gen/old/a1/o0.png', panoJobId: 'old' },
      'World A'
    );
    await act(async () => root.render(<Harness resume={other} />));
    await act(async () => host.setOpen(true));
    // 弹框里显示的是被点开的草稿本身,不是在跑那单的「Generating」。
    expect(q('pano-viewer-stub')?.getAttribute('data-src')).toBe(
      'https://media.test/gen/old/a1/o0.png'
    );

    jobStates['pano-1'] = 'SUCCEEDED';
    await tick();
    await tick();

    expect(
      calls.filter((c) => c.url.includes('/api/creative-entities/world-a'))
    ).toHaveLength(0);
    expect(entityPosts()).toHaveLength(1);
    expect(
      (entityPosts()[0].body as { world: { panoJobId: string } }).world
        .panoJobId
    ).toBe('pano-1');
    // 被点开的草稿画面没被串写。
    expect(q('pano-viewer-stub')?.getAttribute('data-src')).toBe(
      'https://media.test/gen/old/a1/o0.png'
    );
    expect(sceneSubmits()).toHaveLength(0);
  });

  it('在跑时重开 / 再发起一单 → 重开落回进行中状态,第二单被拦下,只落一个实体', async () => {
    await act(async () => root.render(<Harness initial={SEED} />));
    await click('world-preview-pano');
    await click('world-create-close');

    // 左栏入口重开(无 resume / seed):落回在跑那单的进行中状态,没有可提交的表单。
    await act(async () => root.render(<Harness />));
    await act(async () => host.setOpen(true));
    expect(document.body.textContent).toContain(
      'Generating your 360° panorama'
    );
    expect(q('world-preview-pano')).toBeNull();
    expect(q('world-create-3d')).toBeNull();
    await click('world-create-close');

    // Recreate 种子重开:表单在,但两颗钮都被拦(只允许一单在跑)。
    await act(async () => root.render(<Harness initial={SEED} />));
    await act(async () => host.setOpen(true));
    expect(q<HTMLButtonElement>('world-preview-pano')?.disabled).toBe(true);
    expect(q<HTMLButtonElement>('world-create-3d')?.disabled).toBe(true);
    await click('world-create-close');

    jobStates['pano-1'] = 'SUCCEEDED';
    await tick();
    await tick();

    expect(panoSubmits()).toHaveLength(1);
    expect(entityPosts()).toHaveLength(1);
    expect(sceneSubmits()).toHaveLength(0);
  });

  it('重开落回进行中后一直开着 → 出图落草稿并显示全景,但不恢复自动建 3D', async () => {
    await act(async () => root.render(<Harness initial={SEED} />));
    await click('world-create-3d');
    await click('world-create-close');
    await act(async () => root.render(<Harness />));
    await act(async () => host.setOpen(true));
    expect(document.body.textContent).not.toContain('Safe to close');

    jobStates['pano-1'] = 'SUCCEEDED';
    await tick();
    await tick();
    await tick();

    expect(entityPosts()).toHaveLength(1);
    expect(sceneSubmits()).toHaveLength(0);
    expect(q('pano-viewer-stub')?.getAttribute('data-src')).toBe(
      'https://media.test/gen/pano-1/a1/o0.png'
    );
    expect(q<HTMLButtonElement>('world-create-3d-go')?.disabled).toBe(false);
  });
});
