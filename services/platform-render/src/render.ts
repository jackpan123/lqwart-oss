/**
 * 导出渲染核心(P6):claim → ffprobe 定谳 hasAudio → buildFfmpegPlan →
 * spawn ffmpeg → R2 落片 → settle。
 *
 * 幂等语义:claim 是条件 UPDATE(queued,或 running 但 updated_at 已过
 * 陈旧窗 —— 实例中途死了 Cloud Tasks 重投能再抢);done/failed 直接吸收
 * 返回 absorbed。产物键确定性 export/{storyId}/{exportId}.mp4,重跑覆盖
 * 同键(kernel outputR2Key 同纪律)。
 *
 * 命令执行经 CommandRunner 注入 —— 单测不真跑 ffmpeg。
 */
import { writeFile } from 'node:fs/promises';
import type { KernelDb } from '@/platform/kernel/accept';
import {
  buildFfmpegPlan,
  type ExportSnapshot,
} from '@/platform/render/ffmpeg-plan';
import { and, eq, lt, or } from 'drizzle-orm';

import { directorExport } from '@/config/db/schema';
import { directorLutCube, loadDirectorLut } from '@/shared/lib/director-lut';

import { log } from '../../shared/logger';
import type { MediaStore } from '../../shared/r2';

const SERVICE = 'platform-render';

/** ffmpeg 硬超时(< Cloud Run --timeout=900,留探针+上传余量)。 */
const FFMPEG_TIMEOUT_MS = 10 * 60_000;
/**
 * running 陈旧窗:必须**严格大于**单渲染最坏墙钟(探针 + ffmpeg 10min +
 * 上传),否则一条合法在跑的长渲染会在完成前变成可重抢、被第二实例并发
 * 重渲、settle 交错把 done 盖成 failed(审查实锤)。给 25min 宽余量。
 */
const STALE_RUNNING_MS = 25 * 60_000;
/** 成片体积闸(engine.ts 的 model/zip 档同值)。 */
const OUTPUT_MAX_BYTES = 400 * 1024 * 1024;

export interface CommandResult {
  code: number | null;
  stdout: string;
  /** 尾部截断的 stderr(错误诊断用,别把整卷日志揣回来)。 */
  stderrTail: string;
}

export type CommandRunner = (
  command: string,
  args: string[],
  timeoutMs: number
) => Promise<CommandResult>;

export interface RenderDeps {
  db: KernelDb;
  media: MediaStore;
  run: CommandRunner;
  /** 渲染临时目录(Cloud Run gen2 的 /tmp 计入内存)。 */
  tmpDir: string;
  readFile: (path: string) => Promise<Uint8Array>;
  removeFile: (path: string) => Promise<void>;
}

export type RenderOutcome =
  | { outcome: 'done'; outputKey: string }
  | { outcome: 'absorbed' }
  | { outcome: 'failed'; error: string };

interface ClaimedRow {
  id: string;
  userId: string;
  storyId: string;
  snapshot: unknown;
  format: unknown;
}

async function claimExport(
  db: KernelDb,
  exportId: string
): Promise<ClaimedRow | 'absorbed' | null> {
  const stale = new Date(Date.now() - STALE_RUNNING_MS);
  const claimed = (await db
    .update(directorExport)
    .set({ status: 'running', error: null, updatedAt: new Date() })
    .where(
      and(
        eq(directorExport.id, exportId),
        or(
          eq(directorExport.status, 'queued'),
          and(
            eq(directorExport.status, 'running'),
            lt(directorExport.updatedAt, stale)
          )
        )
      )
    )
    .returning({
      id: directorExport.id,
      userId: directorExport.userId,
      storyId: directorExport.storyId,
      snapshot: directorExport.snapshot,
      format: directorExport.format,
    })) as ClaimedRow[];
  if (claimed.length > 0) return claimed[0];

  const [existing] = (await db
    .select({ status: directorExport.status })
    .from(directorExport)
    .where(eq(directorExport.id, exportId))
    .limit(1)) as { status: string }[];
  if (!existing) return null;
  // done/failed = 已收尾;running 且未过陈旧窗 = 另一次投递在跑。都吸收。
  return 'absorbed';
}

/**
 * 收尾只从 running 转出(审查实锤):无状态守卫时,陈旧窗重抢的第二实例
 * 失败会把第一实例已写的 done 盖成 failed。加 status='running' 谓词后,
 * 谁先 settle 谁定终态,晚到的 settle 影响 0 行(自然幂等)。
 */
async function settle(
  db: KernelDb,
  exportId: string,
  patch:
    | { status: 'done'; outputKey: string; format?: unknown }
    | { status: 'failed'; error: string }
): Promise<void> {
  await db
    .update(directorExport)
    .set(
      patch.status === 'done'
        ? {
            status: 'done',
            outputKey: patch.outputKey,
            error: null,
            ...(patch.format ? { format: patch.format } : {}),
          }
        : { status: 'failed', error: patch.error.slice(0, 500) }
    )
    .where(
      and(eq(directorExport.id, exportId), eq(directorExport.status, 'running'))
    );
}

/**
 * ffprobe 定谳:该 URL 有没有音频流(引用不存在的流 = ffmpeg 硬失败)。
 * 探针本身失败(网络抖动/超时)不能静默当无音频 —— 那会把有声片的音轨
 * 悄悄丢掉(审查实锤);抛错让整单失败,用户重试即可,好过默默出无声片。
 */
async function probeHasAudio(
  run: CommandRunner,
  url: string
): Promise<boolean> {
  const result = await run(
    'ffprobe',
    [
      '-v',
      'error',
      '-protocol_whitelist',
      'https,tls,tcp,crypto',
      '-select_streams',
      'a',
      '-show_entries',
      'stream=codec_type',
      '-of',
      'csv=p=0',
      url,
    ],
    30_000
  );
  if (result.code !== 0) {
    throw new Error(`ffprobe failed (${result.code}) for input`);
  }
  return result.stdout.trim().length > 0;
}

/** Measured output evidence is separate from requested input metadata. */
async function probeOutput(
  run: CommandRunner,
  path: string,
  outputBytes: number
) {
  const result = await run(
    'ffprobe',
    [
      '-v',
      'error',
      '-show_entries',
      'format=duration:stream=codec_type,width,height',
      '-of',
      'json',
      path,
    ],
    30_000
  );
  if (result.code !== 0) throw new Error('Output ffprobe failed.');
  const parsed = JSON.parse(result.stdout) as {
    format?: { duration?: string | number };
    streams?: { codec_type?: string; width?: number; height?: number }[];
  };
  const durationMs = Math.round(Number(parsed.format?.duration) * 1000);
  const video =
    parsed.streams?.filter((stream) => stream.codec_type === 'video') ?? [];
  const audio =
    parsed.streams?.filter((stream) => stream.codec_type === 'audio') ?? [];
  if (
    !Number.isFinite(durationMs) ||
    durationMs <= 0 ||
    !video.length ||
    !video[0].width ||
    !video[0].height
  )
    throw new Error(
      'Rendered output has no measurable video duration or dimensions.'
    );
  return {
    version: 1,
    source: 'ffprobe',
    checkedAt: new Date().toISOString(),
    durationMs,
    width: video[0].width,
    height: video[0].height,
    videoStreams: video.length,
    audioStreams: audio.length,
    outputBytes,
  };
}

export async function renderExport(
  deps: RenderDeps,
  exportId: string
): Promise<RenderOutcome> {
  const claimed = await claimExport(deps.db, exportId);
  if (claimed === null) return { outcome: 'failed', error: 'export not found' };
  if (claimed === 'absorbed') return { outcome: 'absorbed' };

  const snapshot = claimed.snapshot as ExportSnapshot;
  const outPath = `${deps.tmpDir}/${exportId}.mp4`;
  const filterPaths: string[] = [];
  try {
    for (const [index, clip] of (snapshot.filters ?? []).entries()) {
      const path = `${deps.tmpDir}/${exportId}-filter-${index}.cube`;
      filterPaths.push(path);
      await writeFile(
        path,
        directorLutCube(
          await loadDirectorLut(clip.filter.id),
          clip.filter.intensity
        )
      );
    }
    // hasAudio 逐条定谳(快照里的只是提示位,metadata 从未写入过它)。
    const urls = [
      ...new Set(
        snapshot.video.filter((c) => c.mediaType !== 'image').map((c) => c.url)
      ),
    ];
    const audioByUrl = new Map<string, boolean>();
    for (const url of urls) {
      audioByUrl.set(url, await probeHasAudio(deps.run, url));
    }
    const corrected: ExportSnapshot = {
      ...snapshot,
      video: snapshot.video.map((c) => ({
        ...c,
        hasAudio: c.mediaType !== 'image' && (audioByUrl.get(c.url) ?? false),
      })),
    };

    const plan = buildFfmpegPlan(corrected, {
      filterPaths,
      // 中文字幕字体:镜像 vendor 的 Noto Sans CJK SC(系统只有 DejaVu,
      // 无 CJK 字形必豆腐块);非法值在 plan 层白名单化回落。
      captionFontfile:
        process.env.CAPTION_FONTFILE ?? '/app/fonts/NotoSansCJKsc-Regular.otf',
    });
    const args = [
      '-y',
      // 协议白名单(安全实锤纵深防线):即便快照里混进 file://gopher://
      // 也进不来 —— 只放行 https 拉流所需的最小集,file/pipe 全禁。
      '-protocol_whitelist',
      'https,tls,tcp,crypto',
      ...plan.inputs.flatMap((url) => ['-i', url]),
      '-filter_complex',
      plan.filterComplex,
      '-map',
      `[${plan.videoLabel}]`,
      ...(plan.audioLabel ? ['-map', `[${plan.audioLabel}]`] : []),
      ...plan.outputArgs,
      outPath,
    ];
    log.info('render start', {
      service: SERVICE,
      exportId,
      inputs: plan.inputs.length,
      durationMs: plan.durationMs,
    });

    const result = await deps.run('ffmpeg', args, FFMPEG_TIMEOUT_MS);
    if (result.code !== 0) {
      const error = `ffmpeg exit ${result.code}: ${result.stderrTail.slice(-400)}`;
      await settle(deps.db, exportId, { status: 'failed', error });
      return { outcome: 'failed', error };
    }

    const bytes = await deps.readFile(outPath);
    if (bytes.byteLength === 0 || bytes.byteLength > OUTPUT_MAX_BYTES) {
      const error = `output size out of range: ${bytes.byteLength}`;
      await settle(deps.db, exportId, { status: 'failed', error });
      return { outcome: 'failed', error };
    }
    const technicalEvidence = {
      ...(await probeOutput(deps.run, outPath, bytes.byteLength)),
      expectedAudio: plan.audioLabel !== null,
    };

    const outputKey = `export/${claimed.storyId}/${exportId}.mp4`;
    await deps.media.put(outputKey, bytes, 'video/mp4');

    /*
     * 封面抽帧(S5,best-effort):键确定性 export/{storyId}/{exportId}.jpg
     * 与成片并排,GET exports/[id] 按同规则推 posterUrl,不进库(免迁移)。
     * 抽帧失败不挡成片 —— 海报是锦上添花,mp4 才是交付物。
     */
    const posterPath = `${deps.tmpDir}/${exportId}.jpg`;
    try {
      const durationSec = plan.durationMs / 1000;
      const requested = (claimed.format as { posterAtSec?: unknown } | null)
        ?.posterAtSec;
      const atSec = Math.min(
        Math.max(
          0,
          typeof requested === 'number' && Number.isFinite(requested)
            ? requested
            : durationSec * 0.1
        ),
        Math.max(0, durationSec - 0.1)
      );
      const poster = await deps.run(
        'ffmpeg',
        [
          '-y',
          '-ss',
          atSec.toFixed(3),
          '-i',
          outPath,
          '-frames:v',
          '1',
          posterPath,
        ],
        60_000
      );
      if (poster.code === 0) {
        const jpg = await deps.readFile(posterPath);
        if (jpg.byteLength > 0) {
          await deps.media.put(
            `export/${claimed.storyId}/${exportId}.jpg`,
            jpg,
            'image/jpeg'
          );
        }
      } else {
        log.error('poster extraction failed', {
          service: SERVICE,
          exportId,
          error: poster.stderrTail.slice(-200),
        });
      }
    } catch (err) {
      log.error('poster extraction failed', {
        service: SERVICE,
        exportId,
        error: String(err).slice(0, 300),
      });
    }

    await settle(deps.db, exportId, {
      status: 'done',
      outputKey,
      format: {
        ...(claimed.format as Record<string, unknown>),
        technicalEvidence,
      },
    });
    log.info('render done', {
      service: SERVICE,
      exportId,
      outputKey,
      bytes: bytes.byteLength,
    });
    return { outcome: 'done', outputKey };
  } catch (err) {
    const error = String(err).slice(0, 500);
    await settle(deps.db, exportId, { status: 'failed', error }).catch(
      () => undefined
    );
    log.error('render failed', { service: SERVICE, exportId, error });
    return { outcome: 'failed', error };
  } finally {
    await Promise.all(
      filterPaths.map((path) => deps.removeFile(path).catch(() => undefined))
    );
    await deps.removeFile(outPath).catch(() => undefined);
    await deps
      .removeFile(`${deps.tmpDir}/${exportId}.jpg`)
      .catch(() => undefined);
  }
}
