/**
 * Director 语音转写(Auto captions 的服务端半边,0109 批)。
 *
 * 两个函数:
 * - submitDirectorTranscribe:把一条时间线 clip(视频轨镜头 / bgm / vo 资源)
 *   包成一单 whisper-1 转写(submitDirectorGeneration → 内核预留链),
 *   逐 clip 一单。job.input 的 toolParams 里钉 directorClipId,读面靠它
 *   把整段源媒体的词级转写裁回这条 clip 的时间轴窗口。
 * - readDirectorTranscript:属主校验后读 jobAttempt.responseSnapshot 里的
 *   transcript(fal 适配器在 get() 里归一化好的词级数组),按 clip 实时
 *   位置归组 + 偏移出 cue —— 读**活** clip 是有意的:转跑期间用户拖了
 *   clip,字幕落在 clip 的**当前**位置,而不是下单那一刻的旧位置。
 *
 * 计价:Whisper 接收完整源 URL,按自有资产元数据或服务端探测的完整源
 * 时长计费(迁移 0109,unit=second)。剪辑片段的 trim/speed 只决定字幕
 * 回落的位置,不冒充源素材长度。未知或超过 600 秒的源在预留前拒绝。

 */
import 'server-only';

import { and, desc, eq, isNull } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  directorClip,
  directorShot,
  directorShotVersion,
  job,
  jobAttempt,
} from '@/config/db/schema';
import { probeMediaDuration } from '@/shared/lib/media-duration-probe';
import {
  cuesForClip,
  type CaptionCue,
  type TranscriptWord,
} from '@/shared/lib/subtitles/cues';

import { probeOwnAudioSeconds } from './director-lipsync';
import {
  submitDirectorGeneration,
  type DirectorSubmitOutcome,
} from './director-media-tools';

export const DIRECTOR_TRANSCRIBE_TOOL = 'transcribe-audio';
export const DIRECTOR_TRANSCRIBE_MODEL = 'whisper-1';

/** 与内核 / 表单层的 600s 同表(见头注);导出给路由做入参收口。 */
export const DIRECTOR_TRANSCRIBE_MAX_SECONDS = 600;

interface ClipRow {
  id: string;
  trackId: string;
  kind: string;
  shotId: string | null;
  resourceUrl: string | null;
  timelineStartMs: number;
  durationMs: number | null;
  sourceInMs: number | null;
  sourceOutMs: number | null;
  speed: number;
}

async function loadClip(
  userId: string,
  storyId: string,
  clipId: string
): Promise<ClipRow | null> {
  const rows = (await db()
    .select({
      id: directorClip.id,
      trackId: directorClip.trackId,
      kind: directorClip.kind,
      shotId: directorClip.shotId,
      resourceUrl: directorClip.resourceUrl,
      timelineStartMs: directorClip.timelineStartMs,
      durationMs: directorClip.durationMs,
      sourceInMs: directorClip.sourceInMs,
      sourceOutMs: directorClip.sourceOutMs,
      speed: directorClip.speed,
    })
    .from(directorClip)
    .where(
      and(
        eq(directorClip.id, clipId),
        eq(directorClip.userId, userId),
        eq(directorClip.storyId, storyId),
        isNull(directorClip.deletedAt)
      )
    )
    .limit(1)) as ClipRow[];
  return rows[0] ?? null;
}

/** shot clip → 激活版本的资源 URL(悬空镜头 / 非视频版 / 缺 URL 都回 null)。 */
async function shotActiveVideoUrl(
  userId: string,
  shotId: string
): Promise<string | null> {
  const shots = (await db()
    .select({ activeVersionId: directorShot.activeVersionId })
    .from(directorShot)
    .where(
      and(
        eq(directorShot.id, shotId),
        eq(directorShot.userId, userId),
        isNull(directorShot.deletedAt)
      )
    )
    .limit(1)) as { activeVersionId: string | null }[];
  const activeVersionId = shots[0]?.activeVersionId;
  if (!activeVersionId) return null;
  const versions = (await db()
    .select({
      type: directorShotVersion.type,
      resourceUrl: directorShotVersion.resourceUrl,
    })
    .from(directorShotVersion)
    .where(
      and(
        eq(directorShotVersion.id, activeVersionId),
        eq(directorShotVersion.userId, userId),
        isNull(directorShotVersion.deletedAt)
      )
    )
    .limit(1)) as { type: string; resourceUrl: string }[];
  const version = versions[0];
  if (!version || version.type !== 'video') return null;
  return version.resourceUrl;
}

/** clip 的播放时长(秒),[1,600] 钳位;算不出回 null(拒单,不瞎猜)。 */
function clipDurationSec(clip: ClipRow): number | null {
  const ms =
    clip.durationMs ??
    (clip.sourceOutMs != null
      ? clip.sourceOutMs - (clip.sourceInMs ?? 0)
      : null);
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return null;
  return Math.min(
    Math.max(Math.ceil(ms / 1000), 1),
    DIRECTOR_TRANSCRIBE_MAX_SECONDS
  );
}

export async function submitDirectorTranscribe(params: {
  userId: string;
  storyId: string;
  clipId: string;
  /** whisper 语言枚举(ISO-639-1;'auto'/缺省 = 端点自动检测)。 */
  language?: string;
  /** 识别提示(角色名 / 术语拼写),透传到端点的 prompt。 */
  promptHint?: string;
  idempotencySeed?: string;
}): Promise<DirectorSubmitOutcome> {
  const { userId, storyId, clipId } = params;
  const clip = await loadClip(userId, storyId, clipId);
  if (!clip) {
    return { ok: false, error: 'not_found', message: `unknown clip ${clipId}` };
  }

  const isVideoTrack = clip.trackId.endsWith(':video');
  /* 视频轨镜头取激活版的 URL;音频轨(bgm/vo)资源 clip 用自带的 resourceUrl。 */
  const url =
    clip.kind === 'shot' && isVideoTrack
      ? clip.shotId
        ? await shotActiveVideoUrl(userId, clip.shotId)
        : null
      : clip.kind === 'resource'
        ? clip.resourceUrl
        : null;
  if (!url) {
    return {
      ok: false,
      error: 'invalid_input',
      message:
        'clip has no transcribable media (dangling shot or missing resource url)',
    };
  }

  if (clipDurationSec(clip) === null) {
    return {
      ok: false,
      error: 'invalid_input',
      message: 'clip has no known duration — cannot bill a per-second job',
    };
  }

  // Whisper receives the complete URL, so billing must use the full source.
  // Clip trim/speed only affect placement of the returned caption cues.
  let sourceSeconds = await probeOwnAudioSeconds(userId, url);
  if (sourceSeconds === null) {
    const measured = await probeMediaDuration(url, {
      mediaBaseUrl:
        process.env.NEXT_PUBLIC_MEDIA_BASE_URL ?? '',
      totalBudgetMs: 8000,
    });
    if (!measured.ok)
      return {
        ok: false,
        error: 'invalid_input',
        message:
          'source duration could not be verified — no transcription was submitted',
      };
    sourceSeconds = measured.seconds;
  }
  if (
    !Number.isFinite(sourceSeconds) ||
    sourceSeconds <= 0 ||
    sourceSeconds > DIRECTOR_TRANSCRIBE_MAX_SECONDS
  ) {
    return {
      ok: false,
      error: 'invalid_input',
      message: 'transcription source must be between 1 and 600 seconds',
    };
  }
  const durationSec = Math.max(1, Math.ceil(sourceSeconds));

  return submitDirectorGeneration({
    userId,
    storyId,
    tool: DIRECTOR_TRANSCRIBE_TOOL,
    modelSlug: DIRECTOR_TRANSCRIBE_MODEL,
    durationSec,
    /* 不是 agent 回合:不留回合准入门槛,余额够这一单就行。 */
    reserveCredits: 0,
    idempotencySeed: params.idempotencySeed,
    input: {
      prompt: '',
      /* 视频源送 videoUrl、音频源送 audioUrl(方言层都落进 audio_url)。 */
      ...(isVideoTrack ? { videoUrl: url } : { audioUrl: url }),
      toolParams: {
        ...(params.language ? { language: params.language } : {}),
        ...(params.promptHint ? { promptHint: params.promptHint } : {}),
        directorClipId: clipId,
      },
    },
  });
}

/** readDirectorTranscript 的回执;cues 已按 clip 当前窗口偏移。 */
export interface DirectorTranscript {
  cues: CaptionCue[];
  language: string | null;
  text: string;
}

/**
 * 读一条转写单的产物。属主收口在 where(job.owner_id = userId);
 * 还要求 job.input 里的 directorStoryId 与路径上的 story 对得上 ——
 * 不然知道 jobId 就能用别的 story 的 id 把转写读走。
 * 返回 null:单不在 / 不属于这条 story / 还没成功终态 / clip 已删。
 */
export async function readDirectorTranscript(
  userId: string,
  storyId: string,
  jobId: string
): Promise<DirectorTranscript | null> {
  const jobs = (await db()
    .select({ input: job.input, state: job.state })
    .from(job)
    .where(and(eq(job.id, jobId), eq(job.ownerId, userId)))
    .limit(1)) as { input: string; state: string }[];
  const row = jobs[0];
  if (!row || row.state !== 'SUCCEEDED') return null;

  let input: Record<string, unknown> = {};
  try {
    input = JSON.parse(row.input) as Record<string, unknown>;
  } catch {
    return null;
  }
  const toolParams =
    input.toolParams && typeof input.toolParams === 'object'
      ? (input.toolParams as Record<string, unknown>)
      : {};
  if (toolParams.directorStoryId !== storyId) return null;
  const clipId =
    typeof toolParams.directorClipId === 'string'
      ? toolParams.directorClipId
      : null;
  if (!clipId) return null;

  const attempts = (await db()
    .select({ responseSnapshot: jobAttempt.responseSnapshot })
    .from(jobAttempt)
    .where(and(eq(jobAttempt.jobId, jobId), eq(jobAttempt.state, 'SUCCEEDED')))
    .orderBy(desc(jobAttempt.attemptNo))
    .limit(1)) as { responseSnapshot: string | null }[];
  const snapshotRaw = attempts[0]?.responseSnapshot;
  if (!snapshotRaw) return null;

  let snapshot: Record<string, unknown>;
  try {
    snapshot = JSON.parse(snapshotRaw) as Record<string, unknown>;
  } catch {
    return null;
  }
  const transcript =
    snapshot.transcript && typeof snapshot.transcript === 'object'
      ? (snapshot.transcript as Record<string, unknown>)
      : null;
  if (!transcript) return null;
  const words: TranscriptWord[] = Array.isArray(transcript.words)
    ? (transcript.words as TranscriptWord[]).filter(
        (w) =>
          typeof w?.startMs === 'number' &&
          typeof w?.endMs === 'number' &&
          typeof w?.text === 'string'
      )
    : [];
  const text = typeof transcript.text === 'string' ? transcript.text : '';
  const language =
    typeof transcript.language === 'string' ? transcript.language : null;

  const clip = await loadClip(userId, storyId, clipId);
  if (!clip) return null;
  return {
    cues: cuesForClip(words, clip),
    language,
    text,
  };
}
