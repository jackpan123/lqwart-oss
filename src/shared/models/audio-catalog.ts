import { PRODUCT_PROVIDER_SLUGS } from '@/platform/registry/provider-policy';

/**
 * 音频模型目录投影 —— registry 三表 → Audio Suite 五个面的名录。
 *
 * 形状与 `video-catalog.ts` 的**工具面**那一半完全相同:一面一条模型、
 * 不可切换、没有档位,面上那张 Model 卡只是把名字与价签摆出来。所以这里
 * 不重写投影,直接复用那边的 `projectVideoToolModel` —— 它虽然名字带
 * Video,函数体是**媒体中立**的(四道闸只看 status / 现行价 / 能力路由 /
 * capabilities 声明,一个字都没提视频)。重写一份等于把同一套闸逻辑维护
 * 两遍,而这四道闸决定的是「前端显示的 = 内核会受理的」,分叉的代价是某个面
 * 显示可用但提交必失败。
 *
 * 只有取行这一步不能共用:那边的 loader 写死 `mediaType='video'`。所以本
 * 文件自带一次查询与自己的 60s 缓存。
 *
 * 查不到 = 那一面这一轮不上架(前端据此把 Generate 闸死),而不是回落到别的
 * 模型 —— 回落等于让用户点了必失败。
 */
import 'server-only';

import { and, eq, inArray } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  canonicalModel,
  modelPrice,
  modelProviderRoute,
} from '@/config/db/schema';

import { projectVideoToolModel } from './video-catalog';

/** 一个音频面背后的那条模型。价签与内核实扣同源。 */
export interface AudioToolModel {
  /** canonicalModelId —— 提交 formId 的模型段。 */
  slug: string;
  /** registry 里的 display_name(面上 Audio Model 那行显示的串)。 */
  name: string;
  /** 现行价(积分/单次;unit='second' 时为**每秒**积分)。 */
  credits: number;
  /**
   * model_price.unit。`projectVideoToolModel` 一直就返回它(video 侧同名字段),
   * 这里补进接口是因为 voice-changer 自 0072 起按秒计价(unit='second'),
   * 工作台价签与 audio-forms 的 estimateCredits 都要按它分道 —— 不声明就只能
   * 写死「哪个面按秒」,新价一上就是静默错价签。
   */
  unit: string;
}

const CACHE_TTL_MS = 60_000;
let cache: {
  rows: {
    models: {
      id: string;
      displayName: string;
      capabilities: string | null;
      status: string;
    }[];
    prices: {
      canonicalModelId: string;
      credits: number;
      unit: string;
      effectiveAt: Date;
    }[];
    routes: {
      canonicalModelId: string;
      constraints: string | null;
      priority: number;
    }[];
  };
  at: number;
} | null = null;

async function loadAudioRows() {
  const now = Date.now();
  if (!cache || now - cache.at >= CACHE_TTL_MS) {
    const database = db();
    const [models, prices, routes] = await Promise.all([
      database
        .select({
          id: canonicalModel.id,
          displayName: canonicalModel.displayName,
          capabilities: canonicalModel.capabilities,
          status: canonicalModel.status,
        })
        .from(canonicalModel)
        .where(eq(canonicalModel.mediaType, 'audio')),
      database
        .select({
          canonicalModelId: modelPrice.canonicalModelId,
          credits: modelPrice.credits,
          unit: modelPrice.unit,
          effectiveAt: modelPrice.effectiveAt,
        })
        .from(modelPrice),
      database
        .select({
          canonicalModelId: modelProviderRoute.canonicalModelId,
          constraints: modelProviderRoute.constraints,
          priority: modelProviderRoute.priority,
        })
        .from(modelProviderRoute)
        .where(
          and(
            eq(modelProviderRoute.enabled, true),
            inArray(modelProviderRoute.providerSlug, [
              ...PRODUCT_PROVIDER_SLUGS,
            ])
          )
        ),
    ]);
    cache = { rows: { models, prices, routes }, at: now };
  }
  return cache.rows;
}

/**
 * 批量取五个面的模型(注册表装配一次拿齐)。键 = capability 全称
 * (`audio.tts` …),缺席的面视为未上架。
 */
export async function fetchAudioToolModels(
  capabilities: readonly string[]
): Promise<Map<string, AudioToolModel>> {
  const rows = await loadAudioRows();
  const out = new Map<string, AudioToolModel>();
  for (const capability of capabilities) {
    const model = projectVideoToolModel(
      capability,
      rows.models,
      rows.prices,
      rows.routes
    );
    if (model) out.set(capability, model);
  }
  return out;
}

/** 单面版(工作台服务端组件取自己那一条)。 */
export async function fetchAudioToolModel(
  capability: string
): Promise<AudioToolModel | null> {
  const models = await fetchAudioToolModels([capability]);
  return models.get(capability) ?? null;
}
