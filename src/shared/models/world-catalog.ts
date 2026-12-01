import { PRODUCT_PROVIDER_SLUGS } from '@/platform/registry/provider-policy';

/**
 * World 模型目录投影 —— registry 三表 → World 域三个能力面的名录。
 *
 * `projectVideoToolModel` 而不重写四道闸)。差异只有取行范围:World 域的
 * 三条模型**跨两种 media_type** —— create-pano / take-photo 的产物是图
 * (media_type='image',走同步图像车道),create-3d-world 的产物是世界文件
 * (media_type='world',走异步车道),所以这里按 IN ('image','world') 取。
 * 能力尾段(pano / scene / shot)各自独占匹配集,不会和图像域的 t2i/i2i
 * 撞上。
 *
 * 查不到 = 那一面这一轮不上架(前端据此把按钮闸死),不回落。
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

/** 一个 World 面背后的那条模型。价签与内核实扣同源。 */
export interface WorldToolModel {
  /** canonicalModelId —— 提交 formId 的模型段。 */
  slug: string;
  name: string;
  /** 现行价(积分/单次)。 */
  credits: number;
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

async function loadWorldRows() {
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
        .where(inArray(canonicalModel.mediaType, ['image', 'world'])),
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
 * 批量取三个面的模型(注册表装配一次拿齐)。键 = capability 全称
 * (`world.pano` …),缺席的面视为未上架。
 */
export async function fetchWorldToolModels(
  capabilities: readonly string[]
): Promise<Map<string, WorldToolModel>> {
  const rows = await loadWorldRows();
  const out = new Map<string, WorldToolModel>();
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

/** 单面版(服务端组件取自己那一条)。 */
export async function fetchWorldToolModel(
  capability: string
): Promise<WorldToolModel | null> {
  const models = await fetchWorldToolModels([capability]);
  return models.get(capability) ?? null;
}
