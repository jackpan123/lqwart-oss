/**
 * 「对某张资产的处置」三件套的 wire 契约:分享 / IP 安全扫描 / 存进品牌库。
 *
 * 与 `asset-mutations.ts`(收藏/打标/归档/隐藏)分文件而不是并进去:那份
 * 契约的形状是**批量 id × 一个动作 → applied/skipped**,三件套里只有 IP 扫描
 * 勉强同形,分享与品牌库各有各的载荷。硬塞进去会把那个已经冻结的批量形状
 * 撑成一个带七个可选字段的联合。
 */
import { z } from 'zod';

// ---------------------------------------------------------------------------
// 分享
// ---------------------------------------------------------------------------

/**
 * - `details`    公开,连生成参数(模型/比例/分辨率)一起给
 * - `generation` 公开,只给图与 prompt
 * - `off`        私有(默认)
 **/
export const ShareVisibility = z.enum(['details', 'generation', 'off']);
export type ShareVisibility = z.infer<typeof ShareVisibility>;

export const AssetShareState = z.object({
  visibility: ShareVisibility,
  /**
   * 公开链接。`off` 时为 `null` —— 关掉分享还把链接摆在面板上,用户会以为
   * 它还能打开。链接本身在库里是留着的(再打开还是同一个),但**不呈现**。
   */
  url: z.string().nullable(),
});
export type AssetShareState = z.infer<typeof AssetShareState>;

export const AssetShareInput = z.object({
  visibility: ShareVisibility,
});

// ---------------------------------------------------------------------------
// IP 安全扫描
// ---------------------------------------------------------------------------

/** 命中项的类别。视觉模型只在这四类里作答,自由文本不进这个字段。 */
export const IpFindingKind = z.enum([
  'character',
  'brand',
  'artwork',
  'person',
]);

export const IpFinding = z.object({
  /** 命中的对象,如 `Mickey Mouse` / `Nike swoosh`。 */
  title: z.string(),
  kind: IpFindingKind,
  /** 模型自评的把握。低把握项照样呈现 —— 判断权在用户手上。 */
  confidence: z.enum(['low', 'medium', 'high']),
  note: z.string().optional(),
});
export type IpFinding = z.infer<typeof IpFinding>;

/**
 * 扫描结论。
 *
 * `clear` 与 `findings: []` 是同一件事的两半(状态 + 明细),而 `pending`/
 * `failed` 时 `findings` 是 `null` —— 「没查出问题」与「没查成」在读面上
 * 必须分得开(同 media_asset_meta.input_refs 的三态纪律)。
 */
export const IpScanStatus = z.enum(['pending', 'clear', 'flagged', 'failed']);

export const AssetIpScan = z.object({
  assetId: z.string(),
  status: IpScanStatus,
  findings: z.array(IpFinding).nullable(),
  creditsCharged: z.number().int().min(0),
  error: z.string().nullable(),
  /** epoch ms;UI 拿它显示「上次扫描于」。 */
  scannedAt: z.number().int().nullable(),
});
export type AssetIpScan = z.infer<typeof AssetIpScan>;

/** 批量扫描的结果集(批量条一次可选很多张)。 */
export const AssetIpScanBatch = z.object({
  scans: z.array(AssetIpScan),
  creditsCharged: z.number().int().min(0),
  /** 已有结论、本次直接复用未重复收费的张数。 */
  reused: z.number().int().min(0),
});
export type AssetIpScanBatch = z.infer<typeof AssetIpScanBatch>;

export const AssetIpScanInput = z.object({
  assetIds: z.array(z.string().min(1)).min(1).max(50),
  /** 已有结论时是否强制重扫(默认复用,不重复收费)。 */
  force: z.boolean().optional(),
});

// ---------------------------------------------------------------------------
// 品牌库
// ---------------------------------------------------------------------------

/**
 * logo / color(palette) / font(typography) / image(brand assets) /
 * style(style references) / rule(brand rules)。
 */
export const BrandKitSlot = z.enum([
  'logo',
  'color',
  'font',
  'image',
  'style',
  'rule',
]);
export type BrandKitSlot = z.infer<typeof BrandKitSlot>;

/**
 * 存在 `brand_kit_item.label` 里而不是再开一列:规则条目只有「哪一类 +
 * 一句话」两个字段,label 本来就是给条目起名用的,正好装下分类。
 */
export const BrandRuleKind = z.enum([
  'custom',
  'tone',
  'style_prompt',
  'must_follow',
  'must_avoid',
]);
export type BrandRuleKind = z.infer<typeof BrandRuleKind>;

export const BrandKitItem = z.object({
  id: z.string(),
  slot: BrandKitSlot,
  /** 图片类条目的展示 URL;颜色/字体为 null。 */
  url: z.string().nullable(),
  /** 颜色 hex / 字体名;图片类为 null。 */
  value: z.string().nullable(),
  label: z.string().nullable(),
  assetId: z.string().nullable(),
});
export type BrandKitItem = z.infer<typeof BrandKitItem>;

export const BrandKitView = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  coverUrl: z.string().nullable(),
  items: z.array(BrandKitItem),
});
export type BrandKitView = z.infer<typeof BrandKitView>;

/** kit 名长度与库上 `ck_brand_kit_name` 同界(1..100),别让 DB 去挡表单。 */
const KitName = z.string().trim().min(1).max(100);
const KitDescription = z.string().trim().max(1000);

export const BrandKitCreateInput = z.object({
  name: KitName,
  description: KitDescription.optional(),
  coverUrl: z.string().url().optional(),
});
export type BrandKitCreateInput = z.infer<typeof BrandKitCreateInput>;

/** 改名 / 改描述 / 换封面,三者都可单独给(全不给 = 无操作,不是错)。 */
export const BrandKitUpdateInput = z.object({
  name: KitName.optional(),
  description: KitDescription.nullable().optional(),
  coverUrl: z.string().url().nullable().optional(),
});
export type BrandKitUpdateInput = z.infer<typeof BrandKitUpdateInput>;

/**
 * 往 kit 里加一批条目。
 *
 * 两种来源二选一:`assetId` 指向自己的资产(图片类,服务端解析 URL),
 * 或 `value` 直接给值(颜色 hex / 字体名 / 规则正文)。**不收 url** ——
 * 与 BrandKitSaveInput 同一条纪律:收 URL 等于让客户端指定服务端存什么。
 */
export const BrandKitItemInput = z
  .object({
    slot: BrandKitSlot,
    assetId: z.string().min(1).optional(),
    value: z.string().trim().min(1).max(2000).optional(),
    label: z.string().trim().max(120).optional(),
  })
  .refine((item) => Boolean(item.assetId) !== Boolean(item.value), {
    message: 'give exactly one of assetId / value',
  });
export type BrandKitItemInput = z.infer<typeof BrandKitItemInput>;

export const BrandKitItemsCreateInput = z.object({
  kitId: z.string().optional(),
  items: z.array(BrandKitItemInput).min(1).max(50),
});
export type BrandKitItemsCreateInput = z.infer<typeof BrandKitItemsCreateInput>;

export const BrandKitSaveInput = z.object({
  /** 从资产库存进来:给 assetId,服务端自己解析 URL(不收客户端 URL)。 */
  assetId: z.string().min(1),
  /** 落进哪个槽位。缺省 `image`。 */
  slot: BrandKitSlot.optional(),
  /** 目标 kit。缺省落用户的第一个 kit(没有就建一个 `Brand kit 1`)。 */
  kitId: z.string().optional(),
});
