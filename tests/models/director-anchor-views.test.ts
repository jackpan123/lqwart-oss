/**
 * add_anchor_views 的模型层(director-anchor-views.ts):视图以主图为参考生成,
 * 追加到**同一个**实体的 refs 第二位,不新建实体、不换封面。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const entities = vi.hoisted(() => ({
  rows: [] as {
    id: string;
    kind: string;
    name: string;
    description: string | null;
    thumbUrl: string | null;
    refs: string[];
    viewRefs?: Record<string, string>;
  }[],
}));

vi.mock('@/shared/models/creative-entity', () => ({
  listStoryEntities: vi.fn(async () =>
    entities.rows.map((row) => ({ ...row }))
  ),
  updateCreativeEntity: vi.fn(
    async (
      _userId: string,
      id: string,
      patch: { refs: string[]; viewRefs?: Record<string, string> }
    ) => {
      const row = entities.rows.find((entry) => entry.id === id);
      if (!row) return null;
      row.refs = patch.refs;
      if (patch.viewRefs !== undefined) row.viewRefs = patch.viewRefs;
      return row;
    }
  ),
}));
vi.mock('@/shared/models/model-catalog', () => ({
  fetchImageModelCatalog: vi.fn(async () => ({
    createModels: [{ slug: 'seedream-5-pro', name: 'Seedream 5.0 Pro' }],
  })),
}));
vi.mock('@/shared/contracts/director-model-policy', () => ({
  directorDefaultModel: (pool: { slug: string }[]) => pool[0],
}));
const versions = vi.hoisted(() => ({
  state: { currentRevisionId: null as string | null, versions: [] as any[] },
  save: vi.fn(async () => ({ id: 'ver_2' })),
}));
vi.mock('@/shared/models/creative-entity-versions', () => ({
  listCreativeEntityVersions: vi.fn(async () => versions.state),
  saveCreativeEntityVersion: versions.save,
}));
const submit = vi.hoisted(() => vi.fn());
vi.mock('@/shared/models/director-media-tools', () => ({
  submitDirectorGeneration: submit,
}));

const { addDirectorAnchorViews } = await import(
  '@/shared/models/director-anchor-views'
);

function waiter(result: Record<string, { terminal: boolean; url?: string }>) {
  return {
    wait: vi.fn(async (jobId: string) => {
      const hit = result[jobId];
      return hit?.terminal
        ? {
            terminal: true,
            status: 'SUCCEEDED',
            assets: hit.url ? [{ url: hit.url, contentType: 'image/png' }] : [],
          }
        : { terminal: false, status: 'RUNNING', assets: [] };
    }),
  } as never;
}

describe('addDirectorAnchorViews', () => {
  beforeEach(() => {
    submit.mockReset();
    versions.save.mockClear();
    versions.state = { currentRevisionId: null, versions: [] };
    entities.rows = [
      {
        id: 'ent_shop',
        kind: 'world',
        name: '便利店',
        description: '雨夜的便利店',
        thumbUrl: 'https://m/shop.png',
        refs: ['https://m/shop.png', 'https://m/user-ref.png'],
      },
      {
        id: 'ent_lin',
        kind: 'character',
        name: '林晚',
        description: null,
        thumbUrl: 'https://m/lin.png',
        refs: ['https://m/lin.png'],
      },
    ];
  });

  it('renders from the main image and attaches the view as the 2nd ref of the same entity', async () => {
    submit.mockResolvedValue({ ok: true, jobId: 'job_mv' });
    const onSubmitted = vi.fn();
    const { views } = await addDirectorAnchorViews({
      userId: 'u1',
      storyId: 'dst_1',
      waiter: waiter({
        job_mv: { terminal: true, url: 'https://m/shop-mv.png' },
      }),
      aspectRatio: '16:9',
      items: [{ entityId: 'ent_shop', view: 'multi_view' }],
      budgetMs: 1_000,
      onSubmitted,
    });

    expect(views).toEqual([
      {
        entityId: 'ent_shop',
        view: 'multi_view',
        name: '便利店',
        url: 'https://m/shop-mv.png',
        jobId: 'job_mv',
        pending: false,
        error: null,
        versionId: null,
      },
    ]);
    const call = submit.mock.calls[0][0];
    expect(call.referenceImageUrls).toEqual(['https://m/shop.png']);
    expect(call.idempotencySeed).toBe('dst_1:anchor-view:ent_shop:multi_view');
    expect(call.input.toolParams.directorAnchor).toEqual({
      kind: 'location',
      name: '便利店',
      view: 'multi_view',
    });
    expect(onSubmitted).toHaveBeenCalledTimes(1);
    expect(entities.rows[0].refs).toEqual([
      'https://m/shop.png',
      'https://m/shop-mv.png',
      'https://m/user-ref.png',
    ]);
    expect(entities.rows[0].thumbUrl).toBe('https://m/shop.png');
    expect(entities.rows[0].viewRefs).toEqual({
      multi_view: 'https://m/shop-mv.png',
    });
  });

  it('refuses mismatched view/kind and ids that are not anchors of this film, without submitting', async () => {
    const { views } = await addDirectorAnchorViews({
      userId: 'u1',
      storyId: 'dst_1',
      waiter: waiter({}),
      aspectRatio: null,
      items: [
        { entityId: 'ent_lin', view: 'multi_view' },
        { entityId: 'ent_shop', view: 'face_id' },
        { entityId: 'ent_elsewhere', view: 'multi_view' },
      ],
      budgetMs: 1_000,
    });
    expect(views.every((view) => view.error && !view.url)).toBe(true);
    expect(submit).not.toHaveBeenCalled();
  });

  it('still rendering → pending, nothing attached yet', async () => {
    submit.mockResolvedValue({ ok: true, jobId: 'job_slow' });
    const { views } = await addDirectorAnchorViews({
      userId: 'u1',
      storyId: 'dst_1',
      waiter: waiter({}),
      aspectRatio: null,
      items: [{ entityId: 'ent_lin', view: 'face_id' }],
      budgetMs: 1_000,
    });
    expect(views[0]).toMatchObject({
      pending: true,
      url: null,
      jobId: 'job_slow',
    });
    expect(entities.rows[1].refs).toEqual(['https://m/lin.png']);
    expect(submit.mock.calls[0][0].input.aspectRatio).toBe('1:1');
  });

  it('adds the view as a reference view of the current version so ShotSpecs can bind it', async () => {
    versions.state = {
      currentRevisionId: 'ver_1',
      versions: [
        {
          id: 'ver_1',
          entityId: 'ent_shop',
          revision: 1,
          createdAt: 0,
          spec: {
            schemaVersion: 1,
            identity: { description: '便利店', distinguishingFeatures: '' },
            appearances: [
              {
                id: 'default',
                name: '默认',
                description: '',
                referenceViews: [
                  {
                    id: 'multi_view',
                    angle: 'front',
                    url: 'https://m/shop.png',
                  },
                ],
              },
            ],
            voices: [],
          },
        },
      ],
    };
    submit.mockResolvedValue({ ok: true, jobId: 'job_mv' });
    const { views } = await addDirectorAnchorViews({
      userId: 'u1',
      storyId: 'dst_1',
      waiter: waiter({
        job_mv: { terminal: true, url: 'https://m/shop-mv.png' },
      }),
      aspectRatio: null,
      items: [{ entityId: 'ent_shop', view: 'multi_view' }],
      budgetMs: 1_000,
    });
    expect(views[0].versionId).toBe('ver_2');
    expect(versions.save).toHaveBeenCalledTimes(1);
    const [, entityId, input] = versions.save.mock.calls[0] as any[];
    expect(entityId).toBe('ent_shop');
    expect(input.baseRevisionId).toBe('ver_1');
    expect(input.spec.appearances[0].referenceViews).toEqual([
      { id: 'multi_view', angle: 'front', url: 'https://m/shop.png' },
      { id: 'multi_view-2', angle: 'other', url: 'https://m/shop-mv.png' },
    ]);
    /* 当前版本对象本身不被改写(版本不可变)。 */
    expect(
      versions.state.versions[0].spec.appearances[0].referenceViews
    ).toHaveLength(1);
  });

  it('no current version → refs only, no version written', async () => {
    submit.mockResolvedValue({ ok: true, jobId: 'job_mv' });
    const { views } = await addDirectorAnchorViews({
      userId: 'u1',
      storyId: 'dst_1',
      waiter: waiter({
        job_mv: { terminal: true, url: 'https://m/shop-mv.png' },
      }),
      aspectRatio: null,
      items: [{ entityId: 'ent_shop', view: 'multi_view' }],
      budgetMs: 1_000,
    });
    expect(views[0].versionId).toBeNull();
    expect(versions.save).not.toHaveBeenCalled();
  });
});
