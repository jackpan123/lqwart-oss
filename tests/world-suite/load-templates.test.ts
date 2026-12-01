import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { TemplatePreset } from '@/shared/blocks/image-suite/template-presets';

// vi.mock 会被提升到文件顶部,工厂里引用的桩必须 vi.hoisted 才不会撞 TDZ。
const { listTemplates, getToolIntro, getTemplate } = vi.hoisted(() => ({
  listTemplates: vi.fn(),
  getToolIntro: vi.fn(),
  getTemplate: vi.fn(),
}));
vi.mock('@/shared/models/template', () => ({ listTemplates, getToolIntro, getTemplate }));
// assetUrl 的 BASE 在模块加载时读 env,必须先 stub 再动态 import。
vi.stubEnv('NEXT_PUBLIC_MEDIA_BASE_URL', 'https://media.test');

const { loadWorldTemplates, loadTemplateWorld, EMPTY_WORLD_TEMPLATES } = await import(
  '@/shared/blocks/world-suite/load-templates'
);

const PRESET: TemplatePreset = {
  id: 'w-1',
  name: 'Mountain Lake',
  poster: 'https://media.test/templates/v1/world/w-1/cover.webp',
  posterWidth: 1200,
  posterHeight: 800,
  prompt: 'caption',
  resourceType: 'world',
  tool: 'create-pano',
  panoUrl: 'https://media.test/templates/v1/world/w-1/pano.png',
};

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'w-1',
    resourceType: 'world',
    status: 'live',
    name: 'Mountain Lake',
    content: { cover: { r2Key: 'templates/v1/world/w-1/cover.webp' }, pano: { r2Key: 'templates/v1/world/w-1/pano.png' } },
    ...overrides,
  };
}

beforeEach(() => {
  listTemplates.mockReset();
  getToolIntro.mockReset();
  getTemplate.mockReset();
});

describe('loadWorldTemplates', () => {
  it('一次取 world 全量(pageSize 100)+ create-pano intro,intro 去掉 tool 字段', async () => {
    listTemplates.mockResolvedValue({ items: [PRESET], nextCursor: null, hasMore: false });
    getToolIntro.mockResolvedValue({
      tool: 'create-pano',
      title: 'Create World',
      description: 'Build immersive worlds from any idea or image',
      previewVideoUrl: 'https://media.test/templates/v1/intro/create-pano/video.mp4',
    });
    const data = await loadWorldTemplates();
    expect(listTemplates).toHaveBeenCalledWith({ resourceType: 'world', pageSize: 100 });
    expect(getToolIntro).toHaveBeenCalledWith('create-pano');
    expect(data.templates).toEqual([PRESET]);
    expect(data.intro).toEqual({
      title: 'Create World',
      description: 'Build immersive worlds from any idea or image',
      previewVideoUrl: 'https://media.test/templates/v1/intro/create-pano/video.mp4',
    });
  });

  it('intro 缺失 → null;DB 抛错 → 空列表 + null(域页不能被模板拖垮)', async () => {
    listTemplates.mockResolvedValue({ items: [PRESET], nextCursor: null, hasMore: false });
    getToolIntro.mockResolvedValue(null);
    expect((await loadWorldTemplates()).intro).toBeNull();

    listTemplates.mockRejectedValue(new Error('db down'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await loadWorldTemplates()).toEqual(EMPTY_WORLD_TEMPLATES);
    expect(errorSpy).toHaveBeenCalled();
  });
});

describe('loadTemplateWorld', () => {
  it('live 的 world 行 → { name, panoUrl, splatUrl, splatPreviewUrl };没镜像到 .spz 时两者为 null', async () => {
    getTemplate.mockResolvedValue(row());
    expect(await loadTemplateWorld('w-1')).toEqual({
      name: 'Mountain Lake',
      panoUrl: 'https://media.test/templates/v1/world/w-1/pano.png',
      splatUrl: null,
      splatPreviewUrl: null,
    });
    expect(getTemplate).toHaveBeenCalledWith('w-1');

    // 有 .spz 就一并解出来 —— 漫游底座据此在泼溅与全景球之间挑。
    getTemplate.mockResolvedValue(
      row({
        content: {
          cover: { r2Key: 'templates/v1/world/w-1/cover.webp' },
          pano: { r2Key: 'templates/v1/world/w-1/pano.png' },
          splat: { r2Key: 'templates/v1/world/w-1/splatFull.spz' },
          splatPreview: { r2Key: 'templates/v1/world/w-1/splatPreview.spz' },
        },
      })
    );
    expect(await loadTemplateWorld('w-1')).toEqual({
      name: 'Mountain Lake',
      panoUrl: 'https://media.test/templates/v1/world/w-1/pano.png',
      splatUrl: 'https://media.test/templates/v1/world/w-1/splatFull.spz',
      splatPreviewUrl: 'https://media.test/templates/v1/world/w-1/splatPreview.spz',
    });
  });

  it('不存在 / 非 world / hidden / 无全景 → null', async () => {
    getTemplate.mockResolvedValue(undefined);
    expect(await loadTemplateWorld('nope')).toBeNull();
    getTemplate.mockResolvedValue(row({ resourceType: 'video' }));
    expect(await loadTemplateWorld('w-1')).toBeNull();
    getTemplate.mockResolvedValue(row({ status: 'hidden' }));
    expect(await loadTemplateWorld('w-1')).toBeNull();
    getTemplate.mockResolvedValue(row({ content: { cover: { r2Key: 'x/cover.webp' } } }));
    expect(await loadTemplateWorld('w-1')).toBeNull();
  });
});
