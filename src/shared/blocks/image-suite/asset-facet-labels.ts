/**
 * Filters 里 Tool / Model 档位的**显示名**。零 import 纯查表。
 *
 * ## 为什么是「查表 + 查不到原样显示」,而不是一张静态全量下拉(api-B1)
 *
 * 的假档位:库里真实出现的 tool_slug(`text-to-image` / `create-character` /
 * 工具 slug 的交集只有 `edit-image` 一个;model 侧库里只有 `nano-banana` 与
 * `lyria-3-clip-preview`。所以档位集合必须由 `GET /api/assets/facets` 取真实
 * DISTINCT 现算,本文件只负责把 slug 翻成人话。
 *
 * 由此推出这里的**唯一硬规则**:`assetFacetLabel()` 永远返回一个非空字符串,
 * 查不到就原样返回 slug —— 绝不返回 null、更不许调用方据此把档位过滤掉。
 * 一个真实存在于库里的档位被下拉藏起来,用户就再也筛不到那批资产了;而显示
 * 一个原始 slug 只是不好看。两种代价不在一个量级。
 *
 * 零 import(连 type import 也没有)是刻意的:它同时被 route(服务端)与
 * Filters 面板(客户端)吃,不引任何依赖就不会有人不小心把 drizzle 表对象或
 * `data.ts` 的整张工具表拽进客户端包。
 */

/**
 * slug → 显示名。三个命名空间**混在同一张表里**,因为读面拿到的就是混的:
 * `job.input.tool` 取,即 `data.ts` 那套 slug)。分成两张表只会让调用方
 * 多一次「该查哪张」的判断,而查错的后果是静默显示原始 slug。
 *
 * 与 `data.ts` 的漂移由 tests/bff/assets-route.test.ts 的一条断言兜底
 * (工具那半边;model 那半边不能兜——见文件末尾注释)。
 */
const FACET_LABELS: Record<string, string> = {
  'create-character': 'Create Character',
  'create-music': 'Create Music',
  'create-pano': 'Create Pano',
  'create-sound-effect': 'Create Sound Effect',
  'create-voice-over': 'Create Voice Over',
  /*
   * 与 data.ts 的 `image-variations` **一字之差**,是两套命名空间下的同一个
   * 故意各留各的、都登记进来,不做归一:归一意味着要么改历史数据,要么在
   * 对不上(用户选 image-variations,谓词却要去匹配 image-variants)。
   * 下拉里同时出现两条只在库里都真实存在时才会发生,那时它们本来就是两批。
   */
  'image-variants': 'Image Variants',
  'take-photo': 'Take Photo',
  'text-to-image': 'Text to Image',
  'text-to-video': 'Text to Video',

  // —— data.ts 的工具 slug(本站产物由 job.input.tool 落库) ——
  'camera-angle-control': 'Camera Angle Control',
  'change-image-background': 'Change Background',
  'create-image': 'Create Image',
  'edit-image': 'Edit Image',
  'expand-image': 'Expand Image',
  'face-swap': 'Face Swap',
  'image-upscale': 'Image Upscale',
  'image-variations': 'Image Variations',
  'multi-view': 'Multi View',

  'nano-banana': 'Nano Banana',
  'lyria-3-clip-preview': 'Lyria 3 Clip Preview',
  'gpt-image-2': 'GPT Image 2',
  'gemini-3.1-flash-lite-image': 'Nano Banana 2 Lite',
  'gemini-3.1-flash-image': 'Nano Banana 2',
  'gemini-3-pro-image': 'Nano Banana Pro',
  'seedream-4.5': 'Seedream 4.5',
  /*
   * `qwen-image-edit-2511` 在 data.ts 里带**两个**显示名(IMAGE_MODELS 叫
   * 'Qwen Image Edit 2511',EDIT_IMAGE_MODELS 叫 'Qwen Image Edit'),而
   * media_asset_meta.model_slug 只存一个 canonicalModelId。取信息更全的那个。
   * 这也是 model 半边没法写 data.ts 漂移断言的原因。
   */
  'qwen-image-edit-2511': 'Qwen Image Edit 2511',
  'nano-banana-pro-edit': 'Nano Banana Pro',
  'nano-banana-2-edit': 'Nano Banana 2',
  'nano-banana-edit': 'Nano Banana',
  'wan-2.7-image-pro-edit': 'Wan 2.7 Image Pro',
};

/** 一个可选档位的 wire 形态。`label` 恒非空,前端直接渲染,不再兜底。 */
export interface AssetFacetOption {
  value: string;
  label: string;
  count: number;
}

/** slug → 显示名;未登记时**原样返回 slug**(理由见文件头注)。 */
export function assetFacetLabel(slug: string): string {
  return FACET_LABELS[slug] ?? slug;
}

/**
 * DISTINCT 结果 → 带显示名的档位表。**保序、等长**。
 *
 * 入参写成结构类型而不是 import 模型层的 `AssetFacet`:这个文件要能被客户端
 * 组件直接吃,而模型层那头挂着 drizzle 与 `@/core/db`。
 * 等长是硬要求 —— 任何形式的「查不到就跳过」都会把真实档位从下拉里抹掉。
 */
export function toFacetOptions(
  rows: readonly { value: string; count: number }[]
): AssetFacetOption[] {
  return rows.map((row) => ({
    value: row.value,
    label: assetFacetLabel(row.value),
    count: row.count,
  }));
}
