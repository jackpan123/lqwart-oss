import { describe, expect, it } from 'vitest';

import {
  layoutPipeline,
  pipelineShotLabelKey,
  pipelineShotViewport,
  pipelineViewport,
  projectPipeline,
} from '@/shared/blocks/studio/studio-pipeline-canvas';
import type { CreativeEntity } from '@/shared/contracts/creative-entities';
import type {
  DirectorBoard,
  DirectorExport,
} from '@/shared/contracts/director';

/**
 * 投影。只测纯函数:数据映射与确定性布局。
 */
const version = (
  id: string,
  type: 'image' | 'video',
  url: string,
  thumb: string | null = null
) => ({
  id,
  shotId: 's',
  type,
  source: 'generated' as const,
  resourceUrl: url,
  resourceThumbnailUrl: thumb,
  resourceMetadata: null,
  createdAt: 0,
});

const board = {
  story: { title: '雨夜橘猫' },
  scenes: [
    {
      id: 'sc1',
      order: 'a',
      description: '雨夜，橘猫蹲在便利店屋檐下。',
      shots: [
        {
          id: 'sh1',
          sceneId: 'sc1',
          order: 'a',
          title: null,
          activeVersionId: 'v1',
          versions: [version('v1', 'image', 'https://m/frame.png')],
        },
      ],
    },
    {
      id: 'sc2',
      order: 'b',
      description: '主人撑伞归来。',
      shots: [
        {
          id: 'sh2',
          sceneId: 'sc2',
          order: 'a',
          title: null,
          activeVersionId: 'v2',
          versions: [
            version(
              'v2',
              'video',
              'https://m/clip.mp4',
              'https://m/poster.jpg'
            ),
          ],
        },
        {
          id: 'sh3',
          sceneId: 'sc2',
          order: 'b',
          title: null,
          activeVersionId: null,
          versions: [],
        },
      ],
    },
  ],
} as unknown as DirectorBoard;

const entity = (
  id: string,
  kind: CreativeEntity['kind'],
  thumbUrl: string | null,
  refs: string[]
) =>
  ({
    id,
    kind,
    name: id,
    description: null,
    thumbUrl,
    refs,
  }) as unknown as CreativeEntity;

const entities = [
  entity('橘猫', 'character', 'https://m/cat.png', [
    'https://m/cat.png',
    'https://m/cat-side.png',
  ]),
  entity('便利店门口', 'background', null, ['https://m/door.png']),
  entity('雨伞', 'object', 'https://m/umbrella.png', []),
];

describe('pipelineShotViewport', () => {
  it('centres the selected card at native scale and moves between columns', () => {
    const projection = projectPipeline(board, entities, null);
    const first = pipelineShotViewport(projection, 'sh1', {
      width: 1920,
      height: 824,
    })!;
    const second = pipelineShotViewport(projection, 'sh2', {
      width: 1920,
      height: 824,
    })!;
    expect(first.zoom).toBe(1);
    expect(second.zoom).toBe(1);
    expect(first.x - second.x).toBe(540 + 24);
    expect(first.y).toBe(second.y);
    const group = layoutPipeline(projection).find(
      (g) => g.id === 'storyboard'
    )!;
    expect(group.x + 36 + first.x + 540 / 2).toBe(1920 / 2);
    expect(group.y + 36 + first.y).toBeGreaterThanOrEqual(96);
  });

  it('fits narrow screens and ignores missing cards or unmeasured viewports', () => {
    const projection = projectPipeline(board, entities, null);
    const next = pipelineShotViewport(projection, 'sh3', {
      width: 390,
      height: 800,
    })!;
    expect(next.zoom * 540).toBeLessThanOrEqual(390 - 32);
    expect(
      pipelineShotViewport(projection, 'missing', { width: 1920, height: 824 })
    ).toBeNull();
    expect(
      pipelineShotViewport(projection, 'sh1', { width: 0, height: 0 })
    ).toBeNull();
  });
});

describe('projectPipeline', () => {
  it('maps board + entities into the five pipeline groups', () => {
    const p = projectPipeline(board, entities, null);
    expect(p.title).toBe('雨夜橘猫');
    expect(p.script).toEqual([
      { n: 1, text: '雨夜，橘猫蹲在便利店屋檐下。' },
      { n: 2, text: '主人撑伞归来。' },
    ]);
    expect(p.characters).toEqual([
      {
        id: '橘猫',
        name: '橘猫',
        slots: [
          { slot: 'casting', url: 'https://m/cat.png' },
          { slot: 'reference', url: 'https://m/cat-side.png' },
        ],
      },
    ]);
    expect(p.scenes).toEqual([
      {
        id: '便利店门口',
        name: '便利店门口',
        slots: [
          { slot: 'main', url: 'https://m/door.png' },
          { slot: 'multiView', url: null },
        ],
      },
    ]);
    expect(p.props).toEqual([
      {
        id: '雨伞',
        name: '雨伞',
        slots: [
          { slot: 'main', url: 'https://m/umbrella.png' },
          { slot: 'multiView', url: null },
        ],
      },
    ]);
    expect(
      p.shots.map((shot) => [shot.n, shot.thumbnail, shot.isVideo])
    ).toEqual([
      [1, 'https://m/frame.png', false],
      [2, 'https://m/poster.jpg', true],
      [3, null, false],
    ]);
    expect(p.finalExportId).toBeNull();
  });

  it('shows the final video only for a finished, downloadable export', () => {
    const done = {
      id: 'ex1',
      status: 'done',
      downloadReady: true,
    } as DirectorExport;
    expect(projectPipeline(board, [], done).finalExportId).toBe('ex1');
    expect(
      projectPipeline(board, [], { ...done, status: 'running' }).finalExportId
    ).toBeNull();
  });
});

describe('projectPipeline — 多图参考分镜段(LQW-327)', () => {
  it('a shot with a planned segment carries its cuts and length and is labelled 分镜 N; per-shot cards stay 镜头 N', () => {
    const segmentBoard = {
      ...board,
      scenes: [
        {
          ...board.scenes[0],
          productionPlan: {
            mode: 'multi_ref',
            shots: [
              {
                shotId: 'sh1',
                segment: {
                  durationSec: 15,
                  cuts: [
                    {
                      index: 1,
                      framing: '全景',
                      camera: '固定',
                      action: '林晚擦柜台',
                    },
                    {
                      index: 2,
                      framing: '特写',
                      camera: '缓推',
                      action: '手指摩挲车票',
                      line: '又是末班车。',
                    },
                  ],
                },
              },
            ],
          },
        },
        board.scenes[1],
      ],
    } as unknown as DirectorBoard;
    const p = projectPipeline(segmentBoard, [], null);
    expect(p.shots[0]).toMatchObject({
      n: 1,
      segment: {
        durationSec: 15,
        cuts: [
          { index: 1, framing: '全景', action: '林晚擦柜台' },
          { index: 2, framing: '特写', action: '手指摩挲车票' },
        ],
      },
    });
    expect(pipelineShotLabelKey(p.shots[0])).toBe('canvas.segmentLabel');
    expect(p.shots[1].segment).toBeUndefined();
    expect(pipelineShotLabelKey(p.shots[1])).toBe('canvas.shotLabel');
    expect(p.shots[1].text).toBe('主人撑伞归来。');
  });
});

describe('projectPipeline — in-flight anchor renders', () => {
  it('first render: a placeholder card in the right group with a loading main slot', () => {
    const p = projectPipeline(board, entities, null, [
      { jobId: 'j1', kind: 'prop', name: '手机' },
      { jobId: 'j2', kind: 'location', name: '公交站' },
    ]);
    expect(p.props.map((card) => card.name)).toEqual(['雨伞', '手机']);
    expect(p.props[1]).toEqual({
      id: 'pending:j1',
      name: '手机',
      slots: [
        { slot: 'main', url: null, pending: true },
        { slot: 'multiView', url: null },
      ],
    });
    expect(p.scenes.at(-1)?.slots[0]).toEqual({
      slot: 'main',
      url: null,
      pending: true,
    });
  });

  it('re-render of an existing anchor (same name, any case) flags its main slot, no duplicate card', () => {
    const p = projectPipeline(board, entities, null, [
      { jobId: 'j3', kind: 'character', name: ' 橘猫 ' },
    ]);
    expect(p.characters).toHaveLength(1);
    expect(p.characters[0].slots[0]).toEqual({
      slot: 'casting',
      url: 'https://m/cat.png',
      pending: true,
    });
    expect(p.characters[0].slots[1].pending).toBeUndefined();
  });
});

describe('projectPipeline — in-flight views of existing anchors', () => {
  it('a multi_view render loads the second slot of that same card, never a new card', () => {
    const p = projectPipeline(board, entities, null, [
      { jobId: 'v1', kind: 'location', name: '便利店门口', view: 'multi_view' },
      {
        jobId: 'v2',
        kind: 'location',
        name: '不存在的场景',
        view: 'multi_view',
      },
    ]);
    expect(p.scenes).toHaveLength(1);
    expect(p.scenes[0].slots).toEqual([
      { slot: 'main', url: 'https://m/door.png' },
      { slot: 'multiView', url: null, pending: true },
    ]);
  });
});

describe('projectPipeline — second slot follows the view marker', () => {
  it('a scene shows only its marked multi-view, never an unmarked second ref (old plate after a redo)', () => {
    const unmarked = entity('站台', 'world', 'https://m/new.png', [
      'https://m/new.png',
      'https://m/old.png',
    ]);
    const marked = {
      ...entity('街道', 'world', 'https://m/street.png', [
        'https://m/street.png',
        'https://m/street-mv.png',
      ]),
      viewRefs: { multi_view: 'https://m/street-mv.png' },
    } as CreativeEntity;
    const p = projectPipeline(board, [unmarked, marked], null);
    expect(p.scenes.map((card) => card.slots[1].url)).toEqual([
      null,
      'https://m/street-mv.png',
    ]);
  });
});

describe('layoutPipeline', () => {
  it('stacks the groups top-down, centred, without overlap', () => {
    const placed = layoutPipeline(projectPipeline(board, entities, null));
    expect(placed.map((group) => group.id)).toEqual([
      'script',
      'characters',
      'scenes',
      'props',
      'storyboard',
      'final',
    ]);
    for (const group of placed) expect(group.x).toBe(-group.width / 2);
    for (let i = 1; i < placed.length; i++) {
      expect(placed[i].y).toBeGreaterThan(
        placed[i - 1].y + placed[i - 1].height
      );
    }
  });
});

describe('layoutPipeline — optional props group', () => {
  it('skips the props group when there are no props and none rendering', () => {
    const noProps = entities.filter((entity) => entity.kind !== 'object');
    expect(
      layoutPipeline(projectPipeline(board, noProps, null)).map((g) => g.id)
    ).not.toContain('props');
    expect(
      layoutPipeline(
        projectPipeline(board, noProps, null, [
          { jobId: 'j1', kind: 'prop', name: '手机' },
        ])
      ).map((g) => g.id)
    ).toContain('props');
  });
});

describe('pipeline viewport without measured React Flow nodes', () => {
  it.each(['storyboard', 'script', 'overview'] as const)(
    'fits %s into the visible area outside chat and controls',
    (target) => {
      const projection = projectPipeline(board, entities, null);
      const viewport = pipelineViewport(
        projection,
        target,
        { width: 1920, height: 900 },
        400
      )!;
      const groups = layoutPipeline(projection).filter(
        (group) => target === 'overview' || group.id === target
      );
      for (const group of groups) {
        expect(group.x * viewport.zoom + viewport.x).toBeGreaterThanOrEqual(
          432 - 0.01
        );
        expect(group.y * viewport.zoom + viewport.y).toBeGreaterThanOrEqual(
          80 - 0.01
        );
        expect(
          (group.x + group.width) * viewport.zoom + viewport.x
        ).toBeLessThanOrEqual(1872 + 0.01);
        expect(
          (group.y + group.height) * viewport.zoom + viewport.y
        ).toBeLessThanOrEqual(800 + 0.01);
      }
    }
  );
  it('waits for a visible container and leaves absent stages alone', () => {
    const projection = projectPipeline(board, [], null);
    expect(
      pipelineViewport(projection, 'overview', { width: 0, height: 0 }, 400)
    ).toBeNull();
    expect(
      pipelineViewport(projection, 'props', { width: 1920, height: 900 }, 400)
    ).toBeNull();
  });
});
