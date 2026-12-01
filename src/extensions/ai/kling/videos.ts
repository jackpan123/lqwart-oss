/**
 * 可灵 Kling 官方异步适配器(AsyncProviderAdapter;契约
 * docs/ops/2026-10-16-provider-direct-sourcing-contract.md §1.1A)。
 *
 * 一个适配器覆盖全部任务型端点(视频 t2v/i2v、Omni、动作控制、对口型、
 * AI 分身数字人、图像生成)—— 可灵全系都是「创建任务 → 轮询」协议,没有
 * 同步面,故只注册 ASYNC_ADAPTERS(manifest lanes 同形,Modal 先例)。
 *
 * - poll-only:webhookCapable=false。可灵各端点虽收 callback_url,但 webhook
 *   ingress 未建(现仅 openrouter 有),故一律不送 callback_url,纯轮询。
 * - 鉴权:单 API Key Bearer(client.ts klingAuthorization,2026-10-17 实测)。
 * - 产物 URL 30 天有效(官方文档原文),走 unsignedUrls + downloadContent
 *   由车道落 R2;2026-10-17 实测裸 GET 即可(206 分段,无需 Referer 等头)。
 * - costUsd:仅新版族 /tasks 的 billing[] 报 USD 时回填;实测(2026-10-17)
 *   billing 只带 charge_type/amount/package_type 积分扣减、无 currency 字段,
 *   经典族只有人民币额度字段,均恒 null(估算回退走 unit_cost_usd_est,
 *   与 Modal 同款口径)。
 */
import {
  ProviderError,
  type AsyncDispatchRequest,
  type AsyncJobSnapshot,
  type AsyncProviderAdapter,
  type ProviderOpts,
} from '@/platform/kernel/provider';

import {
  decodeKlingTaskId,
  encodeKlingTaskId,
  klingBaseUrl,
  klingCostUsd,
  klingGet,
  klingMappedError,
  klingPost,
  klingStatus,
  v1CreateSchema,
  v1TaskSchema,
  v2CreateSchema,
  v2TaskListSchema,
} from './client';
import { buildKlingCreateBody, parseKlingModelId } from './dialects';

export const klingAsync: AsyncProviderAdapter = {
  slug: 'kling',
  webhookCapable: false,

  async create(
    request: AsyncDispatchRequest,
    opts: ProviderOpts
  ): Promise<AsyncJobSnapshot> {
    const endpoint = parseKlingModelId(request.providerModelId);
    const body = buildKlingCreateBody(request, endpoint);
    const base = klingBaseUrl(opts.baseUrl);

    if (endpoint.family === 'v1') {
      const data = await klingPost(
        base,
        `/${endpoint.path}`,
        body,
        v1CreateSchema,
        opts
      );
      return {
        providerTaskId: encodeKlingTaskId('v1', endpoint.path, data.task_id),
        status: klingStatus(data.task_status),
        unsignedUrls: [],
        costUsd: null,
        errorMessage: null,
        responseMeta: { family: 'v1', path: endpoint.path },
      };
    }
    const data = await klingPost(
      base,
      `/${endpoint.path}`,
      body,
      v2CreateSchema,
      opts
    );
    return {
      providerTaskId: encodeKlingTaskId('v2', '', data.id),
      status: klingStatus(data.status),
      unsignedUrls: [],
      costUsd: null,
      errorMessage: null,
      responseMeta: { family: 'v2', path: endpoint.path },
    };
  },

  async get(
    providerTaskId: string,
    opts: ProviderOpts
  ): Promise<AsyncJobSnapshot> {
    const { family, path, taskId } = decodeKlingTaskId(providerTaskId);
    const base = klingBaseUrl(opts.baseUrl);

    if (family === 'v1') {
      const task = await klingGet(base, `/${path}/${taskId}`, v1TaskSchema, opts);
      const status = klingStatus(task.task_status);
      const urls = [
        ...(task.task_result?.videos ?? []).map((v) => v.url),
        ...(task.task_result?.images ?? []).map((i) => i.url),
      ];
      return {
        providerTaskId,
        status,
        unsignedUrls: status === 'completed' ? urls : [],
        costUsd: null,
        errorMessage:
          status === 'failed' ? (task.task_status_msg ?? 'kling task failed') : null,
        responseMeta: {
          family: 'v1',
          durations: (task.task_result?.videos ?? []).map((v) => v.duration),
          finalUnitDeduction: task.final_unit_deduction ?? undefined,
        },
      };
    }

    const tasks = await klingGet(
      base,
      `/tasks?task_ids=${encodeURIComponent(taskId)}`,
      v2TaskListSchema,
      opts
    );
    const task = tasks[0];
    if (!task) {
      throw new ProviderError(
        'invalid',
        `kling: /tasks returned no row for ${taskId}`
      );
    }
    const status = klingStatus(task.status);
    const urls = (task.outputs ?? [])
      .filter((o) => (o.type === 'video' || o.type === 'image') && o.url)
      .map((o) => o.url as string);
    return {
      providerTaskId,
      status,
      unsignedUrls: status === 'completed' ? urls : [],
      costUsd: status === 'completed' ? klingCostUsd(task) : null,
      errorMessage: status === 'failed' ? (task.message ?? 'kling task failed') : null,
      responseMeta: {
        family: 'v2',
        durations: (task.outputs ?? [])
          .filter((o) => o.type === 'video')
          .map((o) => o.duration),
        billing: task.billing ?? undefined,
      },
    };
  },

  async downloadContent(
    snapshot: AsyncJobSnapshot,
    opts: ProviderOpts & { index?: number }
  ): Promise<Response> {
    const url = snapshot.unsignedUrls[opts.index ?? 0];
    if (!url) {
      throw new ProviderError(
        'invalid',
        `kling: no content at index ${opts.index ?? 0}`
      );
    }
    // 产物 URL 是带签名的防盗链格式;2026-10-17 实测裸 GET 即 206 分段下载,
    // 无需 Referer 等附加头。
    const response = await fetch(url, { signal: opts.signal });
    if (!response.ok) {
      throw klingMappedError(
        response.status,
        `kling: content download ${response.status}`
      );
    }
    return response;
  },
};
