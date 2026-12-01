import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createKernelTestDb,
  seedUser,
  testId,
  type KernelTestDb,
} from '../kernel/helpers';
import { createScriptedModel } from './helpers';

/**
 * 影片比例 + 对白语言确定性落库(不靠模型再调一次 set_project_settings)。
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

let userId: string;
let storyId: string;
let sessionId: string;

const progress = (title: string) => ({ title });

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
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
    brief: '一只橘猫在雨夜的便利店门口等主人。',
  }))!;
  storyId = created.story.id;
  sessionId = (await ensureDirectorAgentSession(userId, storyId))!.id;
});

describe('艺术总监开场卡', () => {
  it('落 film_settings 卡并以 awaiting_user_input 收尾', async () => {
    const model = createScriptedModel({
      supervisor: [
        {
          toolCall: {
            name: 'route_to_specialist',
            input: {
              agent: 'art_director',
              stage: 'overview',
              task: 'Open the film settings card',
              progress: progress('安排艺术总监'),
            },
          },
        },
      ],
      art_director: [
        {
          text: '在开始创作之前，先确认一下影片的比例和对白语言～',
          toolCall: {
            name: 'ask_film_settings',
            input: { progress: progress('确认影片设定') },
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
        text: '帮我做一个30秒短片',
        apiKey: 'test-key',
      },
      { chatModel: () => model }
    );
    const events = await listDirectorAgentEvents(userId, sessionId, 0);
    const card = events.find(
      (event) =>
        event.kind === 'ui_block' &&
        (event.payload as { blockType?: string }).blockType === 'film_settings'
    );
    expect(card?.payload).toMatchObject({
      aspectRatios: ['16:9', '9:16', '21:9'],
      languages: expect.arrayContaining(['zh', 'en', 'ja']),
    });
    const textSeq = events.find((e) => e.kind === 'subagent_text')?.seq ?? 0;
    expect(textSeq).toBeGreaterThan(0);
    expect(textSeq).toBeLessThan(card!.seq);
    expect(events.at(-1)?.kind).toBe('awaiting_user_input');
  });

  it('确认并继续 → 影片比例与对白语言落库', async () => {
    const model = createScriptedModel({
      supervisor: [
        {
          toolCall: {
            name: 'finish_turn',
            input: { summary: 'settings saved', progress: progress('收尾') },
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
        text: '信息已确认',
        uiBlock: {
          modelPromptText:
            'Action: confirm_film_settings\naspect_ratio: 9:16\ndialogue_language: en',
          displayText: '信息已确认',
          resumePayload: {
            action: 'confirm_film_settings',
            values: { aspect_ratio: '9:16', dialogue_language: 'en' },
          },
        },
        apiKey: 'test-key',
      },
      { chatModel: () => model }
    );
    const [story] = await testDb
      .select({
        aspectRatio: schema.directorStory.aspectRatio,
        dialogueLanguage: schema.directorStory.dialogueLanguage,
      })
      .from(schema.directorStory)
      .where(eq(schema.directorStory.id, storyId));
    expect(story).toEqual({ aspectRatio: '9:16', dialogueLanguage: 'en' });
  });
});

/**
 * LQW-326:分镜方案卡「确认并继续」→ 模型 / 清晰度 / 方案确定性落
 * director_story.storyboard_plan(0148),不靠模型复述;形状不合法不写。
 */
describe('分镜方案卡', () => {
  const finish = () =>
    createScriptedModel({
      supervisor: [
        {
          toolCall: {
            name: 'finish_turn',
            input: { summary: 'plan saved', progress: progress('收尾') },
          },
        },
      ],
    });
  const answer = (values: Record<string, string>) => ({
    modelPromptText: `Action: confirm_storyboard_plan\n${Object.entries(values)
      .map(([key, value]) => `${key}: ${value}`)
      .join('\n')}`,
    displayText: '信息已确认',
    resumePayload: { action: 'confirm_storyboard_plan', values },
  });
  const storedPlan = async () =>
    (
      await testDb
        .select({ plan: schema.directorStory.storyboardPlan })
        .from(schema.directorStory)
        .where(eq(schema.directorStory.id, storyId))
    )[0]?.plan;

  it('确认并继续 → 多图参考方案落库', async () => {
    await runDirectorPlanningTurn(
      {
        userId,
        storyId,
        sessionId,
        sessionLastSeq: 0,
        agentModel: 'test/model',
        text: '信息已确认',
        uiBlock: answer({
          model: 'seedance-2.5',
          resolution: '720p',
          mode: 'multi_ref',
        }),
        apiKey: 'test-key',
      },
      { chatModel: () => finish() }
    );
    expect(await storedPlan()).toEqual({
      mode: 'multi_ref',
      videoModelSlug: 'seedance-2.5',
      resolution: '720p',
    });
    const { getDirectorStory } = await import('@/shared/models/director');
    expect((await getDirectorStory(userId, storyId))?.storyboardPlan).toEqual({
      mode: 'multi_ref',
      videoModelSlug: 'seedance-2.5',
      resolution: '720p',
    });
  });

  it('未知方案不落库,story 仍按逐镜处理', async () => {
    await runDirectorPlanningTurn(
      {
        userId,
        storyId,
        sessionId,
        sessionLastSeq: 0,
        agentModel: 'test/model',
        text: '信息已确认',
        uiBlock: answer({
          model: 'seedance-2.5',
          resolution: '720p',
          mode: 'panorama',
        }),
        apiKey: 'test-key',
      },
      { chatModel: () => finish() }
    );
    expect(await storedPlan()).toBeNull();
  });
});

describe('分镜方案卡的模型列表', () => {
  it('只给有参考能力的文生模型带上多图参考清晰度,默认 policy 模型', async () => {
    const { createAskStoryboardPlanTool } = await import(
      '@/shared/models/agent-tools/stage-cards'
    );
    const pushEvent = vi.fn();
    const entry = (slug: string, name: string) => ({
      slug,
      name,
      credits: 1,
      unit: 'second',
      durations: [5],
      resolutions: ['480p', '720p'],
    });
    const ctx = {
      production: null,
      state0: { story: { renderTier: null } },
      pools: {
        i2v: [entry('seedance-2.5', 'Seedance 2.5')],
        t2v: [
          {
            ...entry('seedance-2.5', 'Seedance 2.5'),
            reference: {
              maxImages: 30,
              resolutions: ['480p', '720p'],
              durations: [5],
            },
          },
          entry('vidu-q4', 'Vidu Q4'),
        ],
      },
      pushEvent,
      messageId: 'm1',
      commit: vi.fn(async () => undefined),
      askIds: [] as string[],
      terminateTurn: vi.fn(),
    };
    await createAskStoryboardPlanTool(
      ctx as unknown as Parameters<typeof createAskStoryboardPlanTool>[0]
    ).execute({ progress: progress('确认分镜方案') }, { toolCallId: 't' });
    expect(pushEvent.mock.calls[0][0].payload).toMatchObject({
      blockType: 'storyboard_plan',
      defaultModelSlug: 'seedance-2.5',
      models: [
        {
          slug: 'seedance-2.5',
          referenceResolutions: ['480p', '720p'],
        },
        { slug: 'vidu-q4' },
      ],
    });
    expect(
      pushEvent.mock.calls[0][0].payload.models[1].referenceResolutions
    ).toBeUndefined();
    /* 宫格图从分镜图出视频:只有图生池里的模型带清晰度,只能文生的给空数组。 */
    expect(
      pushEvent.mock.calls[0][0].payload.models.map(
        (model: { imageResolutions: string[] }) => model.imageResolutions
      )
    ).toEqual([['480p', '720p'], []]);
  });

  it('没有模型能按参考图或分镜图出视频时不出卡', async () => {
    const { createAskStoryboardPlanTool } = await import(
      '@/shared/models/agent-tools/stage-cards'
    );
    const pushEvent = vi.fn();
    const ctx = {
      production: null,
      state0: { story: { renderTier: null } },
      pools: {
        i2v: [],
        t2v: [
          {
            slug: 'vidu-q4',
            name: 'Vidu Q4',
            credits: 1,
            unit: 'second',
            durations: [5],
            resolutions: ['720p'],
          },
        ],
      },
      pushEvent,
      messageId: 'm1',
      commit: vi.fn(async () => undefined),
      askIds: [] as string[],
      terminateTurn: vi.fn(),
    };
    const result = await createAskStoryboardPlanTool(
      ctx as unknown as Parameters<typeof createAskStoryboardPlanTool>[0]
    ).execute({ progress: progress('确认分镜方案') }, { toolCallId: 't' });
    expect(result).toMatchObject({ ok: false, error: 'unavailable' });
    expect(pushEvent).not.toHaveBeenCalled();
  });
});
