import { PRODUCT_PROVIDER_SLUGS } from '@/platform/registry/provider-policy';

/**
 * 运行时名录快照的**服务端加载器** —— 编译产物(定义侧)+ registry 四表
 * (名录侧)→ `projectRuntimeCatalog` → 一份带版本、可缓存、可显式失效的快照。
 *
 * 这个文件刻意只做四件事:**取产物里的这个工具 → 查四张表 → 交给纯投影器 →
 * 包缓存**。任何「谁能点、为什么不能点」的判断都不在这里(那是
 * `src/platform/runtime/catalog.ts` 的事)—— 判据一旦在两处各写一遍,两处就会
 * 各自漂,而漂出来的差异表现为「面板摆出来内核却拒单」,没有报错。
 *
 * `server-only`:产物的服务端那一半、以及 registry 的供给结构,绝不能被浏览器
 * 打包链拖走。构建期就炸,比上线后发现供给结构公开了要便宜得多。
 *
 * 一期是**暗发布**:只加载 `client.shadowBindings` 里的绑定,并且不导出任何
 * 面向公开页的加载器。DB / 产物 / 投影任何一步出错都**向上抛**,不给半份快照
 * 兜底 —— Task 10 的页面闸接住它并回落到 legacy 名录;这里若吞掉错误自造一份
 * 「少了几个模型」的快照,线上表现就是模型安静消失。
 */
import 'server-only';

import { revalidateTag, unstable_cache } from 'next/cache';
import {
  projectRuntimeCatalog,
  RUNTIME_CATALOG_TAG,
  runtimeCatalogCacheTag,
  runtimeCatalogCacheTags,
  type RuntimeCatalogRows,
} from '@/platform/runtime/catalog';
import { and, eq, inArray } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  canonicalModel,
  modelPrice,
  modelProviderRoute,
  toolProviderOverride,
} from '@/config/db/schema';
import pilotArtifact from '@/config/definitions/generated/pilot-v1.client.json';
import type { RuntimeCatalogSnapshot } from '@/shared/contracts/runtime-catalog';
import type {
  CompiledClientArtifact,
  CompiledClientToolDefinition,
} from '@/shared/contracts/tool-definition';

/** 失效标签由投影器定义,这里原样转出去,免得调用方为一个字符串跨层 import。 */
export { RUNTIME_CATALOG_TAG };

/** 一期暗发布只有这一个面;字面量类型 = 拼错工具名在编译期就红。 */
export type RuntimeCatalogToolId = 'create-video';

/**
 * 每个面按哪条能力判路由与声明。**显式写死**而不是让投影器去推:
 * create-video 现在只有 video.t2v 一条无条件规则,推得对;但一个面哪天按
 * 「有没有参考图」在 t2v/i2v 之间分叉时,推出来的会是其中一条,拿它判另一条
 * lane 的路由会得到错误的可选性 —— 那种漂移在这张表上是一行显眼的改动,
 * 在推断里则完全看不见。
 */
const CAPABILITY_BY_TOOL: Record<RuntimeCatalogToolId, string> = {
  'create-video': 'video.t2v',
};

/*
 * JSON import 的字面量类型(全是 string)对不上契约里的联合类型,得过一手
 * unknown。产物的形状由编译期契约测试与 emit 测试保证,不在这里重新校验。
 */
const ARTIFACT = pilotArtifact as unknown as CompiledClientArtifact;

/** 只留暗发布绑定 —— 未在产物里发布的绑定不该出现在任何快照里。 */
function shadowDefinitionOf(
  toolId: RuntimeCatalogToolId
): CompiledClientToolDefinition {
  const definition = ARTIFACT.client.tools.find(
    (candidate) => candidate.tool.toolId === toolId
  );
  if (!definition) {
    throw new Error(
      `[runtime-catalog] ${ARTIFACT.definitionVersion} has no compiled definition for tool "${toolId}"`
    );
  }
  const published = new Set(ARTIFACT.client.shadowBindings);
  return {
    ...definition,
    models: definition.models.filter((model) =>
      published.has(model.binding.bindingId)
    ),
  };
}

/** 四张表、只取投影器消费的那些列、且只取这个面用得到的那些行。 */
async function loadRows(
  toolId: RuntimeCatalogToolId,
  modelIds: readonly string[]
): Promise<RuntimeCatalogRows> {
  const database = db();
  const ids = [...modelIds];
  const [models, prices, routes, overrides] = await Promise.all([
    database
      .select({
        id: canonicalModel.id,
        displayName: canonicalModel.displayName,
        status: canonicalModel.status,
        capabilities: canonicalModel.capabilities,
      })
      .from(canonicalModel)
      .where(inArray(canonicalModel.id, ids)),
    database
      .select({
        id: modelPrice.id,
        canonicalModelId: modelPrice.canonicalModelId,
        credits: modelPrice.credits,
        unit: modelPrice.unit,
        variant: modelPrice.variant,
        effectiveAt: modelPrice.effectiveAt,
      })
      .from(modelPrice)
      .where(inArray(modelPrice.canonicalModelId, ids)),
    database
      .select({
        id: modelProviderRoute.id,
        canonicalModelId: modelProviderRoute.canonicalModelId,
        providerSlug: modelProviderRoute.providerSlug,
        constraints: modelProviderRoute.constraints,
        priority: modelProviderRoute.priority,
        enabled: modelProviderRoute.enabled,
      })
      .from(modelProviderRoute)
      .where(
        and(
          inArray(modelProviderRoute.canonicalModelId, ids),
          inArray(modelProviderRoute.providerSlug, [...PRODUCT_PROVIDER_SLUGS])
        )
      ),
    database
      .select({
        toolSlug: toolProviderOverride.toolSlug,
        canonicalModelId: toolProviderOverride.canonicalModelId,
        providerSlug: toolProviderOverride.providerSlug,
      })
      .from(toolProviderOverride)
      .where(
        and(
          eq(toolProviderOverride.toolSlug, toolId),
          inArray(toolProviderOverride.canonicalModelId, ids)
        )
      ),
  ]);

  return { models, prices, routes, overrides };
}

async function loadSnapshot(
  toolId: RuntimeCatalogToolId
): Promise<RuntimeCatalogSnapshot> {
  const definition = shadowDefinitionOf(toolId);
  const rows = await loadRows(
    toolId,
    definition.models.map((model) => model.definition.canonicalModelId)
  );

  return projectRuntimeCatalog(definition, rows, {
    /*
     * **产物级**版本,不是 `definition.tool.definitionVersion` —— 快照身份与
     * 缓存标签都取它,取错了就会在「换了产物、这个工具没改」时不失效。
     */
    definitionVersion: ARTIFACT.definitionVersion,
    now: new Date(),
    capability: CAPABILITY_BY_TOOL[toolId],
  });
}

function cachedLoader(
  toolId: RuntimeCatalogToolId
): () => Promise<RuntimeCatalogSnapshot> {
  return unstable_cache(
    () => loadSnapshot(toolId),
    [RUNTIME_CATALOG_TAG, toolId, ARTIFACT.definitionVersion],
    {
      /*
       * 60 秒 = 运维改完路由/价格,最坏等一分钟自动收敛;要立刻收敛就打标签
       * (管理端点写完即 invalidate)。两条标签:全局的给「改了任意一条路由」,
       * 工具/版本专属的给「只重发这一个面」。
       */
      revalidate: 60,
      tags: runtimeCatalogCacheTags(toolId, ARTIFACT.definitionVersion),
    }
  );
}

/**
 * 每个面一个缓存条目,模块加载时就建好(与 `getConfigs` 同款):键里带
 * definitionVersion,换一版产物 = 换一个条目,旧条目自然不会被读到。
 */
const CACHED_LOADERS: Record<
  RuntimeCatalogToolId,
  () => Promise<RuntimeCatalogSnapshot>
> = {
  'create-video': cachedLoader('create-video'),
};

export async function fetchRuntimeCatalogSnapshot(
  toolId: RuntimeCatalogToolId
): Promise<RuntimeCatalogSnapshot> {
  return CACHED_LOADERS[toolId]();
}

/**
 * 显式失效。`'max'` 档是必须的:少了它已经发出去的边缘缓存不会被清,管理面
 * 回「保存成功」而线上继续按旧判定摆卡 —— 没有报错,只有用户点到一个内核会
 * 拒的模型。
 *
 * 不带 toolId = 只打全局标签(供应商路由/覆盖变了,所有面都可能受影响);
 * 带 toolId 时**两条都打**,专属标签让「只重发这一个面」也能精确命中。
 */
export function invalidateRuntimeCatalog(toolId?: RuntimeCatalogToolId): void {
  revalidateTag(RUNTIME_CATALOG_TAG, 'max');
  if (toolId) {
    revalidateTag(
      runtimeCatalogCacheTag(toolId, ARTIFACT.definitionVersion),
      'max'
    );
  }
}
