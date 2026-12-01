/**
 * Provider 适配器注册面 —— 全仓单一源(ADR 0006 §2.2)。
 *
 * 此前居 services/platform-executor/src/adapters.ts;迁到 extensions 后,
 * platform-api(凭据状态探针)与 platform-executor(执行车道)共享同一名录:
 * manifest 声明 + 适配器注册 + 漂移自检。适配器本身是 fetch+zod 纯模块
 * (ADR 0003 §2.2「Adapters move unmodified」),两个 Cloud Run 面都可安全
 * 打包,无运行时耦合。
 *
 * 密钥/基址定位由 manifest 驱动(见 provider-manifest.ts):新增一家供应商
 * 不需要改这里的任何 switch,只需在名录里各加一行。
 */
import type {
  AsyncProviderAdapter,
  ImageProviderAdapter,
} from '@/platform/kernel/provider';
import {
  resolveProviderApiKey,
  resolveProviderBaseUrl,
  type ProviderManifest,
} from '@/platform/kernel/provider-manifest';

import { byteplusSpeechAsync } from '@/extensions/ai/byteplus-speech/audio';
import { byteplusSpeechManifest } from '@/extensions/ai/byteplus-speech/manifest';
import { byteplusImages } from '@/extensions/ai/byteplus/images';
import { byteplusManifest } from '@/extensions/ai/byteplus/manifest';
import { byteplusAsync } from '@/extensions/ai/byteplus/videos';
import { falImages } from '@/extensions/ai/fal/images';
import { falManifest } from '@/extensions/ai/fal/manifest';
import { falVideos } from '@/extensions/ai/fal/videos';
import { googleImages } from '@/extensions/ai/google/images';
import { googleManifest } from '@/extensions/ai/google/manifest';
import { klingManifest } from '@/extensions/ai/kling/manifest';
import { klingAsync } from '@/extensions/ai/kling/videos';
import { minimaxManifest } from '@/extensions/ai/minimax/manifest';
import { minimaxAsync } from '@/extensions/ai/minimax/videos';
import { modalManifest } from '@/extensions/ai/modal/manifest';
import { modalAsync } from '@/extensions/ai/modal/videos';
import { openaiImages } from '@/extensions/ai/openai/images';
import { openaiManifest } from '@/extensions/ai/openai/manifest';
import { openRouterImages } from '@/extensions/ai/openrouter/images';
import { openRouterManifest } from '@/extensions/ai/openrouter/manifest';
import { openRouterVideos } from '@/extensions/ai/openrouter/videos';
import { reveImages } from '@/extensions/ai/reve/images';
import { reveManifest } from '@/extensions/ai/reve/manifest';
import { seedreamImages } from '@/extensions/ai/seedream/images';
import { seedreamManifest } from '@/extensions/ai/seedream/manifest';
import { stubImages, stubVideos } from '@/extensions/ai/stub';
import { stubManifest } from '@/extensions/ai/stub/manifest';
import { xaiImages } from '@/extensions/ai/xai/images';
import { xaiManifest } from '@/extensions/ai/xai/manifest';

// Provider seams(ADR 0002 §2.4)。供应商由 registry 路由数据选择;
// 官方直采适配器先上线,各 capability 通过生产验证后再切换启用行。
export const IMAGE_ADAPTERS: Record<string, ImageProviderAdapter> = {
  openrouter: openRouterImages,
  fal: falImages,
  // 官方直连供应商(ADR 0006 R2/R3):route 默认禁用,键到位后管理端启用。
  google: googleImages,
  xai: xaiImages,
  reve: reveImages,
  openai: openaiImages,
  seedream: seedreamImages,
  byteplus: byteplusImages,
  stub: stubImages, // S11 validation lane; reachable only via stub-* registry rows
};
export const ASYNC_ADAPTERS: Record<string, AsyncProviderAdapter> = {
  openrouter: openRouterVideos,
  fal: falVideos,
  byteplus: byteplusAsync,
  'byteplus-speech': byteplusSpeechAsync,
  kling: klingAsync,
  minimax: minimaxAsync,
  stub: stubVideos,
  // Modal 刻意只注册异步形、不进 IMAGE_ADAPTERS —— 这正是车道形状谓词
  // usesAsyncLane 的触发条件(蓝图 05-13 B.4①:GPU 冷启型 provider 的
  // 图像工作流也走异步线)。
  modal: modalAsync,
};

/** @deprecated Use ASYNC_ADAPTERS. */
export const VIDEO_ADAPTERS = ASYNC_ADAPTERS;

/**
 * 供应商声明名录。与上面两张适配器表**同增同减** —— 缺声明的 slug 会被
 * apiKeyFor 判为「未登记」而走 PROVIDER_KEY_MISSING(与旧 switch 的 default
 * 分支同义),缺适配器的声明会被 providerRegistryDrift 抓出来。
 */
export const PROVIDER_MANIFESTS: Record<string, ProviderManifest> = {
  openrouter: openRouterManifest,
  fal: falManifest,
  google: googleManifest,
  xai: xaiManifest,
  reve: reveManifest,
  openai: openaiManifest,
  seedream: seedreamManifest,
  byteplus: byteplusManifest,
  'byteplus-speech': byteplusSpeechManifest,
  kling: klingManifest,
  minimax: minimaxManifest,
  stub: stubManifest,
  modal: modalManifest,
};

/**
 * 密钥定位:manifest 声明变量名 → wrangler secret / Secret Manager →
 * Cloud Run env。缺失 ⇒ jobs settle FAILED(PROVIDER_KEY_MISSING),
 * money-safe by default —— 派发门在触供应商之前就释放预留,用户不被扣费。
 */
export function apiKeyFor(
  providerSlug: string,
  env: NodeJS.ProcessEnv = process.env
): string | undefined {
  const manifest = PROVIDER_MANIFESTS[providerSlug];
  return manifest ? resolveProviderApiKey(manifest, env) : undefined;
}

/**
 * Provider 基址定位(部署产物型 provider 专用):Modal app 域名是部署
 * 输出,经 env 注入、由车道以 opts.baseUrl 透传给适配器(契约字段既有;
 * fal/openrouter 用硬编码公网基址,manifest 不声明 baseUrlEnv 故恒
 * undefined)。undefined = 未配置,适配器按 terminal invalid 结算(不烧 GPU)。
 */
export function baseUrlFor(
  providerSlug: string,
  env: NodeJS.ProcessEnv = process.env
): string | undefined {
  const manifest = PROVIDER_MANIFESTS[providerSlug];
  return manifest ? resolveProviderBaseUrl(manifest, env) : undefined;
}

/** 一条名录不一致。`kind` 即管理端要显示的告警语义。 */
export interface ProviderRegistryDrift {
  slug: string;
  kind:
    | 'manifest-without-adapter'
    | 'adapter-without-manifest'
    | 'lane-mismatch';
  detail: string;
}

/**
 * 名录自检:manifest 声明的车道与实际注册的适配器是否对得上。
 *
 * **只报告,不抛** —— 这是启动期不该 fail-closed 的那类问题:一条名录错配
 * 不该让整个 executor 起不来(其余供应商的作业还在跑)。消费方是契约测试与
 * 管理端的 `no-adapter` 状态位,把「registry 里有路由但代码里没适配器」这类
 * 错误从「用户点了生成才暴露」提前到配置期。
 */
export function providerRegistryDrift(): ProviderRegistryDrift[] {
  const drift: ProviderRegistryDrift[] = [];
  const adapterSlugs = new Set([
    ...Object.keys(IMAGE_ADAPTERS),
    ...Object.keys(ASYNC_ADAPTERS),
  ]);

  for (const [slug, manifest] of Object.entries(PROVIDER_MANIFESTS)) {
    if (!adapterSlugs.has(slug)) {
      drift.push({
        slug,
        kind: 'manifest-without-adapter',
        detail: 'declared but no adapter registered',
      });
      continue;
    }
    const declaresSync = manifest.lanes.includes('sync-image');
    const declaresAsync = manifest.lanes.includes('async');
    const hasSync = slug in IMAGE_ADAPTERS;
    const hasAsync = slug in ASYNC_ADAPTERS;
    if (declaresSync !== hasSync) {
      drift.push({
        slug,
        kind: 'lane-mismatch',
        detail: `manifest ${declaresSync ? 'declares' : 'omits'} sync-image but IMAGE_ADAPTERS ${hasSync ? 'has' : 'lacks'} it`,
      });
    }
    if (declaresAsync !== hasAsync) {
      drift.push({
        slug,
        kind: 'lane-mismatch',
        detail: `manifest ${declaresAsync ? 'declares' : 'omits'} async but ASYNC_ADAPTERS ${hasAsync ? 'has' : 'lacks'} it`,
      });
    }
  }

  for (const slug of adapterSlugs) {
    if (!(slug in PROVIDER_MANIFESTS)) {
      drift.push({
        slug,
        kind: 'adapter-without-manifest',
        detail:
          'adapter registered but no manifest — apiKeyFor will return undefined',
      });
    }
  }

  return drift;
}
