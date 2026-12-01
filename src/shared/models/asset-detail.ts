/**
 * 资产详情弹层的供数(`GET /api/assets/[id]`)。
 *
 * 只做**增量补齐**:弹层打开与 `‹ ›` 翻页都不等这个端点 —— 先用手上的
 * `AssetLibraryItem` 整屏渲染(媒体区永不出现 spinner),detail 回来后只补
 * REFERENCES。端点仍必须存在:深链/刷新进来时列表项不在手上。
 * 所以这里的 `item` 复用 `getLibraryAsset()` 的同一份投影,不另取一份列。
 *
 * ## 一、REFERENCES 的唯一数据源是 `media_asset_meta.input_refs`
 *
 * 三条禁令(方案 §2.4-4,写在这里因为每一条都有人「顺手」想过):
 *
 * 1. **不许读 `media_asset.lineage`** —— 那是内核侧的「父资产 id」槽位,语义
 *    是产物血缘,不是用户这次挑了哪几张参考图,两者经常不是同一批东西。
 * 2. **不许拿同 `job_id` 的兄弟资产当参考图** —— 那是同一次生成的多张输出
 *    (o0/o1/o2),把它们摆进 REFERENCES 等于告诉用户「你用自己生成的另一张
 *    图当了输入」,而那件事从没发生过。
 * 3. **不许按文件名/时间邻近做模糊匹配** —— 猜对是运气,猜错是凭空捏造一条
 *    创作历史,而用户没有任何办法看出这是猜的。
 *
 * 于是「查不到」的正确结果是 `null`(无从得知)或 `[]`(已知没有),而不是
 * 退而求其次编一个来源。
 *
 * ## 二、三态不许合并成两态
 *
 * `input_refs` 列:`NULL` = 无从得知(老数据 / 解不出 job.input);`'[]'` =
 * 已知这次生成没用参考图;非空数组 = 按序渲染。前两者在 UI 上都是整块隐藏,
 * 但语义不同 —— 一旦在读面上合并,将来想给前者补一句「这条产物早于参考图
 * 留档」就再也分不出来了。本文件的 `null | []` 两条返回路径因此必须都留着。
 *
 * ## 三、URL 分流:只认自家两个域,其余整条丢弃
 *
 * `input_refs` 存的是 `job.input` 里的**绝对 URL**,而 `job.input` 是
 * `z.unknown()`(受理面零校验),里面可能留着任何东西。分流规则:
 *   - 媒体域(`NEXT_PUBLIC_MEDIA_BASE_URL`)前缀 → 剥出 `r2_key` 批量反查,
 *     命中 → `kind:'asset'`(点得开),未命中 → `kind:'upload'`;
 *   - 上传域(`R2_DOMAIN` / `S3_DOMAIN`,用户上传件的公开域)前缀 →
 *     `kind:'upload'`(一次性上传件,从没变成 media_asset 行,点不开);
 *   - **其它任何 host → 整条丢弃**。渲染一个外站 URL 会把查看者的 IP 送给
 *     那个 host,而这段 URL 是用户可控输入。
 *
 * 反查走 `visibleAssetWhere()`(全站唯一可见性判据):看不见的行只能是
 * `upload`,因为 `asset` 这一档的含义正是「点得开」—— 给一个点开就 404 的
 * assetId 只会让用户以为详情坏了。
 */
import { and, eq, inArray } from 'drizzle-orm';

import { db } from '@/core/db';
import { job, mediaAsset, mediaAssetMeta } from '@/config/db/schema';
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import type {
  AssetGenerationInput,
  AssetLibraryItem,
} from '@/shared/contracts/asset-library';
import type {
  AssetDetail,
  AssetReference,
  AssetSettings,
} from '@/shared/contracts/asset-mutations';
import { mediaTransformUrl } from '@/shared/lib/media-transform';
import {
  getLibraryAsset,
  visibleAssetWhere,
} from '@/shared/models/media-asset';

/**
 * 参考图分流用的两类域。显式传参而不是在每个函数里读 env:纯函数才好逐分支
 * 测(`tests/models/asset-detail.test.ts` 的七条),env 只在 DB 那一层读一次。
 */
export interface ReferenceBases {
  /** 库内资产的公开域(= `NEXT_PUBLIC_MEDIA_BASE_URL`)。 */
  media: string;
  /** 用户上传件的公开域,可多条;空数组 = 一条都不认。 */
  uploads: string[];
}

/** 反查命中的库内资产。 */
export interface ReferenceHit {
  assetId: string;
  thumbUrl: string | null;
}

/**
 * 一次详情最多渲染多少条参考图。
 *
 * 写面(`shared/lib/asset-meta.ts` 的 `parseInputRefs`)已经封在 32 条,这里
 * 留一倍余量只为兜住历史/脏数据 —— `input_refs` 是一列 text,理论上能塞进
 * 任意长的数组,而它每一条都要进反查的 IN 列表。
 */
const MAX_REFERENCES = 64;

/**
 * 比例档位 —— 与 `blocks/image-suite/data.ts` 的 `MULTI_VIEW_RATIOS` 同表。
 *
 * 那份是 `'use client'` 侧的工具面配置且没有导出这张表,为一个服务端模块把
 * 整棵工具配置树拉进来不划算,所以这里重抄一份十档。**它是「能显示什么」的
 * 词表,不是「能生成什么」的**:两边真要分叉,分叉的后果只是某个比例显示不
 * 出来(退化成 null),不会撒谎。
 */
const RATIO_STOPS = [
  '21:9',
  '16:9',
  '3:2',
  '4:3',
  '5:4',
  '1:1',
  '4:5',
  '3:4',
  '2:3',
  '9:16',
] as const;

/** 贴合容差。1024×1022 该显示 1:1,而 1024×768(4:3)与 5:4 相差 6.7%,不会串档。 */
const RATIO_TOLERANCE = 0.02;

/**
 * `input_refs` 列 → 三态。
 *
 * 坏 JSON 与非数组都回 `null`(无从得知)而不是 `[]`:这一列只由我们自己写,
 * 出现坏值说明**写面出了问题**,此时「已知这次没用参考图」是一个我们并不
 * 掌握的结论。
 */
function decodeInputRefs(raw: string | null | undefined): string[] | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;

  const kept = parsed
    .filter((item): item is string => typeof item === 'string' && item !== '')
    .slice(0, MAX_REFERENCES);

  /*
   * 原始就是 `[]` ⇒ 写面明确记下了「这次没用参考图」,那是我们掌握的结论,回 `[]`。
   * 原始非空却一条都没留下(`[42, null, {}]`)⇒ 写面写进了我们读不懂的东西,
   * 与坏 JSON 同类 —— 此时「已知没有」同样是我们不掌握的结论,回 `null`。
   *
   * 少了这一句,三态会在「丢条」这条路径上悄悄塌成两态:一个写面 bug 会被
   * 读面翻译成一句肯定的「这次没用参考图」,而这正是上面那段注释要防的事。
   */
  if (parsed.length > 0 && kept.length === 0) return null;
  return kept;
}

/**
 * 前缀匹配并剥出后半段;不匹配回 null。
 *
 * —— 用 URL 解析重写一遍反而会引入两套规范化(端口省略、路径 `..` 折叠…),
 * 而拼的时候压根没做过那些。
 *
 * 比较用小写、切片用原串。**注意这里是整个前缀一起小写比,不只是 host** ——
 * 严格说 RFC 3986 只保证 host 大小写不敏感,路径段是敏感的。现网的
 * `NEXT_PUBLIC_MEDIA_BASE_URL` 是裸域(e.g. `https://media.example.com`),前缀里
 * 没有路径段,两种写法等价;真给基址加上带大小写的路径段时,这里会把
 * `/Gen/` 和 `/gen/` 当成同一个前缀剥掉,得先把比较拆成 host + path 两段。
 * query/hash 一律截掉:`r2_key` 里没有它们,带着查不到行。
 */
function stripBase(url: string, base: string): string | null {
  if (!base) return null;
  const prefix = `${base.replace(/\/+$/, '')}/`;
  if (url.length <= prefix.length) return null;
  if (url.slice(0, prefix.length).toLowerCase() !== prefix.toLowerCase()) {
    return null;
  }

  const rest = url.slice(prefix.length);
  const cut = rest.search(/[?#]/);
  return cut === -1 ? rest : rest.slice(0, cut);
}

type ReferenceOrigin =
  | { kind: 'media'; r2Key: string }
  | { kind: 'upload' }
  | { kind: 'foreign' };

/**
 * 单条 URL 的归属。媒体域优先判 —— 两个域配成同一个的部署下,库里查得到的
 * 那条仍应是 `asset`,查不到的自然落回 `upload`。
 */
function classifyReferenceUrl(
  url: string,
  bases: ReferenceBases
): ReferenceOrigin {
  const r2Key = stripBase(url, bases.media);
  // 空 key(URL 正好就是域名本身)不是资产,是脏数据。
  if (r2Key) return { kind: 'media', r2Key };

  for (const upload of bases.uploads) {
    if (stripBase(url, upload)) return { kind: 'upload' };
  }
  return { kind: 'foreign' };
}

/** 要拿去反查的 `r2_key` 集合(去重,保序无所谓 —— 它只进 IN 列表)。 */
function referenceR2Keys(
  inputRefs: string | null | undefined,
  bases: ReferenceBases
): string[] {
  const urls = decodeInputRefs(inputRefs);
  if (urls === null) return [];

  const keys = new Set<string>();
  for (const url of urls) {
    const origin = classifyReferenceUrl(url, bases);
    if (origin.kind === 'media') keys.add(origin.r2Key);
  }
  return [...keys];
}

/**
 * `input_refs` 列 + 反查结果 → wire 上的参考图数组(零 DB 纯函数)。
 *
 * 顺序 = 数组顺序,不重排、不去重、不加 `primary` 字段:用户当时按什么顺序
 * 挑的,详情里就按什么顺序摆。也**不**因为某条查不到就丢掉它 —— 查不到只
 * 说明它点不开,那张图本身仍然是这次生成真实用过的输入。
 */
export function buildAssetReferences(
  inputRefs: string | null | undefined,
  bases: ReferenceBases,
  hits: ReadonlyMap<string, ReferenceHit>
): AssetReference[] | null {
  const urls = decodeInputRefs(inputRefs);
  if (urls === null) return null;

  const references: AssetReference[] = [];
  for (const url of urls) {
    const origin = classifyReferenceUrl(url, bases);
    if (origin.kind === 'foreign') continue;
    if (origin.kind === 'upload') {
      references.push({ kind: 'upload', url });
      continue;
    }

    const hit = hits.get(origin.r2Key);
    references.push(
      hit
        ? { kind: 'asset', assetId: hit.assetId, url, thumbUrl: hit.thumbUrl }
        : { kind: 'upload', url }
    );
  }

  /*
   * 同 decodeInputRefs 的收口:解出了非空数组、却一条都没能留下(全是外站 URL,
   * 上面第一个分支会 continue 掉)⇒ 我们确实有参考图记录,只是全都渲染不了。
   * 落 `[]` 会被读成「已知这次没用参考图」——那是我们不掌握的结论。
   *
   * 这是本文件里第二个、也是最后一个丢条点。新增任何 continue 之前先回到这里:
   * 三态的边界不在某一处判断里,而在「凡是可能把非空清空的路径都要收口」。
   */
  if (urls.length > 0 && references.length === 0) return null;
  return references;
}

/**
 * 实产宽高 → 十档之一;贴不上任何一档回 null。
 *
 * **绝不用 `job.input.aspectRatio`**:`fal/images.ts:52-62` 的提交体压根不带
 * 它,存下来的是一个从未生效过的用户请求值。
 *
 * 贴不上就回 null 而不是回一个约分结果(`1000:333`):SETTINGS 面板是给用户
 * 复现自己这次生成用的,而工具面只提供这十档 —— 一个复现不出来的怪比例
 * 说不出任何有用的东西,不如不显示。
 */
function aspectRatioOf(
  width: number | null,
  height: number | null
): string | null {
  if (!width || !height || width <= 0 || height <= 0) return null;

  const actual = width / height;
  let best: string | null = null;
  let bestDelta = Number.POSITIVE_INFINITY;

  for (const stop of RATIO_STOPS) {
    const [w, h] = stop.split(':').map(Number);
    const target = w / h;
    const delta = Math.abs(actual - target) / target;
    if (delta <= RATIO_TOLERANCE && delta < bestDelta) {
      best = stop;
      bestDelta = delta;
    }
  }
  return best;
}

/**
 * 列表项 → SETTINGS 区块,**诚实降级**(方案 §2.6)。
 *
 * 三处「宁可不显示」:
 *
 * 1. **视频不出分辨率 chip** —— `ResolutionLabel` 是按长边的图片档位,
 *    640×360 的 360p 视频套进来会被标成 `1K`。
 * 2. **音频既不出分辨率也不出比例** —— 音频行的 width/height 是种子期为了
 *    justified 装箱**合成**出来的(见 contracts/asset-library.ts 的字段注),
 *    拿它算比例等于把一个排版参数说成创作参数。
 * 3. **3d 不出分辨率** —— 那个数是预览图渲染出来的尺寸,不是模型本身的。
 *
 * 本轮同样没有 Audio On 一行:`media_asset` 没有任何音轨信息,凭空造一行
 * 就是撒谎(方案 §2.6 / §7 偏差登记)。
 */
export function assetSettingsOf(item: AssetLibraryItem): AssetSettings {
  return {
    modelSlug: item.modelSlug,
    toolSlug: item.toolSlug,
    aspectRatio:
      item.kind === 'audio' ? null : aspectRatioOf(item.width, item.height),
    resolutionLabel: item.kind === 'image' ? item.resolutionLabel : null,
    durationMs: item.durationMs,
    createdAt: item.createdAt,
  };
}

/**
 * 两个域从 env 读,每次调用现读。
 *
 * `NEXT_PUBLIC_MEDIA_BASE_URL` 必须写成静态成员表达式:它是**构建期内联**的
 * (打包器做的是字面文本替换),写成 `process.env[name]` 会在 Worker 上取到
 * undefined —— 而那一天整块 REFERENCES 会安静地空掉,没有任何报错。
 *
 * `R2_DOMAIN` / `S3_DOMAIN` 是上传件的公开域(`services/storage.ts` 拿同一对
 * 值拼 `getPublicUrl`)。**没配就等于不认上传域**,那些参考图会被当成外站整条
 * 丢弃 —— 与 `.env.example` 里「缺 R2_DOMAIN ⇒ getPublicUrl 退化成签名地址」
 * 是同一个开关的两端,要么都配要么都不配。
 */
function referenceBasesFromEnv(): ReferenceBases {
  const uploads = [process.env.R2_DOMAIN, process.env.S3_DOMAIN].filter(
    (base): base is string => typeof base === 'string' && base.length > 0
  );
  return {
    media: process.env.NEXT_PUBLIC_MEDIA_BASE_URL ?? '',
    uploads,
  };
}

/** 只取 `input_refs` 一列:详情要的其余 meta 字段已在 `item` 里。 */
async function readInputRefs(assetId: string): Promise<string | null> {
  const rows = (await db()
    .select({ inputRefs: mediaAssetMeta.inputRefs })
    .from(mediaAssetMeta)
    .where(eq(mediaAssetMeta.assetId, assetId))
    .limit(1)) as { inputRefs: string | null }[];

  // 没有 meta 行 ⇒ 无从得知,与列里存着 NULL 同一条路径。
  return rows[0]?.inputRefs ?? null;
}

/**
 * `r2_key` → 库内资产,**一次批量**(走 `uq_media_asset_r2_key`)。
 *
 * 逐条查会让一次详情打出 N 个往返;而这批 key 上限 64,一条 IN 就够。
 */
async function lookupByR2Keys(
  userId: string,
  r2Keys: string[],
  ownerId?: string
): Promise<Map<string, ReferenceHit>> {
  const hits = new Map<string, ReferenceHit>();
  if (r2Keys.length === 0) return hits;

  const rows = (await db()
    .select({
      id: mediaAsset.id,
      r2Key: mediaAsset.r2Key,
      thumbR2Key: mediaAssetMeta.thumbR2Key,
    })
    .from(mediaAsset)
    .leftJoin(mediaAssetMeta, eq(mediaAssetMeta.assetId, mediaAsset.id))
    // 可见性判据只有这一个:参考图反查也是一条读面,不许在这里另写一份 WHERE。
    .where(
      and(
        visibleAssetWhere(userId, { ownerId }),
        inArray(mediaAsset.r2Key, r2Keys)
      )
    )) as { id: string; r2Key: string; thumbR2Key: string | null }[];

  for (const row of rows) {
    hits.set(row.r2Key, {
      assetId: row.id,
      thumbUrl: row.thumbR2Key
        ? assetUrl(row.thumbR2Key)
        : mediaTransformUrl(assetUrl(row.r2Key)),
    });
  }
  return hits;
}

/**
 * 详情端点的模型层入口。
 *
 * 找不到 / 不可见一律回 `null`,**两者不可区分** —— 路由对它们回同一个 404,
 * 不泄露「这个 id 存在但不是你的」(`getLibraryAsset()` 的同款契约)。
 */
export async function getAssetDetail(
  userId: string,
  assetId: string,
  /** 当前归属主体(团队工作区第二期):缺省 = userId;工作区时 organization.id。 */
  opts?: { ownerId?: string }
): Promise<AssetDetail | null> {
  const item = await getLibraryAsset(userId, assetId, {
    ownerId: opts?.ownerId,
  });
  if (!item) return null;

  const bases = referenceBasesFromEnv();
  const inputRefs = await readInputRefs(assetId);
  const hits = await lookupByR2Keys(
    userId,
    referenceR2Keys(inputRefs, bases),
    opts?.ownerId
  );

  return {
    item,
    settings: assetSettingsOf(item),
    references: buildAssetReferences(inputRefs, bases, hits),
  };
}

/** job.input 里可回填的字符串字段(白名单;未知字段不出网)。 */
function inputString(
  record: Record<string, unknown>,
  key: string
): string | null {
  const value = record[key];
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/**
 * visualReferences 的两种历史形态归一到 URL 数组:
 * `{url,…}[]`。两种都收,归一失败的元素静默丢弃。
 */
function normalizeRefs(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const urls: string[] = [];
  for (const entry of value) {
    if (typeof entry === 'string' && entry.startsWith('http')) {
      urls.push(entry);
      continue;
    }
    if (typeof entry === 'object' && entry !== null) {
      const url = (entry as { url?: unknown; imageUrl?: unknown }).url;
      const imageUrl = (entry as { imageUrl?: unknown }).imageUrl;
      if (typeof url === 'string' && url.startsWith('http')) urls.push(url);
      else if (typeof imageUrl === 'string' && imageUrl.startsWith('http'))
        urls.push(imageUrl);
    }
  }
  return urls;
}

/**
 * Recreate 回填包(端点 `GET /api/assets/[id]/generation-input`)。
 *
 * 可见性判据与全站相同(`visibleAssetWhere`);越权与不存在同回 null。
 * 数据源两档:`job.input`(完整用户请求,受理时写死、之后零 UPDATE)优先;
 * 能回填多少是多少,一档都没有则回 null(调用方把 Recreate 置灰)。
 */
export async function getAssetGenerationInput(
  userId: string,
  assetId: string,
  /** 当前归属主体(团队工作区第二期):缺省 = userId;工作区时 organization.id。 */
  opts?: { ownerId?: string }
): Promise<AssetGenerationInput | null> {
  const rows = await db()
    .select({
      jobInput: job.input,
      jobModel: job.canonicalModelId,
      metaPrompt: mediaAssetMeta.prompt,
      metaModel: mediaAssetMeta.modelSlug,
      metaRefs: mediaAssetMeta.inputRefs,
    })
    .from(mediaAsset)
    .leftJoin(mediaAssetMeta, eq(mediaAssetMeta.assetId, mediaAsset.id))
    .leftJoin(job, eq(job.id, mediaAsset.jobId))
    .where(
      and(
        visibleAssetWhere(userId, { ownerId: opts?.ownerId }),
        eq(mediaAsset.id, assetId)
      )
    )
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  if (row.jobInput) {
    try {
      const input = JSON.parse(row.jobInput) as Record<string, unknown>;
      const params =
        input.toolParams && typeof input.toolParams === 'object'
          ? (input.toolParams as Record<string, unknown>)
          : {};
      const rawCount = Number(input.imageCount ?? input.image_count ?? input.n);
      const imageCount =
        Number.isFinite(rawCount) && rawCount >= 1
          ? Math.min(Math.trunc(rawCount), 8)
          : null;
      return {
        prompt: inputString(input, 'prompt'),
        canonicalModelId: row.jobModel ?? null,
        aspectRatio: inputString(input, 'aspectRatio'),
        resolutionTier: inputString(input, 'resolutionTier'),
        quality: inputString(input, 'quality'),
        outputFormat: inputString(input, 'outputFormat'),
        imageCount,
        refs:
          normalizeRefs(input.visualReferences) ??
          normalizeRefs(input.imageUrls) ??
          normalizeRefs(params.referenceImageUrls),
      };
    } catch {
      // 坏 JSON:掉到 meta 档。
    }
  }

  if (!row.metaPrompt && !row.metaModel && !row.metaRefs) return null;
  return {
    prompt: row.metaPrompt ?? null,
    canonicalModelId: row.metaModel ?? null,
    aspectRatio: null,
    resolutionTier: null,
    quality: null,
    outputFormat: null,
    imageCount: null,
    refs: decodeInputRefs(row.metaRefs),
  };
}
