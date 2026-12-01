/**
 * Series 剧本档案(0108,S3)的 PGlite 用例:跑真实 migrations_postgres
 * 迁移链(含 0108 建表)。钉的是:upsert 按 project_id 冲突更新(一部剧
 * 恒一份)、属主隔离(读不出也覆写不了别人的文档)、硬删 project 级联带走。
 *
 * 加载期纪律同 director-series.test.ts:`db()` 单例 + schema 都按
 * postgres mock。
 */
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  directorProject,
  directorSeriesDoc,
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
  upsertDirectorSeriesDoc,
  getDirectorSeriesDocForUser,
  reviseDirectorSeriesPlan,
} = await import('@/shared/models/director-series-doc');
const { createDirectorProject } = await import('@/shared/models/director');

let userId: string;
let projectId: string;

const PARSED = {
  title: 'Whisper',
  logline: 'notes in cups',
  characters: [{ name: 'Coco', personality: 'guarded', appearance: 'bob' }],
  locations: [],
  episodes: [{ index: 1, title: 'EP1', synopsis: 'start', sceneBeats: ['a'] }],
};

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  projectId = (await createDirectorProject(userId, 'My Series'))!.id;
});

describe('director_series_doc: upsert/get', () => {
  it('replans eighty episodes while preserving source text and rejecting stale edits', async () => {
    const before = await upsertDirectorSeriesDoc(userId, projectId, {
      title: 'My Series',
      outline: 'original arc',
      fullText: 'immutable novel source',
      parsed: PARSED,
      episodeCount: 1,
      episodeSeconds: 90,
    });
    const parsed = {
      ...PARSED,
      episodes: Array.from({ length: 80 }, (_, i) => ({
        ...PARSED.episodes[0],
        index: i + 1,
        title: `Episode ${i + 1}`,
        sourceChapters: [i + 1, i + 2],
        cliffhanger: 'Unresolved choice',
      })),
    };
    const saved = await reviseDirectorSeriesPlan(userId, projectId, {
      expectedUpdatedAt: before!.updatedAt,
      parsed,
      episodeSeconds: 90,
    });
    expect(saved.episodeCount).toBe(80);
    expect(saved.parsed!.episodes[79].sourceChapters).toEqual([80, 81]);
    expect(saved.fullText).toBe('immutable novel source');
    expect(saved.id).toBe(before!.id);
    await expect(
      reviseDirectorSeriesPlan(userId, projectId, {
        expectedUpdatedAt: before!.updatedAt - 1,
        parsed,
        episodeSeconds: 90,
      })
    ).rejects.toThrow('changed');
    await expect(
      reviseDirectorSeriesPlan(await seedUser(testDb), projectId, {
        expectedUpdatedAt: saved.updatedAt,
        parsed,
        episodeSeconds: 90,
      })
    ).rejects.toThrow('not found');
  });
  it('首写建行,重写按 project_id 冲突更新 —— 一部剧恒一份文档', async () => {
    const created = await upsertDirectorSeriesDoc(userId, projectId, {
      title: 'My Series',
      outline: 'arc v1',
      fullText: 'full script text',
      parsed: PARSED,
      episodeCount: 5,
      episodeSeconds: 60,
    });
    expect(created!.parsed!.characters[0]!.name).toBe('Coco');
    expect(created!.fullText).toBe('full script text');
    expect(created!.episodeCount).toBe(5);

    const updated = await upsertDirectorSeriesDoc(userId, projectId, {
      title: 'Renamed',
      outline: 'arc v2',
      parsed: null,
      episodeCount: 10,
      episodeSeconds: 90,
    });
    expect(updated!.id).toBe(created!.id);
    expect(updated!.title).toBe('Renamed');
    expect(updated!.outline).toBe('arc v2');
    /* 重导入不带全文/解析 = 清掉(缺省空串 / null)。 */
    expect(updated!.fullText).toBe('');
    expect(updated!.parsed).toBeNull();
    expect(updated!.episodeSeconds).toBe(90);

    const read = await getDirectorSeriesDocForUser(userId, projectId);
    expect(read!.title).toBe('Renamed');
    /* 一部剧一行:直查表确认没有第二行。 */
    const rows = await testDb.select().from(directorSeriesDoc);
    expect(rows).toHaveLength(1);
  });

  it('别人的 project 读不到也写不进', async () => {
    await upsertDirectorSeriesDoc(userId, projectId, {
      title: 'Mine',
      outline: 'x',
      episodeCount: 5,
      episodeSeconds: 60,
    });
    const other = await seedUser(testDb);

    expect(await getDirectorSeriesDocForUser(other, projectId)).toBeNull();

    /* 冲突更新路径:setWhere 吞掉,回 null,原文档一个字不动。 */
    expect(
      await upsertDirectorSeriesDoc(other, projectId, {
        title: 'hijack',
        outline: 'x',
        episodeCount: 1,
        episodeSeconds: 30,
      })
    ).toBeNull();
    expect((await getDirectorSeriesDocForUser(userId, projectId))!.title).toBe(
      'Mine'
    );

    /* 插入路径:新 project_id + 别人的 user_id 撞复合 FK(跨用户挂接)。 */
    const p2 = (await createDirectorProject(userId, 'Second Series'))!;
    await expectRejects(
      upsertDirectorSeriesDoc(other, p2.id, {
        title: 'x',
        outline: 'x',
        episodeCount: 1,
        episodeSeconds: 30,
      }),
      /fk_director_series_doc_project_user/
    );
  });

  it('硬删 project 级联带走档案(FK CASCADE)', async () => {
    await upsertDirectorSeriesDoc(userId, projectId, {
      title: 'Mine',
      outline: 'x',
      episodeCount: 5,
      episodeSeconds: 60,
    });
    await testDb
      .delete(directorProject)
      .where(eq(directorProject.id, projectId));
    expect(await getDirectorSeriesDocForUser(userId, projectId)).toBeNull();
  });

  it('查无此 doc 回 null', async () => {
    expect(await getDirectorSeriesDocForUser(userId, projectId)).toBeNull();
    expect(
      await getDirectorSeriesDocForUser(userId, 'dpr_never_existed')
    ).toBeNull();
  });
});
