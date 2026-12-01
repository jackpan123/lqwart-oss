import { beforeEach, describe, expect, it, vi } from 'vitest';

const { listTemplates, getToolIntro } = vi.hoisted(() => ({
  listTemplates: vi.fn(),
  getToolIntro: vi.fn(),
}));
vi.mock('@/shared/models/template', () => ({ listTemplates, getToolIntro }));

const { loadDomainTemplates, EMPTY_DOMAIN_TEMPLATES } = await import(
  '@/shared/blocks/image-suite/load-domain-templates'
);

beforeEach(() => {
  listTemplates.mockReset();
  getToolIntro.mockReset();
});

describe('loadDomainTemplates', () => {
  it('character:全量 pageSize 100 + create-character intro(去掉 tool)', async () => {
    listTemplates.mockResolvedValue({ items: [{ id: 'char-blake' }], nextCursor: null, hasMore: false });
    getToolIntro.mockResolvedValue({ tool: 'create-character', title: 'Create Character', description: 'Design original characters from any idea or image', previewVideoUrl: 'https://media.test/intro/create-character/video.mp4' });
    const data = await loadDomainTemplates('character');
    expect(listTemplates).toHaveBeenCalledWith({ resourceType: 'character', pageSize: 100 });
    expect(getToolIntro).toHaveBeenCalledWith('create-character');
    expect(data.templates.map((t) => t.id)).toEqual(['char-blake']);
    expect(data.intro).toEqual({ title: 'Create Character', description: 'Design original characters from any idea or image', previewVideoUrl: 'https://media.test/intro/create-character/video.mp4' });
  });

  it('world:intro 取 create-pano;DB 抛错 → 空列表 + null', async () => {
    listTemplates.mockResolvedValue({ items: [], nextCursor: null, hasMore: false });
    getToolIntro.mockResolvedValue(null);
    const data = await loadDomainTemplates('world');
    expect(getToolIntro).toHaveBeenCalledWith('create-pano');
    expect(data).toEqual({ templates: [], intro: null });

    listTemplates.mockRejectedValue(new Error('db down'));
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await loadDomainTemplates('character')).toEqual(EMPTY_DOMAIN_TEMPLATES);
    expect(errorSpy).toHaveBeenCalled();
  });
});
