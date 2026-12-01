/**
 * BytePlus ModelArk / 火山方舟 异步适配器(2026-10-17 直采,fal 退役批次)。
 *
 * 一个 adapter 三条上游链,按 provider_model_id 前缀分派:
 *
 * 1) Seedance 视频 t2v/i2v(裸模型 id,如 dreamina-seedance-2-5-260628 /
 *    doubao-seedance-2-5-260628)—— ModelArk 内容生成任务 API,Bearer:
 *      POST {base}/contents/generations/tasks        → { id }
 *      GET  {base}/contents/generations/tasks/{id}   → task 对象
 *    字段实证(2026-10-16):火山方舟官方文档 www.volcengine.com/docs/82379/1520757
 *    (创建)与 1521309(查询)—— content[] 的 text/image_url(role
 *    first_frame|last_frame|reference_image)/video_url/audio_url;
 *    resolution 480p|720p|1080p|4k、ratio 16:9|4:3|1:1|3:4|9:16|21:9|adaptive、
 *    duration 整数秒、generate_audio、seed、watermark;查询返回 status
 *    queued|running|cancelled|succeeded|failed|expired 与
 *    content.video_url(24h 有效)。BytePlus 国际站同构(模型 id 前缀
 *    dreamina-*,deprecation 页 docs.byteplus.com/en/docs/modelark/
 *    model-deprecation-notice 交叉印证)。
 *    2026-10-17 真key补证(国际站 ark.ap-southeast.bytepluses.com):
 *    - 端点路径与 Bearer 鉴权实测可达(错误应答来自模型路由层而非网关);
 *    - 错误信封 OpenAI 形 { error: { code, message, param, type } };
 *      模型未激活 = HTTP 404 code=ModelNotOpen → mappedHttpError 归
 *      invalid 终态(账户配置态,不重试、不跳路由,语义正确保持);
 *    - 当日任务生命周期字段未实证:全部 dreamina-seedance-2-* 与
 *      seedance-1-0-pro* 模型账户未激活(404 ModelNotOpen);
 *      seedance-1-0-lite 系/1-5-pro 已下架(InvalidEndpointOrModel,
 *      与 /models status=Retiring 一致),路由不应再用这两代 id。
 *    2026-10-18 owner 激活后补测(dreamina-seedance-2-0-mini-260615):
 *    - 4s/480p/9:16/无音频 t2v 通过本适配器提交、轮询、下载;实见
 *      running → succeeded,content.video_url 无需鉴权即可下载 MP4;
 *    - usage { completion_tokens: 40594, total_tokens: 40594 },另带
 *      seed=11/duration=4/resolution=480p/ratio=9:16;未返回实际美元成本,
 *      costUsd 保持 null。媒体实测 496×864、24fps、4.041667s;
 *    - 随后补测 2.0/fast/2.5 文生视频,三款均通过提交/轮询/下载;
 *      四款还经 registry 合成凭据完成单首帧 i2v,下载与整段解码通过。
 *      2.5 i2v adaptive 实出484×844/ratio=121:211,不可宣称精确9:16;
 *      本次不覆盖首尾帧、OmniHuman/VOD或本剧角色一致性。
 *    - 共享表单 auto 画幅在适配器转换为官方 ratio=adaptive。
 *    - 官方 create-video-generation-task-api(2026-10-18 核验)限定
 *      Seedance 2.5 首帧/首尾帧 i2v 只能 ratio=adaptive,画幅跟随首帧。
 *      先校验共享画幅词表再映射;2.5 t2v 与2.0/fast/mini 保留所选画幅。
 *      https://docs.byteplus.com/en/docs/modelark/create-video-generation-task-api
 *    - 多参考图(LQW-325,同一文档 2026-10-24 读,页面 UpdatedTime
 *      2026-10-20):role=reference_image 的 image_url 逐张进 content[];
 *      2.5 收 1–30 张、2.0 系列 1–9 张;首帧 / 首尾帧 / omni 参考三种
 *      场景互斥不可混用(混用在受理前拒为 invalid,不扣费);参考生视频
 *      的 ratio 与 duration 无特殊约束(2.5 仍是 4–30 秒、可指定画幅)。
 *      计费页 model-pricing:无视频输入一档价,token 只算输入视频时长 +
 *      输出时长,参考图不另计。本车道只接参考图;参考视频 / 音频未登记,
 *      出现即拒(不静默丢弃已计费的输入)。ref2v 路由行的 provider_model_id
 *      是 `<模型>#ref2v`(路由唯一索引所需,0117 kling 先例),发上游前去掉。
 *
 * 2) OmniHuman 口型(provider_model_id = 'vision:<req_key>')——
 *    BytePlus Vision CV 任务 API,AK/SK HMAC-SHA256 签名(sigv4.ts):
 *      POST https://cv.byteplusapi.com/?Action=CVSubmitTask&Version=2024-06-06
 *      POST https://cv.byteplusapi.com/?Action=CVGetResult&Version=2024-06-06
 *    实证(2026-10-16):docs.byteplus.com/en/docs/byteplus-vision/
 *    BytePlus_OmniHuman-1_API_Document-BP —— body {req_key, image_url,
 *    audio_url, callback_url?};应答 code 10000 为成功,data.task_id;
 *    查询 data.status in_queue|generating|done|not_found|expired,done 时
 *    data.resp_data 是 JSON 字符串,内含 video_url(1h 有效)。
 *    TODO(未核实):该文档是 OmniHuman-1.0 Quick Mode(req_key
 *    realman_avatar_picture_omni_cv);1.5/2.0 的 req_key 与 prompt /
 *    resolution / turbo 参数未在官方公开文档出现,开通后需从控制台/
 *    文档确认。当前只落文档有的三个键,面上 resolution/turboMode/prompt
 *    不发送、记入 responseMeta.droppedParams 备查。
 *
 * 3) vCube 视频超分(provider_model_id = 'vod:vcube:standard|pro')——
 *    BytePlus VOD OpenAPI,AK/SK 签名:
 *      UploadMediaByUrl(2020-08-01,form 表单)拉取源视频进点播空间 → Vid
 *      StartExecution(2025-01-01)提交场景式画质增强任务 → RunId
 *      GetExecution(2025-01-01)轮询 → Output.Task.Enhance.FileId
 *      GetPlayInfo 取播放地址
 *    实证(2026-10-16):www.volcengine.com/docs/video_on_demand/
 *    Submitscene-basedimagequalityenhancementtasks(StartExecution 全字段:
 *    MoeEnhance.Config common|ugc|short_series|aigc|old_film,Target.Res
 *    240p..8k,Target.Fps (0,120],VideoStrategy.EnhanceLevel Fast|Standard|
 *    Pro)与 docs/4/1582325(GetExecution:Status Success|Failed|
 *    PendingStart|Running|Terminated,Output.Task.Enhance=TranscodeInfo)。
 *    EnhanceLevel 映射:standard 条 → Standard,pro 条 → Pro(与 fal 0104
 *    方言 enhancement_tier 对齐);Config 恒 'aigc'(面是 AI 生成视频超分)。
 *    幂等:Control.ClientToken = 任务 id 的散列(官方「相同请求不重复执行」
 *    语义),get() 每次轮询都先幂等 StartExecution 再 GetExecution ——
 *    因为 executor 只在 create 时记一次 providerTaskId(lanes.ts:870,
 *    1110),两段式(拉取→增强)状态必须全部编码进任务 id 由 get() 推进。
 *    TODO(未核实):UploadMediaByUrl 请求字段名(URLSets 结构按火山 SDK
 *    惯例,文档只实证了 Action/Version/表单格式);QueryUploadTaskInfo 未接
 *    (StartExecution 对未就绪 Vid 报 InvalidVidOrUri,按「仍在拉取」挂
 *    pending);GetPlayInfo 的 Version 与 PlayInfoList.MainPlayUrl 路径;
 *    BytePlus 国际站 VOD 域名 vod.byteplusapi.com 与签名区 ap-southeast-1。
 *    依赖非密钥配置 BYTEPLUS_VOD_SPACE_NAME(owner 控制台预建空间)。
 *
 * 凭据:opts.apiKey = `${BYTEPLUS_API_KEY}|${BYTEPLUS_ACCESS_KEY}|
 * ${BYTEPLUS_SECRET_KEY}`(manifest.composeApiKey)。链 1 用 Bearer;
 * 链 2/3 需 AK/SK,缺失按 terminal invalid 结算(不扣费,money-safe)。
 *
 * webhookCapable = false:ModelArk callback_url 与 Vision callback_url 都
 * 存在,但 webhook ingress 未建(契约 §6.1:要 true 必须同时接 ingress),
 * 本轮 poll-only。
 */
import {
  ProviderError,
  type AsyncDispatchRequest,
  type AsyncJobSnapshot,
  type AsyncProviderAdapter,
  type ProviderOpts,
} from '@/platform/kernel/provider';
import { createHash } from 'node:crypto';

import { volcSignedFetch, type VolcCredentials } from './sigv4';
import { DEFAULT_BYTEPLUS_ARK_BASE_URL } from './images';

// ---------------------------------------------------------------------------
// 凭据与区域
// ---------------------------------------------------------------------------

function parseCompositeKey(apiKey: string): {
  bearer: string;
  signing: VolcCredentials | null;
} {
  const [bearer, accessKey, secretKey] = apiKey.split('|');
  return {
    bearer: bearer ?? '',
    signing: accessKey && secretKey ? { accessKey, secretKey } : null,
  };
}

function requireSigning(apiKey: string): VolcCredentials {
  const { signing } = parseCompositeKey(apiKey);
  if (!signing) {
    throw new ProviderError(
      'invalid',
      'byteplus: BYTEPLUS_ACCESS_KEY/BYTEPLUS_SECRET_KEY not configured (Vision/VOD lanes need AK/SK signing)'
    );
  }
  return signing;
}

/** baseUrl 指向国内火山方舟(*.volces.com)= 国内面,Vision/VOD 随之切域名。 */
function isDomestic(baseUrl?: string): boolean {
  return (baseUrl ?? '').includes('volces.com');
}

function visionEndpoint(domestic: boolean): { host: string; region: string } {
  // TODO(未核实): BytePlus 国际面签名区按公开文档惯例取 ap-southeast-1。
  return domestic
    ? { host: 'visual.volcengineapi.com', region: 'cn-north-1' }
    : { host: 'cv.byteplusapi.com', region: 'ap-southeast-1' };
}

function vodEndpoint(domestic: boolean): { host: string; region: string } {
  // TODO(未核实): vod.byteplusapi.com 与 ap-southeast-1 待 BytePlus VOD
  // 文档/控制台确认(国内 vod.volcengineapi.com + cn-north-1 已实证)。
  return domestic
    ? { host: 'vod.volcengineapi.com', region: 'cn-north-1' }
    : { host: 'vod.byteplusapi.com', region: 'ap-southeast-1' };
}

function arkBase(opts: ProviderOpts): string {
  return (opts.baseUrl ?? DEFAULT_BYTEPLUS_ARK_BASE_URL).replace(/\/+$/, '');
}

// ---------------------------------------------------------------------------
// 错误映射(HTTP 层 + 火山业务码层)
// ---------------------------------------------------------------------------

function mappedHttpError(
  status: number,
  tag: string,
  text: string
): ProviderError {
  let code: string | undefined;
  let detail = text.slice(0, 300);
  try {
    const payload = JSON.parse(text) as {
      error?: { code?: unknown; message?: unknown };
    } | null;
    if (typeof payload?.error?.code === 'string') {
      code = payload.error.code;
      detail = code;
      if (typeof payload.error.message === 'string') {
        detail += `: ${payload.error.message}`;
      }
    }
  } catch {
    // 非结构化响应保留原有 HTTP 归类;不以自由文本猜测内容拒绝。
  }
  const message = `byteplus: ${tag} ${status} ${detail}`;
  if (status === 401 || status === 403) {
    return new ProviderError('auth', message, status);
  }
  if (status === 429 || status >= 500) {
    return new ProviderError('transient', message, status);
  }
  if (
    code === 'InputImageSensitiveContentDetected' ||
    code?.startsWith('InputImageSensitiveContentDetected.')
  ) {
    // 2026-10-18 EP1 实测 PrivacyInformation:终态拒绝,禁止换路重试。
    return new ProviderError('refused', message, status);
  }
  return new ProviderError('invalid', message, status);
}

/** Vision CV 业务码:HTTP 200 但 code != 10000。 */
function visionBusinessError(code: number, message: string): ProviderError {
  const text = `byteplus: vision code=${code} ${message.slice(0, 300)}`;
  if (code === 50400) return new ProviderError('auth', text);
  // 50510 Algovproxy Risk Error = 风控/内容拒稿,终态,禁止 route-hopping。
  if (code === 50510) return new ProviderError('refused', text);
  return new ProviderError('invalid', text);
}

/** 火山 OpenAPI 公共信封:{ ResponseMetadata: { Error?: {Code,Message} }, Result } */
interface VolcEnvelope {
  ResponseMetadata?: {
    Error?: { Code?: string; Message?: string } | null;
  };
  Result?: Record<string, unknown>;
}

function volcResult(payload: VolcEnvelope, tag: string): Record<string, unknown> {
  const error = payload.ResponseMetadata?.Error;
  if (error && (error.Code || error.Message)) {
    const code = error.Code ?? '';
    const text = `byteplus: ${tag} ${code} ${(error.Message ?? '').slice(0, 300)}`;
    if (/AccessDenied|SignatureDoesNotMatch|Authentication/i.test(code)) {
      throw new ProviderError('auth', text);
    }
    if (/Throttling|FlowLimit/i.test(code)) {
      throw new ProviderError('transient', text);
    }
    if (/InternalError/i.test(code)) {
      throw new ProviderError('transient', text);
    }
    throw new ProviderError('invalid', text);
  }
  return payload.Result ?? {};
}

// ---------------------------------------------------------------------------
// 链 1:Seedance(ModelArk contents/generations/tasks,Bearer)
// ---------------------------------------------------------------------------

const SEEDANCE_RESOLUTIONS: ReadonlySet<string> = new Set([
  '480p',
  '720p',
  '1080p',
  '4k',
]);
const SEEDANCE_RATIOS: ReadonlySet<string> = new Set([
  '16:9',
  '4:3',
  '1:1',
  '3:4',
  '9:16',
  '21:9',
  'adaptive',
]);

/**
 * omni 参考图张数上限(官方 create-video-generation-task-api,2026-10-24 读):
 * Dreamina Seedance 2.5 1–30 张,2.0 系列(标准 / fast / mini)1–9 张。
 * 其余模型(1.x)没有参考图通道 → null。
 */
function seedanceReferenceImageMax(providerModelId: string): number | null {
  if (/^(?:dreamina|doubao)-seedance-2-5-/.test(providerModelId)) return 30;
  if (/^(?:dreamina|doubao)-seedance-2-0-/.test(providerModelId)) return 9;
  return null;
}

function nonEmptyStrings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is string => typeof item === 'string' && item.length > 0
      )
    : [];
}

async function seedanceCreate(
  request: AsyncDispatchRequest,
  opts: ProviderOpts
): Promise<AsyncJobSnapshot> {
  const { bearer } = parseCompositeKey(opts.apiKey);
  /*
   * 路由行区分符(kling 0117 的 `#` 先例):uq_model_provider_route 要求
   * (canonical, provider, provider_model_id) 唯一,而 ref2v 路由(0147)与
   * 文生 / 首帧路由(0116)是同一个上游模型 —— 路由行写成 `<模型>#ref2v`,
   * 上游 model 字段只发 `#` 之前的裸 id。未知区分符 fail-closed。
   */
  const hashAt = request.providerModelId.indexOf('#');
  const upstreamModel =
    hashAt === -1
      ? request.providerModelId
      : request.providerModelId.slice(0, hashAt);
  const laneTag =
    hashAt === -1 ? null : request.providerModelId.slice(hashAt + 1);
  if (laneTag !== null && laneTag !== 'ref2v') {
    throw new ProviderError(
      'invalid',
      `byteplus: unknown seedance route tag "${laneTag}"`
    );
  }
  const content: Record<string, unknown>[] = [
    { type: 'text', text: request.prompt },
  ];
  if (request.endImageUrl && !request.imageUrl) {
    throw new ProviderError(
      'invalid',
      'byteplus: seedance end frame requires a first frame (imageUrl)'
    );
  }
  /*
   * 参考输入走表单层同一契约 `toolParams.reference*Urls`(与 fal ref2v、
   * minimax 同键)。本车道只接参考图:参考视频 / 音频没登记,出现即拒,
   * 不能静默丢掉已经计费的输入。
   */
  const toolParams =
    request.toolParams && typeof request.toolParams === 'object'
      ? request.toolParams
      : {};
  if (
    nonEmptyStrings(toolParams.referenceVideoUrls).length > 0 ||
    nonEmptyStrings(toolParams.referenceAudioUrls).length > 0
  ) {
    throw new ProviderError(
      'invalid',
      'byteplus: seedance reference video/audio is not supported on this lane'
    );
  }
  const referenceImages = nonEmptyStrings(toolParams.referenceImageUrls);
  if (laneTag === 'ref2v' && referenceImages.length === 0) {
    // 官方 omni 参考至少 1 张;ref2v 路由没带图 = 受理侧接线错,不当文生跑。
    throw new ProviderError(
      'invalid',
      'byteplus: seedance ref2v route requires at least one reference image'
    );
  }
  if (referenceImages.length > 0) {
    const max = seedanceReferenceImageMax(upstreamModel);
    if (max === null) {
      throw new ProviderError(
        'invalid',
        `byteplus: ${upstreamModel} does not accept reference images`
      );
    }
    if (referenceImages.length > max) {
      throw new ProviderError(
        'invalid',
        `byteplus: seedance accepts at most ${max} reference images (got ${referenceImages.length})`
      );
    }
    // 官方:首帧 / 首尾帧 / omni 参考三种场景互斥,不可混用。
    if (request.imageUrl || request.endImageUrl) {
      throw new ProviderError(
        'invalid',
        'byteplus: seedance reference images cannot be combined with first/last frames'
      );
    }
    for (const url of referenceImages) {
      content.push({
        type: 'image_url',
        image_url: { url },
        role: 'reference_image',
      });
    }
  }
  if (request.imageUrl) {
    content.push({
      type: 'image_url',
      image_url: { url: request.imageUrl },
      role: 'first_frame',
    });
  }
  if (request.endImageUrl) {
    content.push({
      type: 'image_url',
      image_url: { url: request.endImageUrl },
      role: 'last_frame',
    });
  }

  const body: Record<string, unknown> = {
    model: upstreamModel,
    content,
    watermark: false,
  };
  // fail-closed:档位值非法时拒单(invalid 终态),不静默落到供应商默认值
  // —— accept 已按用户所选档计费(同 fal vcube 分支纪律)。
  if (request.resolution !== undefined) {
    if (!SEEDANCE_RESOLUTIONS.has(request.resolution)) {
      throw new ProviderError(
        'invalid',
        `byteplus: unsupported seedance resolution "${request.resolution}"`
      );
    }
    body.resolution = request.resolution;
  }
  if (request.aspectRatio !== undefined) {
    // 共享表单使用 auto;ModelArk 的同义值是 adaptive。
    const ratio = request.aspectRatio === 'auto' ? 'adaptive' : request.aspectRatio;
    if (!SEEDANCE_RATIOS.has(ratio)) {
      throw new ProviderError(
        'invalid',
        `byteplus: unsupported seedance ratio "${request.aspectRatio}"`
      );
    }
    body.ratio = ratio;
  }
  if (
    request.imageUrl &&
    /^(?:dreamina|doubao)-seedance-2-5-/.test(upstreamModel)
  ) {
    // 2.5 的 first-frame/first-last i2v 由输入首帧决定画幅,
    // 官方只接受 adaptive;仍在上面拒绝非法的用户画幅值。
    body.ratio = 'adaptive';
  }
  if (request.durationSeconds !== undefined) {
    body.duration = Math.round(request.durationSeconds);
  }
  if (typeof request.generateAudio === 'boolean') {
    body.generate_audio = request.generateAudio;
  }
  if (typeof request.seed === 'number') {
    body.seed = request.seed;
  }

  const response = await fetch(`${arkBase(opts)}/contents/generations/tasks`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${bearer}`,
    },
    body: JSON.stringify(body),
    signal: opts.signal,
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw mappedHttpError(response.status, 'seedance create', text);
  }
  const payload = (await response.json()) as { id?: string };
  if (!payload.id) {
    throw new ProviderError('invalid', 'byteplus: seedance create returned no task id');
  }
  return {
    providerTaskId: `ark:${payload.id}`,
    status: 'pending',
    unsignedUrls: [],
    costUsd: null,
    errorMessage: null,
  };
}

interface ArkTask {
  id?: string;
  status?: string;
  content?: { video_url?: string; last_frame_url?: string };
  error?: { code?: string; message?: string } | null;
  usage?: Record<string, unknown>;
  seed?: number;
  duration?: number;
  resolution?: string;
  ratio?: string;
}

async function seedanceGet(
  taskId: string,
  opts: ProviderOpts
): Promise<AsyncJobSnapshot> {
  const { bearer } = parseCompositeKey(opts.apiKey);
  const response = await fetch(
    `${arkBase(opts)}/contents/generations/tasks/${encodeURIComponent(taskId)}`,
    {
      headers: { authorization: `Bearer ${bearer}` },
      signal: opts.signal,
    }
  );
  if (response.status === 404) {
    // 任务记录只保留 7 天(官方文档):查无此任务按终态失败,不 park。
    return {
      providerTaskId: `ark:${taskId}`,
      status: 'failed',
      unsignedUrls: [],
      costUsd: null,
      errorMessage: 'byteplus: task not found (retention expired?)',
    };
  }
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw mappedHttpError(response.status, 'seedance get', text);
  }
  const task = (await response.json()) as ArkTask;
  const meta: Record<string, unknown> = {
    ...(task.usage ? { usage: task.usage } : {}),
    ...(task.seed !== undefined ? { seed: task.seed } : {}),
    ...(task.duration !== undefined ? { duration: task.duration } : {}),
    ...(task.resolution ? { resolution: task.resolution } : {}),
    ...(task.ratio ? { ratio: task.ratio } : {}),
  };
  const id = `ark:${taskId}`;
  switch (task.status) {
    case 'queued':
      return { providerTaskId: id, status: 'pending', unsignedUrls: [], costUsd: null, errorMessage: null, responseMeta: meta };
    case 'running':
      return { providerTaskId: id, status: 'in_progress', unsignedUrls: [], costUsd: null, errorMessage: null, responseMeta: meta };
    case 'succeeded': {
      const url = task.content?.video_url;
      if (!url) {
        return {
          providerTaskId: id,
          status: 'failed',
          unsignedUrls: [],
          costUsd: null,
          errorMessage: 'byteplus: task succeeded but no video_url',
          responseMeta: meta,
        };
      }
      return {
        providerTaskId: id,
        status: 'completed',
        unsignedUrls: [url],
        costUsd: null,
        errorMessage: null,
        responseMeta: meta,
      };
    }
    case 'cancelled':
      return { providerTaskId: id, status: 'cancelled', unsignedUrls: [], costUsd: null, errorMessage: null, responseMeta: meta };
    case 'expired':
      return { providerTaskId: id, status: 'expired', unsignedUrls: [], costUsd: null, errorMessage: null, responseMeta: meta };
    default:
      // failed 与未知状态同判 failed(fal queue 先例:防轮询永动)。
      return {
        providerTaskId: id,
        status: 'failed',
        unsignedUrls: [],
        costUsd: null,
        errorMessage:
          task.error?.message?.slice(0, 300) ??
          `byteplus: ark task status "${task.status ?? 'unknown'}"`,
        responseMeta: meta,
      };
  }
}

// ---------------------------------------------------------------------------
// 链 2:OmniHuman(BytePlus Vision CVSubmitTask/CVGetResult,AK/SK 签名)
// ---------------------------------------------------------------------------

interface VisionResponse {
  code?: number;
  message?: string;
  data?: {
    task_id?: string;
    status?: string;
    resp_data?: string;
  } | null;
}

async function visionCall(
  action: string,
  body: Record<string, unknown>,
  opts: ProviderOpts,
  tag: string
): Promise<VisionResponse> {
  const signing = requireSigning(opts.apiKey);
  const endpoint = visionEndpoint(isDomestic(opts.baseUrl));
  const response = await volcSignedFetch(
    {
      method: 'POST',
      ...endpoint,
      service: 'cv',
      query: { Action: action, Version: '2024-06-06' },
      body: JSON.stringify(body),
      contentType: 'application/json',
    },
    signing,
    opts.signal
  );
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw mappedHttpError(response.status, tag, text);
  }
  const payload = (await response.json()) as VisionResponse;
  if (payload.code !== 10000) {
    throw visionBusinessError(
      payload.code ?? -1,
      payload.message ?? 'unknown vision error'
    );
  }
  return payload;
}

async function omnihumanCreate(
  request: AsyncDispatchRequest,
  opts: ProviderOpts
): Promise<AsyncJobSnapshot> {
  const reqKey = request.providerModelId.slice('vision:'.length);
  if (!request.imageUrl || !request.audioUrl) {
    throw new ProviderError(
      'invalid',
      'byteplus: omnihuman requires imageUrl + audioUrl'
    );
  }
  // 只落官方文档实证的键(req_key/image_url/audio_url);面上的
  // resolution/turboMode/prompt 未在文档出现,不发送、留痕备查。
  const body: Record<string, unknown> = {
    req_key: reqKey,
    image_url: request.imageUrl,
    audio_url: request.audioUrl,
  };
  if (request.callbackUrl) body.callback_url = request.callbackUrl;
  const payload = await visionCall('CVSubmitTask', body, opts, 'omnihuman submit');
  const taskId = payload.data?.task_id;
  if (!taskId) {
    throw new ProviderError('invalid', 'byteplus: omnihuman submit returned no task_id');
  }
  return {
    providerTaskId: `cv:${taskId}`,
    status: 'pending',
    unsignedUrls: [],
    costUsd: null,
    errorMessage: null,
    responseMeta: {
      reqKey,
      droppedParams: {
        ...(request.resolution ? { resolution: request.resolution } : {}),
        ...(request.prompt ? { prompt: true } : {}),
        ...(request.toolParams?.turboMode !== undefined
          ? { turboMode: request.toolParams.turboMode }
          : {}),
      },
    },
  };
}

async function omnihumanGet(
  taskId: string,
  reqKey: string,
  opts: ProviderOpts
): Promise<AsyncJobSnapshot> {
  const payload = await visionCall(
    'CVGetResult',
    { req_key: reqKey, task_id: taskId },
    opts,
    'omnihuman query'
  );
  const data = payload.data ?? {};
  const id = `cv:${taskId}`;
  switch (data.status) {
    case 'in_queue':
      return { providerTaskId: id, status: 'pending', unsignedUrls: [], costUsd: null, errorMessage: null };
    case 'generating':
      return { providerTaskId: id, status: 'in_progress', unsignedUrls: [], costUsd: null, errorMessage: null };
    case 'done': {
      // resp_data 是 JSON 字符串(官方文档示例),内含 video_url(1h 有效)。
      let videoUrl: string | undefined;
      try {
        const parsed = JSON.parse(data.resp_data ?? '{}') as {
          video_url?: string;
        };
        videoUrl = parsed.video_url;
      } catch {
        /* fallthrough:按失败结算 */
      }
      if (!videoUrl) {
        return {
          providerTaskId: id,
          status: 'failed',
          unsignedUrls: [],
          costUsd: null,
          errorMessage: 'byteplus: omnihuman done but no video_url in resp_data',
        };
      }
      return {
        providerTaskId: id,
        status: 'completed',
        unsignedUrls: [videoUrl],
        costUsd: null,
        errorMessage: null,
      };
    }
    case 'expired':
      return { providerTaskId: id, status: 'expired', unsignedUrls: [], costUsd: null, errorMessage: null };
    default:
      // not_found(12h 过期)与未知状态同判 failed。
      return {
        providerTaskId: id,
        status: 'failed',
        unsignedUrls: [],
        costUsd: null,
        errorMessage: `byteplus: omnihuman status "${data.status ?? 'unknown'}"`,
      };
  }
}

// ---------------------------------------------------------------------------
// 链 3:vCube 视频超分(BytePlus VOD OpenAPI,AK/SK 签名)
// ---------------------------------------------------------------------------

/** 与 fal 0104 方言同纪律:价表登记了的 1080p/2k/4k × 30/60fps。 */
const VCUBE_TARGET_RESOLUTIONS: ReadonlySet<string> = new Set([
  '1080p',
  '2k',
  '4k',
]);
const VCUBE_TARGET_FPS: ReadonlySet<number> = new Set([30, 60]);

function vcubeSpaceName(): string {
  const space = process.env.BYTEPLUS_VOD_SPACE_NAME;
  if (!space) {
    throw new ProviderError(
      'invalid',
      'byteplus: BYTEPLUS_VOD_SPACE_NAME not configured (vCube needs a pre-created VOD space)'
    );
  }
  return space;
}

async function vodCall(
  action: string,
  version: string,
  opts: ProviderOpts,
  tag: string,
  body?: Record<string, unknown> | URLSearchParams,
  query: Record<string, string> = {}
): Promise<Record<string, unknown>> {
  const signing = requireSigning(opts.apiKey);
  const endpoint = vodEndpoint(isDomestic(opts.baseUrl));
  const isForm = body instanceof URLSearchParams;
  const response = await volcSignedFetch(
    {
      method: body ? 'POST' : 'GET',
      ...endpoint,
      service: 'vod',
      query: { Action: action, Version: version, ...query },
      body: body ? (isForm ? body.toString() : JSON.stringify(body)) : undefined,
      contentType: isForm
        ? 'application/x-www-form-urlencoded'
        : 'application/json',
    },
    signing,
    opts.signal
  );
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw mappedHttpError(response.status, tag, text);
  }
  return volcResult((await response.json()) as VolcEnvelope, tag);
}

/**
 * vcube 任务 id:`vod:<vid>|<res>|<fps>|<tier>`。
 * 拉取与增强两段状态全编码进 id(executor 只在 create 记一次 id,
 * lanes.ts:870/1110),get() 每次轮询以幂等 StartExecution 推进。
 */
function encodeVcubeTaskId(
  vid: string,
  res: string,
  fps: number,
  tier: string
): string {
  return `vod:${vid}|${res}|${fps}|${tier}`;
}

function decodeVcubeTaskId(taskId: string): {
  vid: string;
  res: string;
  fps: number;
  tier: 'standard' | 'pro';
} {
  const [vid, res, fps, tier] = taskId.slice('vod:'.length).split('|');
  if (!vid || !res || !fps || (tier !== 'standard' && tier !== 'pro')) {
    throw new ProviderError('invalid', `byteplus: malformed vcube task id "${taskId}"`);
  }
  return { vid, res, fps: Number(fps), tier };
}

async function vcubeCreate(
  request: AsyncDispatchRequest,
  opts: ProviderOpts
): Promise<AsyncJobSnapshot> {
  const match = /^vod:vcube:(standard|pro)$/.exec(request.providerModelId);
  if (!match) {
    throw new ProviderError(
      'invalid',
      `byteplus: unknown vcube model "${request.providerModelId}"`
    );
  }
  const tier = match[1] as 'standard' | 'pro';
  if (!request.videoUrl) {
    throw new ProviderError('invalid', 'byteplus: vcube requires videoUrl');
  }
  const space = vcubeSpaceName();
  // 与内核 fail-closed 同向(0104 fal 分支先例):缺/非法档位按最贵档出。
  const res =
    request.resolution && VCUBE_TARGET_RESOLUTIONS.has(request.resolution)
      ? request.resolution
      : '4k';
  const rawFps = Number(request.toolParams?.frameRate);
  const fps = VCUBE_TARGET_FPS.has(rawFps) ? rawFps : 60;

  // UploadMediaByUrl(2020-08-01,form 表单):拉取源视频进点播空间。
  // TODO(未核实):URLSets 字段结构按火山 SDK 惯例;官方文档实证了
  // Action/Version、表单格式与 SourceUrl 公网可达要求,字段名待实测。
  const form = new URLSearchParams({
    SpaceName: space,
    URLSets: JSON.stringify([
      { SourceUrl: request.videoUrl, FileExtension: 'mp4' },
    ]),
  });
  const result = await vodCall(
    'UploadMediaByUrl',
    '2020-08-01',
    opts,
    'vcube upload',
    form
  );
  // TODO(未核实):返回体 Vid 路径(Data 数组逐 URL 一项)。宽松解析,
  // 拿不到 Vid 按 invalid 终态(不扣费)。
  const data = result.Data;
  const vid =
    (Array.isArray(data)
      ? (data[0] as Record<string, unknown> | undefined)?.Vid
      : (data as Record<string, unknown> | undefined)?.Vid) ??
    (result as Record<string, unknown>).Vid;
  if (typeof vid !== 'string' || !vid) {
    throw new ProviderError(
      'invalid',
      `byteplus: UploadMediaByUrl returned no Vid (${JSON.stringify(result).slice(0, 200)})`
    );
  }
  return {
    providerTaskId: encodeVcubeTaskId(vid, res, fps, tier),
    status: 'pending',
    unsignedUrls: [],
    costUsd: null,
    errorMessage: null,
    responseMeta: { vid, res, fps, tier },
  };
}

async function vcubeGet(
  taskId: string,
  opts: ProviderOpts
): Promise<AsyncJobSnapshot> {
  const { vid, res, fps, tier } = decodeVcubeTaskId(taskId);
  // 幂等令牌:同一任务 id 恒同 token(≤64 ASCII;官方「相同请求不重复执行」)。
  const clientToken = `lqw${createHash('sha256').update(taskId).digest('hex').slice(0, 16)}`;

  // ① 幂等推进增强任务。Vid 未就绪(URL 拉取未完)时官方报
  // InvalidParameter.InvalidVidOrUri —— 按「仍在拉取」挂 pending,不报错。
  let runId: string | undefined;
  try {
    const start = await vodCall(
      'StartExecution',
      '2025-01-01',
      opts,
      'vcube start',
      {
        Input: { Type: 'Vid', Vid: vid },
        Operation: {
          Type: 'Task',
          Task: {
            Type: 'Enhance',
            Enhance: {
              Type: 'Moe',
              MoeEnhance: {
                Config: 'aigc',
                Target: { Res: res, Fps: fps },
                VideoStrategy: {
                  EnhanceLevel: tier === 'pro' ? 'Pro' : 'Standard',
                },
              },
            },
          },
        },
        Control: { ClientToken: clientToken },
      }
    );
    runId = typeof start.RunId === 'string' ? start.RunId : undefined;
  } catch (error) {
    if (
      error instanceof ProviderError &&
      error.kind === 'invalid' &&
      /InvalidVidOrUri|InvalidVid/i.test(error.message)
    ) {
      return {
        providerTaskId: taskId,
        status: 'pending',
        unsignedUrls: [],
        costUsd: null,
        errorMessage: null,
        responseMeta: { vid, stage: 'pull' },
      };
    }
    throw error;
  }
  if (!runId) {
    throw new ProviderError('invalid', 'byteplus: StartExecution returned no RunId');
  }

  // ② 轮询执行状态。
  const execution = await vodCall(
    'GetExecution',
    '2025-01-01',
    opts,
    'vcube get',
    undefined,
    { RunId: runId }
  );
  const status = execution.Status;
  const meta = { vid, runId, res, fps, tier };
  if (status === 'PendingStart') {
    return { providerTaskId: taskId, status: 'pending', unsignedUrls: [], costUsd: null, errorMessage: null, responseMeta: meta };
  }
  if (status === 'Running') {
    return { providerTaskId: taskId, status: 'in_progress', unsignedUrls: [], costUsd: null, errorMessage: null, responseMeta: meta };
  }
  if (status !== 'Success') {
    return {
      providerTaskId: taskId,
      status: 'failed',
      unsignedUrls: [],
      costUsd: null,
      errorMessage: `byteplus: vcube ${String(status)} code=${String(execution.Code ?? '')}`,
      responseMeta: meta,
    };
  }

  // ③ 取产物地址:Output.Task.Enhance 是 TranscodeInfo(FileId 等)。
  const output = execution.Output as Record<string, unknown> | undefined;
  const task = output?.Task as Record<string, unknown> | undefined;
  const enhance = task?.Enhance as Record<string, unknown> | undefined;
  const fileId = typeof enhance?.FileId === 'string' ? enhance.FileId : undefined;
  if (!fileId) {
    return {
      providerTaskId: taskId,
      status: 'failed',
      unsignedUrls: [],
      costUsd: null,
      errorMessage: 'byteplus: vcube success but no output FileId',
      responseMeta: meta,
    };
  }
  // TODO(未核实):GetPlayInfo 的 Version 与 PlayInfoList.MainPlayUrl 路径
  // 按火山 VOD 播放地址接口惯例;待实测校准。
  const play = await vodCall(
    'GetPlayInfo',
    '2022-08-01',
    opts,
    'vcube playinfo',
    undefined,
    { Vid: vid, FileId: fileId }
  );
  const playData = play.Data as Record<string, unknown> | undefined;
  const playList = playData?.PlayInfoList;
  const mainUrl = Array.isArray(playList)
    ? (playList[0] as Record<string, unknown> | undefined)?.MainPlayUrl
    : undefined;
  if (typeof mainUrl !== 'string' || !mainUrl) {
    return {
      providerTaskId: taskId,
      status: 'failed',
      unsignedUrls: [],
      costUsd: null,
      errorMessage: 'byteplus: vcube success but no MainPlayUrl',
      responseMeta: { ...meta, fileId },
    };
  }
  return {
    providerTaskId: taskId,
    status: 'completed',
    unsignedUrls: [mainUrl],
    costUsd: null,
    errorMessage: null,
    responseMeta: { ...meta, fileId },
  };
}

// ---------------------------------------------------------------------------
// 适配器本体
// ---------------------------------------------------------------------------

export const byteplusAsync: AsyncProviderAdapter = {
  slug: 'byteplus',
  webhookCapable: false,

  async create(
    request: AsyncDispatchRequest,
    opts: ProviderOpts
  ): Promise<AsyncJobSnapshot> {
    if (request.providerModelId.startsWith('vision:')) {
      return omnihumanCreate(request, opts);
    }
    if (request.providerModelId.startsWith('vod:')) {
      return vcubeCreate(request, opts);
    }
    return seedanceCreate(request, opts);
  },

  async get(
    providerTaskId: string,
    opts: ProviderOpts
  ): Promise<AsyncJobSnapshot> {
    if (providerTaskId.startsWith('cv:')) {
      // req_key 不进任务 id(get 契约只有 taskId 一个参数);查询接口的
      // req_key 是服务标识常量,与提交时一致 —— 从路由带不进来,这里用
      // 文档实证的 OmniHuman 服务常量。若未来上第二个 vision 服务,任务 id
      // 需扩展为 cv:<reqKey>:<taskId>。
      return omnihumanGet(
        providerTaskId.slice('cv:'.length),
        'realman_avatar_picture_omni_cv',
        opts
      );
    }
    if (providerTaskId.startsWith('vod:')) {
      return vcubeGet(providerTaskId, opts);
    }
    if (providerTaskId.startsWith('ark:')) {
      return seedanceGet(providerTaskId.slice('ark:'.length), opts);
    }
    throw new ProviderError(
      'invalid',
      `byteplus: unknown task id form "${providerTaskId}"`
    );
  },

  async downloadContent(
    snapshot: AsyncJobSnapshot,
    opts: ProviderOpts & { index?: number }
  ): Promise<Response> {
    const url = snapshot.unsignedUrls[opts.index ?? 0];
    if (!url) {
      throw new ProviderError('invalid', 'byteplus: no output url to download');
    }
    const response = await fetch(url, { signal: opts.signal });
    if (!response.ok || !response.body) {
      throw mappedHttpError(
        response.status,
        'download',
        response.statusText ?? ''
      );
    }
    return response;
  },
};

/** Backward-compatible alias matching the fal/modal naming convention. */
export const byteplusVideos = byteplusAsync;
