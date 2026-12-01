import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { directorStory } from '@/config/db/schema.postgres';

import {
  createKernelTestDb,
  jobValues,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';

/**
 * S1(0107 第二波):Director agent 剧集接线 + 锚点跨集认领的 PGlite 用例,
 * 跑真实 migrations_postgres 迁移链。
 *
 * 钉的是 agent 工具环背后那几条「改错没人看得见」的不变式:
 * - set_episode_meta 的落点:recap/cliffhanger 写本集 story,bible 写整剧
 *   project;空串 = 清空;空补丁 / 别人的 story 拒写;
 * - listDirectorProjects 的 episodeCount 聚合(软删集不占数,单体项目 null);
 * - readDirectorProjectState 的 SERIES CONTEXT:剧集集带全剧各集的
 *   recap/cliffhanger + bible,单体片恒 null;
 * - getDirectorSeriesDoc:表未随并行批落地时**回 null 不抛**(两个批次
 *   同树并行,谁先到都不许 500);表在时按属主读回;
 * - 锚点认领作用域剧级化:EP2 重跑同名锚点认领 EP1 已付款的作业(不重下
 *   单、不双扣),别剧的同名作业**不认领**。
 *
 * 加载期纪律同 director-series.test.ts:`db()` 单例 + schema 按 postgres
 * mock;NEXT_PUBLIC_MEDIA_BASE_URL 必须在 asset-url 首次 import 前设好。
 */
process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const schema = await import('@/config/db/schema.postgres');
const {
  createDirectorEpisode,
  createDirectorProject,
  createDirectorStory,
  getDirectorProject,
  getDirectorSeriesDoc,
  getDirectorStory,
  listDirectorProjects,
  patchDirectorEpisodeMeta,
  patchDirectorStoryEpisodeNotes,
  DirectorEpisodeNotesConflictError,
} = await import('@/shared/models/director');
const { readDirectorProjectState } = await import(
  '@/shared/models/director-media-tools'
);
const { createDirectorAnchors } = await import(
  '@/shared/models/director-anchors'
);
const { createTurnJobWaiter } = await import(
  '@/shared/models/director-turn-jobs'
);
const {
  listStoryEntities,
  createCreativeEntity,
  attachStoryEntity,
  updateCreativeEntity,
} = await import('@/shared/models/creative-entity');

let userId: string;
let projectId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  const project = await createDirectorProject(userId, 'Night Market');
  projectId = project!.id;
});

async function softDeleteStory(storyId: string) {
  await testDb
    .update(directorStory)
    .set({ deletedAt: new Date() })
    .where(eq(directorStory.id, storyId));
}

/** 带锚点归属标的作业行(照 submitDirectorGeneration 写进 input 的形状)。 */
async function seedAnchorJob(
  ownerStoryId: string,
  markerName: string,
  state = 'SUCCEEDED'
): Promise<string> {
  const values = jobValues(userId, {
    state,
    capability: 'image.t2i',
    mediaType: 'image',
    input: JSON.stringify({
      prompt: 'character sheet',
      toolParams: {
        directorStoryId: ownerStoryId,
        directorAnchor: { kind: 'character', name: markerName },
      },
    }),
  });
  await testDb.insert(schema.job).values(values);
  return values.id!;
}

async function seedImageAsset(jobId: string): Promise<void> {
  await testDb.insert(schema.mediaAsset).values({
    id: testId('asset'),
    jobId,
    ownerType: 'user',
    ownerId: userId,
    r2Key: `gen/${jobId}/a1/o0.png`,
    contentType: 'image/png',
    width: 1024,
    height: 1024,
  });
}

const jobCount = async () =>
  (await testDb.select({ id: schema.job.id }).from(schema.job)).length;

describe('set_episode_meta 落点(patchDirectorEpisodeMeta)', () => {
  it('human continuity edits cannot overwrite a newer director update, including null fields', async () => {
    const ep1 = (await createDirectorEpisode(userId, projectId, {}))!.story;
    const expectedNotes = { recapText: null, cliffhangerText: null };
    const saved = await patchDirectorStoryEpisodeNotes(userId, ep1.id, {
      recapText: 'Actual cut recap',
      expectedNotes,
    });
    expect(saved?.recapText).toBe('Actual cut recap');
    await patchDirectorEpisodeMeta(userId, ep1.id, {
      cliffhanger: 'A newer director hook',
    });
    await expect(
      patchDirectorStoryEpisodeNotes(userId, ep1.id, {
        recapText: 'Stale overwrite',
        expectedNotes: { recapText: 'Actual cut recap', cliffhangerText: null },
      })
    ).rejects.toBeInstanceOf(DirectorEpisodeNotesConflictError);
    expect(await getDirectorStory(userId, ep1.id)).toMatchObject({
      recapText: 'Actual cut recap',
      cliffhangerText: 'A newer director hook',
    });
    expect(
      await patchDirectorStoryEpisodeNotes(await seedUser(testDb), ep1.id, {
        recapText: 'Cross-user write',
        expectedNotes,
      })
    ).toBeNull();
    expect(
      await patchDirectorStoryEpisodeNotes(userId, ep1.id, {
        recapText: null,
        expectedNotes: {
          recapText: 'Actual cut recap',
          cliffhangerText: 'A newer director hook',
        },
      })
    ).toMatchObject({
      recapText: null,
      cliffhangerText: 'A newer director hook',
    });
  });
  it('recap/cliffhanger 写本集 story,bible 写整剧 project;空串清空', async () => {
    const ep1 = await createDirectorEpisode(userId, projectId, {});
    const patched = await patchDirectorEpisodeMeta(userId, ep1!.story.id, {
      recap: 'Coco found the ledger.',
      cliffhanger: 'The door opened by itself.',
      bible: 'A neon-noir saga.',
    });
    expect(patched!.recapText).toBe('Coco found the ledger.');
    expect(patched!.cliffhangerText).toBe('The door opened by itself.');
    expect((await getDirectorProject(userId, projectId))!.seriesBible).toBe(
      'A neon-noir saga.'
    );

    // 空串 = 清空;只清给出的那一键。
    const cleared = await patchDirectorEpisodeMeta(userId, ep1!.story.id, {
      recap: '',
    });
    expect(cleared!.recapText).toBeNull();
    expect(cleared!.cliffhangerText).toBe('The door opened by itself.');

    // bible 单写不动本集的两本文本。
    await patchDirectorEpisodeMeta(userId, ep1!.story.id, { bible: 'v2' });
    expect((await getDirectorProject(userId, projectId))!.seriesBible).toBe(
      'v2'
    );
    expect(
      (await getDirectorStory(userId, ep1!.story.id))!.cliffhangerText
    ).toBe('The door opened by itself.');
  });

  it('空补丁拒;别人的 story 与查无此 story 同口径回 null', async () => {
    const ep1 = await createDirectorEpisode(userId, projectId, {});
    expect(
      await patchDirectorEpisodeMeta(userId, ep1!.story.id, {})
    ).toBeNull();
    expect(
      await patchDirectorEpisodeMeta(userId, 'dst_never_existed', {
        recap: 'x',
      })
    ).toBeNull();
    const other = await seedUser(testDb);
    expect(
      await patchDirectorEpisodeMeta(other, ep1!.story.id, { recap: 'x' })
    ).toBeNull();
    // 别人的 project 也写不进 bible。
    expect(
      await patchDirectorEpisodeMeta(other, ep1!.story.id, { bible: 'x' })
    ).toBeNull();
  });
});

describe('listDirectorProjects 的 episodeCount', () => {
  it('数存活且带集号的 story;软删不占数;单体项目为 null', async () => {
    await createDirectorEpisode(userId, projectId, {});
    const ep2 = await createDirectorEpisode(userId, projectId, {});
    // 同 project 里的未编号单体片不计入集数。
    await createDirectorStory(userId, { brief: 'one-off', projectId });
    const single = await createDirectorStory(userId, { brief: 'standalone' });

    let list = await listDirectorProjects(userId);
    expect(list.find((p) => p.id === projectId)!.episodeCount).toBe(2);
    expect(
      list.find((p) => p.id === single!.project.id)!.episodeCount
    ).toBeNull();

    await softDeleteStory(ep2!.story.id);
    list = await listDirectorProjects(userId);
    expect(list.find((p) => p.id === projectId)!.episodeCount).toBe(1);
  });
});

describe('getDirectorSeriesDoc', () => {
  /** 表是否已随并行批的迁移落地(两批同树并行,两种世界都要绿)。 */
  async function seriesDocTableExists(): Promise<boolean> {
    const rows = (
      (await testDb.execute(
        sql`SELECT to_regclass('director_series_doc') AS reg`
      )) as unknown as { rows?: { reg: string | null }[] }
    ).rows;
    return Boolean(rows?.[0]?.reg);
  }

  it('无 doc 回 null;表未建时同样回 null 不抛', async () => {
    expect(await getDirectorSeriesDoc(userId, projectId)).toBeNull();
    expect(await getDirectorSeriesDoc(userId, 'dpr_never_existed')).toBeNull();
  });

  it('表在时按属主读回整剧剧本(列名钉死的五列)', async () => {
    if (!(await seriesDocTableExists())) {
      // 迁移由并行批建;不在本测试期时只能钉「不抛」(上一条用例)。
      return;
    }
    const parsed = {
      episodes: [
        { episode: 1, title: 'The Ledger', synopsis: 'Coco finds it.' },
        { episode: 2, title: 'The Door', synopsis: 'It opens itself.' },
      ],
    };
    await testDb.execute(sql`
      INSERT INTO director_series_doc (
        id, user_id, project_id, outline, full_text, parsed_json, episode_count, episode_seconds
      ) VALUES (
        ${testId('dsd')}, ${userId}, ${projectId}, 'Series outline.', 'Full script text.',
        ${JSON.stringify(parsed)}::jsonb, 12, 75
      )
    `);

    const doc = await getDirectorSeriesDoc(userId, projectId);
    expect(doc).not.toBeNull();
    expect(doc!.outline).toBe('Series outline.');
    expect(doc!.fullText).toBe('Full script text.');
    expect(doc!.episodeCount).toBe(12);
    expect(doc!.episodeSeconds).toBe(75);
    // jsonb 按驱动不同可能回对象或串,两种都接。
    const parsedJson =
      typeof doc!.parsedJson === 'string'
        ? JSON.parse(doc!.parsedJson)
        : doc!.parsedJson;
    expect(parsedJson.episodes).toHaveLength(2);

    // 别人的 project:JOIN 属主校验挡住,回 null 而不是读到。
    const other = await seedUser(testDb);
    expect(await getDirectorSeriesDoc(other, projectId)).toBeNull();
  });
});

describe('readDirectorProjectState 的 SERIES CONTEXT', () => {
  it('单体片 series 恒 null', async () => {
    const single = await createDirectorStory(userId, { brief: 'one-off film' });
    const state = await readDirectorProjectState(userId, single!.story.id);
    expect(state).not.toBeNull();
    expect(state!.series).toBeNull();
  });

  it('剧集集带剧名/bible/各集 recap+cliffhanger 升序,current 标自己', async () => {
    const ep1 = await createDirectorEpisode(userId, projectId, {});
    const ep2 = await createDirectorEpisode(userId, projectId, {});
    // Pre-created EP2 keeps its brief, but its next director turn reads live notes.
    expect(ep2!.story.brief).not.toContain('Coco found the ledger.');
    await patchDirectorStoryEpisodeNotes(userId, ep1!.story.id, {
      recapText: 'Coco found the ledger.',
      cliffhangerText: 'The door opened by itself.',
    });
    await patchDirectorEpisodeMeta(userId, ep2!.story.id, {
      bible: 'A neon-noir saga.',
    });
    // 软删的一集不进上下文。
    const ep3 = await createDirectorEpisode(userId, projectId, {});
    await softDeleteStory(ep3!.story.id);

    const state = await readDirectorProjectState(userId, ep2!.story.id);
    expect(state!.series).toMatchObject({
      episodeNo: 2,
      seasonNo: 1,
      seriesName: 'Night Market',
      bible: 'A neon-noir saga.',
    });
    expect(
      state!.series!.episodes.map((e) => [e.episodeNo, e.current])
    ).toEqual([
      [1, false],
      [2, true],
    ]);
    expect(state!.series!.episodes[0]).toMatchObject({
      title: ep1!.story.title,
      recap: 'Coco found the ledger.',
      cliffhanger: 'The door opened by itself.',
    });
    // 本集自己还没写 recap/cliffhanger:null 原样透出。
    expect(state!.series!.episodes[1].recap).toBeNull();
    expect(state!.series!.episodes[1].cliffhanger).toBeNull();
  });
});

describe('锚点认领作用域剧级化', () => {
  it('EP2 重跑同名锚点认领 EP1 已付款的作业:不重下单、实体绑到 EP2', async () => {
    const ep1 = await createDirectorEpisode(userId, projectId, {});
    const ep2 = await createDirectorEpisode(userId, projectId, {});
    const jobId = await seedAnchorJob(ep1!.story.id, 'Coco');
    await seedImageAsset(jobId);
    const original = (await createCreativeEntity(userId, {
      kind: 'character',
      name: 'Coco',
      refs: ['https://media.test/original.png'],
      voiceId: 'Warm_Girl',
      originStoryId: ep1!.story.id,
    }))!;
    await attachStoryEntity(userId, ep1!.story.id, original.id);

    const jobsBefore = await jobCount();
    const { anchors } = await createDirectorAnchors({
      userId,
      storyId: ep2!.story.id,
      waiter: createTurnJobWaiter(userId),
      aspectRatio: '9:16',
      items: [
        {
          kind: 'character',
          name: 'Coco',
          description: 'the lead',
          appearance: 'neon hacker, short silver hair',
        },
      ],
      budgetMs: 20_000,
    });

    // 认领 = 内核语义上的 duplicate:零新单、零新预留。
    expect(await jobCount()).toBe(jobsBefore);
    expect(anchors).toHaveLength(1);
    expect(anchors[0].error).toBeNull();
    expect(anchors[0].pending).toBe(false);
    expect(anchors[0].refUrl).toBe(`https://media.test/gen/${jobId}/a1/o0.png`);
    expect(anchors[0].entityId).toBe(original.id);
    expect((await listStoryEntities(userId, ep1!.story.id))?.[0].voiceId).toBe(
      'Warm_Girl'
    );

    const bound = await listStoryEntities(userId, ep2!.story.id);
    expect((bound ?? []).map((e) => e.name)).toEqual(['Coco']);
    expect(bound?.[0]).toMatchObject({ id: original.id, voiceId: 'Warm_Girl' });
  });

  it('别剧的同名作业不认领(作用域 = 本 project 的存活 story 集合)', async () => {
    const ep1 = await createDirectorEpisode(userId, projectId, {});
    const otherProject = await createDirectorProject(userId, 'Other Show');
    const otherStory = await createDirectorStory(userId, {
      brief: 'x',
      projectId: otherProject!.id,
    });
    await seedAnchorJob(otherStory!.story.id, 'Rex');

    const jobsBefore = await jobCount();
    const { anchors } = await createDirectorAnchors({
      userId,
      storyId: ep1!.story.id,
      waiter: createTurnJobWaiter(userId),
      aspectRatio: null,
      items: [
        {
          kind: 'character',
          name: 'Rex',
          description: 'the villain',
          appearance: 'scarred, long coat',
        },
      ],
      budgetMs: 5_000,
    });

    /* 认领未命中 ⇒ 走真提交;测试环境没有 PLATFORM_API_URL(且余额为 0),
       提交必失败 —— 要害是**不认领**:refUrl/entityId 为空、报错如实带回,
       且没有新作业落库(提交根本没到内核)。 */
    expect(anchors).toHaveLength(1);
    expect(anchors[0].refUrl).toBeNull();
    expect(anchors[0].entityId).toBeNull();
    expect(anchors[0].error).toBeTruthy();
    expect(await jobCount()).toBe(jobsBefore);
  });

  it('重拍主图:旧主图与它派生的多视角从 refs 撤掉,视图标记清空', async () => {
    const ep1 = await createDirectorEpisode(userId, projectId, {});
    const storyId = ep1!.story.id;
    const old = (await createCreativeEntity(userId, {
      kind: 'world',
      name: 'Pier',
      refs: ['https://media.test/old.png', 'https://media.test/old-mv.png'],
      thumbUrl: 'https://media.test/old.png',
      originStoryId: storyId,
    }))!;
    await attachStoryEntity(userId, storyId, old.id);
    await updateCreativeEntity(userId, old.id, {
      viewRefs: { multi_view: 'https://media.test/old-mv.png' },
    });
    const values = jobValues(userId, {
      state: 'SUCCEEDED',
      capability: 'image.t2i',
      mediaType: 'image',
      input: JSON.stringify({
        prompt: 'location plate',
        toolParams: {
          directorStoryId: storyId,
          directorAnchor: { kind: 'location', name: 'Pier' },
        },
      }),
    });
    await testDb.insert(schema.job).values(values);
    await seedImageAsset(values.id!);

    const { anchors } = await createDirectorAnchors({
      userId,
      storyId,
      waiter: createTurnJobWaiter(userId),
      aspectRatio: null,
      items: [
        {
          kind: 'location',
          name: 'Pier',
          description: 'the harbour',
          appearance: 'wet planks at night',
        },
      ],
      budgetMs: 5_000,
    });

    const fresh = `https://media.test/gen/${values.id}/a1/o0.png`;
    expect(anchors[0]).toMatchObject({ entityId: old.id, refUrl: fresh });
    const [entity] = (await listStoryEntities(userId, storyId)) ?? [];
    expect(entity.refs).toEqual([fresh]);
    expect(entity.thumbUrl).toBe(fresh);
    expect(entity.viewRefs).toBeUndefined();
  });

  it('补视图的作业(带 view)不被认领成主图', async () => {
    const ep1 = await createDirectorEpisode(userId, projectId, {});
    const values = jobValues(userId, {
      state: 'SUCCEEDED',
      capability: 'image.t2i',
      mediaType: 'image',
      input: JSON.stringify({
        prompt: 'multi-view sheet',
        toolParams: {
          directorStoryId: ep1!.story.id,
          directorAnchor: {
            kind: 'location',
            name: 'Pier',
            view: 'multi_view',
          },
        },
      }),
    });
    await testDb.insert(schema.job).values(values);
    await seedImageAsset(values.id!);

    const { anchors } = await createDirectorAnchors({
      userId,
      storyId: ep1!.story.id,
      waiter: createTurnJobWaiter(userId),
      aspectRatio: null,
      items: [
        {
          kind: 'location',
          name: 'Pier',
          description: 'the harbour',
          appearance: 'wet planks at night',
        },
      ],
      budgetMs: 5_000,
    });

    /* 没认领 ⇒ 走真提交(测试环境必失败):多视角图没被当成主图落成实体。 */
    expect(anchors[0].refUrl).toBeNull();
    expect(anchors[0].entityId).toBeNull();
  });

  it('认领闸失败时封口不放行(查询抖动不重演二次扣费)', async () => {
    /* 换掉 db 让认领查询抛错:createDirectorAnchors 必须回结构化失败,
       而不是放行去重复下单。 */
    const ep1 = await createDirectorEpisode(userId, projectId, {});
    const realDb = testDb;
    let anchors: Awaited<ReturnType<typeof createDirectorAnchors>>['anchors'] =
      [];
    try {
      testDb = {
        select() {
          throw new Error('db down');
        },
      } as unknown as KernelTestDb;
      ({ anchors } = await createDirectorAnchors({
        userId,
        storyId: ep1!.story.id,
        waiter: createTurnJobWaiter(userId),
        aspectRatio: null,
        items: [
          {
            kind: 'character',
            name: 'Coco',
            description: 'the lead',
            appearance: 'neon hacker',
          },
        ],
        budgetMs: 5_000,
      }));
    } finally {
      testDb = realDb;
    }
    /* 封口不放行:报结构化失败(具体文案取决于目录缓存是否先命中),
       但绝不放行去重复下单 —— 没有新作业落库才是这条用例钉的东西。
       (jobCount 要在 db 换回来之后查。) */
    expect(anchors[0].entityId).toBeNull();
    expect(anchors[0].refUrl).toBeNull();
    expect(anchors[0].error).toBeTruthy();
    expect(await jobCount()).toBe(0);
  });
});
