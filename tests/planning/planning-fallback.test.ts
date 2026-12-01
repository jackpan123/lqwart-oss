import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';
import { createScriptedModel } from './helpers';

/**
 * 快照失败容忍(设计稿 §4 末;2026-10-22 legacy 退役后):graph_state 损坏
 * (版本漂移/脏写)时这一棒按「无快照」从头规划 —— 会话不 500、回合正常
 * 走到终点,并用健康快照覆盖掉脏快照。快照只存业务 ID 指针,丢弃它不丢
 * 业务数据。
 */
process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const schema = await import('@/config/db/schema.postgres');
const { createDirectorStory } = await import('@/shared/models/director');
const { ensureDirectorAgentSession, listDirectorAgentEvents } = await import(
  '@/shared/models/director-agent'
);
const { runDirectorPlanningTurn } = await import('@/platform/planning/runner');
const { readPlanningGraphState } = await import(
  '@/platform/planning/graph-state-store'
);

let userId: string;
let storyId: string;
let sessionId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  await testDb
    .update(schema.modelProviderRoute)
    .set({ enabled: false })
    .where(eq(schema.modelProviderRoute.providerSlug, 'openrouter'));
  await testDb.insert(schema.credit).values({
    id: testId('grant'),
    userId,
    ownerType: 'user' as const,
    ownerId: userId,
    transactionNo: testId('txn'),
    transactionType: 'grant',
    status: 'active',
    credits: 10_000,
    remainingCredits: 10_000,
    expiresAt: null,
  });
  const created = (await createDirectorStory(userId, { brief: 'fallback' }))!;
  storyId = created.story.id;
  const session = (await ensureDirectorAgentSession(userId, storyId))!;
  sessionId = session.id;
});

describe('graph_state 损坏容忍', () => {
  it('快照解析不过 → 从头规划,回合正常收尾并写回健康快照', async () => {
    /* 版本漂移的脏快照(合法 jsonb,但过不了 PlanningGraphSnapshot)。 */
    await testDb.execute(sql`
      UPDATE director_agent_session
      SET graph_state = '{"version":99,"stage":"mars"}'::jsonb
      WHERE id = ${sessionId}
    `);
    expect((await readPlanningGraphState(userId, sessionId)).outcome).toBe(
      'corrupt'
    );

    const model = createScriptedModel({
      supervisor: [
        {
          text: 'Hello — tell me about the film.',
          toolCall: {
            name: 'finish_turn',
            input: {
              summary: 'greeted the user',
              progress: { title: 'Wrapping up' },
            },
          },
        },
      ],
    });
    const result = await runDirectorPlanningTurn(
      {
        userId,
        storyId,
        sessionId,
        sessionLastSeq: 0,
        agentModel: 'test/model',
        text: 'hello',
        apiKey: 'test-key',
      },
      { chatModel: () => model }
    );

    expect(result?.lastSeq).toBeGreaterThan(0);
    const events = await listDirectorAgentEvents(userId, sessionId, 0);
    expect(events.some((event) => event.kind === 'error')).toBe(false);
    expect(events.at(-1)?.kind).toBe('done');
    expect((await readPlanningGraphState(userId, sessionId)).outcome).toBe(
      'ok'
    );
  });
});
