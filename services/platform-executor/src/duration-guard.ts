/**
 * 按秒计价工具的派发前时长闸(LQW-143 建;LQW-144 把「量不出」翻成拒派)。
 *
 * 成片长度跟输入音频 / 视频走、按秒计价的工具,受理时的计费秒数来自客户端报的
 * `input.duration`(accept.ts 的 billableSeconds)。直打接口带 `duration: 1` 挂一段
 * 长音频,就能按一秒价拿整段成片 —— 这些端点都不收 duration,成片长度只由输入
 * 媒体决定。这道闸在执行器打供应商之前量一次输入媒体的真实秒数:
 *
 * 适用条件(同时满足才核):
 *   - capability ∈ GUARDED_CAPABILITIES;
 *   - canonical ≠ ltx-2.3-retake(它的 duration 是选段秒数,会下发端点);
 *   - 受理时钉的价(job.price_version)unit = 'second';
 *   - 计费秒数 < 该能力的计费上限(已按上限收的单不核,不抓取)。
 *
 * 判定:
 *   - 源媒体 = input 的 videoUrl,没有就 audioUrl(与前端「按首个非图片槽的秒数
 *     计费」同口径);
 *   - 不是 https / 不在我们的媒体域 → 不抓取,拒(INPUT_MEDIA_UNVERIFIABLE);
 *   - 量得出:min(ceil(实测), 上限) > 计费 + 1 → 拒(INPUT_DURATION_EXCEEDS_BILLED);
 *   - 量不出(认不出的格式、解析失败、超封顶、抓取失败 / 超时 / 被拦的重定向),
 *     或 input 里根本没有源媒体 → 拒(INPUT_MEDIA_UNVERIFIABLE)。探针已覆盖
 *     MP4 / MOV / M4A(含分片)、MP3、WAV、AAC、FLAC、Ogg、webm / weba、AVI ——
 *     上传白名单里的格式都量得出,量不出就是文件坏了或是故意的。
 *
 * 拒的出口由 lanes.ts 走现成的 pre-dispatch 失败路径:冻结全额释放,零供应商调用。
 * 本模块永不抛:探针之外的内部意外(比如读价 unit 失败)记为 guard_error 放行,
 * 由调用方打 error 日志 —— 那是我们自己的故障,不该让用户的单背锅。
 */
import { billableSeconds, maxBillableSeconds } from '@/platform/kernel/accept';

import {
  checkMediaUrl,
  probeMediaDuration,
  type ProbeFailureReason,
} from '@/shared/lib/media-duration-probe';

import { parseVideoInput } from './engine';

export const GUARDED_CAPABILITIES: ReadonlySet<string> = new Set([
  'video.lipsync',
  'video.motion',
  'video.actor',
  'video.edit',
  'video.a2v',
  'audio.sts',
  // 按输入秒计费、成片长度 = 源片长度(LQW-45 / 0099):不进名单,直调接口报小秒数
  // 挂长片就能少付。video.extend 不进 —— 它的 duration 是输出秒数。
  'video.upscale',
  'video.dub',
  // Whisper 转写(0109):没有产物时长可核,但成本跟着**输入媒体**秒数走 ——
  // 受理时报 5s 挂一段 600s 素材就能只付零头,与按秒计价的媒体单同一风险形。
  'audio.transcribe',
]);

/** duration 会下发端点、是「选段秒数」而不是输入媒体长度的 canonical。 */
export const EXEMPT_CANONICALS: ReadonlySet<string> = new Set([
  'ltx-2.3-retake',
]);

/** 浏览器解码与字节解析在整秒边界上会差一格。 */
export const DURATION_TOLERANCE_SECONDS = 1;

/** 执行器 env NEXT_PUBLIC_MEDIA_BASE_URL 缺失时的媒体域(生产值)。 */
export const DEFAULT_MEDIA_BASE_URL = '';

export type DurationGuardVerdict =
  | {
      action: 'skip';
      reason:
        | 'capability'
        | 'canonical_exempt'
        | 'price_unit'
        | 'billed_at_cap';
    }
  | { action: 'dispatch'; billedSeconds: number; measuredSeconds: number }
  /** 只剩探针之外的内部意外(guard_error)走这条。 */
  | { action: 'dispatch_unmeasured'; billedSeconds: number; reason: string }
  | {
      action: 'reject';
      errorCode: 'INPUT_MEDIA_UNVERIFIABLE' | 'INPUT_DURATION_EXCEEDS_BILLED';
      errorMessage: string;
      billedSeconds: number;
      measuredSeconds?: number;
      /** 量不出的原因(探针 reason / no_source_media / url 校验结果),日志用。 */
      reason?: string;
      extension?: string | null;
      format?: string;
    };

export interface DurationGuardJob {
  capability: string;
  canonicalModelId: string;
  /** job.input(JSON 串,受理时已按 tier-pins 钉过)。 */
  input: string;
}

export interface DurationGuardOptions {
  /** 读受理时钉的价的 unit(model_price.id = job.price_version);查无回 null。 */
  loadPriceUnit(): Promise<string | null>;
  mediaBaseUrl?: string;
  fetchImpl?: typeof fetch;
  requestTimeoutMs?: number;
  totalBudgetMs?: number;
}

/** 这张单是否可能被核(纯判断,不读库):不在范围内的单一次多余的读都不做。 */
export function mayNeedDurationGuard(job: {
  capability: string;
  canonicalModelId: string;
}): boolean {
  return (
    GUARDED_CAPABILITIES.has(job.capability) &&
    !EXEMPT_CANONICALS.has(job.canonicalModelId)
  );
}

/** providerMessage 里的原因短语(英文,给用户看)。 */
const UNVERIFIABLE_REASON_TEXT: Record<ProbeFailureReason, string> = {
  url_not_allowed: 'the file is not hosted on our media domain',
  unsupported_format: 'the file format was not recognized',
  fragmented_mp4: 'the fragmented MP4 could not be read',
  parse_failed: 'the file could not be parsed',
  too_large: 'the file is too large to verify',
  fetch_failed: 'the file could not be downloaded',
  redirect_blocked: 'the file URL redirects to another host',
  timeout: 'reading the file timed out',
};

function extensionOf(raw: string): string | null {
  try {
    const match = /\.([a-z0-9]{1,5})$/i.exec(new URL(raw).pathname);
    return match ? match[1].toLowerCase() : null;
  } catch {
    return null;
  }
}

export async function evaluateDurationGuard(
  job: DurationGuardJob,
  opts: DurationGuardOptions
): Promise<DurationGuardVerdict> {
  if (!GUARDED_CAPABILITIES.has(job.capability)) {
    return { action: 'skip', reason: 'capability' };
  }
  if (EXEMPT_CANONICALS.has(job.canonicalModelId)) {
    return { action: 'skip', reason: 'canonical_exempt' };
  }

  let billed = 0;
  try {
    if ((await opts.loadPriceUnit()) !== 'second') {
      return { action: 'skip', reason: 'price_unit' };
    }
    let parsedInput: unknown = null;
    try {
      parsedInput = JSON.parse(job.input);
    } catch {
      parsedInput = null;
    }
    // 与受理同一只函数、同一份(钉过的)input:算出来的就是冻结时的秒数。
    billed = billableSeconds(parsedInput, job.capability);
    const cap = maxBillableSeconds(job.capability);
    if (billed >= cap && job.capability !== 'audio.transcribe') {
      return { action: 'skip', reason: 'billed_at_cap' };
    }

    const video = parseVideoInput(job.input);
    const kind = video.videoUrl ? 'video' : 'audio';
    const source = video.videoUrl ?? video.audioUrl;
    if (!source) {
      return {
        action: 'reject',
        errorCode: 'INPUT_MEDIA_UNVERIFIABLE',
        billedSeconds: billed,
        reason: 'no_source_media',
        extension: null,
        errorMessage:
          'This job has no input audio or video, so its duration cannot be ' +
          'verified before generation. The job was not started and your credits ' +
          'were released; please upload an MP4 / MOV / MP3 / WAV file and ' +
          'resubmit from the page.',
      };
    }

    const mediaBaseUrl = opts.mediaBaseUrl || DEFAULT_MEDIA_BASE_URL;
    const check = checkMediaUrl(source, mediaBaseUrl);
    if (!check.ok) {
      let host = mediaBaseUrl;
      try {
        host = new URL(mediaBaseUrl).host;
      } catch {
        // 保留原串
      }
      return {
        action: 'reject',
        errorCode: 'INPUT_MEDIA_UNVERIFIABLE',
        billedSeconds: billed,
        reason: check.reason,
        extension: extensionOf(source),
        errorMessage:
          `Input ${kind} must be an https URL on ${host} so its duration can be ` +
          `verified before generation (got ${check.reason.replace('_', ' ')}). ` +
          'The job was not started and your credits were released; ' +
          'please resubmit from the page.',
      };
    }

    const probe = await probeMediaDuration(source, {
      mediaBaseUrl,
      fetchImpl: opts.fetchImpl,
      requestTimeoutMs: opts.requestTimeoutMs,
      totalBudgetMs: opts.totalBudgetMs,
    });
    if (!probe.ok) {
      return {
        action: 'reject',
        errorCode: 'INPUT_MEDIA_UNVERIFIABLE',
        billedSeconds: billed,
        reason: probe.reason,
        extension: extensionOf(source),
        format: probe.format,
        errorMessage:
          `The duration of the input ${kind} could not be verified ` +
          `(${UNVERIFIABLE_REASON_TEXT[probe.reason]}). ` +
          'The job was not started and your credits were released; ' +
          'please re-upload it as MP4 / MOV / MP3 / WAV and resubmit from the page.',
      };
    }

    const counted =
      job.capability === 'audio.transcribe'
        ? Math.ceil(probe.seconds)
        : Math.min(Math.ceil(probe.seconds), cap);
    if (counted > billed + DURATION_TOLERANCE_SECONDS) {
      return {
        action: 'reject',
        errorCode: 'INPUT_DURATION_EXCEEDS_BILLED',
        billedSeconds: billed,
        measuredSeconds: probe.seconds,
        errorMessage:
          `Input ${kind} is ${probe.seconds.toFixed(2)}s long ` +
          `(${counted}s billable) but this job was billed for ${billed}s. ` +
          'The job was not started and your credits were released; ' +
          'please resubmit from the page so the duration is measured and billed correctly.',
      };
    }
    return {
      action: 'dispatch',
      billedSeconds: billed,
      measuredSeconds: probe.seconds,
    };
  } catch (error) {
    return {
      action: 'dispatch_unmeasured',
      billedSeconds: billed,
      reason: `guard_error: ${String(error).slice(0, 120)}`,
    };
  }
}
