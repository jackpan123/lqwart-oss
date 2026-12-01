/**
 * Director agent 数据层(P4a,0057)的 SQL 半边(PGlite,真实迁移链):
 * 会话 ensure 幂等 + 单活跃唯一索引、seq 原子分配的连续与不重叠、
 * 重放 after 过滤、payload jsonb 往返、跨用户隔离。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createKernelTestDb,
  expectRejects,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const schema = await import('@/config/db/schema.postgres');
const { createDirectorStory } = await import('@/shared/models/director');
const {
  appendDirectorAgentEvents,
  ensureDirectorAgentSession,
  listDirectorAgentEvents,
  DEFAULT_DIRECTOR_AGENT_MODEL,
} = await import('@/shared/models/director-agent');

let userId: string;
let otherUserId: string;
let storyId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  otherUserId = await seedUser(testDb);
  const created = await createDirectorStory(userId, { brief: 'agent brief' });
  storyId = created!.story.id;
});

describe('会话 ensure', () => {
  it('首访建会话(默认 Ask + claude-sonnet-5.5),再访返回同一会话', async () => {
    const first = await ensureDirectorAgentSession(userId, storyId);
    expect(first).not.toBeNull();
    expect(first!.status).toBe('active');
    expect(first!.agentModel).toBe(DEFAULT_DIRECTOR_AGENT_MODEL);
    expect(first!.autoMode).toEqual({
      enabled: false,
      level: 'full',
      gatePolicy: { soft: 'ask', credit: 'ask' },
    });
    expect(first!.lastSeq).toBe(0);

    const again = await ensureDirectorAgentSession(userId, storyId);
    expect(again!.id).toBe(first!.id);
  });

  it('单 story 单活跃会话由部分唯一索引背书', async () => {
    const session = await ensureDirectorAgentSession(userId, storyId);
    await expectRejects(
      testDb.insert(schema.directorAgentSession).values({
        id: testId('das'),
        userId,
        storyId,
        status: 'active',
        agentModel: 'x',
      }),
      /uq_director_agent_session_active|duplicate key/i
    );
    // ended 的会话不占活跃位:直接插一条 ended 行应当放行。
    await testDb.insert(schema.directorAgentSession).values({
      id: testId('das'),
      userId,
      storyId,
      status: 'ended',
      agentModel: 'x',
    });
    expect(session).not.toBeNull();
  });

  it('别人的 story ensure 不到(属主在 where)', async () => {
    expect(await ensureDirectorAgentSession(otherUserId, storyId)).toBeNull();
  });
});

describe('事件追加与重放', () => {
  it('seq 原子分配连续不重叠;重放按 seq 升序;payload jsonb 往返', async () => {
    const session = (await ensureDirectorAgentSession(userId, storyId))!;

    const batch1 = await appendDirectorAgentEvents(userId, session.id, [
      { kind: 'user_message', payload: { text: 'hello' } },
      { kind: 'status', payload: { title: 'thinking' }, messageId: 'm1' },
    ]);
    expect(batch1).toEqual({ firstSeq: 1, lastSeq: 2 });

    const batch2 = await appendDirectorAgentEvents(userId, session.id, [
      { kind: 'token', payload: { text: 'A red kite…' }, messageId: 'm1' },
    ]);
    expect(batch2).toEqual({ firstSeq: 3, lastSeq: 3 });

    const events = await listDirectorAgentEvents(userId, session.id);
    expect(events.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(events[0].kind).toBe('user_message');
    expect(events[0].payload).toEqual({ text: 'hello' });
    expect(events[1].messageId).toBe('m1');

    const tail = await listDirectorAgentEvents(userId, session.id, 2);
    expect(tail.map((e) => e.seq)).toEqual([3]);
  });

  it('空批 / 别人的会话 / 不存在的会话 → null 不写', async () => {
    const session = (await ensureDirectorAgentSession(userId, storyId))!;
    expect(await appendDirectorAgentEvents(userId, session.id, [])).toBeNull();
    expect(
      await appendDirectorAgentEvents(otherUserId, session.id, [
        { kind: 'status' },
      ])
    ).toBeNull();
    expect(
      await appendDirectorAgentEvents(userId, 'das_missing', [
        { kind: 'status' },
      ])
    ).toBeNull();
    expect(await listDirectorAgentEvents(userId, session.id)).toHaveLength(0);
    expect(
      await listDirectorAgentEvents(otherUserId, session.id)
    ).toHaveLength(0);
  });
});
