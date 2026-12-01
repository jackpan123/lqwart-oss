/**
 * 标签 / 文件夹的写面:定义表的 CRUD(`asset_label` / `asset_folder`)+ 把资产
 * 挂上去或摘下来的批量写(`asset_label_link` / `asset_folder_item`)。
 *
 * 收藏与软隐藏在 models/asset-user-state.ts,两边共用它导出的
 * `applyAssetBatch()` —— 那里是「先鉴权、再写入、最后算差集」的唯一实现。
 *
 * 关联表的形状(标签是 M:N 三元组主键,文件夹是单属的 (user_id, asset_id))。
 * 于是**定义表的 CRUD 走一份泛化实现 + 一个 `kind` 参数**,而两张关联表各写
 * 各的:前者若拆成两份,「标签补了大小写判重、文件夹忘了」这类漂移迟早发生;
 * 后者若强行合并,单属的 `ON CONFLICT DO UPDATE` 会被写成 M:N 的
 * `DO NOTHING`,一个资产就能同时躺在两个文件夹里。
 *
 * ## 二、判重只认 `name_key`,SQL 里一个 `lower()` 都不许出现
 *
 * `name_key = name.trim().toLowerCase()`(契约的 `taxonNameKey()`)在 **TS 里**
 * 算好再落库,由 `uq_asset_*_user_name` 兜底。反面做法是对 `lower(name)` 建
 * 表达式索引或在 WHERE 里写 `lower(name) = lower(?)` —— PG 的 `lower()` 吃
 * locale、SQLite 的只认 ASCII,同一个「Ä」两方言判重结果会分叉,而 e2e 恰好
 * 一条 pg 车道一条 sqlite 车道。这条已写进 0015 迁移与 schema 的表头注。
 *
 * ## 三、上限 200 在这里拦,不在库里拦
 *
 * 计数约束要触发器,两方言各写一份必然漂移。这里查一次 count 回
 * `limit_reached`,路由翻成 409。并发下最多多建一两个(两条请求同时读到 199),
 * 代价是「201 个标签」而不是一次数据损坏,不值得为它开事务或加锁。
 *
 * ## 四、失败为什么是返回值而不是异常
 *
 * 重名 / 超限 / 不是你的,这三件事都是**正常业务分支**,不是故障;抛异常会被
 * 路由的外层 catch 吞成 500(那个 catch 必须留着兜真正的故障)。判别式返回值
 * 还能让路由的 switch 在新增 reason 时 tsc 报错。路由映射固定为:
 *
 * | reason          | code        | HTTP |
 * |---|---|---|
 * | `duplicate_name`| `conflict`  | 409 |
 * | `limit_reached` | `conflict`  | 409 |
 * | `not_found`     | `not_found` | 404 |
 * | `invalid_name`  | `validation`| 400 |
 *
 * `invalid_name` 走 HTTP 时到不了(路由先过 zod 的 `TaxonName`),它存在是为了
 * 让脚本/测试这类非 HTTP 调用方拿到一条业务分支,而不是撞 `ck_asset_*_name`
 * 那条 CHECK 变成 500。
 *
 * ## 五、越权与不存在,在这一层就已经不可区分
 *
 * 每条读写的 WHERE 都带 `user_id`,别人的 id 一律落到 `not_found` —— 与「这个
 */
import { and, asc, count, eq, inArray } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  assetFolder,
  assetFolderItem,
  assetLabel,
  assetLabelLink,
  mediaAsset,
} from '@/config/db/schema';
import {
  ASSET_TAXON_MAX_PER_USER,
  ASSET_TAXON_NAME_MAX,
  taxonNameKey,
  type Taxon,
  type TaxonWithCount,
} from '@/shared/contracts/asset-mutations';
import { getUuid } from '@/shared/lib/hash';
import {
  notDirectorStoryAssetWhere,
  visibleAssetWhere,
} from '@/shared/models/media-asset';
import {
  applyAssetBatch,
  type AssetBatchOutcome,
} from '@/shared/models/asset-user-state';

/** 端点路径已经区分了族,所以 wire 上没有这个词;它只活在服务端。 */
export type TaxonKind = 'label' | 'folder';

export type TaxonWriteFailure =
  | 'duplicate_name'
  | 'limit_reached'
  | 'not_found'
  | 'invalid_name';

export type TaxonWriteResult =
  | { ok: true; taxon: Taxon }
  | { ok: false; reason: TaxonWriteFailure };

export type TaxonDeleteResult =
  | { ok: true; id: string }
  | { ok: false; reason: 'not_found' };

/**
 * id 前缀。库里已有的种子/测试数据用的就是这两个前缀,别改。
 * 前缀本身不参与任何判定(属主判定永远靠 `user_id` 列),它只是让日志和
 * 报错里的裸 id 一眼看得出是哪一族。
 */
const TAXON_ID_PREFIX: Record<TaxonKind, string> = {
  label: 'lbl',
  folder: 'fld',
};

/**
 * 表名字面量,不收成一个类型的话下面每条查询都得为两族各写一遍。
 */
function taxonTable(kind: TaxonKind): typeof assetLabel {
  return (kind === 'label' ? assetLabel : assetFolder) as typeof assetLabel;
}

/** 库里的一行(只取写面用得着的四列)。 */
interface TaxonRow {
  id: string;
  name: string;
  nameKey: string;
  createdAt: Date;
}

/** 行 → wire。`createdAt` 统一成 epoch ms,与 `AssetLibraryItem` 同口径。 */
function rowToTaxon(row: { id: string; name: string; createdAt: Date }): Taxon {
  return {
    id: row.id,
    name: row.name,
    createdAt: new Date(row.createdAt).getTime(),
  };
}

/**
 * 名字的落库前形态。返回 null = 这个名字不该进库。
 *
 * `"Studio"` 落库后才是同一个字节串 —— 否则列表里会并排出现两个看起来
 * 一模一样的标签,而用户没有任何办法把它们区分开。
 */
function normalizeTaxonName(name: string): string | null {
  if (typeof name !== 'string') return null;
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed.length > ASSET_TAXON_NAME_MAX) {
    return null;
  }
  return trimmed;
}

async function findTaxonById(
  userId: string,
  kind: TaxonKind,
  id: string
): Promise<TaxonRow | null> {
  const table = taxonTable(kind);
  const rows = (await db()
    .select({
      id: table.id,
      name: table.name,
      nameKey: table.nameKey,
      createdAt: table.createdAt,
    })
    .from(table)
    // user_id 必须进 WHERE 而不是查回来再比:少一次「查到了但忘了比」的机会。
    .where(and(eq(table.id, id), eq(table.userId, userId)))
    .limit(1)) as TaxonRow[];

  return rows[0] ?? null;
}

async function findTaxonByNameKey(
  userId: string,
  kind: TaxonKind,
  nameKey: string
): Promise<TaxonRow | null> {
  const table = taxonTable(kind);
  const rows = (await db()
    .select({
      id: table.id,
      name: table.name,
      nameKey: table.nameKey,
      createdAt: table.createdAt,
    })
    .from(table)
    .where(and(eq(table.userId, userId), eq(table.nameKey, nameKey)))
    .limit(1)) as TaxonRow[];

  return rows[0] ?? null;
}

/**
 * 写入撞车后的兜底判定。
 *
 * 「先查重、再插入」之间有一个真实存在的窗口:Create 按钮被双击、或前端重试
 * 了一条已经成功的请求,两条语句会同时穿过前面的 SELECT,后一条撞
 * `uq_asset_*_user_name` 抛出来。此时**不能**直接把异常放走(那是 500,用户
 * 看到「服务器错误」而实际上他只是重复提交了一次),但也不能一律吞成
 * `duplicate_name`(那会把连接断开、磁盘满之类的真故障伪装成重名)。
 *
 * 判据是重查一次:名字确实已被占用 ⇒ 这就是重名;否则原样抛出去。
 * 用「事后事实」而不是错误码来判,是因为唯一违例的错误码两方言不同(PG 的
 * `23505` vs SQLite 的 `SQLITE_CONSTRAINT_UNIQUE`),而 drizzle 还会把驱动
 * 异常包一层 `DrizzleQueryError`,真正的码藏在 `cause` 里。
 */
async function classifyWriteFailure(
  userId: string,
  kind: TaxonKind,
  nameKey: string,
  err: unknown
): Promise<TaxonWriteResult> {
  const existing = await findTaxonByNameKey(userId, kind, nameKey);
  if (existing) return { ok: false, reason: 'duplicate_name' };
  throw err;
}

/**
 * 列表(Labels / Folders 视图 + 卡片菜单的选择器共用)。
 *
 * 挪位**。按名字排会让重命名把一个条目甩到列表另一头,而这两个列表是给人建
 * 肌肉记忆用的(第三项永远是第三项)。要别的顺序由前端自己排,不改这里。
 */
export async function listAssetTaxa(
  userId: string,
  kind: TaxonKind,
  /** 当前归属主体(团队工作区第二期):只影响 count 的可见性口径,定义行仍按人取。 */
  opts?: { ownerId?: string }
): Promise<TaxonWithCount[]> {
  const table = taxonTable(kind);
  // 两条查询并行发(先起 promise 再各自 await),列表序与计数互不依赖。
  const rowsPromise = db()
    .select({
      id: table.id,
      name: table.name,
      createdAt: table.createdAt,
    })
    .from(table)
    .where(eq(table.userId, userId))
    // 同毫秒并列时用 id 兜底:同一份数据两次请求必须给出同一个排列,
    // 否则前端的 key 会跳,列表看起来自己在洗牌。
    .orderBy(asc(table.createdAt), asc(table.id));
  const countsPromise = countVisibleTaxonAssets(userId, kind, opts?.ownerId);
  const rows = (await rowsPromise) as {
    id: string;
    name: string;
    createdAt: Date;
  }[];
  const countByTaxon = await countsPromise;

  return rows.map((row) => ({
    ...rowToTaxon(row),
    count: countByTaxon.get(row.id) ?? 0,
  }));
}

/**
 * 每个集合里**对该用户可见、未软隐藏、且不属于 Director story** 的资产数。
 *
 * 不数裸 link 行:软隐藏(UI 的 Delete)只写 `media_asset_hidden` 一行,
 * link 原样留着 —— 裸计数会把用户已「删除」的资产继续算进去,而点进集合后的
 * 网格走 `visibleAssetWhere`,于是「卡上写 5 items、点进去只有 3 张」。
 * facets 的档位计数(`listAssetFacets`)是同一口径的先例。
 *
 * `notDirectorStoryAssetWhere()` 是**同一个 bug 形态的第二个来源**,所以必须
 * 与上面那条并列写在这里:列表主查询把 Director story 的生成件从每一档里排掉
 * 了,这里不排,一个曾被打过标签的 Director 资产就会只在卡片上留下计数 ——
 * 卡上写 5 items,点进去还是 3 张。**卡上的数与点进去的网格永远同口径**,
 * 这是这个函数存在的全部理由。
 *
 * 谓词从 media-asset.ts 引入而不是在这里重写一遍 SQL:那串 `substring(...)`
 * 文本匹配),多抄一份就多一处会漂移的地方。
 *
 * 两族关联表列名不同(labelId / folderId),没法泛化成一条,各写各的。
 */
async function countVisibleTaxonAssets(
  userId: string,
  kind: TaxonKind,
  ownerId?: string
): Promise<Map<string, number>> {
  const rows =
    kind === 'label'
      ? await db()
          .select({ taxonId: assetLabelLink.labelId, value: count() })
          .from(assetLabelLink)
          .innerJoin(mediaAsset, eq(mediaAsset.id, assetLabelLink.assetId))
          .where(
            and(
              eq(assetLabelLink.userId, userId),
              visibleAssetWhere(userId, { ownerId }),
              notDirectorStoryAssetWhere()
            )
          )
          .groupBy(assetLabelLink.labelId)
      : await db()
          .select({ taxonId: assetFolderItem.folderId, value: count() })
          .from(assetFolderItem)
          .innerJoin(mediaAsset, eq(mediaAsset.id, assetFolderItem.assetId))
          .where(
            and(
              eq(assetFolderItem.userId, userId),
              visibleAssetWhere(userId, { ownerId }),
              notDirectorStoryAssetWhere()
            )
          )
          .groupBy(assetFolderItem.folderId);

  return new Map(
    rows.map((row: { taxonId: string; value: number }) => [
      row.taxonId,
      row.value,
    ])
  );
}

export async function createAssetTaxon(
  userId: string,
  kind: TaxonKind,
  name: string
): Promise<TaxonWriteResult> {
  const normalized = normalizeTaxonName(name);
  if (normalized === null) return { ok: false, reason: 'invalid_name' };

  const table = taxonTable(kind);
  const nameKey = taxonNameKey(normalized);

  // 先数再查重:超限时连重名都不必判,反正都建不出来。
  const totals = (await db()
    .select({ value: count() })
    .from(table)
    .where(eq(table.userId, userId))) as { value: number }[];
  if (Number(totals[0]?.value ?? 0) >= ASSET_TAXON_MAX_PER_USER) {
    return { ok: false, reason: 'limit_reached' };
  }

  if (await findTaxonByNameKey(userId, kind, nameKey)) {
    return { ok: false, reason: 'duplicate_name' };
  }

  /*
   * created_at / updated_at 显式给值而不是吃列默认:回给前端的 Taxon 需要
   * created_at,吃默认就得再 SELECT 一次(或用 RETURNING —— 而 MySQL 车道
   * 没有 RETURNING,`db()` 的兼容代理会替它编一个假返回值)。
   */
  const now = new Date();
  const id = `${TAXON_ID_PREFIX[kind]}_${getUuid()}`;
  try {
    await db().insert(table).values({
      id,
      userId,
      name: normalized,
      nameKey,
      createdAt: now,
      updatedAt: now,
    });
  } catch (err) {
    return classifyWriteFailure(userId, kind, nameKey, err);
  }

  return { ok: true, taxon: { id, name: normalized, createdAt: now.getTime() } };
}

/**
 * 改名。
 *
 * 只改 `name` + `name_key` 两列,`created_at` 一动不动 —— 列表序因此不会因为
 * 一次改名而重排。`updated_at` 由 schema 的 `$onUpdate` 自己走。
 */
export async function renameAssetTaxon(
  userId: string,
  kind: TaxonKind,
  id: string,
  name: string
): Promise<TaxonWriteResult> {
  const normalized = normalizeTaxonName(name);
  if (normalized === null) return { ok: false, reason: 'invalid_name' };

  const current = await findTaxonById(userId, kind, id);
  if (!current) return { ok: false, reason: 'not_found' };

  const table = taxonTable(kind);
  const nameKey = taxonNameKey(normalized);

  /*
   * key 没变时不判重 —— 否则「Studio → studio」这种纯大小写改名会撞上它
   * 自己,用户被告知「名字已存在」而那个名字正是他要改的这一个。
   */
  if (
    nameKey !== current.nameKey &&
    (await findTaxonByNameKey(userId, kind, nameKey))
  ) {
    return { ok: false, reason: 'duplicate_name' };
  }

  try {
    await db()
      .update(table)
      .set({ name: normalized, nameKey })
      // 属主判定同样落在 WHERE 里:上面的 SELECT 是为了拿 created_at,
      // 不是授权凭据 —— 授权必须是写语句自己的一部分。
      .where(and(eq(table.id, id), eq(table.userId, userId)));
  } catch (err) {
    return classifyWriteFailure(userId, kind, nameKey, err);
  }

  return {
    ok: true,
    taxon: { id, name: normalized, createdAt: current.createdAt.getTime() },
  };
}

/**
 * 删除定义行。
 *
 * 关联行(`asset_label_link` / `asset_folder_item`)靠复合外键
 * `(label_id,user_id) → asset_label(id,user_id)` 的 `ON DELETE CASCADE` 一起
 * 消失,**资产本身一行不动**:删文件夹 = 里面的资产回落 Unsorted,删标签 =
 * 资产少一个标签。这里因此不需要先删关联行 —— 手写那一步反而会给「删了关联
 * 但定义行没删掉」留一个中间态。
 */
export async function deleteAssetTaxon(
  userId: string,
  kind: TaxonKind,
  id: string
): Promise<TaxonDeleteResult> {
  const current = await findTaxonById(userId, kind, id);
  if (!current) return { ok: false, reason: 'not_found' };

  const table = taxonTable(kind);
  await db()
    .delete(table)
    .where(and(eq(table.id, id), eq(table.userId, userId)));

  return { ok: true, id };
}

/**
 * 打标 / 去标(批量条 🏷 与卡片 ⋮ `Add Label`)。
 *
 * 返回 `null` = 这个 labelId 不是你的(或压根不存在)—— 路由对它与「一个资产
 * 分开报会告诉调用方「这个标签 id 存在但不属于你」,那是一条存在性探针。
 *
 * 为什么要先判标签属主,而不是让复合外键去拦:外键违例是一次数据库异常,
 * 冒到路由的外层 catch 就是 500 —— 一个纯粹的客户端输入问题不该长成故障。
 */
export async function setAssetsLabel(
  userId: string,
  assetIds: string[],
  labelId: string,
  value: boolean,
  opts?: { ownerId?: string }
): Promise<AssetBatchOutcome | null> {
  if (!(await findTaxonById(userId, 'label', labelId))) return null;

  return applyAssetBatch({
    userId,
    assetIds,
    ownerId: opts?.ownerId,
    write: async (ids) => {
      if (value) {
        await db()
          .insert(assetLabelLink)
          .values(ids.map((assetId) => ({ userId, assetId, labelId })))
          // 重复打同一个标签是幂等的,不是错误:并发双击下「先查再插」会撞
          // 三元组主键抛 500,而 DO NOTHING 天然回到目标态。
          .onConflictDoNothing();
        return;
      }
      await db()
        .delete(assetLabelLink)
        .where(
          and(
            eq(assetLabelLink.userId, userId),
            eq(assetLabelLink.labelId, labelId),
            inArray(assetLabelLink.assetId, ids)
          )
        );
    },
  });
}

/**
 * 归档 / 移出(⋮ `Move to Folder`)。`folderId: null` = 移出到 Unsorted。
 *
 * 归档是**单属**:主键 (user_id, asset_id) 不含 folder_id,所以「移动」就是
 * 一条 `ON CONFLICT DO UPDATE SET folder_id`,原子且幂等 —— 不需要「先删旧行
 * 再插新行」那两步(那两步之间资产会短暂地不在任何文件夹里,而并发下还可能
 * 只跑成一半)。
 *
 * `set` 里给的是本次请求的常量 folderId 而不是 `excluded.folder_id`:两者
 * 完全等价,而常量不必赌两方言对 `excluded` 的写法一致。
 */
export async function setAssetsFolder(
  userId: string,
  assetIds: string[],
  folderId: string | null,
  opts?: { ownerId?: string }
): Promise<AssetBatchOutcome | null> {
  if (folderId !== null && !(await findTaxonById(userId, 'folder', folderId))) {
    return null;
  }

  return applyAssetBatch({
    userId,
    assetIds,
    ownerId: opts?.ownerId,
    write: async (ids) => {
      if (folderId === null) {
        // 移出 = 删归属行。不留一行 folder_id=null 的「已知无归属」:
        // Unsorted 的语义就是「没有这一行」,多一种表示法就多一处要对齐。
        await db()
          .delete(assetFolderItem)
          .where(
            and(
              eq(assetFolderItem.userId, userId),
              inArray(assetFolderItem.assetId, ids)
            )
          );
        return;
      }
      await db()
        .insert(assetFolderItem)
        .values(ids.map((assetId) => ({ userId, assetId, folderId })))
        .onConflictDoUpdate({
          target: [assetFolderItem.userId, assetFolderItem.assetId],
          set: { folderId },
        });
    },
  });
}
