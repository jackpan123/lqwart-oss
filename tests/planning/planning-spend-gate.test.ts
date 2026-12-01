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
 * 扣费确认门的 interrupt → 序列化 → 恢复闭环 + M4 付费执行接线(设计稿
 * §7/§11):
 *
 * 1. storyboard_artist 调 request_spend_confirmation → 报价行落库(pending)+
 *    spend_confirm_gate ui_block + 图在 spend_gate interrupt → 终态
 *    awaiting_user_input,graph_state 快照里 pendingGate 只有指针;
 * 2. **确认前 acceptJob 计数恒 0**(资金纪律口径:job 表恒空);
 * 3. 确认(confirm_spend 三元组)→ 漂移重算通过 → confirmDirectorSpendQuote
 *    → supervisor 把棒交回 storyboard_artist → generate_* 走内核预留链路付费,
 *    **恰好一次**;同一 askId 重放零二次付费(报价早已核销,门不再进);
 * 4. 稍等(dismiss_spend)→ 报价核销为 dismissed,零付费,supervisor 收到
 *    「用户暂不确认」继续规划;
 * 5. 过期 → 同一批按现行价重新报价、重新出卡(新 askId),旧行落 expired;
 * 6. 免确认:确认时带 auto_confirm=true 记工作区级偏好,之后低于阈值且可
 *    预估的报价自动确认 —— 不出卡、不 interrupt,specialist 直接续跑付费。
 */
process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
/*
 * 生成付费走 submitDirectorGeneration → platform-client submitJob(HTTP RPC
 * 到 platform-api /rpc/jobs.accept)。测试里没有 platform-api,把它进程化:
 * 同一acceptJob、同一状态映射(services/platform-api/src/app.ts 冻结表)——
 * 确认前的「acceptJob 计数恒 0」与确认后的「恰好一次付费」都是真账。
 */
vi.mock('@/shared/lib/platform-client', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@/shared/lib/platform-client')>();
  const { acceptJob } = await import('@/platform/kernel/accept');
  return {
    ...original,
    submitJob: async (
      params: Parameters<typeof original.submitJob>[0]
    ): Promise<{ status: number; body: unknown }> => {
      const result = await acceptJob(testDb as never, {
        ownerId: params.ownerId,
        createdByUserId: params.createdByUserId,
        idempotencyKey: params.idempotencyKey,
        capability: params.capability,
        canonicalModelId: params.canonicalModelId,
        input: params.input,
        ...(params.deadlineMs ? { deadlineMs: params.deadlineMs } : {}),
        ...(params.tool ? { tool: params.tool } : {}),
      });
      switch (result.outcome) {
        case 'accepted':
          return {
            status: 202,
            body: { jobId: result.job.id, state: result.job.state },
          };
        case 'duplicate':
          return {
            status: 200,
            body: {
              jobId: result.job.id,
              state: result.job.state,
              duplicate: true,
            },
          };
        case 'insufficient_credits':
          return { status: 402, body: { result: { outcome: result.outcome } } };
        case 'conflict':
          return { status: 409, body: { result: { outcome: result.outcome } } };
        case 'model_unavailable':
          return {
            status: 422,
            body: {
              result: { outcome: result.outcome, reason: result.reason },
            },
          };
        default:
          return { status: 503, body: { result: { outcome: result.outcome } } };
      }
    },
  };
});

const schema = await import('@/config/db/schema.postgres');
const { createDirectorStory } = await import('@/shared/models/director');
const { ensureDirectorAgentSession, listDirectorAgentEvents } = await import(
  '@/shared/models/director-agent'
);
const {
  getDirectorSpendConfirmSettings,
  getDirectorSpendQuoteByAskId,
  updateDirectorSpendConfirmSettings,
} = await import('@/shared/models/director-spend-quote');
const { runDirectorPlanningTurn } = await import('@/platform/planning/runner');
const { readPlanningGraphState } = await import(
  '@/platform/planning/graph-state-store'
);

let userId: string;
let storyId: string;
let sessionId: string;

const progress = (title: string) => ({ title });

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  // In-memory fixture only: exercise the spend gate with an allowed route.
  // No provider is dispatched; production fal routes remain retired.
  await testDb
    .update(schema.canonicalModel)
    .set({ status: 'live' })
    .where(eq(schema.canonicalModel.id, 'gemini-3-pro-image'));
  await testDb
    .update(schema.modelProviderRoute)
    .set({ providerSlug: 'byteplus', enabled: true })
    .where(
      eq(schema.modelProviderRoute.canonicalModelId, 'gemini-3-pro-image')
    );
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
  const created = (await createDirectorStory(userId, {
    brief: 'A short film about a cat.',
  }))!;
  storyId = created.story.id;
  const session = (await ensureDirectorAgentSession(userId, storyId))!;
  sessionId = session.id;
});

const jobCount = async () =>
  (await testDb.select({ id: schema.job.id }).from(schema.job)).length;

const events = () => listDirectorAgentEvents(userId, sessionId, 0);

/** 报价卡事件(spend_confirm_gate ui_block)的读面。 */
function gateBlocks(list: Awaited<ReturnType<typeof events>>) {
  return list
    .filter(
      (event) =>
        event.kind === 'ui_block' &&
        (event.payload as { blockType?: string } | null)?.blockType ===
          'spend_confirm_gate'
    )
    .map(
      (event) =>
        event.payload as {
          askId: string;
          quoteId: string;
          kind: string;
          totalCredits: number;
          items: { credits: number }[];
        }
    );
}

/** 最近一次终态事件。 */
function lastTerminal(list: Awaited<ReturnType<typeof events>>) {
  return list
    .filter((event) =>
      ['awaiting_user_input', 'done', 'stopped', 'error'].includes(event.kind)
    )
    .at(-1);
}

/** 确认/稍等的上行三元组(M6 卡片的提交形状)。 */
function gateAnswer(
  action: 'confirm_spend' | 'dismiss_spend',
  quoteId: string,
  autoConfirm = false
) {
  return {
    modelPromptText: [
      `Action: ${action}`,
      'kind: spend',
      `quote: ${quoteId}`,
      `auto_confirm: ${autoConfirm ? 'true' : 'false'}`,
    ].join('\n'),
    displayText: action === 'confirm_spend' ? '确认' : '稍等一下',
    resumePayload: {
      action,
      values: {
        kind: 'spend',
        quote: quoteId,
        auto_confirm: autoConfirm ? 'true' : 'false',
      },
    },
  };
}

/** 回合里被受理的作业一出现就打成失败终态,等待器下一 tick(~2s)兑现。 */
async function failJobsAsTheyAppear(expected: number) {
  await vi.waitFor(
    async () => {
      expect(await jobCount()).toBeGreaterThanOrEqual(expected);
    },
    { timeout: 30_000, interval: 150 }
  );
  await testDb
    .update(schema.job)
    .set({ state: 'FAILED', errorCode: 'test_abort' })
    .where(sql`${schema.job.state} NOT IN ('FAILED','CANCELED','EXPIRED')`);
}

/** 第一棒:supervisor → storyboard_artist → request_spend_confirmation → interrupt。 */
async function raiseSpendGate() {
  const model = createScriptedModel({
    supervisor: [
      {
        toolCall: {
          name: 'route_to_specialist',
          input: {
            agent: 'storyboard_artist',
            stage: 'storyboard',
            task: 'Render the first frame of shot 1',
            progress: progress('Routing to the storyboard artist'),
          },
        },
      },
    ],
    storyboard_artist: [
      {
        toolCall: {
          name: 'request_spend_confirmation',
          input: {
            items: [
              {
                label: '生成首帧',
                canonicalModelId: 'gemini-3-pro-image',
                capability: 'image.t2i',
                tool: 'generate-image',
                input: { prompt: 'a cat on a windowsill', n: 1 },
              },
            ],
            note: '首镜渲染',
            progress: progress('Requesting spend confirmation'),
          },
        },
      },
    ],
  });
  const turn = await runDirectorPlanningTurn(
    {
      userId,
      storyId,
      sessionId,
      sessionLastSeq: 0,
      agentModel: 'test/model',
      text: 'Shoot the opening frame.',
      apiKey: 'test-key',
    },
    { chatModel: () => model }
  );
  expect(turn).not.toBeNull();
  const block = gateBlocks(await events()).at(-1);
  expect(block).toBeTruthy();
  expect(block!.totalCredits).toBe(195);
  expect(await jobCount()).toBe(0);
  return { block: block!, lastSeq: turn!.lastSeq };
}

/** 确认后的续跑棒:门核销 → supervisor 交棒 → storyboard_artist 付费生成。 */
function confirmedTurnModel(): ReturnType<typeof createScriptedModel> {
  return createScriptedModel({
    supervisor: [
      {
        toolCall: {
          name: 'route_to_specialist',
          input: {
            agent: 'storyboard_artist',
            stage: 'storyboard',
            task: 'Run the confirmed batch now',
            progress: progress('Routing back to the storyboard artist'),
          },
        },
      },
      {
        text: 'The confirmed frame is rendering.',
        toolCall: {
          name: 'finish_turn',
          input: {
            summary: 'confirmed batch submitted',
            progress: progress('Wrapping up'),
          },
        },
      },
    ],
    storyboard_artist: [
      {
        toolCall: {
          name: 'generate_image',
          input: {
            modelSlug: 'gemini-3-pro-image',
            prompt: 'a cat on a windowsill',
            progress: progress('Rendering the confirmed frame'),
          },
        },
      },
      {
        text: 'Frame submitted.',
        toolCall: {
          name: 'handoff',
          input: {
            to: null,
            reason: 'confirmed batch running',
            summary: 'submitted the confirmed first frame',
            progress: progress('Handing back'),
          },
        },
      },
    ],
  });
}

describe('spend gate — M4 付费执行接线', () => {
  it('确认后按冻结价付费恰好一次;同一 askId 重放零二次付费', async () => {
    const { block, lastSeq } = await raiseSpendGate();

    /* 报价行 pending,快照只有指针,确认前 job 恒空。 */
    expect(
      (await getDirectorSpendQuoteByAskId(userId, block.askId))?.status
    ).toBe('pending');
    const snapshot1 = await readPlanningGraphState(userId, sessionId);
    expect(snapshot1.outcome).toBe('ok');
    if (snapshot1.outcome === 'ok') {
      expect(snapshot1.state.pendingGate).toEqual({
        askId: block.askId,
        quoteId: block.quoteId,
        kind: 'spend',
      });
    }
    expect(await jobCount()).toBe(0);

    /* -------- 确认:全新图 + 快照 + gateResume(Command(resume) 语义) -------- */
    const confirmPromise = runDirectorPlanningTurn(
      {
        userId,
        storyId,
        sessionId,
        sessionLastSeq: lastSeq,
        agentModel: 'test/model',
        text: '确认',
        answersAskId: block.askId,
        uiBlock: gateAnswer('confirm_spend', block.quoteId),
        apiKey: 'test-key',
      },
      { chatModel: () => confirmedTurnModel() }
    );
    await failJobsAsTheyAppear(1);
    const confirmed = await confirmPromise;
    expect(confirmed).not.toBeNull();

    /* 报价核销;付费恰好一次(受理价 195 = 快照价);回合 done。 */
    const quote = await getDirectorSpendQuoteByAskId(userId, block.askId);
    expect(quote?.status).toBe('confirmed');
    expect(quote?.totalCredits).toBe(195);
    expect(await jobCount()).toBe(1);
    expect(lastTerminal(await events())?.kind).toBe('done');
    const snapshot2 = await readPlanningGraphState(userId, sessionId);
    if (snapshot2.outcome === 'ok') {
      expect(snapshot2.state.pendingGate).toBeNull();
    }

    /* -------- 重放:同一 askId 同一答案再提交 —— 零二次付费 -------- */
    const replayed = await runDirectorPlanningTurn(
      {
        userId,
        storyId,
        sessionId,
        sessionLastSeq: confirmed!.lastSeq,
        agentModel: 'test/model',
        text: '确认',
        answersAskId: block.askId,
        uiBlock: gateAnswer('confirm_spend', block.quoteId),
        apiKey: 'test-key',
      },
      {
        chatModel: () =>
          createScriptedModel({
            supervisor: [
              {
                text: 'Already confirmed and running.',
                toolCall: {
                  name: 'finish_turn',
                  input: {
                    summary: 'replayed answer, no second charge',
                    progress: progress('Wrapping up'),
                  },
                },
              },
            ],
          }),
      }
    );
    expect(replayed).not.toBeNull();
    expect(await jobCount()).toBe(1);
    expect(
      (await getDirectorSpendQuoteByAskId(userId, block.askId))?.status
    ).toBe('confirmed');
  }, 120_000);

  it('稍等(dismiss_spend):报价核销 dismissed,零付费,supervisor 收到拒绝', async () => {
    const { block, lastSeq } = await raiseSpendGate();

    const dismissed = await runDirectorPlanningTurn(
      {
        userId,
        storyId,
        sessionId,
        sessionLastSeq: lastSeq,
        agentModel: 'test/model',
        text: '稍等一下',
        answersAskId: block.askId,
        uiBlock: gateAnswer('dismiss_spend', block.quoteId),
        apiKey: 'test-key',
      },
      {
        chatModel: () =>
          createScriptedModel({
            supervisor: [
              {
                text: '好的，这批先不跑。你想调整哪里?',
                toolCall: {
                  name: 'finish_turn',
                  input: {
                    summary: 'user declined the quote',
                    progress: progress('Wrapping up'),
                  },
                },
              },
            ],
          }),
      }
    );
    expect(dismissed).not.toBeNull();

    const quote = await getDirectorSpendQuoteByAskId(userId, block.askId);
    expect(quote?.status).toBe('dismissed');
    expect(await jobCount()).toBe(0);
    expect(lastTerminal(await events())?.kind).toBe('done');

    /* 「用户暂不确认」写回了 turnSummary 给 supervisor 继续规划。 */
    const snapshot = await readPlanningGraphState(userId, sessionId);
    expect(snapshot.outcome).toBe('ok');
    if (snapshot.outcome === 'ok') {
      expect(snapshot.state.pendingGate).toBeNull();
      expect(snapshot.state.turnSummary).toContain('declined');
    }
  }, 120_000);

  it('过期报价:确认时按现行价重新报价出卡(新 askId),旧行落 expired', async () => {
    const { block, lastSeq } = await raiseSpendGate();

    /* 报价过期(懒式过期:读面顺带落 expired)。 */
    await testDb.execute(sql`
      UPDATE director_spend_quote
      SET expires_at = now() - interval '1 minute'
      WHERE id = ${block.quoteId}
    `);

    const expiredAnswer = await runDirectorPlanningTurn(
      {
        userId,
        storyId,
        sessionId,
        sessionLastSeq: lastSeq,
        agentModel: 'test/model',
        text: '确认',
        answersAskId: block.askId,
        uiBlock: gateAnswer('confirm_spend', block.quoteId),
        apiKey: 'test-key',
      },
      {
        /* 重报价后图在同一节点重新 interrupt —— 本棒不再调模型。 */
        chatModel: () => createScriptedModel({}),
      }
    );
    expect(expiredAnswer).not.toBeNull();

    /* 旧行 expired,零付费;同一批按现行价出了一张新卡(新 askId)。 */
    const expired = await getDirectorSpendQuoteByAskId(userId, block.askId);
    expect(expired?.status).toBe('expired');
    expect(await jobCount()).toBe(0);

    const blocks = gateBlocks(await events());
    expect(blocks.length).toBe(2);
    const fresh = blocks[1];
    expect(fresh.askId).not.toBe(block.askId);
    expect(fresh.quoteId).not.toBe(block.quoteId);
    expect(fresh.totalCredits).toBe(195);
    const freshQuote = await getDirectorSpendQuoteByAskId(userId, fresh.askId);
    expect(freshQuote?.status).toBe('pending');

    /* 终态仍在等答,等的是新卡;快照 pendingGate 指向新报价。 */
    const terminal = lastTerminal(await events());
    expect(terminal?.kind).toBe('awaiting_user_input');
    expect((terminal?.payload as { askId?: string } | null)?.askId).toBe(
      fresh.askId
    );
    const snapshot = await readPlanningGraphState(userId, sessionId);
    if (snapshot.outcome === 'ok') {
      expect(snapshot.state.pendingGate).toEqual({
        askId: fresh.askId,
        quoteId: fresh.quoteId,
        kind: 'spend',
      });
    }

    /* 新卡确认 → 正常付费一次。 */
    const confirmPromise = runDirectorPlanningTurn(
      {
        userId,
        storyId,
        sessionId,
        sessionLastSeq: expiredAnswer!.lastSeq,
        agentModel: 'test/model',
        text: '确认',
        answersAskId: fresh.askId,
        uiBlock: gateAnswer('confirm_spend', fresh.quoteId),
        apiKey: 'test-key',
      },
      { chatModel: () => confirmedTurnModel() }
    );
    await failJobsAsTheyAppear(1);
    await confirmPromise;
    expect(await jobCount()).toBe(1);
    expect(
      (await getDirectorSpendQuoteByAskId(userId, fresh.askId))?.status
    ).toBe('confirmed');
  }, 120_000);

  it('不再提醒:勾选上行打开本项目图片免确认,后续低于阈值的图片报价不出卡', async () => {
    const { block, lastSeq } = await raiseSpendGate();
    expect(
      (await getDirectorSpendConfirmSettings(userId, storyId)).skipImage
    ).toBe(false);

    /* 确认时带 auto_confirm=true → 报价核销 + 偏好落库。 */
    const confirmPromise = runDirectorPlanningTurn(
      {
        userId,
        storyId,
        sessionId,
        sessionLastSeq: lastSeq,
        agentModel: 'test/model',
        text: '确认',
        answersAskId: block.askId,
        uiBlock: gateAnswer('confirm_spend', block.quoteId, true),
        apiKey: 'test-key',
      },
      { chatModel: () => confirmedTurnModel() }
    );
    await failJobsAsTheyAppear(1);
    const confirmed = await confirmPromise;
    expect(confirmed).not.toBeNull();
    const settings = await getDirectorSpendConfirmSettings(userId, storyId);
    expect(settings).toMatchObject({
      skipImage: true,
      skipVideo: false,
      skipAudio: false,
    });
    expect(await jobCount()).toBe(1);
    /* 冷静期(缺省开,等 10 秒)单独有单测;这里关掉以免拖慢用例。 */
    await updateDirectorSpendConfirmSettings(userId, storyId, {
      cooldownEnabled: false,
    });

    /* 下一棒:同样的报价(195 < 阈值)不再出卡、不 interrupt —— 当场核销,
       specialist 在同一工具循环里直接续跑付费。 */
    const autoModel = createScriptedModel({
      supervisor: [
        {
          toolCall: {
            name: 'route_to_specialist',
            input: {
              agent: 'storyboard_artist',
              stage: 'storyboard',
              task: 'Render the second frame',
              progress: progress('Routing to the storyboard artist'),
            },
          },
        },
        {
          text: 'Second frame is rendering.',
          toolCall: {
            name: 'finish_turn',
            input: {
              summary: 'auto-confirmed batch submitted',
              progress: progress('Wrapping up'),
            },
          },
        },
      ],
      storyboard_artist: [
        {
          toolCall: {
            name: 'request_spend_confirmation',
            input: {
              items: [
                {
                  label: '生成第二帧',
                  canonicalModelId: 'gemini-3-pro-image',
                  capability: 'image.t2i',
                  tool: 'generate-image',
                  input: { prompt: 'a cat by the door', n: 1 },
                },
              ],
              progress: progress('Requesting spend confirmation'),
            },
          },
        },
        {
          toolCall: {
            name: 'generate_image',
            input: {
              modelSlug: 'gemini-3-pro-image',
              prompt: 'a cat by the door',
              progress: progress('Rendering the auto-confirmed frame'),
            },
          },
        },
        {
          text: 'Frame submitted.',
          toolCall: {
            name: 'handoff',
            input: {
              to: null,
              reason: 'auto-confirmed batch running',
              summary: 'submitted the auto-confirmed second frame',
              progress: progress('Handing back'),
            },
          },
        },
      ],
    });
    const autoPromise = runDirectorPlanningTurn(
      {
        userId,
        storyId,
        sessionId,
        sessionLastSeq: confirmed!.lastSeq,
        agentModel: 'test/model',
        text: 'Do the second frame too.',
        apiKey: 'test-key',
      },
      { chatModel: () => autoModel }
    );
    await failJobsAsTheyAppear(2);
    const autoTurn = await autoPromise;
    expect(autoTurn).not.toBeNull();

    /* 零新卡片、零 interrupt:终态直接 done;新报价已是 confirmed;付费一次。 */
    expect(gateBlocks(await events()).length).toBe(1);
    expect(lastTerminal(await events())?.kind).toBe('done');
    expect(await jobCount()).toBe(2);
    const autoQuotes = await testDb.execute(sql`
      SELECT status FROM director_spend_quote
      WHERE user_id = ${userId} AND story_id = ${storyId}
      ORDER BY created_at
    `);
    const rows = Array.isArray(autoQuotes)
      ? autoQuotes
      : (autoQuotes as { rows: { status: string }[] }).rows;
    expect(rows.map((row) => row.status)).toEqual(['confirmed', 'confirmed']);
  }, 120_000);
});
