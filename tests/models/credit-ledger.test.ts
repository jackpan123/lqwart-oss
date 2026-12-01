/**
 * getCreditLedger 读面(LQW-200):/settings/credits 的 Credits Records 表与
 * 头像菜单 Credits History 弹框共用这一个流水源(PGlite,真实迁移链)。
 * ① 工具生成的扣费(reservation CAPTURED)进流水,名称取 canonical_model 的
 *    正式展示名;授予行 / 直扣行 modelName 为 null;
 * ② 白名单外的 CONSUME 行不进流水(内核消费的事实源是 reservation 行);
 * ③ 页签过滤与 createdAt 游标翻页不重复、不漏行。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createKernelTestDb,
  jobValues,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const schema = await import('@/config/db/schema.postgres');
const { getCreditLedger, userOwner } = await import('@/shared/models/credit');

let userId: string;
const at = (minutes: number) => new Date(Date.UTC(2026, 8, 30, 8, minutes));

async function seedGrant(credits: number, createdAt: Date) {
  const id = testId('grant');
  await testDb.insert(schema.credit).values({
    id,
    userId,
    ownerType: 'user',
    ownerId: userId,
    transactionNo: id,
    transactionType: 'grant',
    transactionScene: 'gift',
    status: 'active',
    credits,
    remainingCredits: credits,
    createdAt,
  });
  return id;
}

async function seedConsume(scene: string, credits: number, createdAt: Date) {
  const id = testId('consume');
  await testDb.insert(schema.credit).values({
    id,
    userId,
    ownerType: 'user',
    ownerId: userId,
    transactionNo: id,
    transactionType: 'consume',
    transactionScene: scene,
    status: 'active',
    credits: -credits,
    remainingCredits: 0,
    createdAt,
  });
  return id;
}

async function seedReservation(
  canonicalModelId: string,
  credits: number,
  state: 'CAPTURED' | 'REVERSED',
  createdAt: Date
) {
  const job = jobValues(userId, {
    capability: 'video.motion',
    mediaType: 'video',
    canonicalModelId,
    creditsCharged: credits,
  });
  await testDb.insert(schema.job).values(job);
  const id = testId('res');
  await testDb.insert(schema.creditReservation).values({
    id,
    ownerType: 'user',
    ownerId: userId,
    jobId: job.id,
    credits,
    state,
    createdAt,
  });
  return id;
}

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
});

describe('getCreditLedger', () => {
  it('工具生成扣费进流水,名称取库里的正式展示名', async () => {
    const grant = await seedGrant(1000, at(0));
    const agent = await seedConsume('director_agent', 45, at(1));
    await seedConsume('some_other_scene', 7, at(2));
    const res = await seedReservation(
      'kling-2-6-motion',
      47,
      'CAPTURED',
      at(3)
    );

    const all = await getCreditLedger({ owner: userOwner(userId) });
    expect(all.map((row) => row.id)).toEqual([res, agent, grant]);

    const [tool, direct, granted] = all;
    expect(tool).toMatchObject({
      kind: 'spent',
      credits: 47,
      modelId: 'kling-2-6-motion',
      modelName: 'Kling 2.6',
    });
    expect(direct).toMatchObject({
      kind: 'spent',
      credits: 45,
      capability: 'director.agent',
      modelName: null,
    });
    expect(granted).toMatchObject({ kind: 'granted', modelName: null });
  });

  it('页签只出对应类型;Spent 同时含工具生成与直扣行', async () => {
    await seedGrant(1000, at(0));
    await seedConsume('ori_agent', 5, at(1));
    await seedReservation('kling-2-6-motion', 47, 'CAPTURED', at(2));
    await seedReservation('kling-v3-motion', 84, 'REVERSED', at(3));

    const owner = userOwner(userId);
    const spent = await getCreditLedger({ owner, kind: 'spent' });
    expect(spent.map((row) => row.kind)).toEqual(['spent', 'spent']);
    expect(spent.map((row) => row.capability)).toEqual([
      'video.motion',
      'ori.agent',
    ]);

    const granted = await getCreditLedger({ owner, kind: 'granted' });
    expect(granted.map((row) => row.kind)).toEqual(['granted']);

    const refunded = await getCreditLedger({ owner, kind: 'refunded' });
    expect(refunded).toHaveLength(1);
    expect(refunded[0]).toMatchObject({
      kind: 'refunded',
      modelName: 'Kling 3.0',
    });
  });

  it('createdAt 游标翻页不重复、不漏行', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) {
      ids.push(
        i % 3 === 0
          ? await seedGrant(100, at(i))
          : i % 3 === 1
            ? await seedConsume('director_agent', 3, at(i))
            : await seedReservation('kling-2-6-motion', 47, 'CAPTURED', at(i))
      );
    }
    const owner = userOwner(userId);
    const seen: string[] = [];
    let before: Date | undefined;
    for (;;) {
      const page = await getCreditLedger({ owner, before, limit: 3 });
      seen.push(...page.map((row) => row.id));
      if (page.length < 3) break;
      before = page[page.length - 1].createdAt;
    }
    expect(seen).toEqual([...ids].reverse());
  });
});
