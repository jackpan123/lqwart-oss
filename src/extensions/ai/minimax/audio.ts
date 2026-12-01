/**
 * MiniMax 语音三面的 create 流程(官方文档 2026-10-17 取证:
 * docs/api-reference/speech-t2a-http、voice-cloning-clone、voice-design-design、
 * file-management-upload;定价 docs/guides/pricing-paygo / pricing-video)。
 *
 * 三个 API 都是**同步**接口,按异步车道折叠纪律(见 client.ts 头注)在
 * create() 内跑完,结果折叠进 providerTaskId,get() 原样重建、零重调。
 *
 * ## TTS(speech-2.8-hd / speech-2.8-turbo)
 *
 *   POST {base}/v1/t2a_v2
 *   body: { model, text(≤10000 字符), stream:false, output_format:'url',
 *           language_boost:'auto',
 *           voice_setting{voice_id, speed[0.5,2], vol(0,10], pitch[-12,12], emotion},
 *           voice_modify{pitch,intensity,timbre[-100,100], sound_effects},
 *           audio_setting{format:'mp3', sample_rate:32000, bitrate:128000, channel:1} }
 *   resp: data.audio(24h 有效的下载 URL,output_format=url 时)、
 *         extra_info.usage_characters(计费字符数,官方口径 1 汉字=2 字符)、
 *         base_resp.status_code
 *
 *   `output_format:'url'` 是车道契约的要求:异步车道只认 unsignedUrls +
 *   downloadContent,hex 内联字节没有运输通道(折叠进 task id 会击穿
 *   uq_job_attempt_provider_task 的 btree 行宽上限)。
 *   计价 $100/M 字符(hd)/ $60/M 字符(turbo),2026-10-17 pricing 页。
 *   costUsd 返 null(官方报 usage 不报带内成本),usage_characters 进
 *   responseMeta 供成本核算。
 *
 * ## Voice Clone(voice-clone)
 *
 *   两步:POST /v1/files/upload(multipart,purpose=voice_clone,mp3/m4a/wav
 *   ≤20MB、10s–5min)→ file_id;再 POST /v1/voice_clone。
 *   ⚠️ file_id 是 int64(文档示例 123456789012345680 > 2^53),JSON.parse
 *   会丢精度 —— 从原始文本用正则取数字串,clone 请求体手工拼接为裸数字。
 *   音色费 $1.5/个,**首次用于合成时才扣**(pricing 页原文);7 天未被任何
 *   合成调用使用会被官方删除 —— 这是与 fal 时代的产品差异,待 owner 拍板
 *   (预览 synthesis 不计入「使用」)。
 *   响应 input_sensitive=true → refused(输入审查拒稿,终态)。
 *   预览:text 给了才回 demo_audio URL;车道必须有 ≥1 产物,故 prompt 为空
 *   直接 invalid(与 fal 代表单层的强制试听词一致)。
 *
 * ## Voice Design(voice-design)
 *
 *   POST /v1/voice_design {prompt(音色描述), preview_text(≤500), voice_id}
 *   → { voice_id, trial_audio(hex) }。
 *   trial_audio 只有 hex 一种形态(官方 OpenAPI 钉死),而 hex 字节无法经
 *   providerTaskId 折叠运输(见 client.ts 头注)。故 create() 紧接着用新音色
 *   跑一次 /v1/t2a_v2(output_format=url, speech-2.8-turbo 最低价档)产出
 *   预览 URL 作为车道产物。副作用(已在头注显性化,待 owner 确认):
 *     - 这次合成即「首次使用」,$3/个的音色费在 design 当场触发,
 *       同时预览字符按 turbo 档 $60/M 计费;
 *     - 音色由此变为「已使用」,不再受 7 天未用即删约束 —— 与 My Voice
 *       音色库的产品语义一致,这是选此方案的主因。
 *   第二步失败时音色已在供应商侧创建但未登记:抛错走结局未知 park,
 *   未使用的音色 7 天后官方自动删除,用户侧退款语义不受影响。
 */
import {
  ProviderError,
  type AsyncDispatchRequest,
  type AsyncJobSnapshot,
  type ProviderOpts,
} from '@/platform/kernel/provider';

import {
  encodeInlineTask,
  generateVoiceId,
  minimaxApiError,
  minimaxBase,
  minimaxHttpError,
  minimaxJsonHeaders,
  minimaxV1Json,
} from './client';

const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const num = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);
const bool = (v: unknown): v is boolean => typeof v === 'boolean';

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const put = (
  payload: Record<string, unknown>,
  key: string,
  value: unknown,
  allow: (v: unknown) => boolean = (v) => v !== undefined && v !== null
): void => {
  if (allow(value)) payload[key] = value;
};

const putRange = (
  payload: Record<string, unknown>,
  key: string,
  value: unknown,
  min: number,
  max: number
): void => {
  if (num(value)) payload[key] = clamp(value, min, max);
};

/** t2a 响应里 data.audio 在 output_format=url 时是 24h 下载 URL。 */
async function callT2a(
  request: AsyncDispatchRequest,
  opts: ProviderOpts,
  overrides: { model: string; voiceId?: string; text?: string }
): Promise<{ url: string; extra: Record<string, unknown>; traceId?: string }> {
  const tp = request.toolParams ?? {};
  const text = overrides.text ?? request.prompt;
  if (!str(text)) {
    throw new ProviderError('invalid', 'minimax t2a: empty text');
  }
  if (text.length > 10_000) {
    throw new ProviderError(
      'invalid',
      `minimax t2a: text ${text.length} chars exceeds the 10000 limit`
    );
  }

  const body: Record<string, unknown> = {
    model: overrides.model,
    text,
    stream: false,
    output_format: 'url',
    language_boost: str(tp.languageBoost) ? tp.languageBoost : 'auto',
    // 显式钉住产出格式:官方只文档化了 format 默认 mp3,采样率/码率默认值
    // 未文档化,显式给值消除方言漂移。2026-10-17 实测:响应 extra_info 回显
    // audio_sample_rate=32000 / bitrate=128000,下载文件 mp3 帧头核对一致。
    audio_setting: {
      format: 'mp3',
      sample_rate: 32_000,
      bitrate: 128_000,
      channel: 1,
    },
  };

  const voiceSetting: Record<string, unknown> = {};
  put(voiceSetting, 'voice_id', overrides.voiceId ?? tp.voice, str);
  putRange(voiceSetting, 'speed', tp.speed, 0.5, 2);
  // vol 官方值域 (0,10];fal 方言时代的表单下限是 0.01,0 会被端点拒。
  putRange(voiceSetting, 'vol', tp.volume, 0.01, 10);
  putRange(voiceSetting, 'pitch', tp.pitch, -12, 12);
  put(voiceSetting, 'emotion', tp.emotion, str);
  if (Object.keys(voiceSetting).length > 0) body.voice_setting = voiceSetting;

  const voiceModify: Record<string, unknown> = {};
  if (num(tp.tone) && tp.tone !== 0)
    voiceModify.pitch = Math.round(clamp(tp.tone, -100, 100));
  if (num(tp.intensity) && tp.intensity !== 0)
    voiceModify.intensity = Math.round(clamp(tp.intensity, -100, 100));
  if (num(tp.timbre) && tp.timbre !== 0)
    voiceModify.timbre = Math.round(clamp(tp.timbre, -100, 100));
  put(voiceModify, 'sound_effects', tp.soundEffects, str);
  if (Object.keys(voiceModify).length > 0) body.voice_modify = voiceModify;

  const response = await fetch(`${minimaxBase(opts)}/v1/t2a_v2`, {
    method: 'POST',
    headers: minimaxJsonHeaders(opts.apiKey),
    body: JSON.stringify(body),
    signal: opts.signal,
  });
  const payload = await minimaxV1Json(response, `t2a(${overrides.model})`);
  const data = payload.data as { audio?: string; status?: number } | null;
  if (!data || !str(data.audio)) {
    throw new ProviderError('invalid', 'minimax t2a: empty data.audio');
  }
  if (data.status !== undefined && data.status !== 2) {
    throw new ProviderError(
      'invalid',
      `minimax t2a: synthesis not completed (status=${data.status})`
    );
  }
  const extra = (payload.extra_info ?? {}) as Record<string, unknown>;
  return {
    url: data.audio,
    extra,
    traceId: str(payload.trace_id) ? payload.trace_id : undefined,
  };
}

/** TTS 两档(speech-2.8-hd / speech-2.8-turbo):一次同步调用即终态。 */
export async function createSpeech(
  request: AsyncDispatchRequest,
  opts: ProviderOpts
): Promise<AsyncJobSnapshot> {
  const { url, extra, traceId } = await callT2a(request, opts, {
    model: request.providerModelId,
  });
  return {
    providerTaskId: encodeInlineTask('t2a', { u: url, t: traceId }),
    status: 'completed',
    unsignedUrls: [url],
    costUsd: null, // 官方只报 usage_characters,不报带内成本
    errorMessage: null,
    responseMeta: {
      model: request.providerModelId,
      usageCharacters: extra.usage_characters ?? null,
      wordCount: extra.word_count ?? null,
      audioLengthMs: extra.audio_length ?? null,
      audioFormat: extra.audio_format ?? 'mp3',
      traceId: traceId ?? null,
    },
  };
}

/**
 * Voice Clone:上传源音频 → voice_clone。
 * 产物 = 音色(customVoiceId 进 responseMeta,executor 落 user_voice);
 * demo_audio URL 是车道要的预览产物。
 */
export async function createVoiceClone(
  request: AsyncDispatchRequest,
  opts: ProviderOpts
): Promise<AsyncJobSnapshot> {
  if (!str(request.audioUrl)) {
    throw new ProviderError(
      'invalid',
      'minimax voice-clone: audioUrl (source audio) is required'
    );
  }
  const tp = request.toolParams ?? {};
  if (!str(request.prompt)) {
    // 车道必须落 ≥1 个产物资产,而无 text 时端点不回 demo_audio
    // (与 fal 方言时代表单层强制试听词的约束一致)。
    throw new ProviderError(
      'invalid',
      'minimax voice-clone: preview text (prompt) is required by the lane'
    );
  }

  // 1) 拉回源音频(R2 公开 URL)→ 重新上传给 MiniMax。
  const source = await fetch(request.audioUrl, { signal: opts.signal });
  if (!source.ok) {
    throw new ProviderError(
      source.status >= 500 ? 'transient' : 'invalid',
      `minimax voice-clone: source audio download ${source.status}`,
      source.status
    );
  }
  const bytes = new Uint8Array(await source.arrayBuffer());
  if (bytes.length === 0) {
    throw new ProviderError('invalid', 'minimax voice-clone: empty source audio');
  }
  if (bytes.length > 20 * 1024 * 1024) {
    throw new ProviderError(
      'invalid',
      'minimax voice-clone: source audio exceeds the 20MB upload limit'
    );
  }
  const sourceType = source.headers.get('content-type') ?? 'audio/mpeg';

  const form = new FormData();
  form.append('purpose', 'voice_clone');
  form.append(
    'file',
    new Blob([bytes], { type: sourceType }),
    'clone-source.mp3'
  );
  const upload = await fetch(`${minimaxBase(opts)}/v1/files/upload`, {
    method: 'POST',
    headers: { authorization: `Bearer ${opts.apiKey}` },
    body: form,
    signal: opts.signal,
  });
  const uploadText = await upload.text().catch(() => '');
  if (!upload.ok) {
    throw minimaxHttpError(
      upload.status,
      `minimax: voice-clone upload HTTP ${upload.status} ${uploadText.slice(0, 300)}`
    );
  }
  // file_id 是 int64,超出 2^53:只从原始文本取数字串,不走 JSON.parse。
  const fileIdMatch = /"file_id"\s*:\s*"?(\d+)"?/.exec(uploadText);
  if (!fileIdMatch) {
    throw new ProviderError(
      'invalid',
      `minimax voice-clone: upload response has no file_id ${uploadText.slice(0, 200)}`
    );
  }
  const uploadCode = /"status_code"\s*:\s*(-?\d+)/.exec(uploadText);
  if (uploadCode && uploadCode[1] !== '0') {
    const msgMatch = /"status_msg"\s*:\s*"([^"]*)"/.exec(uploadText);
    throw minimaxApiError(
      Number(uploadCode[1]),
      `minimax: voice-clone upload status_code=${uploadCode[1]} ${msgMatch?.[1] ?? ''}`
    );
  }
  const fileId = fileIdMatch[1];

  // 2) 复刻。file_id 以裸数字字面量拼进 JSON(精度见上)。
  const voiceId = generateVoiceId('lqwc');
  const cloneFields: Record<string, unknown> = {
    voice_id: voiceId,
    text: request.prompt.slice(0, 1000),
    // model 在带 text 时 required;缺省给 hd 档(fal 时代预览即同模型)。
    model: str(tp.model) ? tp.model : 'speech-2.8-hd',
  };
  put(cloneFields, 'need_noise_reduction', tp.noiseReduction, bool);
  put(cloneFields, 'need_volume_normalization', tp.volumeNormalization, bool);
  putRange(cloneFields, 'accuracy', tp.accuracy, 0, 1);
  // clone_prompt(≤8s 参考小样 + 转写)暂未接:需要第二次上传与表单新控件,
  // TODO(未核实对接面)。
  const cloneBody = JSON.stringify(cloneFields).replace(
    '{',
    `{"file_id":${fileId},`
  );
  const clone = await fetch(`${minimaxBase(opts)}/v1/voice_clone`, {
    method: 'POST',
    headers: minimaxJsonHeaders(opts.apiKey),
    body: cloneBody,
    signal: opts.signal,
  });
  const payload = await minimaxV1Json(clone, 'voice-clone');
  if (payload.input_sensitive === true) {
    throw new ProviderError(
      'refused',
      `minimax voice-clone: input rejected by content review (type=${String(
        payload.input_sensitive_type
      )})`
    );
  }
  const demoAudio = str(payload.demo_audio) ? payload.demo_audio : undefined;
  if (!demoAudio) {
    throw new ProviderError(
      'invalid',
      'minimax voice-clone: no demo_audio in response (preview text missing?)'
    );
  }
  return {
    providerTaskId: encodeInlineTask('vc', { v: voiceId, u: demoAudio }),
    status: 'completed',
    unsignedUrls: [demoAudio],
    costUsd: null, // $1.5/个在首次合成时才扣,本次调用官方未报带内成本
    errorMessage: null,
    responseMeta: {
      customVoiceId: voiceId,
      fileId,
      previewUsageCharacters:
        (payload.extra_info as Record<string, unknown> | undefined)
          ?.usage_characters ?? null,
    },
  };
}

/**
 * Voice Design:voice_design → 紧接一次 t2a(turbo 档,output_format=url)
 * 产出预览 URL。为什么必须有第二次调用见文件头注。
 */
export async function createVoiceDesign(
  request: AsyncDispatchRequest,
  opts: ProviderOpts
): Promise<AsyncJobSnapshot> {
  if (!str(request.prompt)) {
    throw new ProviderError(
      'invalid',
      'minimax voice-design: prompt (voice description) is required'
    );
  }
  const tp = request.toolParams ?? {};
  const previewText = (
    str(tp.previewText)
      ? tp.previewText
      : "Hello! This is a short preview of the voice you just designed."
  ).slice(0, 500);
  const requestedId = generateVoiceId('lqwd');

  const design = await fetch(`${minimaxBase(opts)}/v1/voice_design`, {
    method: 'POST',
    headers: minimaxJsonHeaders(opts.apiKey),
    body: JSON.stringify({
      prompt: request.prompt,
      preview_text: previewText,
      voice_id: requestedId,
    }),
    signal: opts.signal,
  });
  const payload = await minimaxV1Json(design, 'voice-design');
  const voiceId = str(payload.voice_id) ? payload.voice_id : requestedId;

  // 预览产物:trial_audio 只有 hex,无运输通道(头注)—— 用新音色跑一次
  // t2a 拿 24h URL。这次合成同时是「首次使用」,音色转为常驻。
  const preview = await callT2a(request, opts, {
    model: 'speech-2.8-turbo',
    voiceId,
    text: previewText,
  });
  return {
    providerTaskId: encodeInlineTask('vd', { v: voiceId, u: preview.url }),
    status: 'completed',
    unsignedUrls: [preview.url],
    costUsd: null, // $3/个首次合成时扣 + 预览字符费;官方未报带内成本
    errorMessage: null,
    responseMeta: {
      customVoiceId: voiceId,
      previewUsageCharacters: preview.extra.usage_characters ?? null,
      traceId: preview.traceId ?? null,
    },
  };
}
