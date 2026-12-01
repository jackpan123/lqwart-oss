/**
 * Director 的对口型(lip-sync)约束与计费层(server-only)。
 *
 * 五模型池(video-forms.ts:1306-1355 LIPSYNC_NEEDS_BY_MODEL / 迁移 0048)
 * 分两种输入形:video+audio(白牌 sync-lipsync-v3、kling-lipsync-v1)与
 * image+audio(creatify-aurora、kling-avatar、omnihuman-1.5)。0086 起全池
 * 按秒计价,所以这里回答两个资金问题:
 *
 * 1. **能不能提交** —— 逐模型约束表(音频/源片秒数包络,数值逐行注出处);
 * 2. **按几秒收** —— `computeLipsyncDuration`:video+audio 按**源视频秒**
 *    (输出全长 = 源片长,且 audio ≤ video + 0.5s 否则拒),image+audio 按
 *
 * durationSec 一律服务端自算,不让模型填 —— 按秒计价的单,模型编的秒数
 * 不是多收就是少收(与 director-media-tools.ts 头注第 3 条同一纪律)。
 */
import 'server-only';

import {
  LIPSYNC_AUDIO_STALE_MS,
  lipSyncAudioRequestSql,
  readLipSyncAudioRequest,
  setLipSyncAudioRequestSql,
} from '@/platform/render/lipsync-audio-cache';
import {
  isKlingLipSyncSize,
  lipSyncAudioPlan,
} from '@/platform/render/lipsync-input';
import { and, eq, isNull, or, sql } from 'drizzle-orm';

import { db } from '@/core/db';
import { directorShotVersion, job, mediaAsset } from '@/config/db/schema';
import { getUuid, md5 } from '@/shared/lib/hash';
import { dispatchDirectorLipSyncInput } from '@/shared/lib/platform-client';

export interface LipSyncConstraint {
  /** 输入形:吃视频还是吃静帧(与 LIPSYNC_NEEDS_BY_MODEL 同一份事实)。 */
  lane: 'video+audio' | 'image+audio';
  audioRange: { min: number; max: number };
  /** 源视频秒数包络(端点实证);image+audio 形为 null。 */
  videoRange: { min: number; max: number } | null;
  /** 计费秒按谁的时长计(0086:输出全长跟着这个维度走)。 */
  billBy: 'video' | 'audio';
  /** 分辨率档收窄的音频上限(omnihuman 的 1080p 档端点只收 <30s)。 */
  audioMaxByResolution?: Record<string, number>;
}

export const LIPSYNC_CONSTRAINTS: Record<string, LipSyncConstraint> = {
  /*
   * 白牌(fal-ai/sync-lipsync/v3,方言 fal/videos.ts:878-888:只吃
   * video_url + audio_url)。音频 3–60s(video-suite data.ts:2468
   * fal $0.40/8s 按输出秒计(0086 定价注)⇒ 计费按源片长。
   */
  'sync-lipsync-v3': {
    lane: 'video+audio',
    audioRange: { min: 3, max: 60 },
    videoRange: null,
    billBy: 'video',
  },
  /*
   * kling-lipsync-v1(…/lipsync/audio-to-video,fal/videos.ts:924-933):
   * 音频 2–60s ≤5MB、源片 mp4/mov ≤100MB 2–10s(端点实证,注在
   * 4/s × 10s 样例 = 40)。
   */
  'kling-lipsync-v1': {
    lane: 'video+audio',
    audioRange: { min: 2, max: 60 },
    videoRange: { min: 2, max: 10 },
    billBy: 'video',
  },
  /*
   * creatify-aurora(image+audio,fal/videos.ts:889-907):音频 1–60s
   */
  'creatify-aurora': {
    lane: 'image+audio',
    audioRange: { min: 1, max: 60 },
    videoRange: null,
    billBy: 'audio',
  },
  /*
   * kling-avatar(image+audio,fal/videos.ts:908-923):音频 2–300s
   * (data.ts:2336;内核 MAX_BILLABLE_SECONDS_BY_CAPABILITY['video.lipsync']
   * = 300 与之同源,accept.ts:125-127)。
   */
  'kling-avatar': {
    lane: 'image+audio',
    audioRange: { min: 2, max: 300 },
    videoRange: null,
    billBy: 'audio',
  },
  /*
   * omnihuman-1.5(image+audio,fal/videos.ts:934-964):音频 3–60s,1080p
   * 档端点只收 <30s(data.ts:2389 lipSyncAudioField(3, 60, {'1080p': 30}),
   * 2026-09-01 OpenAPI 实证)。
   */
  'omnihuman-1.5': {
    lane: 'image+audio',
    audioRange: { min: 3, max: 60 },
    videoRange: null,
    billBy: 'audio',
    audioMaxByResolution: { '1080p': 30 },
  },
};

/**
 * 计费秒数与提交闸,一次算清。
 *
 * video+audio:按**源视频秒**(输出全长 = 源片长),且音频不得长出源片
 * 0.5s 以上(容差吃时长探测的舍入噪声;长出就是结尾一段没人对得上口型)。
 * (0086:「每秒单价 × 音频秒数(向上取整)」)。
 */
export function computeLipsyncDuration(params: {
  slug: string;
  audioSeconds: number;
  videoSeconds?: number;
  resolution?: string;
}): { ok: true; durationSec: number } | { ok: false; message: string } {
  const constraint = LIPSYNC_CONSTRAINTS[params.slug];
  if (!constraint) {
    return {
      ok: false,
      message: `${params.slug} is not a known lip-sync model — pick one from the catalogue's lipSync pool`,
    };
  }
  const audio = params.audioSeconds;
  if (!Number.isFinite(audio) || audio <= 0) {
    return {
      ok: false,
      message:
        'the audio duration is unknown — a per-second lip-sync job cannot be billed without it',
    };
  }
  const resolutionCap = params.resolution
    ? constraint.audioMaxByResolution?.[params.resolution]
    : undefined;
  const audioMax = Math.min(
    constraint.audioRange.max,
    resolutionCap ?? constraint.audioRange.max
  );
  if (audio < constraint.audioRange.min || audio > audioMax) {
    return {
      ok: false,
      message:
        `the audio is ${audio.toFixed(1)}s — ${params.slug} accepts ` +
        `${constraint.audioRange.min}s to ${audioMax}s` +
        (params.resolution ? ` at ${params.resolution}` : ''),
    };
  }
  if (constraint.lane === 'image+audio') {
    return { ok: true, durationSec: Math.max(1, Math.ceil(audio)) };
  }

  const video = params.videoSeconds;
  if (!video || !Number.isFinite(video) || video <= 0) {
    return {
      ok: false,
      message:
        'the source video duration is unknown — a per-second lip-sync job cannot be billed without it',
    };
  }
  const range = constraint.videoRange;
  if (range && (video < range.min || video > range.max)) {
    return {
      ok: false,
      message: `the source video is ${video.toFixed(1)}s — ${params.slug} accepts ${range.min}s to ${range.max}s`,
    };
  }
  if (audio > video + 0.5) {
    return {
      ok: false,
      message:
        `the audio (${audio.toFixed(1)}s) runs past the source video ` +
        `(${video.toFixed(1)}s) — shorten the line or split the shot`,
    };
  }
  return { ok: true, durationSec: Math.max(1, Math.ceil(video)) };
}

/**
 * 默认选型:激活版是视频 → sync-lipsync-v3(video 形的白牌条);静帧 →
 * kling-avatar(image 形里音域最宽:2–300s)。指名条不在活池时按 lane
 * 回落池内第一条;池里一条都没有回 null。
 */
export function defaultLipSyncModel(
  sourceType: 'video' | 'image',
  pool: readonly { slug: string; credits?: number; unit?: string }[],
  preferAffordable = false
): string | null {
  const lane = sourceType === 'video' ? 'video+audio' : 'image+audio';
  if (preferAffordable) {
    const cheapest = pool
      .filter(
        (model) =>
          LIPSYNC_CONSTRAINTS[model.slug]?.lane === lane &&
          model.unit === 'second' &&
          typeof model.credits === 'number' &&
          Number.isFinite(model.credits) &&
          model.credits > 0
      )
      .sort((a, b) => a.credits! - b.credits!)[0];
    if (cheapest) return cheapest.slug;
  }
  const preferred = sourceType === 'video' ? 'sync-lipsync-v3' : 'kling-avatar';
  if (pool.some((model) => model.slug === preferred)) return preferred;
  return (
    pool.find((model) => LIPSYNC_CONSTRAINTS[model.slug]?.lane === lane)
      ?.slug ?? null
  );
}

/** 媒体域前缀(与 director-agent-turn.ts 的 MEDIA_BASE 同一取值)。 */
const MEDIA_BASE = (process.env.NEXT_PUBLIC_MEDIA_BASE_URL ?? '').replace(
  /\/$/,
  ''
);

/** 模型给的音频 URL 必须落在我们自己的媒体域(热链外站 = 导出侧被静默丢弃)。 */
export function isOwnMediaUrl(url: string): boolean {
  return MEDIA_BASE.length > 0 && url.startsWith(`${MEDIA_BASE}/`);
}

function ownMediaR2KeyOf(url: string): string | null {
  if (!isOwnMediaUrl(url)) return null;
  return url.slice(MEDIA_BASE.length + 1);
}

/**
 * 音频时长服务端自算:URL → R2 key → media_asset.duration_ms(产物落库时
 * 已探好的真实时长)。按 ownerId 收口:别人的/外站的 URL 一律读不出来,
 * 调用方据 null 拒单 —— 绝不拿一个编出来的秒数去下按秒计价的单。
 */
export async function probeOwnAudioSeconds(
  userId: string,
  audioUrl: string
): Promise<number | null> {
  const key = ownMediaR2KeyOf(audioUrl);
  if (!key) return null;
  const rows = (await db()
    .select({ durationMs: mediaAsset.durationMs })
    .from(mediaAsset)
    .leftJoin(job, eq(job.id, mediaAsset.jobId))
    .where(
      and(
        eq(mediaAsset.r2Key, key),
        or(
          and(eq(mediaAsset.ownerType, 'user'), eq(mediaAsset.ownerId, userId)),
          eq(job.createdByUserId, userId)
        )
      )
    )
    .limit(1)) as { durationMs: number | null }[];
  const durationMs = rows[0]?.durationMs;
  return typeof durationMs === 'number' && durationMs > 0
    ? durationMs / 1000
    : null;
}

/** Read and prepare the owned immutable version, before any paid reservation.
 * Cached results survive refresh/turn timeout. No AI regeneration or model swap.
 */
export async function prepareDirectorLipSyncVideo(params: {
  userId: string;
  versionId: string;
  modelSlug: string;
  maxWaitMs: number;
  signal: AbortSignal;
}): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
  const read = async () =>
    (
      await db()
        .select({
          resourceUrl: directorShotVersion.resourceUrl,
          resourceMetadata: directorShotVersion.resourceMetadata,
        })
        .from(directorShotVersion)
        .where(
          and(
            eq(directorShotVersion.id, params.versionId),
            eq(directorShotVersion.userId, params.userId),
            eq(directorShotVersion.type, 'video'),
            isNull(directorShotVersion.deletedAt)
          )
        )
        .limit(1)
    )[0];
  const version = await read();
  if (!version || !isOwnMediaUrl(version.resourceUrl))
    return {
      ok: false,
      message: 'Lip-sync requires an owned video version on our media domain',
    };
  const meta = (version.resourceMetadata ?? {}) as Record<string, unknown>;
  if (
    params.modelSlug !== 'kling-lipsync-v1' ||
    isKlingLipSyncSize(meta.width, meta.height)
  )
    return { ok: true, url: version.resourceUrl };
  const cached = (meta.lipsyncInput ?? {}) as Record<string, unknown>;
  const resultOf = (value: Record<string, unknown>) => {
    const expected = `${MEDIA_BASE}/director/lipsync-input/${params.versionId}/kling-v1.mp4`;
    return value.status === 'done' &&
      value.sourceUrl === version.resourceUrl &&
      value.resourceUrl === expected &&
      isKlingLipSyncSize(value.width, value.height)
      ? { ok: true as const, url: expected }
      : null;
  };
  const ready = resultOf(cached);
  if (ready) return ready;
  const isRecent =
    (cached.status === 'queued' || cached.status === 'running') &&
    typeof cached.updatedAt === 'number' &&
    Date.now() - cached.updatedAt < 300_000;
  if (!isRecent) {
    const queued = {
      status: 'queued',
      sourceUrl: version.resourceUrl,
      updatedAt: Date.now(),
    };
    await db()
      .update(directorShotVersion)
      .set({
        resourceMetadata: sql`jsonb_set(coalesce(${directorShotVersion.resourceMetadata}, '{}'::jsonb), '{lipsyncInput}', ${JSON.stringify(queued)}::jsonb)`,
      })
      .where(
        and(
          eq(directorShotVersion.id, params.versionId),
          eq(directorShotVersion.userId, params.userId),
          isNull(directorShotVersion.deletedAt)
        )
      );
    if (!(await dispatchDirectorLipSyncInput(params.versionId))) {
      // Leave a retryable failure rather than a queued row with no task.
      await db()
        .update(directorShotVersion)
        .set({
          resourceMetadata: sql`jsonb_set(${directorShotVersion.resourceMetadata}, '{lipsyncInput,status}', '"failed"'::jsonb)`,
        })
        .where(
          and(
            eq(directorShotVersion.id, params.versionId),
            eq(directorShotVersion.userId, params.userId)
          )
        );
      return {
        ok: false,
        message:
          'The media preparation service is unavailable; no lip-sync credits were reserved',
      };
    }
  }
  const deadline = Date.now() + params.maxWaitMs;
  while (Date.now() < deadline) {
    params.signal.throwIfAborted();
    const row = await read();
    if (!row || row.resourceUrl !== version.resourceUrl)
      return { ok: false, message: 'Source version is no longer available' };
    const state = ((row.resourceMetadata as Record<string, unknown> | null)
      ?.lipsyncInput ?? {}) as Record<string, unknown>;
    const ready = resultOf(state);
    if (ready) return ready;
    if (state.status === 'failed')
      return {
        ok: false,
        message:
          typeof state.error === 'string'
            ? state.error
            : 'Video preparation failed; no lip-sync credits were reserved',
      };
    await new Promise<void>((resolve) => setTimeout(resolve, 2000));
  }
  return {
    ok: false,
    message:
      'Video compatibility preparation is still running. Retry lipsync_shot for this same shot later; the saved preparation will be reused without regenerating footage.',
  };
}

/** Pad short dialogue and align its onset without another TTS job. Originals and
 * VO clips stay unchanged. All callers share this owned-media preparation path. */
export async function prepareDirectorLipSyncAudio(params: {
  userId: string;
  versionId: string;
  audioUrl: string;
  modelSlug: string;
  videoSeconds: number;
  offsetMs: number;
  maxWaitMs: number;
  signal: AbortSignal;
}): Promise<
  | { ok: true; url: string; durationSeconds: number }
  | { ok: false; message: string }
> {
  const read = async () =>
    (
      await db()
        .select()
        .from(directorShotVersion)
        .where(
          and(
            eq(directorShotVersion.id, params.versionId),
            eq(directorShotVersion.userId, params.userId),
            eq(directorShotVersion.type, 'video'),
            isNull(directorShotVersion.deletedAt)
          )
        )
        .limit(1)
    )[0];
  const version = await read();
  const key = ownMediaR2KeyOf(params.audioUrl);
  const [asset] = key
    ? await db()
        .select({ asset: mediaAsset })
        .from(mediaAsset)
        .leftJoin(job, eq(job.id, mediaAsset.jobId))
        .where(
          and(
            eq(mediaAsset.r2Key, key),
            or(
              and(
                eq(mediaAsset.ownerType, 'user'),
                eq(mediaAsset.ownerId, params.userId)
              ),
              eq(job.createdByUserId, params.userId)
            ),
            eq(mediaAsset.state, 'STORED')
          )
        )
        .limit(1)
        .then((rows: Array<{ asset: typeof mediaAsset.$inferSelect }>) =>
          rows.map((row) => row.asset)
        )
    : [];
  const constraint = LIPSYNC_CONSTRAINTS[params.modelSlug];
  if (
    !version ||
    !asset?.durationMs ||
    !asset.contentType.startsWith('audio/') ||
    constraint?.lane !== 'video+audio'
  )
    return {
      ok: false,
      message:
        'Lip-sync preparation requires an owned video and generated dialogue with a measured duration',
    };
  let plan;
  try {
    plan = lipSyncAudioPlan({
      audioSeconds: asset.durationMs / 1000,
      videoSeconds: params.videoSeconds,
      minimumSeconds: constraint.audioRange.min,
      offsetMs: params.offsetMs,
    });
  } catch (e) {
    return {
      ok: false,
      message: e instanceof Error ? e.message : 'Invalid audio timing',
    };
  }
  if (!plan.needed)
    return {
      ok: true,
      url: params.audioUrl,
      durationSeconds: asset.durationMs / 1000,
    };
  const requestKey = md5(
    JSON.stringify([
      asset.id,
      version.resourceUrl,
      plan.offsetMs,
      plan.durationMs,
    ])
  );
  const expected = `${MEDIA_BASE}/director/lipsync-audio/${version.id}/${requestKey}.mp3`;
  const resultOf = (value: Record<string, unknown>) =>
    value.requestKey === requestKey &&
    value.status === 'done' &&
    value.resourceUrl === expected &&
    typeof value.durationSeconds === 'number' &&
    Number.isFinite(value.durationSeconds) &&
    value.durationSeconds >= constraint.audioRange.min &&
    value.durationSeconds * 1000 >= plan.durationMs - 10 &&
    value.durationSeconds * 1000 <= plan.durationMs + 100
      ? {
          ok: true as const,
          url: expected,
          durationSeconds: value.durationSeconds,
        }
      : null;
  const cached = readLipSyncAudioRequest(version.resourceMetadata, requestKey);
  const ready = resultOf(cached);
  if (ready) return ready;
  const recent =
    cached.requestKey === requestKey &&
    ['queued', 'running'].includes(String(cached.status)) &&
    typeof cached.updatedAt === 'number' &&
    Date.now() - cached.updatedAt < LIPSYNC_AUDIO_STALE_MS;
  if (!recent) {
    const queued = {
      status: 'queued',
      requestKey,
      requestId: getUuid(),
      sourceUrl: version.resourceUrl,
      assetId: asset.id,
      offsetMs: plan.offsetMs,
      durationMs: plan.durationMs,
      updatedAt: Date.now(),
    };
    const metadata = directorShotVersion.resourceMetadata;
    const current = lipSyncAudioRequestSql(metadata, requestKey);
    // PostgreSQL re-evaluates this predicate after acquiring the row lock. Two
    // callers for the same key cannot enqueue twice; different keys merge.
    const inserted = await db()
      .update(directorShotVersion)
      .set({
        resourceMetadata: setLipSyncAudioRequestSql(
          metadata,
          requestKey,
          sql`${JSON.stringify(queued)}::jsonb`
        ),
      })
      .where(
        and(
          eq(directorShotVersion.id, version.id),
          eq(directorShotVersion.userId, params.userId),
          eq(directorShotVersion.resourceUrl, version.resourceUrl),
          isNull(directorShotVersion.deletedAt),
          sql`(
            ${current} IS NULL
            OR coalesce(${current}->>'status', '') NOT IN ('done', 'queued', 'running')
            OR (${current}->>'status' IN ('queued', 'running')
              AND (CASE WHEN jsonb_typeof(${current}->'updatedAt') = 'number' THEN (${current}->>'updatedAt')::numeric ELSE 0 END) <= ${Date.now() - LIPSYNC_AUDIO_STALE_MS})
          )`
        )
      )
      .returning({ id: directorShotVersion.id });
    if (
      inserted.length &&
      !(await dispatchDirectorLipSyncInput(version.id, requestKey))
    ) {
      await db()
        .update(directorShotVersion)
        .set({
          resourceMetadata: setLipSyncAudioRequestSql(
            metadata,
            requestKey,
            sql`${JSON.stringify({ ...queued, status: 'failed', error: 'Audio preparation could not be queued', updatedAt: Date.now() })}::jsonb`
          ),
        })
        .where(
          and(
            eq(directorShotVersion.id, version.id),
            eq(directorShotVersion.userId, params.userId),
            eq(directorShotVersion.resourceUrl, version.resourceUrl),
            sql`${current}->>'requestId' = ${queued.requestId}`,
            sql`${current}->>'status' = 'queued'`
          )
        );
      // A dispatch response can be lost after its task was accepted. A worker
      // that already claimed it is never overwritten with a false failure.
    }
  }
  const deadline = Date.now() + params.maxWaitMs;
  while (Date.now() < deadline) {
    params.signal.throwIfAborted();
    const row = await read();
    const state = readLipSyncAudioRequest(row?.resourceMetadata, requestKey);
    if (
      !row ||
      row.resourceUrl !== version.resourceUrl ||
      state.requestKey !== requestKey
    )
      return {
        ok: false,
        message:
          'The source or audio preparation request changed; read the shot again',
      };
    const ready = resultOf(state);
    if (ready) return ready;
    if (state.status === 'done')
      return {
        ok: false,
        message:
          'The cached dialogue preparation does not match its timing receipt; no generation credits were reserved.',
      };
    if (state.status === 'failed')
      return {
        ok: false,
        message:
          typeof state.error === 'string'
            ? state.error
            : 'Audio preparation failed',
      };
    await new Promise<void>((resolve) => setTimeout(resolve, 1000));
  }
  return {
    ok: false,
    message:
      'Dialogue preparation is still running. Retry this same shot and audio; the prepared audio is cached. Do not re-record or slow down the voice.',
  };
}
