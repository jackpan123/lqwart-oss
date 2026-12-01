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
 * LangGraph 规划层图测试(M3,设计稿 §11):scripted model 驱动 supervisor
 * 与 specialist,钉四条不变式 ——
 *
 * 1. 路由顺序:supervisor 逐棒路由,事件流里 agent_joined / subagent_* 的
 *    次序与脚本一致;
 * 2. 工具子集越权:screenwriter 硬调 generate_video(不在授权子集)→ SDK
 *    以 NoSuchTool 拒,execute 从未运行(job 表恒空,acceptJob 计数恒 0);
 * 3. 阶段推进:stage 变化落 agent_progress{stage}(overview → script);
 * 4. 快照:回合终点 graph_state 落列,invitedAgents/stage 读得回来。
 *
 * 加载期纪律同 tests/models:Pglite 真实迁移链(0140 在链尾)+ db()/schema
 * mock;NEXT_PUBLIC_MEDIA_BASE_URL 必须在模型层 import 前设好。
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

async function seedGrant(credits: number) {
  await testDb.insert(schema.credit).values({
    id: testId('grant'),
    userId,
    ownerType: 'user' as const,
    ownerId: userId,
    transactionNo: testId('txn'),
    transactionType: 'grant',
    status: 'active',
    credits,
    remainingCredits: credits,
    expiresAt: null,
  });
}

const jobCount = async () =>
  (await testDb.select({ id: schema.job.id }).from(schema.job)).length;

async function events() {
  return listDirectorAgentEvents(userId, sessionId, 0);
}

/** 事件的紧凑描述序列,断言顺序用。 */
function trace(list: Awaited<ReturnType<typeof events>>) {
  return list.map((event) => {
    const payload = (event.payload ?? {}) as Record<string, unknown>;
    if (event.kind === 'status' && payload.system === 'agent_joined') {
      return `agent_joined:${String(payload.agent)}`;
    }
    if (event.kind === 'agent_progress')
      return `stage:${String(payload.stage)}`;
    if (event.kind === 'subagent_start')
      return `start:${String(payload.subagentName)}`;
    if (event.kind === 'subagent_tool_start')
      return `tool+:${String(payload.tool)}`;
    if (event.kind === 'subagent_tool_end') {
      return `tool-:${String(payload.tool)}:${payload.success === false ? 'fail' : 'ok'}`;
    }
    if (event.kind === 'subagent_end')
      return `end:${event.messageId ?? ''}`.replace(/end:.*/, 'subagent_end');
    return event.kind;
  });
}

const progress = (title: string) => ({ title });

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  /* 与 director-spend-quote 同姿态:单路由目标,报价/受理不撞多路由歧义。 */
  await testDb
    .update(schema.modelProviderRoute)
    .set({ enabled: false })
    .where(eq(schema.modelProviderRoute.providerSlug, 'openrouter'));
  await seedGrant(10_000);
  const created = (await createDirectorStory(userId, {
    brief: 'A short film about a cat.',
  }))!;
  storyId = created.story.id;
  const session = (await ensureDirectorAgentSession(userId, storyId))!;
  sessionId = session.id;
});

describe('planning graph — 路由与事件序列', () => {
  it.each([undefined, '已完成核对。'])(
    'finish_turn provides a receipt without duplicating narrated text: %s',
    async (text) => {
      const summary = '已核对原剧本，未生成媒体。';
      const model = createScriptedModel({
        supervisor: [
          {
            text,
            toolCall: {
              name: 'finish_turn',
              input: { summary, progress: progress('完成核对') },
            },
          },
        ],
      });
      await runDirectorPlanningTurn(
        {
          userId,
          storyId,
          sessionId,
          sessionLastSeq: 0,
          agentModel: 'test/model',
          text: '核对后报告结果。',
          apiKey: 'test-key',
        },
        { chatModel: () => model }
      );
      const tokens = (await events()).filter((event) => event.kind === 'token');
      expect(
        tokens.map((event) => (event.payload as { text: string }).text)
      ).toEqual([text ?? summary]);
      expect(await jobCount()).toBe(0);
    }
  );

  it('supervisor 逐棒路由:入群/阶段推进/subagent_* 事件按序落库,终点 done', async () => {
    const model = createScriptedModel({
      supervisor: [
        {
          toolCall: {
            name: 'route_to_specialist',
            input: {
              agent: 'art_director',
              stage: 'overview',
              task: 'Lock the delivery format',
              progress: progress('Routing to the art director'),
            },
          },
        },
        {
          toolCall: {
            name: 'route_to_specialist',
            input: {
              agent: 'screenwriter',
              stage: 'script',
              task: 'Draft three scenes',
              progress: progress('Routing to the screenwriter'),
            },
          },
        },
        {
          text: 'Format locked and script drafted.',
          toolCall: {
            name: 'finish_turn',
            input: {
              summary: 'setup done',
              progress: progress('Wrapping up'),
            },
          },
        },
      ],
      art_director: [
        {
          text: 'Locked 16:9 at 1080p.',
          toolCall: {
            name: 'handoff',
            input: {
              to: null,
              reason: 'format set',
              summary: 'Chose 16:9 1080p',
              progress: progress('Locking the format'),
            },
          },
        },
      ],
      screenwriter: [
        {
          toolCall: {
            name: 'get_project_state',
            input: { progress: progress('Reading the board') },
          },
        },
        {
          text: 'Three scenes drafted.',
          toolCall: {
            name: 'handoff',
            input: {
              to: null,
              reason: 'script drafted',
              summary: '3 scenes outlined',
              progress: progress('Handing back'),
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
        text: 'Make a short film about a cat.',
        apiKey: 'test-key',
      },
      { chatModel: () => model }
    );

    expect(result?.lastSeq).toBeGreaterThan(0);
    const seq = trace(await events());

    /* 路由顺序:两位 specialist 依次开工,入群消息先于各自的 subagent_start。 */
    const expectOrder = [
      'agent_joined:supervisor',
      'agent_joined:art_director',
      'start:art_director',
      'tool+:handoff',
      'tool-:handoff:ok',
      'subagent_end',
      'agent_joined:screenwriter',
      'stage:script',
      'start:screenwriter',
      'tool+:get_project_state',
      'tool-:get_project_state:ok',
      'tool+:handoff',
      'subagent_end',
      'token',
      'done',
    ];
    let cursor = -1;
    for (const expected of expectOrder) {
      const at = seq.indexOf(expected, cursor + 1);
      expect({ expected, at, seq }).toMatchObject({
        expected,
        at: expect.any(Number),
      });
      expect(at, `missing or out of order: ${expected}`).toBeGreaterThan(
        cursor
      );
      cursor = at;
    }

    /* 阶段推进只在越段时落(overview 是初段,不重复落)。 */
    expect(seq.filter((s) => s.startsWith('stage:'))).toEqual(['stage:script']);

    /* 快照落列:stage/入群名单读得回来,refs 只有指针。 */
    const snapshot = await readPlanningGraphState(userId, sessionId);
    expect(snapshot.outcome).toBe('ok');
    if (snapshot.outcome === 'ok') {
      expect(snapshot.state.stage).toBe('script');
      expect(snapshot.state.invitedAgents).toEqual([
        'supervisor',
        'art_director',
        'screenwriter',
      ]);
      expect(snapshot.state.pendingGate).toBeNull();
      expect(snapshot.state.refs.storyId).toBe(storyId);
      expect(snapshot.state.specialistNotes.screenwriter).toContain('3 scenes');
    }

    /* 资金纪律:全程零下单。 */
    expect(await jobCount()).toBe(0);
  });

  it('工具子集越权:screenwriter 调 generate_video 被 SDK 拒,execute 从未运行', async () => {
    const model = createScriptedModel({
      supervisor: [
        {
          toolCall: {
            name: 'route_to_specialist',
            input: {
              agent: 'screenwriter',
              stage: 'script',
              task: 'Draft the script',
              progress: progress('Routing to the screenwriter'),
            },
          },
        },
        {
          text: 'Noted — the screenwriter overreached and was refused.',
          toolCall: {
            name: 'finish_turn',
            input: {
              summary: 'overreach refused',
              progress: progress('Wrapping up'),
            },
          },
        },
      ],
      screenwriter: [
        {
          toolCall: {
            name: 'generate_video',
            input: {
              shotId: 'shot_fake',
              prompt: 'a cat jumps',
              progress: progress('Trying to shoot without authorization'),
            },
          },
        },
        {
          text: 'That tool is not mine — handing back.',
          toolCall: {
            name: 'handoff',
            input: {
              to: null,
              reason: 'overreach refused',
              summary: 'generate_video is outside my grant',
              progress: progress('Handing back'),
            },
          },
        },
      ],
    });

    await runDirectorPlanningTurn(
      {
        userId,
        storyId,
        sessionId,
        sessionLastSeq: 0,
        agentModel: 'test/model',
        text: 'Just write the script.',
        apiKey: 'test-key',
      },
      { chatModel: () => model }
    );

    const seq = trace(await events());
    /* 越权工具:subagent_tool_start 落了(用户看得见它试过),end 是失败。 */
    expect(seq).toContain('tool+:generate_video');
    expect(seq).toContain('tool-:generate_video:fail');
    /* acceptJob 计数恒 0:没有任何生成单被受理。 */
    expect(await jobCount()).toBe(0);
    expect(seq.at(-1)).toBe('done');
  });
});

it('unavailable music is absent from the live specialist tools and cannot submit a job', async () => {
  const model = createScriptedModel({
    supervisor: [
      {
        toolCall: {
          name: 'route_to_specialist',
          input: {
            agent: 'sound_designer',
            stage: 'storyboard',
            task: 'Check music options',
            progress: progress('检查配乐'),
          },
        },
      },
    ],
    sound_designer: [
      {
        toolCall: {
          name: 'generate_music',
          input: { prompt: 'rain', progress: progress('配乐') },
        },
      },
      {
        toolCall: {
          name: 'ask_choice',
          input: {
            question: '配乐生成暂不可用，接下来如何处理？',
            options: ['导入已有音频', '暂不配乐，继续剪辑'],
            progress: progress('选择配乐方式'),
          },
        },
      },
    ],
  });
  await runDirectorPlanningTurn(
    {
      userId,
      storyId,
      sessionId,
      sessionLastSeq: 0,
      agentModel: 'test/model',
      text: '继续处理配乐',
      apiKey: 'test-key',
    },
    { chatModel: () => model }
  );
  const calls = model.doStreamCalls;
  const soundCall = calls.find((call) =>
    JSON.stringify(call.prompt).includes('ROLE: sound_designer')
  )!;
  expect(soundCall).toBeDefined();
  expect(
    soundCall.tools?.map((tool) => (tool.type === 'function' ? tool.name : ''))
  ).not.toContain('generate_music');
  expect(JSON.stringify(soundCall.prompt)).toContain(
    'Music generation: unavailable'
  );
  const list = await events();
  expect(
    list.find(
      (event) =>
        event.kind === 'ui_block' &&
        (event.payload as { blockType?: string }).blockType === 'choice'
    )?.payload
  ).toMatchObject({
    options: ['导入已有音频', '暂不配乐，继续剪辑'],
  });
  expect(await jobCount()).toBe(0);
  const quotes = await testDb.execute(sql`SELECT id FROM director_spend_quote`);
  expect(
    Array.isArray(quotes) ? quotes : (quotes as { rows: unknown[] }).rows
  ).toHaveLength(0);
});
