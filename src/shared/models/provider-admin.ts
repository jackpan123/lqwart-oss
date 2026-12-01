import { isExecutionProvider } from '@/platform/registry/provider-policy';
/**
 * 供应商注册表面向管理端的读/写模型(ADR 0006 §2.3)。
 *
 * 纪律:
 * - **只动注册表三表 + tool_provider_override,永不碰密钥** —— 密钥值只存在
 *   Secret Manager,这里连「读密钥」的 API 都不提供;凭据状态(已配置/缺失)
 *   由 platform-api /rpc/providers.status 探针报告(见 platform-client)。
 * - 所有变更都是「改数据不改代码」:换供应商 = 改 route.enabled/priority
 *   或插一条 tool_provider_override,执行链(accept → executor)自动跟随。
 * - model_price 维持 append-only 纪律,本模块不提供改价/删价(改价走 seed
 *   纪律,不在管理端做)。
 *
 * 权限门不在这里 —— 调用方(admin server action / API 路由)负责
 * requirePermission(PROVIDERS_WRITE)。本模块是纯数据层,与 kernel 同库。
 */
import { and, asc, desc, eq } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  canonicalModel,
  modelPrice,
  modelProviderRoute,
  toolProviderOverride,
} from '@/config/db/schema';
import { getUuid } from '@/shared/lib/hash';
import { pickBasePrice } from '@/shared/models/price-variant';

export interface AdminRouteRow {
  id: string;
  canonicalModelId: string;
  providerSlug: string;
  providerModelId: string;
  priority: number;
  enabled: boolean;
  constraints: string | null;
}

export interface AdminModelRow {
  id: string;
  family: string;
  displayName: string;
  mediaType: string;
  capabilities: string | null;
  status: string;
  /** 现行价(credits);无有效价格行时为 null —— 与 accept 的 NO_ACTIVE_PRICE 同口径。 */
  /** 现行价展示串:unit='second' 显示 `N / s`,否则裸积分数。 */
  activeCredits: string | null;
  routes: AdminRouteRow[];
}

export interface AdminOverrideRow {
  id: string;
  toolSlug: string;
  canonicalModelId: string;
  providerSlug: string;
}

export interface AdminRegistryState {
  models: AdminModelRow[];
  overrides: AdminOverrideRow[];
}

/** 管理端全景:全部 canonical model + 其全部路由(含禁用)+ 全部 tool 覆盖。 */
export async function listRegistryAdmin(): Promise<AdminRegistryState> {
  const models: Pick<
    AdminModelRow,
    'id' | 'family' | 'displayName' | 'mediaType' | 'capabilities' | 'status'
  >[] = await db()
    .select({
      id: canonicalModel.id,
      family: canonicalModel.family,
      displayName: canonicalModel.displayName,
      mediaType: canonicalModel.mediaType,
      capabilities: canonicalModel.capabilities,
      status: canonicalModel.status,
    })
    .from(canonicalModel)
    .orderBy(asc(canonicalModel.mediaType), asc(canonicalModel.displayName));

  const routes: AdminRouteRow[] = await db()
    .select({
      id: modelProviderRoute.id,
      canonicalModelId: modelProviderRoute.canonicalModelId,
      providerSlug: modelProviderRoute.providerSlug,
      providerModelId: modelProviderRoute.providerModelId,
      priority: modelProviderRoute.priority,
      enabled: modelProviderRoute.enabled,
      constraints: modelProviderRoute.constraints,
    })
    .from(modelProviderRoute)
    .orderBy(asc(modelProviderRoute.priority));

  const prices: {
    canonicalModelId: string;
    credits: number;
    unit: string;
    effectiveAt: Date;
  }[] = await db()
    .select({
      canonicalModelId: modelPrice.canonicalModelId,
      credits: modelPrice.credits,
      unit: modelPrice.unit,
      variant: modelPrice.variant,
      effectiveAt: modelPrice.effectiveAt,
    })
    .from(modelPrice)
    .orderBy(asc(modelPrice.effectiveAt));

  /*
   * 现行价 = 该模型**不分档**那一行(variant IS NULL)里最新的一条 —— 这一列
   * 报的是价的**血统**,不是「这一单会被收多少」。0074 起同一个模型可以有多档
   * 价(每档一行),按老写法「取最新一行」会让这里在分档价落库后突然改口报某
   * 一档的价。计价与价签一律走 pickVariantPrice / creditsForVariant。
   *
   * 按秒计价(0049)标注 `/ s`,免得每秒单价被读成单次全价。
   */
  const rowsByModel = new Map<string, typeof prices>();
  for (const price of prices) {
    const group = rowsByModel.get(price.canonicalModelId) ?? [];
    group.push(price);
    rowsByModel.set(price.canonicalModelId, group);
  }
  const activeCreditsByModel = new Map<string, string>();
  for (const [modelId, rows] of rowsByModel) {
    const base = pickBasePrice(rows);
    if (!base) continue;
    activeCreditsByModel.set(
      modelId,
      base.unit === 'second' ? `${base.credits} / s` : `${base.credits}`
    );
  }

  const routesByModel = new Map<string, AdminRouteRow[]>();
  for (const route of routes) {
    const list = routesByModel.get(route.canonicalModelId) ?? [];
    list.push(route);
    routesByModel.set(route.canonicalModelId, list);
  }

  const overrides: AdminOverrideRow[] = await db()
    .select({
      id: toolProviderOverride.id,
      toolSlug: toolProviderOverride.toolSlug,
      canonicalModelId: toolProviderOverride.canonicalModelId,
      providerSlug: toolProviderOverride.providerSlug,
    })
    .from(toolProviderOverride)
    .orderBy(
      asc(toolProviderOverride.toolSlug),
      asc(toolProviderOverride.canonicalModelId)
    );

  return {
    models: models.map((model) => ({
      ...model,
      activeCredits: activeCreditsByModel.get(model.id) ?? null,
      routes: routesByModel.get(model.id) ?? [],
    })),
    overrides,
  };
}

export interface RouteUpsert {
  /** 省略 = 新建(生成 id);提供 = 按该 id upsert(命中唯一键则更新)。 */
  id?: string;
  canonicalModelId: string;
  providerSlug: string;
  providerModelId: string;
  priority: number;
  enabled: boolean;
  constraints?: string | null;
}

function validateConstraints(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined || raw.trim() === '') return null;
  const parsed: unknown = JSON.parse(raw); // 坏 JSON 抛错 → 调用方 400
  if (!Array.isArray(parsed) || parsed.some((v) => typeof v !== 'string')) {
    throw new Error('constraints must be a JSON array of strings or empty');
  }
  return raw;
}

/**
 * 新建/更新一条模型路由。唯一键 (canonical_model_id, provider_slug,
 * provider_model_id) 冲突时更新 priority/enabled/constraints —— 幂等,
 * 与 seed SQL 的 ON CONFLICT 语义对齐。
 */
export async function upsertModelRoute(input: RouteUpsert): Promise<string> {
  if (input.enabled && !isExecutionProvider(input.providerSlug))
    throw new Error('Provider retired by product policy');
  const id =
    input.id?.trim() || `${input.providerSlug}:${input.providerModelId}`;
  const constraints = validateConstraints(input.constraints);
  await db()
    .insert(modelProviderRoute)
    .values({
      id,
      canonicalModelId: input.canonicalModelId,
      providerSlug: input.providerSlug,
      providerModelId: input.providerModelId,
      priority: input.priority,
      enabled: input.enabled,
      constraints,
    })
    .onConflictDoUpdate({
      target: [
        modelProviderRoute.canonicalModelId,
        modelProviderRoute.providerSlug,
        modelProviderRoute.providerModelId,
      ],
      set: {
        priority: input.priority,
        enabled: input.enabled,
        constraints,
      },
    });
  return id;
}

/** 启用/禁用单条路由(换供应商的主开关,ADR 0006 语义)。 */
export async function setRouteEnabled(
  id: string,
  enabled: boolean
): Promise<void> {
  if (enabled) {
    const [route] = await db()
      .select({ providerSlug: modelProviderRoute.providerSlug })
      .from(modelProviderRoute)
      .where(eq(modelProviderRoute.id, id));
    if (!route || !isExecutionProvider(route.providerSlug))
      throw new Error('Provider retired by product policy');
  }
  await db()
    .update(modelProviderRoute)
    .set({ enabled })
    .where(eq(modelProviderRoute.id, id));
}

export async function setRoutePriority(
  id: string,
  priority: number
): Promise<void> {
  if (!Number.isInteger(priority) || priority < 0) {
    throw new Error('priority must be a non-negative integer');
  }
  await db()
    .update(modelProviderRoute)
    .set({ priority })
    .where(eq(modelProviderRoute.id, id));
}

/** 删路由。生产建议:先禁用观察、再删;删错可从 seed 迁移重建。 */
export async function deleteModelRoute(id: string): Promise<void> {
  await db().delete(modelProviderRoute).where(eq(modelProviderRoute.id, id));
}

/**
 * 设置 tool 级供应商覆盖(ADR 0006 §2.1):(tool, model) 唯一,重复 upsert
 * 改 provider。providerSlug 置空/省略 = 删除覆盖,回到模型默认路由。
 */
export async function upsertToolOverride(input: {
  toolSlug: string;
  canonicalModelId: string;
  providerSlug?: string;
}): Promise<void> {
  if (!input.providerSlug?.trim()) {
    await db()
      .delete(toolProviderOverride)
      .where(
        and(
          eq(toolProviderOverride.toolSlug, input.toolSlug),
          eq(toolProviderOverride.canonicalModelId, input.canonicalModelId)
        )
      );
    return;
  }
  await db()
    .insert(toolProviderOverride)
    .values({
      id: `ovr-${getUuid().slice(0, 12)}`,
      toolSlug: input.toolSlug,
      canonicalModelId: input.canonicalModelId,
      providerSlug: input.providerSlug,
    })
    .onConflictDoUpdate({
      target: [
        toolProviderOverride.toolSlug,
        toolProviderOverride.canonicalModelId,
      ],
      set: { providerSlug: input.providerSlug },
    });
}

export async function deleteToolOverride(id: string): Promise<void> {
  await db()
    .delete(toolProviderOverride)
    .where(eq(toolProviderOverride.id, id));
}

/**
 * 覆盖引用的 provider 是否在该模型的启用路由里有可执行行(管理端校验 +
 * 状态展示用;accept 侧有同语义的硬门:无可用行 → NO_ENABLED_ROUTE)。
 */
export async function overrideUsableProviders(
  canonicalModelId: string
): Promise<Set<string>> {
  const rows: { providerSlug: string }[] = await db()
    .select({ providerSlug: modelProviderRoute.providerSlug })
    .from(modelProviderRoute)
    .where(
      and(
        eq(modelProviderRoute.canonicalModelId, canonicalModelId),
        eq(modelProviderRoute.enabled, true)
      )
    );
  return new Set(rows.map((row) => row.providerSlug));
}
