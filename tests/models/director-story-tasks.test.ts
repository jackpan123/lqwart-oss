/**
 * 画布任务列表的数据源(director-story-tasks.ts):在途作业 + 锚点图单的
 * 归属(画布据此在角色 / 场景 / 道具卡上挂「生成中」)。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as schema from '@/config/db/schema.postgres';

import {
  createKernelTestDb,
  jobValues,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const { listDirectorStoryTasks } = await import(
  '@/shared/models/director-story-tasks'
);

const input = (toolParams: Record<string, unknown>) =>
  JSON.stringify({ prompt: 'p', toolParams });

describe('listDirectorStoryTasks', () => {
  let userId: string;

  beforeEach(async () => {
    ({ db: testDb } = await createKernelTestDb());
    userId = await seedUser(testDb);
  });

  it('carries the anchor kind + name of in-flight anchor renders; other jobs get null', async () => {
    await testDb.insert(schema.job).values([
      jobValues(userId, {
        id: 'job_prop',
        input: input({
          directorStoryId: 'dst_1',
          directorAnchor: { kind: 'prop', name: ' 雨伞 ' },
        }),
        createdAt: new Date(1_000),
      }),
      jobValues(userId, {
        id: 'job_shot',
        input: input({ directorStoryId: 'dst_1', directorShotId: 'sh_1' }),
        createdAt: new Date(2_000),
      }),
      jobValues(userId, {
        id: 'job_bad_kind',
        input: input({
          directorStoryId: 'dst_1',
          directorAnchor: { kind: 'weapon', name: '剑' },
        }),
        createdAt: new Date(3_000),
      }),
      jobValues(userId, {
        id: 'job_view',
        input: input({
          directorStoryId: 'dst_1',
          directorAnchor: {
            kind: 'location',
            name: '便利店',
            view: 'multi_view',
          },
        }),
        createdAt: new Date(4_000),
      }),
      jobValues(userId, {
        id: 'job_done',
        input: input({
          directorStoryId: 'dst_1',
          directorAnchor: { kind: 'prop', name: '手机' },
        }),
        state: 'SUCCEEDED',
        terminalAt: new Date(),
      }),
      jobValues(userId, {
        id: 'job_other_story',
        input: input({
          directorStoryId: 'dst_2',
          directorAnchor: { kind: 'prop', name: '工牌' },
        }),
      }),
    ]);

    const tasks = await listDirectorStoryTasks(userId, 'dst_1');
    expect(tasks.map((task) => [task.id, task.anchor])).toEqual([
      ['job_prop', { kind: 'prop', name: '雨伞' }],
      ['job_shot', null],
      ['job_bad_kind', null],
      ['job_view', { kind: 'location', name: '便利店', view: 'multi_view' }],
    ]);
  });
});
