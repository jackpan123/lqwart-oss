// @vitest-environment happy-dom
import { act, forwardRef, useImperativeHandle, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WorldSuiteModels } from '@/shared/blocks/world-suite/data';

let search = '';
const { replaceMock } = vi.hoisted(() => ({ replaceMock: vi.fn() }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search),
}));
vi.mock('@/core/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: replaceMock }),
}));
// 拍摄栏头图标走 next/image(R2 贴图);测试环境摊平成 span。
vi.mock('next/image', () => ({
  default: ({ alt }: { alt: string }) => <span data-testid="img">{alt}</span>,
}));
// 真实 PanoViewer 经 useImperativeHandle 暴露 { capture, setFov, resetView }
// (不是 DOM 节点本身)——世界装载 effect 里的 viewerRef.current?.setFov(...)
// 依赖这个契约,桩件必须照做,否则一旦 PanoViewer 真的挂载就会抛
// "setFov is not a function"。
vi.mock('@/shared/blocks/world-suite/pano-viewer', () => ({
  PanoViewer: forwardRef<
    { capture: () => Promise<null>; setFov: () => void; resetView: () => void },
    { src: string }
  >(function PanoViewer({ src }, ref) {
    const divRef = useRef<HTMLDivElement | null>(null);
    useImperativeHandle(ref, () => ({
      capture: async () => null,
      setFov: () => undefined,
      resetView: () => undefined,
    }));
    return <div ref={divRef} data-testid="pano" data-src={src} />;
  }),
  framingRect: () => ({ x: 0, y: 0, w: 0, h: 0 }),
}));
// 泼溅视口同样经 useImperativeHandle 暴露那三件套(与 PanoViewer 同一契约,
// world-cam 拿到哪个 ref 都按 WorldViewerHandle 用)。
vi.mock('@/shared/blocks/world-suite/splat-viewer', () => ({
  SplatViewer: forwardRef<
    { capture: () => Promise<null>; setFov: () => void; resetView: () => void },
    { src: string; previewSrc?: string | null }
  >(function SplatViewer({ src, previewSrc }, ref) {
    useImperativeHandle(ref, () => ({
      capture: async () => null,
      setFov: () => undefined,
      resetView: () => undefined,
    }));
    return <div data-testid="splat" data-src={src} data-preview={previewSrc ?? ''} />;
  }),
}));
vi.mock('@/shared/blocks/world-suite/choose-world-dialog', () => ({
  ChooseWorldDialog: ({ open }: { open: boolean }) =>
    open ? <div data-testid="choose-open" /> : null,
}));
const signModal = vi.fn();
let currentUser: { id: string } | null = null;
vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({ user: currentUser, setIsShowSignModal: signModal }),
}));

const { WorldCamPage } = await import('@/shared/blocks/world-suite/world-cam');

const MODELS: WorldSuiteModels = {
  pano: { slug: 'hunyuan-world-pano', credits: 50 },
  scene: { slug: 'hunyuan-world-3d', credits: 500 },
  shot: { slug: 'seedream-5-pro-edit', credits: 30 },
  shotCast: { slug: 'world-shot-seedream-cast', credits: 60 },
};

let container: HTMLDivElement;
let root: Root;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  currentUser = null;
  signModal.mockReset();
  replaceMock.mockReset();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  fetchMock = vi.fn(
    async () =>
      new Response(JSON.stringify({ data: { entities: [] } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
  );
  vi.stubGlobal('fetch', fetchMock);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const fetchedUrls = () =>
  fetchMock.mock.calls.map(([input]) =>
    typeof input === 'string' ? input : String(input)
  );

describe('WorldCamPage · templateWorld(官方世界模板全景漫游)', () => {
  it('templateWorld 只有全景:喂 PanoViewer、胶囊显模板名、不拉用户世界、不开 Choose a World', async () => {
    search = 'template=rDdIAzj2xi1CGqYZMwe0';
    await act(async () =>
      root.render(
        <WorldCamPage
          mode="cam"
          models={MODELS}
          templateWorld={{
            name: 'Mountain Lake at Sunset',
            panoUrl: 'https://media.test/templates/v1/world/w-1/pano.png',
            splatUrl: null,
            splatPreviewUrl: null,
          }}
        />
      )
    );
    const pano = container.querySelector('[data-testid="pano"]');
    expect(pano?.getAttribute('data-src')).toBe(
      'https://media.test/templates/v1/world/w-1/pano.png'
    );
    expect(
      container.querySelector('[data-testid="world-cam-back"]')?.textContent
    ).toContain('Mountain Lake at Sunset');
    expect(container.querySelector('[data-testid="choose-open"]')).toBeNull();
    expect(fetchedUrls().some((url) => url.includes('kind=world'))).toBe(false);
  });

  it('templateWorld 带 .spz:走泼溅视口,不再挂全景球', async () => {
    search = 'template=k58xzFS3vU6KfE09Yupq';
    await act(async () =>
      root.render(
        <WorldCamPage
          mode="cam"
          models={MODELS}
          templateWorld={{
            name: 'Traditional Japanese Interior with Garden View',
            panoUrl: 'https://media.test/templates/v1/world/w-2/pano.png',
            splatUrl: 'https://media.test/templates/v1/world/w-2/splatFull.spz',
            splatPreviewUrl: 'https://media.test/templates/v1/world/w-2/splatPreview.spz',
          }}
        />
      )
    );
    // 两个底座互斥:泼溅在场时全景球必须完全不挂载,否则等于同时跑两个
    // WebGL 上下文 + 白拉一张 3.7MB 的全景图。
    const splat = container.querySelector('[data-testid="splat"]');
    expect(splat?.getAttribute('data-src')).toBe(
      'https://media.test/templates/v1/world/w-2/splatFull.spz'
    );
    expect(splat?.getAttribute('data-preview')).toBe(
      'https://media.test/templates/v1/world/w-2/splatPreview.spz'
    );
    expect(container.querySelector('[data-testid="pano"]')).toBeNull();
  });

  it('没有 templateWorld 也没有 ?world=:回域页走 Choose a World(replace 到 ?tool=)', async () => {
    // 已 redirect,这里钉住客户端兜底也走同一条流。
    search = '';
    await act(async () =>
      root.render(<WorldCamPage mode="cam" models={MODELS} />)
    );
    expect(container.querySelector('[data-testid="pano"]')).toBeNull();
    expect(replaceMock).toHaveBeenCalledWith('/suite/world?tool=create-3d-world');
  });

  it('匿名进模板世界点 Take Shot:拉登录弹窗,不上传', async () => {
    search = 'template=rDdIAzj2xi1CGqYZMwe0';
    currentUser = null;
    await act(async () =>
      root.render(
        <WorldCamPage
          mode="cam"
          models={MODELS}
          templateWorld={{
            name: 'Mountain Lake at Sunset',
            panoUrl: 'https://media.test/templates/v1/world/w-1/pano.png',
            splatUrl: null,
            splatPreviewUrl: null,
          }}
        />
      )
    );
    await act(async () => {
      (
        container.querySelector(
          '[data-testid="world-cam-open-bar"]'
        ) as HTMLButtonElement
      ).click();
    });
    await act(async () => {
      (
        container.querySelector(
          '[data-testid="world-take-shot"]'
        ) as HTMLButtonElement
      ).click();
    });
    expect(signModal).toHaveBeenCalledWith(true);
    expect(
      fetchedUrls().some((url) => url.includes('/api/storage/upload-image'))
    ).toBe(false);
  });
  it('without AI supply, local capture remains enabled and enhancement controls disappear', async () => {
    search = 'template=free';
    await act(async () => root.render(<WorldCamPage mode="cam" models={{pano:null,scene:null,shot:null,shotCast:null}} templateWorld={{name:'Existing world',panoUrl:'https://media.test/pano.png',splatUrl:null,splatPreviewUrl:null}} />));
    await act(async () => (container.querySelector('[data-testid="world-cam-open-bar"]') as HTMLButtonElement).click());
    expect(container.querySelector('[data-testid="world-auto-enhance"]')).toBeNull();
    expect(container.querySelector('[data-testid="world-shot-prompt"]')).toBeNull();
    const take = container.querySelector('[data-testid="world-take-shot"]') as HTMLButtonElement;
    expect(take.disabled).toBe(false);
    expect(take.textContent?.trim()).toBe('Take Shot');
    expect(fetchedUrls().some((url) => url.includes('/jobs'))).toBe(false);
  });

});
