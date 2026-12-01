import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  segmentVideoReferences,
  type DirectorPlannedShot,
} from '@/shared/contracts/director-scene-plan';
import type {
  DirectorToolContext,
  VideoPoolEntry,
} from '@/shared/models/agent-tools/common';
import { segmentFingerprint } from '@/shared/models/director-segment-quote';

/**
 * LQW-326 多图参考分镜段出片(generate_video 的 multi_ref 分支):参考图 = 段
 * 计划里服务端解析的场景 / 角色主图,提示词 = 映射头 + 段视频提示词,走
 * create-video 参考图位;模型无参考能力在受理前失败,不预留;逐镜路径不变。
 */
process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';
const mocks = vi.hoisted(() => ({
  validatePlan: vi.fn(),
  submit: vi.fn(),
  landShot: vi.fn(),
  quote: vi.fn(),
  board: vi.fn(),
}));
vi.mock('@/shared/models/director-spend-quote', () => ({
  getDirectorSegmentQuote: mocks.quote,
}));
vi.mock('@/shared/models/director-board', () => ({
  getDirectorBoard: mocks.board,
  reconcileDirectorGenerations: vi.fn(),
}));
vi.mock('@/core/db', () => ({ db: () => ({}) }));
vi.mock('@/shared/models/director-scene-plan', () => ({
  validateDirectorPlannedShot: mocks.validatePlan,
}));
vi.mock('@/shared/models/director-media-tools', () => ({
  submitDirectorGeneration: mocks.submit,
  landShotVersionFromJob: mocks.landShot,
  landTrackClipFromJob: vi.fn(),
}));

const { createGenerateVideoTool } = await import(
  '@/shared/models/agent-tools/media-generate'
);

const progress = { title: '生成分镜视频' };

const seedance: VideoPoolEntry = {
  slug: 'seedance-2.5',
  name: 'Seedance 2.5',
  credits: 708,
  unit: 'second',
  durations: [4, 5, 8, 12, 15],
  resolutions: ['480p', '720p'],
  aspectRatios: ['16:9', '9:16'],
  reference: {
    maxImages: 30,
    resolutions: ['480p', '720p'],
    durations: [4, 5, 8, 12, 15],
  },
};
const plain: VideoPoolEntry = {
  slug: 'vidu-q4',
  name: 'Vidu Q4',
  credits: 50,
  unit: 'second',
  durations: [5, 8],
  resolutions: ['720p'],
};

const segmentShot: DirectorPlannedShot = {
  shotId: 'seg1',
  purpose: 'onscreen_dialogue',
  startMs: 0,
  endMs: 15_000,
  dialogueClipIds: [],
  referenceVersionIds: [],
  characters: [],
  entryAction: '林晚擦拭柜台',
  exitAction: '老陈搭话',
  segment: {
    cuts: [
      { index: 1, framing: '全景', camera: '固定', action: '林晚擦拭柜台' },
    ],
    durationSec: 15,
    videoPrompt:
      '【本段状态变化】\n林晚在雨夜等待。\n\n镜头1：\n林晚擦拭柜台。',
    referenceImages: [
      {
        role: 'scene',
        anchorId: 'store',
        name: '“晚安”便利店内部',
        url: 'https://media.test/store.png',
      },
      {
        role: 'character',
        anchorId: 'lin',
        name: '林晚',
        url: 'https://media.test/lin.png',
      },
      {
        role: 'character',
        anchorId: 'chen',
        name: '老陈',
        url: 'https://media.test/chen.png',
      },
      {
        role: 'scene_view',
        anchorId: 'store',
        name: '“晚安”便利店内部',
        url: 'https://media.test/store-views.png',
      },
    ],
  },
};

function context(
  plan: { mode: 'multi_ref' | 'grid'; videoModelSlug: string } | null,
  pools: VideoPoolEntry[] = [seedance, plain]
) {
  const spend = vi.fn();
  const ctx = {
    userId: 'u1',
    storyId: 'story',
    messageId: 'm1',
    approvedSpendQuoteId: 'quote1',
    signal: new AbortController().signal,
    production: null,
    state0: {
      story: {
        id: 'story',
        projectId: 'p',
        title: '雨夜车站',
        brief: '',
        aspectRatio: '16:9',
        renderTier: null,
        dialogueLanguage: 'zh',
        styleId: null,
        storyboardPlan: plan ? { ...plan, resolution: '720p' } : null,
      },
    },
    pools: { t2v: pools, i2v: pools },
    budgetMs: (ms: number) => ms,
    waiter: {
      wait: vi.fn(async () => ({
        terminal: true,
        status: 'SUCCEEDED',
        assets: [
          {
            url: 'https://media.test/seg1.mp4',
            contentType: 'video/mp4',
            durationMs: 15_000,
            width: 1280,
            height: 720,
          },
        ],
      })),
    },
    stillRendering: new Set<string>(),
    askIds: [],
    getAspectLock: () => '16:9',
    setAspectLock: vi.fn(),
    terminateTurn: vi.fn(),
    commit: vi.fn(async () => undefined),
    pushEvent: vi.fn(),
    recordSpend: spend,
    dropSpend: vi.fn(),
    failSubmit: vi.fn(async (_outcome: unknown, note: string) => ({
      ok: false,
      error: 'submit_failed',
      message: note,
    })),
    emitMedia: vi.fn(),
    emitMediaKeys: vi.fn(),
    settling: vi.fn(),
  } as unknown as DirectorToolContext;
  return { ctx, spend };
}

beforeEach(() => {
  mocks.board.mockResolvedValue({
    scenes: [{ shots: [{ id: 'seg1', versions: [] }] }],
  });
  mocks.quote.mockResolvedValue({
    id: 'quote1',
    status: 'confirmed',
    items: [
      {
        canonicalModelId: 'seedance-2.5',
        input: {
          resolution: '720p',
          directorSegment: {
            shotId: 'seg1',
            versionIds: [],
            aspectRatio: '16:9',
            fingerprint: segmentFingerprint(segmentShot.segment!),
          },
        },
      },
    ],
  });
  mocks.validatePlan.mockReset();
  mocks.submit.mockReset();
  mocks.landShot.mockReset();
  mocks.submit.mockResolvedValue({
    ok: true,
    jobId: 'job1',
    modelName: 'Seedance 2.5',
  });
  mocks.landShot.mockResolvedValue({
    versionId: 'v1',
    active: true,
    placement: 'active',
    activationReason: 'first',
  });
});

describe('generate_video on a multi-reference storyboard segment', () => {
  it.each(['pending', 'dismissed', 'expired'])(
    'never submits against a %s quote',
    async (status) => {
      mocks.validatePlan.mockResolvedValue({
        ok: true,
        planned: true,
        mode: 'multi_ref',
        shot: segmentShot,
      });
      mocks.quote.mockResolvedValue({ id: 'quote1', status, items: [] });
      const { ctx } = context({
        mode: 'multi_ref',
        videoModelSlug: 'seedance-2.5',
      });
      expect(
        await createGenerateVideoTool(ctx).execute(
          { prompt: 'x', shotId: 'seg1', durationSec: 15, progress },
          { toolCallId: 'tc' }
        )
      ).toMatchObject({ ok: false, error: 'confirmation_required' });
      expect(mocks.submit).not.toHaveBeenCalled();
    }
  );

  it('cannot reuse a historical approval in a new user turn', async () => {
    mocks.validatePlan.mockResolvedValue({
      ok: true,
      planned: true,
      mode: 'multi_ref',
      shot: segmentShot,
    });
    const { ctx } = context({
      mode: 'multi_ref',
      videoModelSlug: 'seedance-2.5',
    });
    ctx.approvedSpendQuoteId = undefined;
    const result = await createGenerateVideoTool(ctx).execute(
      { shotId: 'seg1', prompt: 'ignored', durationSec: 15, progress },
      { toolCallId: 'tc' }
    );
    expect(result).toMatchObject({ ok: false, error: 'confirmation_required' });
    expect(mocks.submit).not.toHaveBeenCalled();
  });
  it('refuses a replay after the approved segment has received a video', async () => {
    mocks.validatePlan.mockResolvedValue({
      ok: true,
      planned: true,
      mode: 'multi_ref',
      shot: segmentShot,
    });
    mocks.board.mockResolvedValue({
      scenes: [
        {
          shots: [
            { id: 'seg1', versions: [{ id: 'new-video', type: 'video' }] },
          ],
        },
      ],
    });
    const { ctx } = context({
      mode: 'multi_ref',
      videoModelSlug: 'seedance-2.5',
    });
    expect(
      await createGenerateVideoTool(ctx).execute(
        { prompt: 'x', shotId: 'seg1', durationSec: 15, progress },
        { toolCallId: 'tc' }
      )
    ).toMatchObject({ ok: false, error: 'already_generated' });
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it('refuses content changed after approval', async () => {
    mocks.validatePlan.mockResolvedValue({
      ok: true,
      planned: true,
      mode: 'multi_ref',
      shot: {
        ...segmentShot,
        segment: { ...segmentShot.segment, videoPrompt: 'changed' },
      },
    });
    const { ctx } = context({
      mode: 'multi_ref',
      videoModelSlug: 'seedance-2.5',
    });
    expect(
      await createGenerateVideoTool(ctx).execute(
        { prompt: 'x', shotId: 'seg1', durationSec: 15, progress },
        { toolCallId: 'tc' }
      )
    ).toMatchObject({ ok: false, error: 'confirmation_required' });
    expect(mocks.submit).not.toHaveBeenCalled();
  });
  it('shoots the segment from reference images with the mapping header and the plan model', async () => {
    mocks.validatePlan.mockResolvedValue({
      ok: true,
      planned: true,
      mode: 'multi_ref',
      shot: segmentShot,
    });
    const { ctx, spend } = context({
      mode: 'multi_ref',
      videoModelSlug: 'seedance-2.5',
    });
    const result = await createGenerateVideoTool(ctx).execute(
      { prompt: 'ignored', shotId: 'seg1', durationSec: 5, progress },
      { toolCallId: 'tc1' }
    );
    expect(result).toMatchObject({
      ok: true,
      shotId: 'seg1',
      versionId: 'v1',
      segment: { durationSec: 15, references: 3 },
    });
    expect(mocks.submit).toHaveBeenCalledTimes(1);
    const call = mocks.submit.mock.calls[0][0];
    expect(call).toMatchObject({
      shotId: 'seg1',
      tool: 'create-video',
      modelSlug: 'seedance-2.5',
      durationSec: 15,
      referenceImageUrls: [
        'https://media.test/store.png',
        'https://media.test/lin.png',
        'https://media.test/chen.png',
      ],
      input: { resolution: '720p', aspectRatio: '16:9' },
    });
    expect(call.input.imageUrls).toBeUndefined();
    const refs = segmentVideoReferences(
      segmentShot.segment!.referenceImages!,
      30
    );
    expect(call.input.prompt).toBe(
      refs.ok ? `${refs.header}\n${segmentShot.segment!.videoPrompt}` : ''
    );
    expect(call.idempotencySeed).toBe('segment-quote:quote1:seg1');
    expect(spend).toHaveBeenCalledTimes(1);
  });

  it('fails before acceptance when the chosen model cannot take reference images', async () => {
    mocks.validatePlan.mockResolvedValue({
      ok: true,
      planned: true,
      mode: 'multi_ref',
      shot: segmentShot,
    });
    const { ctx, spend } = context({
      mode: 'multi_ref',
      videoModelSlug: 'vidu-q4',
    });
    expect(
      await createGenerateVideoTool(ctx).execute(
        { prompt: 'x', shotId: 'seg1', durationSec: 15, progress },
        { toolCallId: 'tc2' }
      )
    ).toMatchObject({ ok: false, error: 'unavailable' });
    expect(mocks.submit).not.toHaveBeenCalled();
    expect(spend).not.toHaveBeenCalled();
  });

  it('refuses a starting frame, a missing video prompt, or a substituted engine without submitting', async () => {
    const { ctx } = context({
      mode: 'multi_ref',
      videoModelSlug: 'seedance-2.5',
    });
    const tool = createGenerateVideoTool(ctx);
    mocks.validatePlan.mockResolvedValue({
      ok: true,
      planned: true,
      mode: 'multi_ref',
      shot: segmentShot,
    });
    expect(
      await tool.execute(
        {
          prompt: 'x',
          shotId: 'seg1',
          durationSec: 15,
          imageUrl: 'https://media.test/frame.png',
          progress,
        },
        { toolCallId: 'tc3' }
      )
    ).toMatchObject({ ok: false, error: 'invalid_input' });
    expect(
      await tool.execute(
        {
          prompt: 'x',
          shotId: 'seg1',
          durationSec: 15,
          modelSlug: 'vidu-q4',
          progress,
        },
        { toolCallId: 'tc4' }
      )
    ).toMatchObject({ ok: false, error: 'invalid_input' });
    mocks.validatePlan.mockResolvedValue({
      ok: true,
      planned: true,
      mode: 'multi_ref',
      shot: {
        ...segmentShot,
        segment: { ...segmentShot.segment!, videoPrompt: undefined },
      },
    });
    expect(
      await tool.execute(
        { prompt: 'x', shotId: 'seg1', durationSec: 15, progress },
        { toolCallId: 'tc5' }
      )
    ).toMatchObject({ ok: false, error: 'invalid_input' });
    expect(mocks.submit).not.toHaveBeenCalled();
  });

  it('leaves per-shot planned shots on the starting-frame path', async () => {
    const perShot: DirectorPlannedShot = {
      ...segmentShot,
      shotId: 'shot1',
      referenceVersionIds: ['frame1'],
      segment: undefined,
    };
    mocks.validatePlan.mockResolvedValue({
      ok: true,
      planned: true,
      mode: 'per_shot',
      shot: perShot,
    });
    const { ctx } = context(null);
    await createGenerateVideoTool(ctx).execute(
      {
        prompt: 'A rainy night',
        shotId: 'shot1',
        durationSec: 5,
        imageUrl: 'https://media.test/frame.png',
        modelSlug: 'seedance-2.5',
        progress,
      },
      { toolCallId: 'tc6' }
    );
    expect(mocks.submit).toHaveBeenCalledTimes(1);
    const call = mocks.submit.mock.calls[0][0];
    expect(call).toMatchObject({
      tool: 'animate-video',
      durationSec: 5,
      input: { imageUrls: ['https://media.test/frame.png'] },
    });
    expect(call.referenceImageUrls).toBeUndefined();
    expect(call.input.prompt).toContain(
      'Scene blocking (preserve throughout this shot):'
    );
  });
});
