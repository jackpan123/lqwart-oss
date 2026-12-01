import { directorFilter } from '@/shared/contracts/director-filter';
import { directorExportVisual } from '@/shared/contracts/director-visual';

import { listDirectorTimelineTracks } from './director-timeline-track';
/**
 * Director 导出读写面(P6,0060)。
 *
 * 受理即快照:build 出 ExportSnapshot(激活版 URL 解析、悬空镜头跳过、
 * 字幕样式收口到 v1 白名单)反规范化进 export 行 —— worker 只读本行,
 * 单 story 单在途:uq_director_export_active(0056 哲学:唯一索引背书,
 * 不靠 SELECT 复查)。
 */
import 'server-only';

import { stableStringify } from '@/platform/kernel/ids';
import {
  videoClipDurationMs,
  type ExportSnapshot,
  type ExportTextClip,
} from '@/platform/render/ffmpeg-plan';
import { and, desc, eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { directorEpisodePreparation, directorExport } from '@/config/db/schema';
import {
  directorTrackId,
  exportResolution,
  type DirectorExport,
  type DirectorExportInput,
  type DirectorStory,
} from '@/shared/contracts/director';
import { EpisodePreparationInput } from '@/shared/contracts/director-episode-preparation';
import { directorClipDurationMs } from '@/shared/lib/director-timeline-timing';
import { getUuid } from '@/shared/lib/hash';

import { listDirectorStories } from './director';
import { getDirectorProductionSettingsForStory } from './director-agent';
import {
  getDirectorBoard,
  reconcileDirectorGenerations,
} from './director-board';
import { listDirectorClips } from './director-clip';
import { requireDirectorQualityApproval } from './director-quality';
import {
  directorVoiceRequiresCaptions,
  readDirectorQualityDialogue,
} from './director-quality-dialogue';
import {
  directorQualityFingerprint,
  type DirectorQualitySnapshot,
} from './director-quality-snapshot';
import { getDirectorSeriesDocForUser } from './director-series-doc';

interface ExportRow {
  id: string;
  storyId: string;
  status: string;
  format: unknown;
  purpose: string;
  inputFingerprint: string | null;
  qualityReviewId: string | null;
  outputKey: string | null;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const exportSelection = {
  id: directorExport.id,
  storyId: directorExport.storyId,
  status: directorExport.status,
  format: directorExport.format,
  purpose: directorExport.purpose,
  inputFingerprint: directorExport.inputFingerprint,
  qualityReviewId: directorExport.qualityReviewId,
  outputKey: directorExport.outputKey,
  error: directorExport.error,
  createdAt: directorExport.createdAt,
  updatedAt: directorExport.updatedAt,
};

function toContract(row: ExportRow): DirectorExport {
  const format = (row.format ?? {}) as {
    resolution?: string;
    fps?: number;
    isRoughCut?: boolean;
  };
  const status =
    row.status === 'done'
      ? 'done'
      : row.status === 'failed'
        ? 'failed'
        : row.status === 'running'
          ? 'running'
          : 'queued';
  return {
    id: row.id,
    storyId: row.storyId,
    status,
    purpose: row.purpose === 'final' ? 'final' : 'preview',
    inputFingerprint: row.inputFingerprint,
    qualityReviewId: row.qualityReviewId,
    resolution: format.resolution ?? '720p',
    fps: format.fps ?? 30,
    isRoughCut: format.isRoughCut === true,
    downloadReady: status === 'done' && Boolean(row.outputKey),
    error: row.error,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}

/**
 * 媒体域白名单(安全实锤纵深第一道):导出快照里的 URL 会被 worker 的
 * ffmpeg 当 -i 拉流,resourceUrl 只经 z.string().url() 校验(file://、
 * 内网 IP 全过)。受理侧只放行公开媒体域的 https URL —— 非白名单的
 * clip 直接跳过(与悬空镜头同待遇),worker 再叠 -protocol_whitelist 兜底。
 */
const MEDIA_ORIGIN = (
  process.env.NEXT_PUBLIC_MEDIA_BASE_URL ?? ''
).replace(/\/+$/, '');

function isTrustedMediaUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    const origin = `${parsed.protocol}//${parsed.host}`;
    return origin === MEDIA_ORIGIN;
  } catch {
    return false;
  }
}

/** 字幕 fontWeight 收口到渲染 v1 白名单。 */
function weightOf(
  style: Record<string, unknown> | null
): ExportTextClip['fontWeight'] {
  const raw = style?.fontWeight;
  if (raw === 'Bold' || raw === 'bold' || raw === 700) return 'bold';
  if (raw === 'Medium' || raw === 'medium' || raw === 500) return 'medium';
  return 'regular';
}

/** 片尾卡时长(S5):captions 末端参与 plan 的 durationMs=max,画布自动延长。 */
export const DIRECTOR_END_CARD_MS = 2500;
/** 下集预告时长上限(S5):下一集第一镜的激活视频版截 3s 接在尾段。 */
export const DIRECTOR_TEASER_MS = 3000;

/** 与 ffmpeg-plan 的 durationMs 同口径:各轨末端的最大值(空轨 = 0)。 */
function snapshotEndMs(snapshot: ExportSnapshot): number {
  return Math.max(
    0,
    ...snapshot.video.map((c) => c.timelineStartMs + videoClipDurationMs(c)),
    ...snapshot.bgm.map(
      (c) => c.timelineStartMs + directorClipDurationMs(c, 0)
    ),
    ...snapshot.vo.map((c) => c.timelineStartMs + directorClipDurationMs(c, 0)),
    ...(snapshot.filters ?? []).map((c) => c.timelineStartMs + c.durationMs),
    ...snapshot.captions.map((c) => c.timelineStartMs + c.durationMs)
  );
}

/**
 * 片尾卡 + 下集预告注入(S5)。纯函数,不变式钉在单测里:
 * 顺序先预告后片尾卡,endMs 逐段累加;空视频轨(= 没有可导本体)不拼
 * 尾段 —— createDirectorExport 的"空时间线返 null"语义不因尾段注入翻转。
 */
export function appendExportExtras(
  snapshot: ExportSnapshot,
  input: Pick<DirectorExportInput, 'endCard' | 'nextEpisodeTeaser'>,
  teaser: { url: string; hasAudio: boolean; durationMs: number } | null
): void {
  if (snapshot.video.length === 0) return;
  let endMs = snapshotEndMs(snapshot);
  if (input.nextEpisodeTeaser && teaser) {
    snapshot.video.push({
      url: teaser.url,
      timelineStartMs: endMs,
      sourceInMs: 0,
      sourceOutMs: teaser.durationMs,
      speed: 1,
      volume: 1,
      hasAudio: teaser.hasAudio,
    });
    snapshot.captions.push({
      timelineStartMs: endMs,
      durationMs: teaser.durationMs,
      text: 'Next episode',
      fontSize: 32,
      color: '#FFFFFF',
      fontWeight: 'bold',
      x: 0.5,
      y: 0.15,
    });
    endMs += teaser.durationMs;
  }
  if (input.endCard) {
    snapshot.captions.push({
      timelineStartMs: endMs,
      durationMs: DIRECTOR_END_CARD_MS,
      text: 'Made with lqwart',
      fontSize: 42,
      color: '#FFFFFF',
      fontWeight: 'bold',
      x: 0.5,
      y: 0.5,
    });
  }
}

/**
 * 下集预告素材(S5):v1 按 createdAt 排序取本集之后建的那条 story,要它
 * 第一镜的激活视频版。本集已是最新一集、下一集还没有激活视频版、素材不过
 * 媒体域白名单(与悬空镜头同纪律)—— 都回 null,调用侧跳过整段预告不报错。
 */
async function findNextEpisodeTeaser(
  userId: string,
  story: DirectorStory
): Promise<{ url: string; hasAudio: boolean; durationMs: number } | null> {
  const siblings = await listDirectorStories(userId, story.projectId);
  // desc(createdAt):比本集晚建的排前面,"下一集" = 列表里本集的前一条。
  const index = siblings.findIndex((s) => s.id === story.id);
  if (index <= 0) return null;
  const board = await getDirectorBoard(userId, siblings[index - 1].id);
  const firstShot = board?.scenes.flatMap((s) => s.shots)[0];
  const version = firstShot?.versions.find(
    (v) => v.id === firstShot.activeVersionId
  );
  if (!version || version.type !== 'video') return null;
  if (!isTrustedMediaUrl(version.resourceUrl)) return null;
  const knownMs = Math.round(
    ((version.resourceMetadata?.duration as number | undefined) ??
      DIRECTOR_TEASER_MS / 1000) * 1000
  );
  return {
    url: version.resourceUrl,
    hasAudio: version.resourceMetadata?.hasAudio !== false,
    durationMs: Math.max(500, Math.min(DIRECTOR_TEASER_MS, knownMs)),
  };
}

/**
 * 板 + 时间线 → 合成快照。返回 null = story 不存在/越权;
 * 任何待导镜头缺少视频都会拒绝,连载集还必须把每个分镜放上时间线。
 */
export class DirectorExportIncompleteError extends Error {
  constructor(
    public readonly missingShotIds: string[],
    reason?: string
  ) {
    super(
      reason ??
        `Video is incomplete: ${missingShotIds.join(', ')}. Generate video and place every required shot on the video track before exporting.`
    );
    this.name = 'DirectorExportIncompleteError';
  }
}

/**
 * Native-tier guard: never render a 768p label over 720p (or smaller) media.
 * The renderer's `scale` filter can upscale; this check refuses before the
 * snapshot is frozen, so a user does not pay attention to a fake tier.
 */
export class DirectorExportResolutionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DirectorExportResolutionError';
  }
}

function assertNativeExportTier(
  tier: DirectorExportInput['resolution'],
  metadata: Record<string, unknown> | null | undefined,
  label: string
) {
  if (tier !== '768p') return;
  const width = Number(metadata?.width);
  const height = Number(metadata?.height);
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  )
    throw new DirectorExportResolutionError(
      `The 768p export needs verified native dimensions for ${label}, but none were recorded. Export at 720p or lower, or re-probe the media, instead of upscaling it.`
    );
  if (Math.min(width, height) < 768)
    throw new DirectorExportResolutionError(
      `The 768p export cannot use ${label}: its native size is ${width}×${height}, below the 768p short edge. Choose 720p or lower instead of upscaling it.`
    );
}

export async function buildDirectorExportSnapshot(
  userId: string,
  storyId: string,
  input: DirectorExportInput
): Promise<DirectorQualitySnapshot | null> {
  const [board, clips, tracks] = await Promise.all([
    getDirectorBoard(userId, storyId),
    listDirectorClips(userId, storyId),
    listDirectorTimelineTracks(userId, storyId),
  ]);
  if (!board || !clips) return null;

  /*
   * 画布尺寸按**画幅 × 档位**算,不是一张写死的横版表(见 contracts 的
   * exportResolution 头注)。真相源优先级:客户端此刻选的 → story 上锁的
   * → 16:9。此前这里恒取横版表,9:16 的故事导出来是压扁的横版。
   */
  const aspect = input.aspectRatio ?? board.story.aspectRatio ?? '16:9';
  const { width, height } = exportResolution(aspect, input.resolution);
  const shots = new Map(
    board.scenes.flatMap((s) => s.shots).map((shot) => [shot.id, shot])
  );

  const videoClips = clips.filter(
    (clip) => clip.trackId === directorTrackId(storyId, 'video')
  );
  const included = new Set<string>();
  const missing = new Set<string>();
  for (const clip of videoClips) {
    if (clip.kind === 'resource') {
      // A deliberate hold can cover only its own story shot. Unbound inserts
      // cannot make unrelated, unproduced episode shots count as complete.
      if (
        clip.shotId &&
        shots.has(clip.shotId) &&
        clip.resourceUrl &&
        isTrustedMediaUrl(clip.resourceUrl) &&
        (clip.resourceType === 'image' || clip.resourceType === 'video') &&
        directorClipDurationMs(clip) > 0 &&
        (clip.resourceType !== 'image' ||
          (clip.durationMs != null && clip.durationMs > 0))
      )
        included.add(clip.shotId);
      continue;
    }
    if (clip.kind !== 'shot') continue;
    const shot = clip.shotId ? shots.get(clip.shotId) : undefined;
    const version = shot?.versions.find((v) => v.id === shot.activeVersionId);
    if (
      !version ||
      version.type !== 'video' ||
      !isTrustedMediaUrl(version.resourceUrl)
    ) {
      missing.add(clip.shotId ?? clip.id);
    } else if (clip.shotId) {
      included.add(clip.shotId);
    }
  }

  if (board.story.episodeNo !== null) {
    for (const shot of shots.values()) {
      if (!included.has(shot.id)) missing.add(shot.id);
    }
  }
  if (missing.size > 0) throw new DirectorExportIncompleteError([...missing]);

  const snapshot: DirectorQualitySnapshot = {
    format: { width, height, fps: input.fps, sampleRate: 48000 },
    video: [],
    bgm: [],
    vo: [],
    captions: [],
    directorQuality: {
      version: 2,
      storyId,
      selectedVersions: [],
      shots: [],
      clips: clips.map((clip) => ({
        id: clip.id,
        shotId: clip.shotId,
        kind: clip.kind,
      })),
    },
  };

  for (const clip of clips) {
    const track = clip.trackId;
    if (track === directorTrackId(storyId, 'video') && clip.kind === 'shot') {
      const shot = clip.shotId ? shots.get(clip.shotId) : undefined;
      const version = shot?.versions.find((v) => v.id === shot.activeVersionId);
      if (!version || version.type !== 'video') continue;
      if (!isTrustedMediaUrl(version.resourceUrl)) continue; // 非媒体域跳过。
      assertNativeExportTier(
        input.resolution,
        version.resourceMetadata,
        `shot ${shot?.id ?? clip.shotId ?? clip.id}`
      );
      const outMs =
        clip.sourceOutMs ??
        (clip.durationMs != null
          ? (clip.sourceInMs ?? 0) + clip.durationMs * clip.speed
          : null) ??
        Math.round(
          ((version.resourceMetadata?.duration as number | undefined) ?? 5) *
            1000
        );
      snapshot.video.push({
        ...directorExportVisual(clip.style),
        url: version.resourceUrl,
        timelineStartMs: clip.timelineStartMs,
        sourceInMs: clip.sourceInMs ?? 0,
        sourceOutMs: outMs,
        speed: clip.speed,
        volume: clip.volume,
        // 提示位:worker 一律 ffprobe 定谳(metadata 的 hasAudio 从未写入)。
        hasAudio: version.resourceMetadata?.hasAudio !== false,
      });
      snapshot.directorQuality!.shots.push({
        clipId: clip.id,
        shotId: shot!.id,
        versionId: version.id,
        startMs: clip.timelineStartMs,
        endMs:
          clip.timelineStartMs + (outMs - (clip.sourceInMs ?? 0)) / clip.speed,
      });
      snapshot.directorQuality!.selectedVersions.push({
        clipId: clip.id,
        shotId: shot!.id,
        versionId: version.id,
        currentSpecRevisionId: shot!.currentSpecRevisionId ?? null,
        versionSpecRevisionId: version.shotSpecRevisionId ?? null,
      });
    } else if (
      track === directorTrackId(storyId, 'video') &&
      clip.kind === 'resource' &&
      clip.resourceUrl &&
      isTrustedMediaUrl(clip.resourceUrl) &&
      (clip.resourceType === 'image' || clip.resourceType === 'video')
    ) {
      const durationMs = directorClipDurationMs(clip);
      if (clip.resourceType === 'image') snapshot.isRoughCut = true;
      snapshot.video.push({
        ...directorExportVisual(clip.style),
        url: clip.resourceUrl,
        mediaType: clip.resourceType,
        timelineStartMs: clip.timelineStartMs,
        sourceInMs: clip.resourceType === 'image' ? 0 : (clip.sourceInMs ?? 0),
        sourceOutMs:
          clip.resourceType === 'image'
            ? durationMs
            : (clip.sourceInMs ?? 0) + durationMs * clip.speed,
        speed: clip.resourceType === 'image' ? 1 : clip.speed,
        volume: clip.resourceType === 'image' ? 0 : clip.volume,
        hasAudio: clip.resourceType !== 'image',
      });
      const boundShot = clip.shotId ? shots.get(clip.shotId) : undefined;
      const boundVersion = boundShot?.versions.find(
        (version) =>
          version.resourceUrl === clip.resourceUrl &&
          version.type === clip.resourceType
      );
      if (clip.resourceType === 'video')
        assertNativeExportTier(
          input.resolution,
          boundVersion?.resourceMetadata,
          `clip ${clip.id}`
        );
      snapshot.directorQuality!.shots.push({
        clipId: clip.id,
        shotId: clip.shotId,
        versionId: boundVersion?.id ?? null,
        startMs: clip.timelineStartMs,
        endMs: clip.timelineStartMs + durationMs,
      });
      if (boundShot)
        snapshot.directorQuality!.selectedVersions.push({
          clipId: clip.id,
          shotId: boundShot.id,
          versionId: boundVersion?.id ?? null,
          currentSpecRevisionId: boundShot.currentSpecRevisionId ?? null,
          versionSpecRevisionId: boundVersion?.shotSpecRevisionId ?? null,
        });
    } else if (
      clip.kind === 'resource' &&
      clip.resourceUrl &&
      isTrustedMediaUrl(clip.resourceUrl)
    ) {
      const bucket =
        track === directorTrackId(storyId, 'bgm')
          ? snapshot.bgm
          : track === directorTrackId(storyId, 'vo')
            ? snapshot.vo
            : null;
      if (!bucket) continue;
      bucket.push({
        url: clip.resourceUrl,
        timelineStartMs: clip.timelineStartMs,
        durationMs: clip.durationMs,
        sourceInMs: clip.sourceInMs ?? 0,
        sourceOutMs: clip.sourceOutMs,
        speed: clip.speed,
        volume: clip.volume,
      });
    } else if (
      clip.kind === 'filter' &&
      clip.durationMs &&
      !tracks?.find((t) => t.track === 'filters')?.hidden
    ) {
      const filter = directorFilter(clip.style);
      if (!filter) throw new Error('Invalid saved filter');
      (snapshot.filters ??= []).push({
        filter,
        timelineStartMs: clip.timelineStartMs,
        durationMs: clip.durationMs,
      });
    } else if (clip.kind === 'text' && clip.text && clip.durationMs) {
      const style = (clip.style ?? null) as Record<string, unknown> | null;
      snapshot.captions.push({
        timelineStartMs: clip.timelineStartMs,
        durationMs: clip.durationMs,
        text: clip.text,
        fontSize:
          typeof style?.fontSize === 'number' ? (style.fontSize as number) : 24,
        color:
          typeof style?.color === 'string'
            ? (style.color as string)
            : '#FFFFFF',
        fontWeight: weightOf(style),
        x: clip.position?.x ?? 0.5,
        y: clip.position?.y ?? 0.9,
      });
    }
  }

  if (snapshot.filters)
    snapshot.filters.sort((a, b) => a.timelineStartMs - b.timelineStartMs);

  const [episode] = await db()
    .select({
      manifest: directorEpisodePreparation.manifest,
      progress: directorEpisodePreparation.progress,
    })
    .from(directorEpisodePreparation)
    .where(
      and(
        eq(directorEpisodePreparation.userId, userId),
        eq(directorEpisodePreparation.storyId, storyId)
      )
    );
  const episodePlan = EpisodePreparationInput.safeParse(episode?.manifest);
  if (episodePlan.success) {
    const identities =
      (episode.progress as { shotIds?: Record<string, string> })?.shotIds ?? {};
    const soundBeds = snapshot.directorQuality!.shots.flatMap((window) => {
      const design = episodePlan.data.shots.find(
        (shot) => identities[shot.key] === window.shotId
      )?.soundDesign;
      return design
        ? [
            {
              ...design,
              timelineStartMs: window.startMs,
              durationMs: window.endMs - window.startMs,
            },
          ]
        : [];
    });
    if (soundBeds.length) snapshot.soundBeds = soundBeds;
  }

  snapshot.directorQuality!.dialogue = await readDirectorQualityDialogue(
    userId,
    storyId,
    clips,
    snapshot.directorQuality!.shots.flatMap((window) => {
      if (!window.shotId) return [];
      const version = shots
        .get(window.shotId)
        ?.versions.find((version) => version.id === window.versionId);
      return [
        {
          shotId: window.shotId,
          startMs: window.startMs,
          endMs: window.endMs,
          metadata:
            (version?.resourceMetadata as Record<string, unknown> | null) ??
            null,
        },
      ];
    })
  );

  if (board.story.episodeNo !== null) {
    const production = await getDirectorProductionSettingsForStory(
      userId,
      storyId
    );
    if (production) {
      const doc = await getDirectorSeriesDocForUser(
        userId,
        board.story.projectId
      );
      const targetMs = (doc?.episodeSeconds ?? 0) * 1000;
      let coveredUntil = 0;
      for (const clip of [...snapshot.video].sort(
        (a, b) => a.timelineStartMs - b.timelineStartMs
      )) {
        if (clip.timelineStartMs > coveredUntil + 50) {
          throw new DirectorExportIncompleteError(
            [],
            '本集画面仍有空缺，请补齐视频时间线后合成。'
          );
        }
        coveredUntil = Math.max(
          coveredUntil,
          clip.timelineStartMs + videoClipDurationMs(clip)
        );
      }
      if (targetMs && Math.abs(coveredUntil - targetMs) > 1000) {
        throw new DirectorExportIncompleteError(
          [],
          `本集计划${targetMs / 1000}秒，当前画面只有${coveredUntil / 1000}秒；请按分集计划完成画面后合成。`
        );
      }
      if (production.dialogue && snapshot.vo.length === 0) {
        throw new DirectorExportIncompleteError(
          [],
          '本集尚未完成对白，请添加角色对白后合成。'
        );
      }
      if (
        production.subtitles &&
        snapshot.vo.some(
          (voice) =>
            directorVoiceRequiresCaptions(
              voice,
              snapshot.directorQuality?.dialogue
            ) &&
            !snapshot.captions.some(
              (caption) =>
                caption.timelineStartMs <
                  voice.timelineStartMs + directorClipDurationMs(voice, 0) &&
                caption.timelineStartMs + caption.durationMs >
                  voice.timelineStartMs
            )
        )
      ) {
        throw new DirectorExportIncompleteError(
          [],
          '本集字幕尚未覆盖对白，请补齐并对齐字幕后合成。'
        );
      }
    }
  }

  /* S5 尾段:先下集预告后片尾卡;预告素材过不了白名单时 find 回 null,
     append 侧自然只剩片尾卡(或什么都不加)。 */
  if (input.endCard || input.nextEpisodeTeaser) {
    const teaser = input.nextEpisodeTeaser
      ? await findNextEpisodeTeaser(userId, board.story)
      : null;
    const previousVideoCount = snapshot.video.length;
    appendExportExtras(snapshot, input, teaser);
    snapshot.video.slice(previousVideoCount).forEach((clip, index) => {
      snapshot.directorQuality!.shots.push({
        clipId: `${storyId}:next-episode:${index}`,
        shotId: null,
        versionId: null,
        startMs: clip.timelineStartMs,
        endMs: clip.timelineStartMs + videoClipDurationMs(clip),
      });
    });
  }
  return snapshot;
}

/**
 * 建导出单。返回:{exportId} | 'busy'(该 story 已有在途导出)| null
 * (story 不存在/时间线空)。
 */
export async function createDirectorExport(
  userId: string,
  storyId: string,
  input: DirectorExportInput,
  // Trusted in-process admission only; never populated from HTTP input.
  admission?: { beforeInsert(tx: ReturnType<typeof db>): Promise<void> }
): Promise<{ exportId: string } | 'busy' | null> {
  const purpose = input.purpose ?? 'preview';
  const request = { ...input, purpose, requestKey: undefined };
  if (input.requestKey) {
    const [existing] = await db()
      .select({
        id: directorExport.id,
        purpose: directorExport.purpose,
        format: directorExport.format,
      })
      .from(directorExport)
      .where(
        and(
          eq(directorExport.userId, userId),
          eq(directorExport.storyId, storyId),
          eq(directorExport.requestKey, input.requestKey)
        )
      )
      .limit(1);
    if (existing) {
      if (
        existing.purpose !== purpose ||
        stableStringify(
          (existing.format as Record<string, unknown>).request
        ) !== stableStringify(request)
      )
        throw new DirectorExportIncompleteError(
          [],
          'This export request key belongs to different settings. Use a new request for a different export.'
        );
      return { exportId: existing.id };
    }
  }
  // Reuse already-paid results before pinning the immutable export snapshot.
  // This also works when chat stopped, the page closed, or the balance is zero.
  const reconciled = await reconcileDirectorGenerations(userId, storyId);
  if (!reconciled) return null;
  if (reconciled.active.length > 0)
    throw new DirectorExportIncompleteError(
      reconciled.active.map((entry) => entry.shotId),
      'Shot generation is still running. Its paid results will be applied automatically; wait for completion before exporting.'
    );
  const snapshot = await buildDirectorExportSnapshot(userId, storyId, input);
  if (!snapshot) return null;
  if (snapshot.video.length === 0) return null; // 没有可导的视频轨。
  const fingerprint = await directorQualityFingerprint(snapshot);
  const exportId = `dex_${getUuid()}`;
  // Freeze exactly the object checked below. Never rebuild after the gate:
  // concurrent timeline writes may create a newer cut, but cannot enter this
  // immutable request without receiving their own playback approval.
  const inserted = await db().transaction(async (tx: ReturnType<typeof db>) => {
    await admission?.beforeInsert(tx);
    const qualityReviewId =
      purpose === 'final'
        ? await requireDirectorQualityApproval(tx, userId, storyId, fingerprint)
        : null;
    return (await tx
      .insert(directorExport)
      .values({
        id: exportId,
        userId,
        storyId,
        status: 'queued',
        purpose,
        requestKey: input.requestKey ?? null,
        inputFingerprint: fingerprint,
        qualityReviewId,
        format: {
          ...snapshot.format,
          resolution: input.resolution,
          isRoughCut: snapshot.isRoughCut === true,
          fileFormat: input.fileFormat,
          request: JSON.parse(JSON.stringify(request)),
          /* 封面抽帧位置跟单走(worker 只读 export 行);缺省由 worker 取
           成片 10% 处,不落 null 键保持行干净。 */
          ...(input.posterAtSec !== undefined
            ? { posterAtSec: input.posterAtSec }
            : {}),
        },
        snapshot,
      })
      .onConflictDoNothing()
      .returning({ id: directorExport.id })) as { id: string }[];
  });
  if (inserted.length === 0 && input.requestKey) {
    const [existing] = await db()
      .select({
        id: directorExport.id,
        purpose: directorExport.purpose,
        format: directorExport.format,
      })
      .from(directorExport)
      .where(
        and(
          eq(directorExport.userId, userId),
          eq(directorExport.storyId, storyId),
          eq(directorExport.requestKey, input.requestKey)
        )
      )
      .limit(1);
    if (existing) {
      if (
        existing.purpose !== purpose ||
        stableStringify(
          (existing.format as Record<string, unknown>).request
        ) !== stableStringify(request)
      )
        throw new DirectorExportIncompleteError(
          [],
          'This export request key belongs to different settings. Use a new request for a different export.'
        );
      return { exportId: existing.id };
    }
  }
  if (inserted.length === 0) return 'busy';
  return { exportId };
}

export async function getDirectorExport(
  userId: string,
  exportId: string
): Promise<DirectorExport | null> {
  const [row] = (await db()
    .select(exportSelection)
    .from(directorExport)
    .where(
      and(eq(directorExport.id, exportId), eq(directorExport.userId, userId))
    )
    .limit(1)) as ExportRow[];
  return row ? toContract(row) : null;
}

/** 拿产物键(下载端点用;非 done 或无键 → null)。 */
export async function getDirectorExportOutput(
  userId: string,
  exportId: string
): Promise<{ outputKey: string; storyId: string } | null> {
  const [row] = (await db()
    .select(exportSelection)
    .from(directorExport)
    .where(
      and(
        eq(directorExport.id, exportId),
        eq(directorExport.userId, userId),
        eq(directorExport.status, 'done')
      )
    )
    .limit(1)) as ExportRow[];
  return row?.outputKey
    ? { outputKey: row.outputKey, storyId: row.storyId }
    : null;
}

/** story 最近一单(编辑器挂载恢复用)。 */
export async function getLatestDirectorExport(
  userId: string,
  storyId: string
): Promise<DirectorExport | null> {
  const [row] = (await db()
    .select(exportSelection)
    .from(directorExport)
    .where(
      and(
        eq(directorExport.storyId, storyId),
        eq(directorExport.userId, userId)
      )
    )
    .orderBy(desc(directorExport.createdAt))
    .limit(1)) as ExportRow[];
  return row ? toContract(row) : null;
}
