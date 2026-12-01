/**
 * MiniMax 官方异步适配器(Hailuo 视频 + 语音三面),一个 slug 一个适配器
 * (ASYNC_ADAPTERS 按 slug 索引,fal/videos.ts 同款形态),内部按
 * providerModelId 分派:
 *
 *   MiniMax-H3 / MiniMax-H3-Max   → 真异步任务(创建 → 轮询)
 *   speech-2.8-hd / -turbo        → 同步 t2a,create 内跑完(见 audio.ts)
 *   voice-clone / voice-design    → 同步,create 内跑完
 *
 * ## 视频协议(2026-10-21 官方 OpenAPI 快照:
 *    /tmp/lqwart-h3-official-v2.json,来源
 *    https://platform.minimax.io/docs/api-reference/video/generation/api/v2-video-generation.json)
 *
 *   创建  POST {base}/v2/video_generation
 *         { model, content[], resolution, duration, ratio? }
 *         → { task_id }
 *   查询  GET {base}/v2/query/video_generation/{task_id}
 *         → { task: { status: queued|running|succeeded|failed|cancelled,
 *             content.url(限时下载地址,过期可重新查询换新), usage{…},
 *             error{code,message}(仅失败时) } }
 *   产物  content.url 直链,downloadContent 裸 fetch(URL 限时,官方建议
 *         即取即存;超时未取的重查会回新 URL,所以 get() 每次都从查询
 *         结果取 URL,不缓存)。
 *
 * ## 方言映射(契约字段 → 官方字段)
 *
 *   providerModelId   → model(原样,'MiniMax-H3' / 'MiniMax-H3-Max')
 *   prompt            → content[0] {type:'text'}(必填,≤7000 字符)
 *   imageUrl          → content {type:'image_url', role:'first_frame'}
 *   endImageUrl       → content {type:'image_url', role:'last_frame'}
 *   toolParams.referenceImageUrls  → role=reference_image (max 9)
 *   toolParams.referenceVideoUrls  → role=reference_video (max 3)
 *   toolParams.referenceAudioUrls  → role=reference_audio (max 3)
 *   videoUrl/audioUrl (first-class) → single reference_video/reference_audio
 *                       (the shared form uses toolParams; both inputs map to
 *                       the same official roles, never to first/last frame)
 *   resolution        → resolution('768p'→'768P' 等大小写归一;
 *                       H3: 768P/2K;H3-Max: 480P/768P,越界 = invalid 退款)
 *   durationSeconds   → duration(整数,H3 [4,15] / H3-Max [5,15];
 *                       **不 clamp** —— 越界/非整数 = invalid,在扣费前拒绝)
 *   aspectRatio       → ratio。t2v 必填且不能 adaptive(缺省 16:9 兜底);
 *                       i2v 由输入图决定,不下发(官方:发了也被忽略);
 *                       r2v 可选,显式 9:16 等具体档照发。
 *   first_frame/last_frame 与任何 reference_* **互斥**;last_frame 必须与
 *   first_frame 成对。违反 = invalid,不静默丢任何输入。
 *   seed / generateAudio / promptExtend → v2 协议没有这些字段;H3 天生带音
 *                       (无声轨开关),全部不下发。H3-Max 的
 *                       extra.prompt_expansion_mode:官方仅确认该字段存在、
 *                       缺省 balanced,且禁止传 'balance'/空串/布尔;枚举全集
 *                       未列 TODO(未核实),缺省不下发(服务端默认 balanced)。
 *   callbackUrl       → 本适配器 webhookCapable=false(poll-only),车道不会
 *                       传;收到也忽略(callback 需 challenge 验证基建)。
 *
 * 计价(2026-10-21 官方 OpenAPI / pricing 页取证,成本口径见
 * shared/contracts/minimax-h3.ts;适配器不扣费):
 *   MiniMax-H3      768P $0.08/s · 2K $0.13/s(输入图前 5 张免费,超出 $0.04/张;
 *                   参考视频输入 $0.08/s;参考音频输入免费)
 *   MiniMax-H3-Max  480P $0.05/s · 768P $0.08/s(前 2 张免费,超出 $0.074/张)
 * costUsd 恒 null(官方报 usage 秒数不报带内成本,usage 进 responseMeta)。
 */
import {
  ProviderError,
  type AsyncDispatchRequest,
  type AsyncJobSnapshot,
  type AsyncProviderAdapter,
  type ProviderOpts,
  type VideoJobStatus,
} from '@/platform/kernel/provider';
import {
  MINIMAX_VIDEO_LIMITS,
  MINIMAX_VIDEO_RATIOS,
  minimaxR2vRatio,
  normalizeMinimaxResolution,
  validateMinimaxDuration,
  validateMinimaxVideoContent,
} from '@/shared/contracts/minimax-h3';

import {
  createSpeech,
  createVoiceClone,
  createVoiceDesign,
} from './audio';
import {
  decodeInlineTask,
  decodeVideoTaskId,
  encodeVideoTaskId,
  minimaxBase,
  minimaxHttpError,
  minimaxJsonHeaders,
} from './client';

const VIDEO_MODELS = /^MiniMax-H3(-Max)?$/;
const SPEECH_MODELS = /^speech-2\.8-(hd|turbo)$/;

const T2V_RATIOS = new Set(['21:9', '16:9', '4:3', '1:1', '3:4', '9:16']);

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => str(item))
    : [];
}

function buildVideoBody(request: AsyncDispatchRequest): Record<string, unknown> {
  const model = request.providerModelId;
  if (!VIDEO_MODELS.test(model)) {
    throw new ProviderError('invalid', `minimax: unknown video model ${model}`);
  }
  if (!str(request.prompt)) {
    // 官方:content 必须含一条非空 text,否则参数错误(2013)。
    throw new ProviderError('invalid', 'minimax video: prompt is required');
  }
  if (request.prompt.length > MINIMAX_VIDEO_LIMITS.maxPromptChars) {
    throw new ProviderError(
      'invalid',
      `minimax video: prompt ${request.prompt.length} chars exceeds the ${MINIMAX_VIDEO_LIMITS.maxPromptChars} limit`
    );
  }

  /*
   * 参考输入只有一套语义:表单层收 `toolParams.reference*Urls`(与 fal
   * ref2v 同一契约);lane 的一等 videoUrl/audioUrl 也映射到同一官方 role,
   * 绝不把参考视频/音频当成首帧或静默丢掉。
   */
  const toolParams =
    request.toolParams && typeof request.toolParams === 'object'
      ? request.toolParams
      : {};
  const referenceImages = stringList(toolParams.referenceImageUrls);
  const referenceVideos = [
    ...stringList(toolParams.referenceVideoUrls),
    ...(str(request.videoUrl) ? [request.videoUrl] : []),
  ];
  const referenceAudios = [
    ...stringList(toolParams.referenceAudioUrls),
    ...(str(request.audioUrl) ? [request.audioUrl] : []),
  ];

  const { mode, errors } = validateMinimaxVideoContent({
    firstFrame: str(request.imageUrl) ? request.imageUrl : undefined,
    lastFrame: str(request.endImageUrl) ? request.endImageUrl : undefined,
    referenceImages,
    referenceVideos,
    referenceAudios,
  });
  if (errors.length > 0)
    throw new ProviderError('invalid', `minimax video: ${errors.join('; ')}`);

  const content: Record<string, unknown>[] = [
    { type: 'text', text: request.prompt },
  ];
  if (mode === 'i2v') {
    content.push({
      type: 'image_url',
      image_url: { url: request.imageUrl },
      role: 'first_frame',
    });
    if (str(request.endImageUrl))
      content.push({
        type: 'image_url',
        image_url: { url: request.endImageUrl },
        role: 'last_frame',
      });
  }
  if (mode === 'r2v') {
    for (const url of referenceImages)
      content.push({
        type: 'image_url',
        image_url: { url },
        role: 'reference_image',
      });
    for (const url of referenceVideos)
      content.push({
        type: 'video_url',
        video_url: { url },
        role: 'reference_video',
      });
    for (const url of referenceAudios)
      content.push({
        type: 'audio_url',
        audio_url: { url },
        role: 'reference_audio',
      });
  }

  // resolution:必填;大小写归一,按模型值域校验(越界 = 参数畸形终态退款,
  // 不静默降档 —— 降档是「付了 2K 的钱给 768P 的货」)。
  const resolution = normalizeMinimaxResolution(model, request.resolution);
  if (!resolution) {
    throw new ProviderError(
      'invalid',
      `minimax video: resolution ${request.resolution ?? '(missing)'} not supported by ${model}`
    );
  }

  // 时长:严格整数区间,**不 clamp**。越界请求在受理/扣费之前就应被拒绝。
  const durationError = validateMinimaxDuration(
    model,
    request.durationSeconds
  );
  if (durationError) throw new ProviderError('invalid', durationError);
  const duration = request.durationSeconds ?? 5;

  const body: Record<string, unknown> = {
    model,
    content,
    resolution,
    duration,
  };
  if (mode === 't2v') {
    const ratio = request.aspectRatio ?? '16:9';
    if (!T2V_RATIOS.has(ratio)) {
      throw new ProviderError(
        'invalid',
        `minimax video: aspectRatio ${ratio} not in ${[...T2V_RATIOS].join('/')}`
      );
    }
    body.ratio = ratio;
  } else if (mode === 'r2v' && request.aspectRatio !== undefined) {
    // R2V 可选显式画幅,9:16 是一等值;adaptive 也合法。
    const ratio = minimaxR2vRatio(request.aspectRatio);
    if (!ratio) {
      throw new ProviderError(
        'invalid',
        `minimax video: aspectRatio ${request.aspectRatio} not in ${MINIMAX_VIDEO_RATIOS.join('/')}`
      );
    }
    body.ratio = ratio;
  }
  // i2v:ratio 由输入图决定,不下发(官方默认 adaptive)。
  return body;
}

function str(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0;
}

async function createVideoTask(
  request: AsyncDispatchRequest,
  opts: ProviderOpts
): Promise<AsyncJobSnapshot> {
  const body = buildVideoBody(request);
  const response = await fetch(`${minimaxBase(opts)}/v2/video_generation`, {
    method: 'POST',
    headers: minimaxJsonHeaders(opts.apiKey),
    body: JSON.stringify(body),
    signal: opts.signal,
  });
  const text = await response.text().catch(() => '');
  if (!response.ok) {
    throw minimaxHttpError(
      response.status,
      `minimax: video create HTTP ${response.status} ${text.slice(0, 300)}`
    );
  }
  let taskId: string | undefined;
  try {
    const payload = JSON.parse(text) as { task_id?: unknown };
    taskId = str(payload.task_id) ? payload.task_id : undefined;
  } catch {
    taskId = undefined;
  }
  if (!taskId) {
    throw new ProviderError(
      'invalid',
      `minimax: video create returned no task_id ${text.slice(0, 200)}`
    );
  }
  return {
    providerTaskId: encodeVideoTaskId(taskId),
    status: 'pending',
    unsignedUrls: [],
    costUsd: null,
    errorMessage: null,
  };
}

const VIDEO_STATUS_MAP: Record<string, VideoJobStatus> = {
  queued: 'pending',
  running: 'in_progress',
  succeeded: 'completed',
  failed: 'failed',
  cancelled: 'cancelled',
};

async function queryVideoTask(
  taskId: string,
  opts: ProviderOpts
): Promise<AsyncJobSnapshot> {
  const response = await fetch(
    `${minimaxBase(opts)}/v2/query/video_generation/${encodeURIComponent(taskId)}`,
    { headers: minimaxJsonHeaders(opts.apiKey), signal: opts.signal }
  );
  const text = await response.text().catch(() => '');
  if (!response.ok) {
    throw minimaxHttpError(
      response.status,
      `minimax: video query HTTP ${response.status} ${text.slice(0, 300)}`
    );
  }
  let task:
    | {
        status?: string;
        content?: { url?: string };
        error?: { code?: string; message?: string };
        usage?: Record<string, unknown>;
        ratio?: string;
        resolution?: string;
        duration?: number;
      }
    | undefined;
  try {
    task = (JSON.parse(text) as { task?: typeof task }).task;
  } catch {
    task = undefined;
  }
  if (!task || !str(task.status)) {
    throw new ProviderError(
      'invalid',
      `minimax: video query malformed response ${text.slice(0, 200)}`
    );
  }
  const status = VIDEO_STATUS_MAP[task.status];
  if (!status) {
    // 未知状态串按失败收敛(fal queue 先例:防轮询永动)。
    return {
      providerTaskId: encodeVideoTaskId(taskId),
      status: 'failed',
      unsignedUrls: [],
      costUsd: null,
      errorMessage: `minimax reported unknown status "${task.status}"`,
    };
  }
  if (status === 'completed') {
    const url = task.content?.url;
    if (!str(url)) {
      return {
        providerTaskId: encodeVideoTaskId(taskId),
        status: 'failed',
        unsignedUrls: [],
        costUsd: null,
        errorMessage: 'minimax: succeeded task carried no content.url',
      };
    }
    return {
      providerTaskId: encodeVideoTaskId(taskId),
      status,
      unsignedUrls: [url],
      costUsd: null,
      errorMessage: null,
      responseMeta: {
        usage: task.usage ?? null,
        ratio: task.ratio ?? null,
        resolution: task.resolution ?? null,
        duration: task.duration ?? null,
      },
    };
  }
  if (status === 'failed' || status === 'cancelled') {
    const code = task.error?.code;
    const message = task.error?.message;
    return {
      providerTaskId: encodeVideoTaskId(taskId),
      status,
      unsignedUrls: [],
      costUsd: null,
      errorMessage:
        [code, message].filter(Boolean).join(' ').slice(0, 300) || null,
    };
  }
  return {
    providerTaskId: encodeVideoTaskId(taskId),
    status,
    unsignedUrls: [],
    costUsd: null,
    errorMessage: null,
  };
}

/**
 * 同步语音结果的快照重建:折叠在 providerTaskId 里的结果就是终态
 * (create 已跑完),get 零重调、幂等。
 */
function inlineSnapshot(providerTaskId: string): AsyncJobSnapshot {
  const inline = decodeInlineTask(providerTaskId);
  if (!inline) {
    throw new ProviderError(
      'invalid',
      `minimax: unrecognized providerTaskId ${providerTaskId.slice(0, 40)}`
    );
  }
  const url = inline.payload.u;
  const voiceId = inline.payload.v;
  return {
    providerTaskId,
    status: 'completed',
    unsignedUrls: str(url) ? [url] : [],
    costUsd: null,
    errorMessage: null,
    responseMeta: {
      ...(str(voiceId) ? { customVoiceId: voiceId } : {}),
      inlineKind: inline.kind,
    },
  };
}

export const minimaxAsync: AsyncProviderAdapter = {
  slug: 'minimax',
  // poll-only:官方支持 callback_url(challenge 验证 + 状态推送),但 webhook
  // ingress 未建(现仅 openrouter 有);接 ingress 前保持 false。
  webhookCapable: false,

  async create(
    request: AsyncDispatchRequest,
    opts: ProviderOpts
  ): Promise<AsyncJobSnapshot> {
    const id = request.providerModelId;
    if (VIDEO_MODELS.test(id)) return createVideoTask(request, opts);
    if (SPEECH_MODELS.test(id)) return createSpeech(request, opts);
    if (id === 'voice-clone') return createVoiceClone(request, opts);
    if (id === 'voice-design') return createVoiceDesign(request, opts);
    throw new ProviderError(
      'invalid',
      `minimax: unknown providerModelId "${id}"`
    );
  },

  async get(
    providerTaskId: string,
    opts: ProviderOpts
  ): Promise<AsyncJobSnapshot> {
    const taskId = decodeVideoTaskId(providerTaskId);
    if (taskId) return queryVideoTask(taskId, opts);
    return inlineSnapshot(providerTaskId);
  },

  async downloadContent(
    snapshot: AsyncJobSnapshot,
    opts: ProviderOpts & { index?: number }
  ): Promise<Response> {
    const url = snapshot.unsignedUrls[opts.index ?? 0];
    if (!url) {
      throw new ProviderError('invalid', 'minimax: no output url to download');
    }
    // 官方 CDN 直链,无需鉴权头。
    const response = await fetch(url, { signal: opts.signal });
    if (!response.ok) {
      throw minimaxHttpError(
        response.status,
        `minimax: content download HTTP ${response.status}`
      );
    }
    return response;
  },
};
