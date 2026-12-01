// @vitest-environment jsdom
/**
 * 资产 → 工具面流转编排(asset-flows)的分支语义:
 * 可用性判定(kind 门/非图片全禁/Recreate 的数据前提)与 stash+href 产物。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ASSET_FLOWS,
  assetFlowAvailable,
  createImageHref,
  runAssetFlow,
} from '@/shared/blocks/image-suite/asset-flows';
import { takeHandoff } from '@/shared/blocks/image-suite/handoff';
import type { AssetLibraryItem } from '@/shared/contracts/asset-library';

const IMAGE_ITEM: AssetLibraryItem = {
  id: 'asset-1',
  createdAt: Date.now(),
  groupKey: '2026-08',
  kind: 'image',
  contentType: 'image/png',
  url: 'https://media.test/gen/asset-1/o0.png',
  thumbUrl: null,
  width: 1024,
  height: 1024,
  durationMs: null,
  resolutionLabel: '1K',
  prompt: 'a crane',
  title: null,
  modelSlug: 'gemini-3.1-flash-lite-image',
  toolSlug: 'create-image',
  favorite: false,
  labelIds: [],
  folderId: null,
  jobId: 'job-1',
  source: 'kernel',
};

const flowByLabel = (label: string) => {
  const entry = ASSET_FLOWS.find((flow) => flow.label === label);
  if (!entry) throw new Error(`no flow labelled ${label}`);
  return entry;
};

afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('assetFlowAvailable', () => {
  it('disables the whole table for non-image assets', () => {
    const audio = { ...IMAGE_ITEM, kind: 'audio' as const };
    for (const entry of ASSET_FLOWS) {
      expect(assetFlowAvailable(audio, entry)).toBe(false);
    }
  });

  it('routes Image to video into the animate-video tool with the image as start frame', async () => {
    const entry = flowByLabel('Image to video');
    // 2026-08-15 接通:视频面落地后它不再是禁用占位。
    expect(assetFlowAvailable(IMAGE_ITEM, entry)).toBe(true);

    const href = await runAssetFlow(IMAGE_ITEM, entry);
    expect(href).toBe('/suite/animate-video/kling-3-omni');
    // 图必须**带过去**(这条流转的全部意义就在这里),不是裸跳转。
    expect(JSON.parse(sessionStorage.getItem('suite:handoff') ?? '{}')).toMatchObject(
      { tool: 'animate-video', source: IMAGE_ITEM.url }
    );
  });

  it('gates Recreate on having a job or at least a prompt', () => {
    const recreate = flowByLabel('Recreate image');
    expect(assetFlowAvailable(IMAGE_ITEM, recreate)).toBe(true);
    expect(
      assetFlowAvailable({ ...IMAGE_ITEM, jobId: null, prompt: null }, recreate)
    ).toBe(false);
    expect(
      assetFlowAvailable(
        { ...IMAGE_ITEM, jobId: null, prompt: 'still here' },
        recreate
      )
    ).toBe(true);
  });
});

describe('runAssetFlow', () => {
  it('retired source flows are absent and cannot stash an old action', async () => {
    expect(ASSET_FLOWS.some((entry) => entry.toolSlug === 'image-upscale')).toBe(false);
    const href = await runAssetFlow(IMAGE_ITEM, { label: 'Upscale image', kind: 'source', toolSlug: 'image-upscale' });
    expect(href).toBeNull();
    expect(takeHandoff('image-upscale')).toBeNull();
  });

  it('reference flow stashes the image as a create-image ref', async () => {
    const href = await runAssetFlow(IMAGE_ITEM, flowByLabel('Reference image'));
    expect(href).toBe('/suite/create-image/byte-plus-seedream-5-pro');
    expect(takeHandoff('create-image')).toEqual({
      tool: 'create-image',
      refs: [IMAGE_ITEM.url],
    });
  });

  it('recreate flow stashes the fetched generation input and routes to that model', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          data: {
            prompt: 'full prompt',
            canonicalModelId: 'gpt-image-2',
            aspectRatio: '3:4',
            resolutionTier: '1k',
            quality: 'low',
            outputFormat: 'png',
            imageCount: 2,
            refs: ['https://media.test/r.png'],
          },
        }),
        { headers: { 'content-type': 'application/json' } }
      )
    );

    const href = await runAssetFlow(IMAGE_ITEM, flowByLabel('Recreate image'));
    expect(href).toBe('/suite/create-image/gpt-image-2');
    expect(takeHandoff('create-image')).toEqual({
      tool: 'create-image',
      // 同页面板就地收包裹时靠它切模型(LQW-210 二次);跨页落地与路由段同值。
      canonicalModelId: 'gpt-image-2',
      prompt: 'full prompt',
      refs: ['https://media.test/r.png'],
      aspectRatio: '3:4',
      resolutionTier: '1k',
      quality: 'low',
      outputFormat: 'png',
      imageCount: 2,
    });
  });

  it.each([
    ['recraft-v4-pro-vector', '/suite/create-image/recraft-v4', { mode: 'quality', format: 'vector' }],
    ['recraft-v4-vector', '/suite/create-image/recraft-v4', { mode: 'fast', format: 'vector' }],
    ['recraft-v4-pro', '/suite/create-image/recraft-v4', { mode: 'quality', format: 'raster' }],
    ['recraft-v4', '/suite/create-image/recraft-v4', { mode: 'fast', format: 'raster' }],
    ['wan-2.7-image-pro', '/suite/create-image/wan2-7-image', { mode: 'pro' }],
    ['wan-2.7-image', '/suite/create-image/wan2-7-image', { mode: 'standard' }],
  ] as const)(
    'recreate 影子条 %s 的图:回父条路由段,handoff 带回 Mode / Format(LQW-56)',
    async (canonicalModelId, expectedHref, variant) => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(
          JSON.stringify({
            success: true,
            data: {
              prompt: 'full prompt',
              canonicalModelId,
              aspectRatio: '4:3',
              resolutionTier: null,
              quality: null,
              outputFormat: null,
              imageCount: 1,
              refs: null,
            },
          }),
          { headers: { 'content-type': 'application/json' } }
        )
      );

      const href = await runAssetFlow(
        { ...IMAGE_ITEM, modelSlug: canonicalModelId },
        flowByLabel('Recreate image')
      );
      expect(href).toBe(expectedHref);
      const handoff = takeHandoff('create-image')!;
      expect(handoff).toMatchObject({ tool: 'create-image', ...variant });
      if (!('format' in variant)) expect(handoff.format).toBeUndefined();
    }
  );

  it('createImageHref:影子 id 回父条的段,不落默认模型(LQW-56)', () => {
    expect(createImageHref('recraft-v4-pro-vector')).toBe(
      '/suite/create-image/recraft-v4'
    );
    expect(createImageHref('wan-2.7-image-pro')).toBe(
      '/suite/create-image/wan2-7-image'
    );
    expect(createImageHref('gpt-image-2')).toBe('/suite/create-image/gpt-image-2');
  });

  it('recreate falls back to the item prompt when the endpoint fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));
    const href = await runAssetFlow(IMAGE_ITEM, flowByLabel('Recreate image'));
    // modelSlug 在 IMAGE_MODELS 里 → 用它的路由段;prompt 用列表项的。
    expect(href).toBe('/suite/create-image/nano-banana-2-lite');
    expect(takeHandoff('create-image')).toMatchObject({
      tool: 'create-image',
      prompt: 'a crane',
    });
  });
});
