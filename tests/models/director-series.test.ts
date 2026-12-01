/**
 * Series 多集连载数据底座(0107,ADR 0008)的 PGlite 用例:跑真实
 * migrations_postgres 迁移链(含 0107 的四列两索引)。
 *
 * 钉的是改对了没人看得见、改错了静悄悄的那些不变式:集号在并发下不撞、
 * 软删的集不占号、(project, season, episode) 唯一索引兜底、上一集的锁与
 * 实体绑定跟着新集走、锚点谓词剧级化(删 EP1 留 EP2 不落回全局库)。
 *
 * 加载期纪律同 creative-entity-isolation.test.ts:`db()` 单例 + schema 都按
 * postgres mock。
 */
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  directorExport,
  directorProject,
  directorScene,
  directorShot,
  directorStory,
} from '@/config/db/schema.postgres';

import {
  createKernelTestDb,
  expectRejects,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const {
  createDirectorEpisode,
  createDirectorSeries,
  DirectorSeriesPlanCompleteError,
  createDirectorProject,
  createDirectorStory,
  getDirectorProject,
  listDirectorEpisodes,
  patchDirectorStoryEpisodeNotes,
  patchDirectorStoryRenderLock,
  renameDirectorStory,
} = await import('@/shared/models/director');
const {
  attachStoryEntity,
  attachDirectorSeriesAnchor,
  listDirectorSeriesOriginEntities,
  createCreativeEntity,
  listCreativeEntities,
  listStoryEntities,
} = await import('@/shared/models/creative-entity');

const { getDirectorBoard, createDirectorShot, createDirectorShotVersion } =
  await import('@/shared/models/director-board');
const { createDirectorClip, patchDirectorClip, listDirectorClips } =
  await import('@/shared/models/director-clip');
const {
  buildDirectorExportSnapshot,
  createDirectorExport,
  DirectorExportIncompleteError,
} = await import('@/shared/models/director-export');
const { DirectorClipCreateInput, DirectorExportInput } = await import(
  '@/shared/contracts/director'
);

let userId: string;
let projectId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  const project = await createDirectorProject(userId, 'My Series');
  projectId = project!.id;
});

/** 软删一条 story(没有 models 层单删口,用例里直写)。 */
async function softDeleteStory(storyId: string) {
  await testDb
    .update(directorStory)
    .set({ deletedAt: new Date() })
    .where(eq(directorStory.id, storyId));
}

const namesOf = async () =>
  (await listCreativeEntities(userId)).map((e) => e.name).sort();

describe('Series 多集连载:建集', () => {
  it('集号 max+1 分配,并发建集串行化不撞号', async () => {
    const ep1 = await createDirectorEpisode(userId, projectId, {
      brief: 'first',
    });
    const ep2 = await createDirectorEpisode(userId, projectId, {});
    expect(ep1!.story.seasonNo).toBe(1);
    expect(ep1!.story.episodeNo).toBe(1);
    expect(ep2!.story.episodeNo).toBe(2);
    expect(ep2!.story.title).toBe('Episode 2');

    const [a, b] = await Promise.all([
      createDirectorEpisode(userId, projectId, {}),
      createDirectorEpisode(userId, projectId, {}),
    ]);
    expect([a!.story.episodeNo, b!.story.episodeNo].sort()).toEqual([3, 4]);
  });

  it('继承上一集的画幅/渲染档锁;第一集无锁可承为 null', async () => {
    const ep1 = await createDirectorEpisode(userId, projectId, {});
    expect(ep1!.story.aspectRatio).toBeNull();

    await patchDirectorStoryRenderLock(userId, ep1!.story.id, {
      aspectRatio: '9:16',
      renderTier: '720p',
    });
    const ep2 = await createDirectorEpisode(userId, projectId, {});
    expect(ep2!.story.aspectRatio).toBe('9:16');
    expect(ep2!.story.renderTier).toBe('720p');
  });

  it('上一集的实体绑定整批复制给新集(锚点跟着剧走)', async () => {
    const ep1 = await createDirectorEpisode(userId, projectId, {});
    const coco = await createCreativeEntity(userId, {
      kind: 'character',
      name: 'Coco',
      refs: [],
      originStoryId: ep1!.story.id,
    });
    const lake = await createCreativeEntity(userId, {
      kind: 'world',
      name: 'Misty Lake',
      refs: [],
      originStoryId: ep1!.story.id,
    });
    await attachStoryEntity(userId, ep1!.story.id, coco!.id);
    await attachStoryEntity(userId, ep1!.story.id, lake!.id);

    const ep2 = await createDirectorEpisode(userId, projectId, {});
    const bound = await listStoryEntities(userId, ep2!.story.id);
    expect((bound ?? []).map((e) => e.name).sort()).toEqual([
      'Coco',
      'Misty Lake',
    ]);
    // 上一集的绑定原样还在(复制,不是搬家)。
    const stillThere = await listStoryEntities(userId, ep1!.story.id);
    expect((stillThere ?? []).map((e) => e.name).sort()).toEqual([
      'Coco',
      'Misty Lake',
    ]);
  });

  it('集级 brief 拼上 series bible / 近 3 集 recap / 上集钩子 / 用户输入', async () => {
    await testDb
      .update(directorProject)
      .set({ seriesBible: 'A cyberpunk saga.' })
      .where(eq(directorProject.id, projectId));

    const ep1 = await createDirectorEpisode(userId, projectId, {
      brief: 'the heist begins',
    });
    expect(ep1!.story.brief).toBe(
      'Episode 1 of "My Series". [Series bible]: A cyberpunk saga. ' +
        'This episode: the heist begins'
    );

    await patchDirectorStoryEpisodeNotes(userId, ep1!.story.id, {
      recapText: 'Coco robbed the bank.',
      cliffhangerText: 'The alarm rang.',
    });
    const ep2 = await createDirectorEpisode(userId, projectId, {});
    expect(ep2!.story.brief).toBe(
      'Episode 2 of "My Series". [Series bible]: A cyberpunk saga. ' +
        'Story so far: EP1: Coco robbed the bank. ' +
        'Previously: The alarm rang. This episode: continue the story'
    );
  });

  it('集级 brief 硬夹 4000 字', async () => {
    await testDb
      .update(directorProject)
      .set({ seriesBible: 'x'.repeat(6000) })
      .where(eq(directorProject.id, projectId));
    const ep1 = await createDirectorEpisode(userId, projectId, {});
    expect(ep1!.story.brief.length).toBe(4000);
  });

  it('单体片保持无编号,编号从 1 起;查无 project 回 null', async () => {
    const single = await createDirectorStory(userId, { brief: 'one-off film' });
    expect(single!.story.episodeNo).toBeNull();
    expect(single!.story.seasonNo).toBeNull();

    const ep1 = await createDirectorEpisode(userId, single!.project.id, {});
    expect(ep1!.story.episodeNo).toBe(1);

    expect(
      await createDirectorEpisode(userId, 'dpr_never_existed', {})
    ).toBeNull();
    const other = await seedUser(testDb);
    expect(await createDirectorEpisode(other, projectId, {})).toBeNull();
  });
});

describe('Series 多集连载:集号与索引', () => {
  it('(project, season, episode) 在存活集之间唯一(索引兜底)', async () => {
    await createDirectorEpisode(userId, projectId, {});
    await expectRejects(
      testDb.insert(directorStory).values({
        id: 'dst_dup_ep1',
        userId,
        projectId,
        seasonNo: 1,
        episodeNo: 1,
      }),
      /uq_director_story_episode/
    );
  });

  it('软删的集不占号:删掉 EP2,重建回来的还是 EP2', async () => {
    await createDirectorEpisode(userId, projectId, {});
    const ep2 = await createDirectorEpisode(userId, projectId, {});
    await softDeleteStory(ep2!.story.id);

    const rebuilt = await createDirectorEpisode(userId, projectId, {});
    expect(rebuilt!.story.episodeNo).toBe(2);
  });

  it('未编号单体片不进唯一索引(多条同 project 共存)', async () => {
    const single = await createDirectorStory(userId, { brief: 'one-off film' });
    await expect(
      testDb.insert(directorStory).values({
        id: 'dst_another_single',
        userId,
        projectId: single!.project.id,
      })
    ).resolves.toBeDefined();
  });
});

describe('Series 多集连载:集列表', () => {
  it('按集号升序,附镜头进度与导出状态;单体片排在编号集之后', async () => {
    const single = await createDirectorStory(userId, {
      brief: 'x',
      projectId,
    });
    const ep1 = await createDirectorEpisode(userId, projectId, {});
    const ep2 = await createDirectorEpisode(userId, projectId, {});

    const list = await listDirectorEpisodes(userId, projectId);
    expect(list!.map((e) => e.story.id)).toEqual([
      ep1!.story.id,
      ep2!.story.id,
      single!.story.id,
    ]);
    // 建集时播过种子:SCENE 1 + 1 个占位镜头(无版本 = 未渲染)。
    expect(list![0].shotCount).toBe(1);
    expect(list![0].renderedShotCount).toBe(0);
    expect(list![0].latestExportStatus).toBeNull();
    expect(list![0].coverUrl).toBeNull();
  });

  it('别人的 project 回 null,不是空列表', async () => {
    const other = await seedUser(testDb);
    expect(await listDirectorEpisodes(other, projectId)).toBeNull();
    expect(await listDirectorEpisodes(userId, 'dpr_never_existed')).toBeNull();
  });
});

describe('Series 多集连载:改名与连载两本', () => {
  it('剧集改名不动 project.name;单体片改名仍带着容器走', async () => {
    const ep1 = await createDirectorEpisode(userId, projectId, {});
    const renamed = await renameDirectorStory(
      userId,
      ep1!.story.id,
      'EP1 改名',
      {
        skipProjectRename: true,
      }
    );
    expect(renamed!.title).toBe('EP1 改名');
    expect((await getDirectorProject(userId, projectId))!.name).toBe(
      'My Series'
    );

    const single = await createDirectorStory(userId, { brief: 'one-off film' });
    await renameDirectorStory(userId, single!.story.id, 'New Name');
    expect((await getDirectorProject(userId, single!.project.id))!.name).toBe(
      'New Name'
    );
  });

  it('recap / cliffhanger 可写可清,清一个不碰另一个', async () => {
    const ep1 = await createDirectorEpisode(userId, projectId, {});
    const patched = await patchDirectorStoryEpisodeNotes(
      userId,
      ep1!.story.id,
      {
        recapText: 'recap',
        cliffhangerText: 'cliff',
      }
    );
    expect(patched!.recapText).toBe('recap');
    expect(patched!.cliffhangerText).toBe('cliff');

    const cleared = await patchDirectorStoryEpisodeNotes(
      userId,
      ep1!.story.id,
      {
        recapText: null,
      }
    );
    expect(cleared!.recapText).toBeNull();
    expect(cleared!.cliffhangerText).toBe('cliff');

    // 空补丁与查无此 story 同口径回 null。
    expect(
      await patchDirectorStoryEpisodeNotes(userId, ep1!.story.id, {})
    ).toBeNull();
    expect(
      await patchDirectorStoryEpisodeNotes(userId, 'dst_never_existed', {
        recapText: 'x',
      })
    ).toBeNull();
  });
});

describe('Series 多集连载:锚点谓词剧级化', () => {
  it('删 EP1 留 EP2 时锚点不落回全局库;整剧无存活集才落回', async () => {
    const ep1 = await createDirectorEpisode(userId, projectId, {});
    const ep2 = await createDirectorEpisode(userId, projectId, {});
    await createCreativeEntity(userId, {
      kind: 'character',
      name: 'Coco',
      refs: [],
      originStoryId: ep1!.story.id,
    });

    // 两集都活着:排掉。
    expect(await namesOf()).toEqual([]);

    // 删 EP1 留 EP2:剧还活着,继续排掉。
    await softDeleteStory(ep1!.story.id);
    expect(await namesOf()).toEqual([]);

    // EP2 也删了:整剧无存活集,落回角色库(0078 的安全侧)。
    await softDeleteStory(ep2!.story.id);
    expect(await namesOf()).toEqual(['Coco']);
  });
});

const seriesInput = {
  brief: 'Make a suspenseful short drama',
  series: {
    name: '咖啡暗号',
    episodeCount: 2,
    episodeSeconds: 90,
    outline: 'Coco investigates notes in coffee cups.',
    scriptText: 'A full script that must survive creation.',
    parsed: {
      title: '咖啡暗号',
      logline: '',
      characters: [],
      locations: [],
      episodes: [
        {
          index: 1,
          title: '第一封信',
          synopsis: 'Coco finds a coded note.',
          sceneBeats: ['Open cafe', 'Find note', 'Door opens'],
        },
        {
          index: 2,
          title: '门外的人',
          synopsis: 'The stranger recognizes Coco.',
          sceneBeats: [
            'Stranger enters',
            'Coco hides note',
            'Reveal the sender',
          ],
        },
      ],
    },
  },
};

describe('Series production plan', () => {
  it('persists a five-minute plan and refuses to deliver a short preview as that episode', async () => {
    const ep = (await createDirectorSeries(userId, {
      ...seriesInput,
      series: { ...seriesInput.series, episodeSeconds: 300 },
    }))!;
    const { ensureDirectorAgentSession, updateDirectorAgentSession } =
      await import('@/shared/models/director-agent');
    const { DirectorProductionInput } = await import(
      '@/shared/contracts/director-production'
    );
    const session = (await ensureDirectorAgentSession(userId, ep.story.id))!;
    await updateDirectorAgentSession(userId, session.id, {
      productionSettings: DirectorProductionInput.parse({
        videoModelSlug: 'seedance-1.5-pro',
        dialogue: false,
        subtitles: false,
        lipSync: false,
      }),
    });
    expect(ep.story.brief).toContain('[Episode length]: 300 seconds');
    const board = (await getDirectorBoard(userId, ep.story.id))!;
    await createDirectorShotVersion(userId, board.scenes[0].shots[0].id, {
      type: 'video',
      resourceUrl: 'https://media.example.com/preview.mp4',
      resourceMetadata: { duration: 30 },
    });
    const clip = (await listDirectorClips(userId, ep.story.id))![0];
    await patchDirectorClip(userId, clip.id, {
      sourceOutMs: 30000,
      durationMs: 30000,
    });
    await expect(
      buildDirectorExportSnapshot(
        userId,
        ep.story.id,
        DirectorExportInput.parse({ endCard: false })
      )
    ).rejects.toThrow('本集计划300秒');
  });

  it('rejects a guided episode export until the planned picture, dialogue and captions are present', async () => {
    const ep = (await createDirectorSeries(userId, {
      ...seriesInput,
      series: { ...seriesInput.series, episodeSeconds: 30 },
    }))!;
    const { ensureDirectorAgentSession, updateDirectorAgentSession } =
      await import('@/shared/models/director-agent');
    const { DirectorProductionInput } = await import(
      '@/shared/contracts/director-production'
    );
    const session = (await ensureDirectorAgentSession(userId, ep.story.id))!;
    await updateDirectorAgentSession(userId, session.id, {
      productionSettings: DirectorProductionInput.parse({
        videoModelSlug: 'seedance-1.5-pro',
      }),
    });
    const board = (await getDirectorBoard(userId, ep.story.id))!;
    await createDirectorShotVersion(userId, board.scenes[0].shots[0].id, {
      type: 'video',
      resourceUrl: 'https://media.example.com/shot.mp4',
      resourceMetadata: { duration: 30 },
    });
    const seeded = (await listDirectorClips(userId, ep.story.id))![0];
    const format = DirectorExportInput.parse({ endCard: false });
    await expect(
      buildDirectorExportSnapshot(userId, ep.story.id, format)
    ).rejects.toThrow('本集计划30秒');
    await patchDirectorClip(userId, seeded.id, {
      sourceOutMs: 30000,
      durationMs: 30000,
    });
    await expect(
      buildDirectorExportSnapshot(userId, ep.story.id, format)
    ).rejects.toThrow('尚未完成对白');
    await createDirectorClip(
      userId,
      ep.story.id,
      DirectorClipCreateInput.parse({
        track: 'vo',
        kind: 'resource',
        resourceUrl: 'https://media.example.com/line.mp3',
        timelineStartMs: 1000,
        durationMs: 3000,
      })
    );
    await expect(
      buildDirectorExportSnapshot(userId, ep.story.id, format)
    ).rejects.toThrow('字幕尚未覆盖对白');
    await createDirectorClip(
      userId,
      ep.story.id,
      DirectorClipCreateInput.parse({
        track: 'captions',
        kind: 'text',
        text: '我是明天的你。',
        timelineStartMs: 1000,
        durationMs: 3000,
      })
    );
    expect(
      await buildDirectorExportSnapshot(userId, ep.story.id, format)
    ).toMatchObject({
      video: [{ sourceOutMs: 30000 }],
      vo: [{ durationMs: 3000 }],
      captions: [{ text: '我是明天的你。' }],
    });
  });
  it('EP1 leaves the ratio open and EP2 inherits the user-selected ratio', async () => {
    const first = await createDirectorSeries(userId, seriesInput);
    expect(first!.story.title).toBe('第一封信');
    expect(first!.story.aspectRatio).toBeNull();
    await patchDirectorStoryRenderLock(userId, first!.story.id, {
      aspectRatio: '16:9',
    });
    expect(first!.story.brief).toContain('90 seconds');
    expect(first!.story.brief).toContain('Coco finds a coded note.');
    await patchDirectorStoryEpisodeNotes(userId, first!.story.id, {
      recapText: 'Coco found a note.',
      cliffhangerText: 'Who is outside?',
    });
    const second = await createDirectorEpisode(userId, first!.project.id);
    expect(second!.story.title).toBe('门外的人');
    expect(second!.story.brief).toContain('Reveal the sender');
    expect(second!.story.brief).toContain('Coco found a note.');
    expect(second!.story.brief).toContain('Who is outside?');
    expect(second!.story.aspectRatio).toBe('16:9');
    await expect(
      createDirectorEpisode(userId, first!.project.id)
    ).rejects.toBeInstanceOf(DirectorSeriesPlanCompleteError);
    expect(await listDirectorEpisodes(userId, first!.project.id)).toHaveLength(
      2
    );
  });

  it('long bible and recaps cannot truncate this episode out of its brief', async () => {
    const first = await createDirectorSeries(userId, seriesInput);
    await testDb
      .update(directorProject)
      .set({ seriesBible: 'world '.repeat(2000) })
      .where(eq(directorProject.id, first!.project.id));
    const second = await createDirectorEpisode(userId, first!.project.id);
    expect(second!.story.brief.length).toBeLessThanOrEqual(4000);
    expect(second!.story.brief).toContain('Reveal the sender');
    expect(second!.story.brief).toContain('90 seconds');
  });

  it('document failure rolls back the project instead of losing the script silently', async () => {
    await testDb.execute(
      sql`ALTER TABLE director_series_doc ADD CONSTRAINT test_script_failure CHECK (full_text <> 'reject')`
    );
    await expect(
      createDirectorSeries(userId, {
        ...seriesInput,
        series: { ...seriesInput.series, scriptText: 'reject' },
      })
    ).rejects.toThrow();
    const rows = await testDb.select().from(directorProject);
    expect(rows.map((row) => row.id)).toEqual([projectId]);
  });
});

describe('Series anchors created after episode planning', () => {
  it('shares one character and voice with pre-created episodes and future episodes', async () => {
    const first = (await createDirectorEpisode(userId, projectId, {}))!.story;
    const second = (await createDirectorEpisode(userId, projectId, {}))!.story;
    const character = (await createCreativeEntity(userId, {
      kind: 'character',
      name: 'Lin Xia',
      refs: ['https://media.example.com/cast.jpg'],
      originStoryId: first.id,
      voiceId: 'Warm_Girl',
      voiceName: 'Warm Girl',
    }))!;
    expect(
      await attachDirectorSeriesAnchor(userId, first.id, character.id)
    ).toBe(true);
    expect(
      await attachDirectorSeriesAnchor(userId, first.id, character.id)
    ).toBe(true);
    const third = (await createDirectorEpisode(userId, projectId, {}))!.story;
    for (const episode of [first, second, third]) {
      const cast = await listStoryEntities(userId, episode.id);
      expect(cast).toHaveLength(1);
      expect(cast![0]).toMatchObject({
        id: character.id,
        voiceId: 'Warm_Girl',
        refs: ['https://media.example.com/cast.jpg'],
      });
    }
    expect(
      (await listDirectorSeriesOriginEntities(userId, second.id)).map(
        (x) => x.id
      )
    ).toEqual([character.id]);
  });

  it('excludes library imports, other series and other owners, and retains a deleted-origin episode anchor', async () => {
    const first = (await createDirectorEpisode(userId, projectId, {}))!.story;
    const second = (await createDirectorEpisode(userId, projectId, {}))!.story;
    const owned = (await createCreativeEntity(userId, {
      kind: 'character',
      name: 'Lin Xia',
      refs: [],
      originStoryId: first.id,
    }))!;
    const imported = (await createCreativeEntity(userId, {
      kind: 'character',
      name: 'Lin Xia',
      refs: [],
    }))!;
    await attachStoryEntity(userId, second.id, imported.id);
    const otherProject = (await createDirectorProject(userId, 'Other series'))!;
    const otherEpisode = (await createDirectorEpisode(
      userId,
      otherProject.id,
      {}
    ))!.story;
    const other = (await createCreativeEntity(userId, {
      kind: 'character',
      name: 'Lin Xia',
      refs: [],
      originStoryId: otherEpisode.id,
    }))!;
    const stranger = await seedUser(testDb);
    const foreign = (await createCreativeEntity(stranger, {
      kind: 'character',
      name: 'Lin Xia',
      refs: [],
    }))!;
    expect(
      await attachDirectorSeriesAnchor(userId, second.id, imported.id)
    ).toBe(false);
    expect(await attachDirectorSeriesAnchor(userId, second.id, other.id)).toBe(
      false
    );
    expect(
      await attachDirectorSeriesAnchor(userId, second.id, foreign.id)
    ).toBe(false);
    await softDeleteStory(first.id);
    expect(await attachDirectorSeriesAnchor(userId, second.id, owned.id)).toBe(
      true
    );
    expect(
      (await listDirectorSeriesOriginEntities(userId, second.id)).map(
        (x) => x.id
      )
    ).toEqual([owned.id]);
    expect(await listStoryEntities(userId, first.id)).toBeNull();
    expect(await listDirectorSeriesOriginEntities(stranger, second.id)).toEqual(
      []
    );
  });

  it('single films share no anchors with another story in the project', async () => {
    const first = (await createDirectorStory(userId, {
      projectId,
      title: 'First',
      brief: 'First film',
    }))!.story;
    const second = (await createDirectorStory(userId, {
      projectId,
      title: 'Second',
      brief: 'Second film',
    }))!.story;
    const owned = (await createCreativeEntity(userId, {
      kind: 'character',
      name: 'Lin Xia',
      refs: [],
      originStoryId: first.id,
    }))!;
    expect(await attachDirectorSeriesAnchor(userId, first.id, owned.id)).toBe(
      true
    );
    expect(await attachDirectorSeriesAnchor(userId, second.id, owned.id)).toBe(
      false
    );
    expect(await listStoryEntities(userId, second.id)).toEqual([]);
    expect(await listDirectorSeriesOriginEntities(userId, second.id)).toEqual(
      []
    );
  });

  it('episode creation racing with anchor attachment never misses the binding', async () => {
    const first = (await createDirectorEpisode(userId, projectId, {}))!.story;
    const character = (await createCreativeEntity(userId, {
      kind: 'character',
      name: 'Lin Xia',
      refs: [],
      originStoryId: first.id,
      voiceId: 'Warm_Girl',
    }))!;
    const [next, attached] = await Promise.all([
      createDirectorEpisode(userId, projectId, {}),
      attachDirectorSeriesAnchor(userId, first.id, character.id),
    ]);
    expect(attached).toBe(true);
    expect(
      (await listStoryEntities(userId, next!.story.id))?.map((x) => x.id)
    ).toEqual([character.id]);
  });
});

describe('Series delivery readiness regression', () => {
  it('starting frames do not count as rendered video and deleted scenes do not count at all', async () => {
    const ep = (await createDirectorEpisode(userId, projectId, {}))!;
    const board = (await getDirectorBoard(userId, ep.story.id))!;
    const shot = board.scenes[0].shots[0];
    await createDirectorShotVersion(userId, shot.id, {
      type: 'image',
      resourceUrl: 'https://media.example.com/frame.jpg',
    });
    expect((await listDirectorEpisodes(userId, projectId))![0]).toMatchObject({
      shotCount: 1,
      renderedShotCount: 0,
    });
    await createDirectorShotVersion(userId, shot.id, {
      type: 'video',
      resourceUrl: 'https://media.example.com/clip.mp4',
    });
    expect(
      (await listDirectorEpisodes(userId, projectId))![0].renderedShotCount
    ).toBe(1);
    await testDb
      .update(directorScene)
      .set({ deletedAt: new Date() })
      .where(eq(directorScene.id, board.scenes[0].id));
    expect((await listDirectorEpisodes(userId, projectId))![0]).toMatchObject({
      shotCount: 0,
      renderedShotCount: 0,
    });
  });

  it('refuses still-image footage and a series shot left off the timeline instead of exporting a partial episode', async () => {
    const ep = (await createDirectorEpisode(userId, projectId, {}))!;
    const board = (await getDirectorBoard(userId, ep.story.id))!;
    const first = board.scenes[0].shots[0];
    await createDirectorShotVersion(userId, first.id, {
      type: 'image',
      resourceUrl: 'https://media.example.com/frame.jpg',
    });
    await expect(
      createDirectorExport(userId, ep.story.id, DirectorExportInput.parse({}))
    ).rejects.toBeInstanceOf(DirectorExportIncompleteError);
    await createDirectorShotVersion(userId, first.id, {
      type: 'video',
      resourceUrl: 'https://media.example.com/first.mp4',
      resourceMetadata: { duration: 10 },
    });
    const secondId = await createDirectorShot(userId, board.scenes[0].id, {});
    await expect(
      createDirectorExport(userId, ep.story.id, DirectorExportInput.parse({}))
    ).rejects.toMatchObject({ missingShotIds: [secondId] });
    expect(await testDb.select().from(directorExport)).toHaveLength(0);
  });

  it('builds all three ten-second clips and marks an older export stale after an active frame replaces footage', async () => {
    const ep = (await createDirectorEpisode(userId, projectId, {}))!;
    const board = (await getDirectorBoard(userId, ep.story.id))!;
    const shotIds = [board.scenes[0].shots[0].id];
    for (let i = 1; i < 3; i++)
      shotIds.push((await createDirectorShot(userId, board.scenes[0].id, {}))!);
    for (const [i, id] of shotIds.entries()) {
      await createDirectorShotVersion(userId, id, {
        type: 'video',
        resourceUrl: `https://media.example.com/shot${i}.mp4`,
        resourceMetadata: { duration: 10 },
      });
      if (i === 0) {
        const seeded = (await listDirectorClips(userId, ep.story.id))![0];
        await patchDirectorClip(userId, seeded.id, {
          sourceOutMs: 10000,
          durationMs: 10000,
        });
      } else {
        await createDirectorClip(
          userId,
          ep.story.id,
          DirectorClipCreateInput.parse({
            track: 'video',
            kind: 'shot',
            shotId: id,
            timelineStartMs: i * 10000,
            sourceOutMs: 10000,
          })
        );
      }
    }
    const snapshot = (await buildDirectorExportSnapshot(
      userId,
      ep.story.id,
      DirectorExportInput.parse({ aspectRatio: '9:16' })
    ))!;
    expect(snapshot.video).toHaveLength(3);
    expect(
      snapshot.video.map((c) => [c.timelineStartMs, c.sourceOutMs])
    ).toEqual([
      [0, 10000],
      [10000, 10000],
      [20000, 10000],
    ]);
    const created = await createDirectorExport(
      userId,
      ep.story.id,
      DirectorExportInput.parse({})
    );
    expect(created).toBeTypeOf('object');
    const exportId = (created as { exportId: string }).exportId;
    await testDb
      .update(directorExport)
      .set({ status: 'done', createdAt: new Date(Date.now() + 1000) })
      .where(eq(directorExport.id, exportId));
    expect(
      (await listDirectorEpisodes(userId, projectId))![0].latestExportStale
    ).toBe(false);
    await createDirectorShotVersion(userId, shotIds[0], {
      type: 'image',
      resourceUrl: 'https://media.example.com/newframe.jpg',
    });
    await testDb
      .update(directorShot)
      .set({ updatedAt: new Date(Date.now() + 2000) })
      .where(eq(directorShot.id, shotIds[0]));
    expect((await listDirectorEpisodes(userId, projectId))![0]).toMatchObject({
      renderedShotCount: 2,
      latestExportStatus: 'done',
      latestExportStale: true,
    });
  });
});
