/**
 * Modal ComfyUI adapter — satisfies the media-neutral async provider
 * contract(蓝图 05-13 B.4:Modal 一律走异步线,图像工作流也不例外 ——
 * GPU 冷启动会击穿同步 HTTP 预算)。
 *
 * PoC 偏离(正式化时收口):webhookCapable=false —— /hooks/modal ingress
 * 未建,poll-only 与 fal 同型;补 ingress 后翻 true(注意 pollDelayMs
 * 基数随之 20s→45s)。costUsd 恒 null(蓝图规定:估算回退走
 * unit_cost_usd_est × costQuantity)。
 *
 * providerModelId = workflow slug(model_provider_route.provider_model_id,
 * 如 'sdxl-t2i');workflow JSON 本体留在 Modal app 侧,平台只传参数。
 * opts.baseUrl = 已部署 Modal app 基址(env MODAL_BASE_URL 经
 * providerBaseUrlFor 注入)—— 缺失是配置错误,按 terminal invalid 结算
 * (money-safe:退款,不烧 GPU)。
 */
import {
  ProviderError,
  type AsyncDispatchRequest,
  type AsyncJobSnapshot,
  type AsyncProviderAdapter,
  type ProviderOpts,
} from '@/platform/kernel/provider';

import {
  contentUrlFor,
  decodeModalTaskId,
  encodeModalTaskId,
  modalFetch,
  modalHeaders,
  modalStatus,
  modalSubmit,
  modalThrowHttpError,
  resolveBaseUrl,
} from './client';

/** slug 感知基址(app-per-slug):{slug} 占位展开;缺 env 仍是 invalid。 */
const requireBaseUrl = (baseUrl: string | undefined, slug: string): string => {
  if (!baseUrl) {
    throw new ProviderError(
      'invalid',
      'modal base url not configured (MODAL_BASE_URL)'
    );
  }
  return resolveBaseUrl(baseUrl, slug);
};

export const modalAsync: AsyncProviderAdapter = {
  slug: 'modal',
  webhookCapable: false,

  async create(
    request: AsyncDispatchRequest,
    opts: ProviderOpts
  ): Promise<AsyncJobSnapshot> {
    const base = requireBaseUrl(opts.baseUrl, request.providerModelId);
    const { callId } = await modalSubmit(
      base,
      {
        slug: request.providerModelId,
        input: {
          prompt: request.prompt,
          ...(request.seed === undefined ? {} : { seed: request.seed }),
          ...(request.imageUrl === undefined
            ? {}
            : { image_url: request.imageUrl }),
          ...(request.imageUrls && request.imageUrls.length > 0
            ? { image_urls: request.imageUrls }
            : {}),
          ...(request.n === undefined ? {} : { num_images: request.n }),
          ...(request.aspectRatio === undefined
            ? {}
            : { aspect_ratio: request.aspectRatio }),
          ...(request.resolutionTier === undefined
            ? {}
            : { resolution_tier: request.resolutionTier }),
          ...(request.quality === undefined
            ? {}
            : { quality: request.quality }),
          ...(request.outputFormat === undefined
            ? {}
            : { output_format: request.outputFormat }),
          ...(request.durationSeconds === undefined
            ? {}
            : { duration_seconds: request.durationSeconds }),
          ...(request.resolution === undefined
            ? {}
            : { resolution: request.resolution }),
        },
      },
      opts
    );
    return {
      // slug 打包进任务 id:get/download 据此展开 app-per-slug 基址。
      providerTaskId: encodeModalTaskId(request.providerModelId, callId),
      status: 'pending',
      unsignedUrls: [],
      costUsd: null,
      errorMessage: null,
    };
  },

  async get(
    providerTaskId: string,
    opts: ProviderOpts
  ): Promise<AsyncJobSnapshot> {
    const { slug, callId } = decodeModalTaskId(providerTaskId);
    const base = requireBaseUrl(opts.baseUrl, slug);
    const result = await modalStatus(base, callId, opts);
    if (result.status === 'pending' || result.status === 'running') {
      // FunctionCall.get(timeout=0) 不暴露 queued/running 细分,服务端只回
      // pending;running 留作前向兼容。
      return {
        providerTaskId,
        status: result.status === 'pending' ? 'pending' : 'in_progress',
        unsignedUrls: [],
        costUsd: null,
        errorMessage: null,
        ...(result.receipt
          ? { responseMeta: { receipt: result.receipt } }
          : {}),
      };
    }
    if (result.status === 'completed') {
      const count = result.outputs?.length ?? 0;
      if (count === 0) {
        return {
          providerTaskId,
          status: 'failed',
          unsignedUrls: [],
          costUsd: null,
          errorMessage: 'modal result contained no outputs',
        };
      }
      // 下载 URL 从 base 派生而非信任服务端回传的绝对地址:基址权威留在
      // env 侧。名为 unsignedUrls 实需鉴权头(契约字段名沿用,fal 语境的
      // 公网 CDN 假设在 Modal 不成立)—— downloadContent 补 Modal-Key/
      // Modal-Secret。
      return {
        providerTaskId,
        status: 'completed',
        unsignedUrls: Array.from({ length: count }, (_, i) =>
          contentUrlFor(base, callId, i)
        ),
        costUsd: null,
        errorMessage: null,
        ...(result.receipt
          ? { responseMeta: { receipt: result.receipt } }
          : {}),
      };
    }
    // failed 与未知状态串同判 failed(fal queue 先例:防轮询永动)。
    return {
      providerTaskId,
      status: 'failed',
      unsignedUrls: [],
      costUsd: null,
      errorMessage:
        result.error?.message?.slice(0, 300) ??
        `modal reported status "${result.status}"`,
      ...(result.receipt ? { responseMeta: { receipt: result.receipt } } : {}),
    };
  },

  async downloadContent(
    snapshot: AsyncJobSnapshot,
    opts: ProviderOpts & { index?: number }
  ): Promise<Response> {
    const url = snapshot.unsignedUrls[opts.index ?? 0];
    if (!url) {
      throw new ProviderError('invalid', 'no modal output url to download');
    }
    const response = await modalFetch(
      url,
      { headers: modalHeaders(opts.apiKey) },
      'content'
    );
    if (!response.ok || !response.body) {
      await modalThrowHttpError(response, 'content');
    }
    return response;
  },
};

/** Backward-compatible export for direct callers during the seam rename. */
export const modalVideos = modalAsync;
