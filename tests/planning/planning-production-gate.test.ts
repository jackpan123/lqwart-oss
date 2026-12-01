import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';
import { createScriptedModel } from './helpers';

/**
 * 制作启动门(kind:'production_run')的 M4 接线(ADR 0010 §6,设计稿 §7):
 *
 * 1. supervisor 调 request_spend_confirmation 的 production_run 变体 →
 *    整批预算报价卡(预算口径 = remainingDirectorProductionCredits 夹取)+
 *    报价行冻结启动规格(payload)+ 图在 spend_gate interrupt;
 * 2. **确认前 createProductionRun 计数恒 0**(director_production_run 表恒空);
 * 3. 确认 → confirmDirectorSpendQuote → runner 收尾段过命令层
 *    startDirectorProduction(先放回合锁,ADR 0009 §4.4 互斥)—— run 恰好
 *    一个,request_key 按 quote id 派生,快照 refs.productionRunId 落指针;
 * 4. 同一 askId 重放:门不再进;即使再进,request_key 查重也收敛到同一
 *    run —— 幂等,绝不产生第二个 run。图全程不直调 acceptJob。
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
const { saveDirectorShotSpec } = await import(
  '@/shared/models/director-shot-spec'
);
const { getDirectorSpendQuoteByAskId } = await import(
  '@/shared/models/director-spend-quote'
);
const { fetchImageModelCatalog } = await import(
  '@/shared/models/model-catalog'
);
const { fetchVideoModelCatalog } = await import(
  '@/shared/models/video-catalog'
);
const { runDirectorPlanningTurn } = await import('@/platform/planning/runner');
const { readPlanningGraphState } = await import(
  '@/platform/planning/graph-state-store'
);

let userId: string;
let storyId: string;
let sessionId: string;
let shotId: string;
let imageModelSlug: string;
let videoModelSlug: string;
let resolution: string;

const progress = (title: string) => ({ title });

const runRows = () =>
  testDb
    .select({ id: schema.directorProductionRun.id })
    .from(schema.directorProductionRun);

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
  // In-memory fixture only: exercise the spend gate with an allowed route.
  // No provider is dispatched; production fal routes remain retired.
  await testDb
    .update(schema.canonicalModel)
    .set({ status: 'live' })
    .where(eq(schema.canonicalModel.id, 'seedream-4.0'));
  await testDb
    .update(schema.modelProviderRoute)
    .set({ enabled: true })
    .where(
      and(
        eq(schema.modelProviderRoute.canonicalModelId, 'seedream-4.0'),
        eq(schema.modelProviderRoute.providerSlug, 'seedream')
      )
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
    credits: 100_000,
    remainingCredits: 100_000,
    expiresAt: null,
  });
  const created = (await createDirectorStory(userId, {
    brief: 'A short film about a cat.',
  }))!;
  storyId = created.story.id;
  const session = (await ensureDirectorAgentSession(userId, storyId))!;
  sessionId = session.id;

  /* 制作启动的真实前置:一个镜头 + 已存 ShotSpec(命令层要逐镜编译)。 */
  const [scene] = await testDb
    .insert(schema.directorScene)
    .values({
      id: testId('scene'),
      userId,
      storyId,
      sortOrder: 'a0',
    })
    .returning();
  shotId = testId('shot');
  await testDb.insert(schema.directorShot).values({
    id: shotId,
    userId,
    storyId,
    sceneId: scene.id,
    sortOrder: 'a0',
  });
  /* 目录真实投影:挑在测环境里过闸的模型,时长/分辨率跟随目录值域。 */
  const videoModel = (await fetchVideoModelCatalog('video.i2v'))[0];
  expect(videoModel).toBeTruthy();
  videoModelSlug = videoModel.slug;
  resolution = videoModel.resolutions[0];
  const imageModel = (await fetchImageModelCatalog()).createModels.find(
    (model) => model.refImagesMax > 0
  );
  expect(imageModel).toBeTruthy();
  imageModelSlug = imageModel!.slug;
  await saveDirectorShotSpec(userId, shotId, {
    baseRevisionId: null,
    spec: {
      schemaVersion: 1,
      cast: [],
      location: null,
      props: [],
      camera: { framing: 'wide', angle: 'eye level', movement: 'static' },
      action: 'a cat walks in',
      targetDurationMs: videoModel.durations[0] * 1000,
      aspectRatio: '16:9',
      continuity: { mode: 'independent' },
    },
  });
});

const events = () => listDirectorAgentEvents(userId, sessionId, 0);

function productionGateAnswer(quoteId: string) {
  return {
    modelPromptText: [
      'Action: confirm_spend',
      'kind: production_run',
      `quote: ${quoteId}`,
      'auto_confirm: false',
    ].join('\n'),
    displayText: '确认',
    resumePayload: {
      action: 'confirm_spend',
      values: { kind: 'production_run', quote: quoteId, auto_confirm: 'false' },
    },
  };
}

describe('production_run 门 — 整批制作确认后才过命令层', () => {
  it('确认前 createProductionRun 恒 0;确认后恰好一个 run;重放幂等', async () => {
    /* -------- 第一棒:supervisor 出整批预算报价卡 → interrupt -------- */
    const firstModel = createScriptedModel({
      supervisor: [
        {
          toolCall: {
            name: 'request_spend_confirmation',
            input: {
              shotIds: [shotId],
              imageModelSlug,
              videoModelSlug,
              resolution,
              budgetLimit: 5_000,
              note: '整批制作 1 个镜头',
              progress: progress('Requesting production confirmation'),
            },
          },
        },
      ],
    });
    const first = await runDirectorPlanningTurn(
      {
        userId,
        storyId,
        sessionId,
        sessionLastSeq: 0,
        agentModel: 'test/model',
        text: 'Plan approved — start the batch.',
        apiKey: 'test-key',
      },
      { chatModel: () => firstModel }
    );
    expect(first).not.toBeNull();

    const firstEvents = await events();
    const gateBlock = firstEvents
      .map((event) => event.payload as Record<string, unknown> | null)
      .find(
        (payload) =>
          payload?.blockType === 'spend_confirm_gate' &&
          payload?.kind === 'production_run'
      ) as { askId: string; quoteId: string; totalCredits: number } | undefined;
    expect(gateBlock).toBeTruthy();
    expect(gateBlock!.totalCredits).toBe(5_000);

    /* 报价行 pending + 冻结启动规格;终态等这张卡;快照只有指针。 */
    const quote = await getDirectorSpendQuoteByAskId(userId, gateBlock!.askId);
    expect(quote?.status).toBe('pending');
    expect(quote?.kind).toBe('production_run');
    expect(quote?.payload).toMatchObject({
      shotIds: [shotId],
      imageModelSlug,
      videoModelSlug,
      resolution,
      budgetLimit: 5_000,
    });
    const terminal1 = firstEvents
      .filter((event) =>
        ['awaiting_user_input', 'done', 'stopped', 'error'].includes(event.kind)
      )
      .at(-1);
    expect(terminal1?.kind).toBe('awaiting_user_input');
    const snapshot1 = await readPlanningGraphState(userId, sessionId);
    expect(snapshot1.outcome).toBe('ok');
    if (snapshot1.outcome === 'ok') {
      expect(snapshot1.state.pendingGate).toEqual({
        askId: gateBlock!.askId,
        quoteId: gateBlock!.quoteId,
        kind: 'production_run',
      });
    }

    /* 资金纪律:确认前 createProductionRun 计数恒 0。 */
    expect(await runRows()).toHaveLength(0);

    /* -------- 确认:门核销 → runner 收尾段过命令层启动 -------- */
    const second = await runDirectorPlanningTurn(
      {
        userId,
        storyId,
        sessionId,
        sessionLastSeq: first!.lastSeq,
        agentModel: 'test/model',
        text: '确认',
        answersAskId: gateBlock!.askId,
        uiBlock: productionGateAnswer(gateBlock!.quoteId),
        apiKey: 'test-key',
      },
      {
        chatModel: () =>
          createScriptedModel({
            supervisor: [
              {
                text: '制作已启动。',
                toolCall: {
                  name: 'finish_turn',
                  input: {
                    summary: 'production confirmed and started',
                    progress: progress('Wrapping up'),
                  },
                },
              },
            ],
          }),
      }
    );
    expect(second).not.toBeNull();

    const runs = await testDb.select().from(schema.directorProductionRun);
    expect(runs).toHaveLength(1);
    const run = runs[0];
    /* 启动幂等键 = 报价 id 派生;预算 = 卡面冻结数;步骤已排。 */
    expect(run.requestKey).toBe(`agent-quote-${gateBlock!.quoteId}`);
    expect(run.budgetLimit).toBe(5_000);
    expect(
      (await testDb.select().from(schema.directorProductionStep)).length
    ).toBeGreaterThan(0);
    expect(
      (await getDirectorSpendQuoteByAskId(userId, gateBlock!.askId))?.status
    ).toBe('confirmed');

    /* 快照落了 run 指针;事件流里有启动通告;终态 done。 */
    const snapshot2 = await readPlanningGraphState(userId, sessionId);
    if (snapshot2.outcome === 'ok') {
      expect(snapshot2.state.pendingGate).toBeNull();
      expect(snapshot2.state.refs.productionRunId).toBe(run.id);
    }
    const allEvents = await events();
    expect(
      allEvents.some(
        (event) =>
          event.kind === 'status' &&
          String(
            (event.payload as { title?: string } | null)?.title ?? ''
          ).includes('制作运行已启动')
      )
    ).toBe(true);
    expect(
      allEvents
        .filter((event) =>
          ['awaiting_user_input', 'done', 'stopped', 'error'].includes(
            event.kind
          )
        )
        .at(-1)?.kind
    ).toBe('done');

    /* -------- 重放:同一 askId 同一答案再提交 —— 不产生第二个 run -------- */
    const replayed = await runDirectorPlanningTurn(
      {
        userId,
        storyId,
        sessionId,
        sessionLastSeq: second!.lastSeq,
        agentModel: 'test/model',
        text: '确认',
        answersAskId: gateBlock!.askId,
        uiBlock: productionGateAnswer(gateBlock!.quoteId),
        apiKey: 'test-key',
      },
      {
        chatModel: () =>
          createScriptedModel({
            supervisor: [
              {
                text: 'Already started.',
                toolCall: {
                  name: 'finish_turn',
                  input: {
                    summary: 'replayed answer, no second run',
                    progress: progress('Wrapping up'),
                  },
                },
              },
            ],
          }),
      }
    );
    expect(replayed).not.toBeNull();
    expect(await runRows()).toHaveLength(1);
  }, 120_000);
});
