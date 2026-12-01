/**
 * MediaProviderAdapter contract (ADR 0002 §2.4) — the pluggable seam.
 * Adapters are fetch+zod only, invoked exclusively inside workflow steps
 * (and, for async lanes, webhook ingress). They never touch credits or job
 * state — steps do. A new provider = one adapter file + conformance tests +
 * registry rows (S8) + a Secrets Store key.
 */

export type ProviderErrorKind =
  /** Retry may help (429 / 5xx / network). Step retry policy bounds it. */
  | 'transient'
  /** Key/billing problem — page the operator, never retry blindly. */
  | 'auth'
  /** Content-policy refusal — TERMINAL: route-hopping would produce
   *  inconsistent moderation outcomes (ADR 0002 §2.4). */
  | 'refused'
  /** Malformed request/params — terminal for this attempt. */
  | 'invalid';

export class ProviderError extends Error {
  constructor(
    public readonly kind: ProviderErrorKind,
    message: string,
    public readonly status?: number
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

export interface ProviderOpts {
  apiKey: string;
  baseUrl?: string;
  signal?: AbortSignal;
}

export interface ImageDispatchRequest {
  /** Concrete provider model id (e.g. google/gemini-3.1-flash-lite-image). */
  providerModelId: string;
  prompt: string;
  n?: number;
  /**
   * 图生图/编辑类的输入图(W4 Edit Image 起):平台可达 URL(R2 公开地址)。
   * 有序 —— 首个为待编辑的主图,其余为附加参考图(Edit Image 的 `+Image`)。
   * 省略或空数组 = 纯 t2i,行为与本字段引入前完全一致。
   *
   * ⚠️ 这是 8 个图生图工具面(Variations/Edit/Expand/Upscale/换背景/Multi
   * View/相机角度/换脸)的总闸:本字段引入前,同步图像车道只投递 prompt,
   * 图生图工具会退化成「按 prompt 另画一张」——看似成功实则完全错误。
   * 各家方言由适配器落地(fal: `image_urls` 数组)。
   */
  imageUrls?: string[];
  /**
   * 输出参数四件(W4 params-live 起):executor 白名单校验后透传,**方言翻译
   * 全在适配器层**(与 imageUrls 同一纪律)。全部可选——省略时提交体与本
   * 值域:aspectRatio `W:H`;resolutionTier 1k/2k/4k;quality
   * auto/low/medium/high;outputFormat png/jpeg/webp。
   */
  aspectRatio?: string;
  resolutionTier?: string;
  quality?: string;
  outputFormat?: string;
  /**
   * 与上面四件同一纪律 —— executor 白名单校验后透传,方言翻译在适配器层。
   * negativePrompt 送 `negative_prompt`;promptExtend 送
   * `enable_prompt_expansion`(端点字段名逐家不同,由适配器认领)。
   */
  negativePrompt?: string;
  promptExtend?: boolean;
  /**
   * Image Upscale 面的控件值(W4 parity 2026-08-16 起):与上面四件同一纪律
   * ——executor 白名单校验后透传,**方言翻译全在适配器层**(fal 的
   */
  upscale?: {
    mode?: string;
    factor?: number;
    /** Topaz preset —— 端点 `model` 枚举原值 */
    preset?: string;
    sharpen?: number;
    denoise?: number;
    fixCompression?: number;
    strength?: number;
    subjectDetection?: 'All' | 'Foreground' | 'Background';
    faceEnhancement?: boolean;
    version?: string;
    /** Topaz Generative/Creative:整数 1..6(端点只在 Redefine 下收) */
    creativity?: number;
    /** Topaz Generative/Creative:整数 1..5(端点只在 Redefine 下收) */
    texture?: number;
    /** Topaz Auto prompt:开时适配器送 autoprompt、prompt 置空 */
    autoPrompt?: boolean;
    /** Face enhancement 打开时的两根杆,0..1 */
    faceEnhancementStrength?: number;
    faceEnhancementCreativity?: number;
    enhancementLevel?: number;
  };
}

export interface DispatchedImage {
  bytes: Uint8Array;
  contentType: string;
  ext: string;
}

export interface ImageDispatchResult {
  images: DispatchedImage[];
  /** Authoritative actuals where the provider reports them (OpenRouter: usage.cost). */
  costUsd: number | null;
  /** Sync APIs have no task id; UNIQUE(provider_route, provider_task_id) allows NULLs. */
  providerTaskId: string | null;
  /** Small JSON snapshot for the attempt row — NEVER carries image bytes. */
  responseMeta: Record<string, unknown>;
}

export interface ImageProviderAdapter {
  slug: string;
  generate(
    request: ImageDispatchRequest,
    opts: ProviderOpts
  ): Promise<ImageDispatchResult>;
}

// ---------------------------------------------------------------------------
// Media-neutral asynchronous lane contract.
// ---------------------------------------------------------------------------

export type VideoJobStatus =
  | 'pending'
  | 'in_progress'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'expired';

export interface AsyncDispatchRequest extends ImageDispatchRequest {
  /** Executor always sets this; optional only for legacy direct adapter callers. */
  mediaType?: 'image' | 'video' | 'audio';
  durationSeconds?: number;
  resolution?: string;
  generateAudio?: boolean;
  callbackUrl?: string;
  seed?: number;
  imageUrl?: string;
  /**
   * 尾帧(Frame to Video 的「Add an end frame」,2026-09-08)。i2v 那批端点里
   * 20/38 条收它,键名是端点方言(`end_image_url` / `tail_image_url`,veo3.1
   * 与 flux-3 要换到 first-last-frame 专用端点)—— 方言归适配器;没有任何
   * 尾帧形的端点收到它必须拒绝(invalid),不能静默丢掉:此前它在表单层就
   * 被丢了,页面上那一格是装饰位。
   */
  endImageUrl?: string;
  /**
   * 源视频 / 源音频 —— 与 `imageUrl` 平级的**主输入**。
   *
   * 2026-08-17 起视频域有 10 个 video-to-video 面(Edit Video / Relight /
   * VFX / Motion Sync / Lip-Sync / Upscale / Replace Character / Extend /
   * Add Sound Effect / Restyle),它们的端点无一例外要一个 `video_url`;
   * Lip-Sync 还要一条 `audio_url`。这两样出现在几乎每条路由上,所以是一等
   * 字段而不是塞进 `toolParams`。
   */
  videoUrl?: string;
  audioUrl?: string;
  /**
   * 面级可选参数,键是**中性语义名**(`referenceImageUrl` / `maskPrompt` /
   * `relightMode` / `upscaleFactor` …),值由表单层给。
   *
   * 为什么不逐个加成一等字段:那些参数各自只服务一两个端点
   * (`relit_cond_type` 只有 lightx 有、`mask_prompt` 只有 void 有),逐个
   * 加进契约会让每上一个新面就改一次内核接口。为什么不直接透传端点方言:
   * 那等于把「哪个端点吃什么键」这件事散进表单层,而现有纪律是**方言归
   * 适配器**(见 fal/videos.ts 的 durationFor 与方言表)——未知字段是 422
   * 终态失败,而那一单用户已经付过钱了,这个判断必须集中在一处。
   */
  toolParams?: Record<string, unknown>;
}

export interface AsyncJobSnapshot {
  providerTaskId: string;
  status: VideoJobStatus;
  unsignedUrls: string[];
  /** Authoritative in-band cost where the provider reports it (OpenRouter yes, fal no). */
  costUsd: number | null;
  errorMessage: string | null;
  responseMeta?: Record<string, unknown>;
}

export interface AsyncProviderAdapter {
  slug: string;
  /** Whether provider webhooks can wake the workflow (else poll-only). */
  webhookCapable: boolean;
  create(
    request: AsyncDispatchRequest,
    opts: ProviderOpts
  ): Promise<AsyncJobSnapshot>;
  get(providerTaskId: string, opts: ProviderOpts): Promise<AsyncJobSnapshot>;
  downloadContent(
    snapshot: AsyncJobSnapshot,
    opts: ProviderOpts & { index?: number }
  ): Promise<Response>;
}

/** Transitional names kept for adapters and callers that still say “video”. */
export type CreateVideoJobRequest = AsyncDispatchRequest;
export type VideoJobSnapshot = AsyncJobSnapshot;
export type VideoProviderAdapter = AsyncProviderAdapter;
