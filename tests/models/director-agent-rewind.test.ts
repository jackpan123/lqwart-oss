/**
 * 吃颗后悔药(PGlite,真实迁移链 0145):回到某张阶段卡,之后的事件软隐藏、
 * 规划快照清空;有回合在跑时拒绝;属主与卡不存在同为 not_found。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const { sql } = await import('drizzle-orm');
const { createDirectorStory } = await import('@/shared/models/director');
const {
  appendDirectorAgentEvents,
  claimDirectorAgentTurn,
  ensureDirectorAgentSession,
  listDirectorAgentEvents,
  releaseDirectorAgentTurn,
  rewindDirectorAgentSession,
} = await import('@/shared/models/director-agent');

let userId: string;
let sessionId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  const created = await createDirectorStory(userId, { brief: 'rewind brief' });
  const session = await ensureDirectorAgentSession(userId, created!.story.id);
  sessionId = session!.id;
  await appendDirectorAgentEvents(userId, sessionId, [
    { kind: 'user_message', payload: { text: '做一部雨夜短剧' } },
    {
      kind: 'ui_block',
      payload: { blockType: 'choice', askId: 'ask_style', question: '风格？' },
    },
    {
      kind: 'user_message',
      payload: { text: '日系治愈', answersAskId: 'ask_style' },
    },
    { kind: 'token', payload: { text: '好的，开始写剧本。' } },
  ]);
  await testDb.execute(
    sql`UPDATE director_agent_session SET graph_state = '{"v":1}'::jsonb WHERE id = ${sessionId}`
  );
});

describe('rewindDirectorAgentSession', () => {
  it('hides everything after the card and clears the planning snapshot', async () => {
    const result = await rewindDirectorAgentSession(
      userId,
      sessionId,
      'ask_style'
    );
    expect(result).toEqual({ outcome: 'ok', rewound: 2 });
    const events = await listDirectorAgentEvents(userId, sessionId);
    expect(events.map((e) => e.kind)).toEqual(['user_message', 'ui_block']);
    const rows = (await testDb.execute(
      sql`SELECT graph_state FROM director_agent_session WHERE id = ${sessionId}`
    )) as unknown as { rows?: { graph_state: unknown }[] };
    const row = (rows.rows ??
      (rows as unknown as { graph_state: unknown }[]))[0];
    expect(row.graph_state).toBeNull();
    // 锁已释放:下一棒能抢到。
    expect(await claimDirectorAgentTurn(userId, sessionId)).toBe(true);
  });

  it('refuses while a turn holds the lock', async () => {
    expect(await claimDirectorAgentTurn(userId, sessionId)).toBe(true);
    expect(
      await rewindDirectorAgentSession(userId, sessionId, 'ask_style')
    ).toEqual({ outcome: 'busy' });
    await releaseDirectorAgentTurn(userId, sessionId);
    expect(await listDirectorAgentEvents(userId, sessionId)).toHaveLength(4);
  });

  it('reports unknown cards and other users as not found', async () => {
    expect(
      await rewindDirectorAgentSession(userId, sessionId, 'ask_missing')
    ).toEqual({ outcome: 'not_found' });
    const other = await seedUser(testDb);
    expect(
      (await rewindDirectorAgentSession(other, sessionId, 'ask_style')).outcome
    ).not.toBe('ok');
    expect(await listDirectorAgentEvents(userId, sessionId)).toHaveLength(4);
  });
});
