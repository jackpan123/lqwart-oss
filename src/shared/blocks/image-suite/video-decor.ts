/**
 * 视频模型的 UI 装饰表(`animate-video` / `create-video` 面用)。
 *
 * 与 `model-decor.ts` 同一职责分工:运行时真相(清单/价格/能力)来自 registry
 * 投影,这里只放**用户看得见的那部分**——名字、一句话、档位,以及 2026-08-31
 * 参考图区 / 张数器 / Multi-shot)。那批位由 video-suite/model-fields.ts 变形
 * 成字段表 —— 新增一条模型是加一行数据,不是再抄一份 fieldsByModel。
 *
 * Gemini Omni 1.1 Flash、LTX 2.3 换代成 2.5、退市 Veo 3。2026-09-24
 * vidu-q3),我们 i2v 池 31 款同序,缺 HappyHorse(1.0)与 Veo 3.1(要改价 /
 * 迁移,LQW-133 / LQW-74)。t2v 池仍按 09-08 口径挡着(LQW-78 / LQW-74)。
 *
 * durations / resolutions / t2vAspectRatios 逐端点拉 fal OpenAPI 实证
 * (2026-08-19,迁移 0046 头注同一批):
 *   - durations 首项即默认;连续值域全量列出(滑杆白名单纪律,2026-08-18)。
 *   - resolutions 首项 = 端点 schema 默认值;**空数组 = 端点没有 resolution
 *     字段**(kling 全系 / hailuo-2.3 / gemini),UI 不摆分辨率位、提交不发键。
 *   - duration 的类型方言(整数 vs "5" vs "8s" vs num_frames)在适配器侧翻译
 *     (fal/videos.ts durationFor),UI 一律用秒。
 */

import type { VideoReferenceSupport } from '@/config/tools/video-references';

import type { ModelFlag, ModelPanelIcon } from './model-selector-entries';

export type VideoResolution =
  | '360p'
  | '480p'
  // MiniMax H3 家族的枚举是大写 P(0083 的 h3-max / turbo 露 480P / 768P)。
  | '480P'
  | '512P'
  | '540p'
  | '580p'
  | '720p'
  | '768P'
  | '1080p'
  // 1440p/2160p 是 LTX 2.5 端点的枚举字面值(0069 批;UI 上 2160p 显示为
  | '1440p'
  | '2K'
  | '2160p'
  | '4k'
  | '4K';

export interface VideoModelDecor {
  routeSlug: string;
  tagline: string;
  /** 可选时长(秒)。首项即默认。 */
  durations: number[];
  /** 空数组 = 端点没有 resolution 字段(UI 不摆、提交不发)。 */
  resolutions: VideoResolution[];
  /**
   * t2v 端点的 `aspect_ratio` 枚举(逐端点拉 OpenAPI 实证)。首项即默认;
   * 空数组 = 无 t2v 或端点无该字段。i2v 侧的同名位见 `i2vAspectRatios`。
   */
  t2vAspectRatios: string[];
  /**
   * i2v 端点的 `aspect_ratio` 枚举。首项即默认;缺省/空 = 这一面不摆画幅节。
   *
   * 2026-08-31 复量推翻了「i2v 一律不摆画幅、由起始帧决定」那条旧结论:
   * Gemini Omni Flash、Seedance 1.5 Pro、Veo 3.1(`16:9 | …`)六条 i2v 面
   * 都有这一节,四条端点的 OpenAPI 也确实收 aspect_ratio。**没有**这一节的
   * (seedance-2.5 / kling 全系 / wan / 米哈游那批)才是多数派,所以这一位
   */
  i2vAspectRatios?: string[];
  /** 端点有没有音轨开关字段(键名方言 generate_audio / audio /
   *  generate_audio_switch 在适配器翻译)—— 没有的模型不摆这个开关。 */
  audio: boolean;
  /**
   * 只在 `audio: true` 时有意义。
   */
  audioDefault?: boolean;
  /**
   * 摆 `Prompt expansion` 开关行(替掉 Audio 那一格,Sparkle 图标、默认 On)。
   * 端点侧真有这个字段:`enable_prompt_expansion`,三条 wan 端点 OpenAPI 实证
   * 默认 true —— 关掉时才下发 false(见 fal/videos.ts 的通用分支)。
   */
  promptExpansion?: boolean;
  /**
   * 起止帧双格里的**结束帧**。`false` = 这一面只收起始帧(标题也跟着变成
   * `title = enableEndFrame ? "Set start & end frame" : "Set start frame"`。
   */
  endFrame?: boolean;
  /**
   * Output 浮层里三节的顺序(卡面摘要就是按节顺序拼的),**两面通用**。
   * 缺省 `['aspect','resolution','duration']`;kling 全系是时长在前
   */
  outputOrder?: ('aspect' | 'resolution' | 'duration')[];
  /**
   * 只覆盖 t2v 面的节序。HappyHorse 两代是唯一**两面不同**的:t2v 是
   * `16:9 | 5s | 720p`(时长在前)、i2v 是 `720p | 5s`(分辨率在前)。
   * 优先级:t2v 面 `t2vOutputOrder ?? outputOrder ?? 缺省`;i2v 面不看这一位。
   */
  t2vOutputOrder?: ('aspect' | 'resolution' | 'duration')[];
  /**
   * FLUX 3 Video:一次只出一条);缺省 = 用工具面的 `count` 上限(8)。
   */
  videoCountMax?: number | null;
  promptOptional?: boolean;
  /**
   * Generate 仍是灰的,Seedance 2.0 则放了图就能点;端点侧 o3 也写着
   * "Either prompt or multi_prompt must be provided" —— 空提示词送过去是 422,
   * 钱已扣再退)。工具面级的 promptRequired 之外的逐模型加严。
   */
  promptRequired?: boolean;
  /**
   * 字段表那句 seedance 家族文案)。带「Use @ to insert …」的那句(HappyHorse
   * 家族)**不登记**:我们的 prompt 框还没有 @ 插入参考图这条交互,占位句
   * 教用户一个按了没反应的手势就是说假话 —— @ 接上那天再补。
   */
  promptPlaceholder?: string;
  /**
   * `false` = t2v 面的 prompt 卡不摆 Camera 钮、也不摆 Auto Polish 行。
   * **有** Camera,所以这一位只作用于 t2v。缺省 = 都摆。
   */
  t2vCameraPolish?: boolean;
  /**
   * prompt 卡标题行右侧的 `Multi-shot` 开关。端点侧真有这一位:
   * kling o3/v3 的 `shot_type`(customize|intelligent),开 = intelligent。
   */
  multiShot?: boolean;
  /**
   * 2.5 / 2.6、Wan 2.2/2.5/2.6、Vidu Q3、Hailuo 两代、Seedance 1/1.5、
   * PixVerse 5、Grok Imagine、LTX)。缺省 true。
   */
  supportsReferences?: boolean;
  /**
   * HappyHorse 是 `…10 MB max, short side ≥ 400 px`、1.1 是 `…20 MB max…`)。
   * 缺省 = 字段表里的那句。
   */
  refHint?: string;
  /**
   * `Upload Media`,只收图的叫 `Images`;第二颗按能不能选世界分
   * `Characters` / `Characters & Worlds`。缺省 = Upload Media / Characters。
   */
  refSourceLabels?: { media: string; entity: string };
  /**
   * 参考图区(Text with Reference)给 `From Creations` + `From Brand Kit`
   * 里明写「Brand Kit is only available with Seedance 2.0」;其余模型是
   * `Upload Media` / `Characters`。图片面的同名位见 CreateModelDecor。
   */
  brandKit?: boolean;
  /**
   * 参考图张数上限,逐模型(实测:2.0 是 15、2.5 是 50)。缺省 = 用工具面
   * 字段里的静态上限。
   */
  refImagesMax?: number;
  /**
   * 不进 i2v / t2v 池 —— 选择器不摆、`[model]` 路由段 404、表单注册表也不再
   * 造它的 formId。路由 / 价表 / 装饰行原样留着:历史单的 price_version 与直打
   * /rpc 的老单子还能解析,要上架只要删这一位(或改成只挡另一条车道)。
   *
   * 2026-09-08 按「两面 Model 弹框各 13 款」下架的读数作废:弹框是虚拟列表,
   * 数少了(docs/engineering-notes/reference-site-model-list-virtualized.md)。
   * 的只有 veo3 / sora2 / vidu-q2 / vidu-q3。2026-09-25 t2v 面同法重核
   * 仍只挡 t2v 的 wan-2.6 / kling-o1-flf / kling-2.1 是库里只有 i2v 能力、
   * 待迁移决策(各条旁有注);veo-3.1 于 2026-09-29 回到 t2v 池(LQW-74,Mode 三档)。
   *
   * `true` = 两面都不摆;数组 = 只在列出的车道不摆。缺省 = 上架。
   */
  retired?: true | readonly ('i2v' | 't2v')[];
  order: number;
  /**
   * Text to Video 面(t2v 池:create-video / smart-shot)的排序覆盖。
   * 之后(i2v 面在 Grok Imagine 之后)、grok-imagine-1.5 在 t2v 面掉到
   * Seedance 1.5 Pro 之后(i2v 面在 Kling 3.0 Omni 之后),其余条目两面
   * 相对顺序一致。缺省 = 与 order 同位。消费在 video-catalog 投影的排序。
   */
  t2vOrder?: number;
  /**
   * `recommended` = 顶部三张推荐卡。分辨率/时长芯片不在这里 —— 按上面
   * durations / resolutions 真档位生成(video-suite/model-selector-data.ts)。
   * 小池面(Motion Sync / Lip-Sync)不摆芯片与厂商筛选,这几位可缺省。
   */
  provider?: VideoProvider;
  flags?: ModelFlag[];
  features?: VideoFeatureTag[];
  recommended?: boolean;
  /**
   * Mode 卡高档位的 canonicalModelId(主池今天只有 wan-3.0 的 Prime,0054;
   * 小池先例 = motion-sync/lip-sync 的 Video Mode/Quality Pro,0047/0048)。
   * fal 侧两档是**两个端点两个价**,内核一模型一价,所以高档是一条影子模型:
   * 选择器不列它(本表没有它的条目),Mode 卡切的是提交打哪条 canonical。
   * 没有该键的模型不摆 Mode 卡。
   */
  proSlug?: string;
  /**
   * 第二档影子条的 resolution 值域,**只在与主档不同时给**。
   * seedance-2.0 的 fast 端点只吃 480p|720p(0064 实证;主档端点还收 1080p|4k,
   * 但 4k 是负毛利已从主档摘掉 —— 见 'seedance-2.0' 那条的注释);
   * wan-3.0 的 Prime 与主档同形,就不给这一位。
   */
  proResolutions?: VideoResolution[];
  /**
   * 第二档影子条的 duration 值域,同样**只在与主档不同时给**。LTX 2.5 的
   * pro 端点只吃 6|8|10(fast 端点 6..20 偶数全档,0069 批 OpenAPI 实证)——
   * 不收窄的话切到 Pro 还能拖到 20s,提交到 fal 是 422。
   */
  proDurations?: number[];
  /**
   * 三档及以上的 Mode 卡(LQW-74:Veo 3.1 `Lite | Fast | Quality`)。与上面的
   * `proSlug`(两档卡)互不相干 —— 那套一行不改;这里是加法式的推广。
   *
   * 每档 `value` = Mode 卡段钮的值(data.ts 里该卡 `param: videoMode` 的 options 同一
   * 词表,也是 toolParams.videoMode 的落值);`slug` = 该档的影子条 canonicalModelId
   * (缺省 = 主条自身)。fal 侧各档是不同端点不同价,内核一模型一价,所以影子条与
   * proSlug 同构:不进本表、只经这里被 Mode 卡选中(目录投影按同一套四道闸解析,
   * 闸不过的档整档不摆)。`resolutions` / `durations` 只在与主条不同时给
   * (Veo Lite 端点没有 4K)。默认档归 data.ts 那张卡的 defaultValue。
   */
  modeTiers?: VideoModeTier[];
  /**
   * `from`(没有参考图通道的档)且放进了参考图 → 切到 `to` 并记住;参考图清空时
   * 若仍停在被自动切过去的 `to` 档,回到 `from`。用户手动选过的档不回退。
   */
  referenceModeSwitch?: { from: string; to: string };
  /**
   * 键 = resolution 枚举字面值(小写);面板 Duration 节与服务端 cappedParams 同读。
   */
  durationsByResolution?: Partial<Record<string, number[]>>;
  /**
   * 4K)而默认落 720p—— 顺序归 `resolutions`
   * 的数组序,默认归这一位;消费方一律走 shared/models/video-resolution 的 defaultResolutionOf(客户端可用)。
   */
  resolutionDefault?: VideoResolution;
  /**
   * t2v 画幅默认档(缺省首项)。seedance 家族的 t2v 面:`Auto` 排第一、默认
   */
  t2vAspectDefault?: string;
  /**
   * 音频输入形(LTX 2.5 Audio-to-Video,0085):主输入是一段音频,秒数 = 音频
   * 时长(端点没有 duration / resolution 字段)。目录投影在 t2v 池按
   * `video.a2v` 过闸、i2v 池不收;表单走 createVideoA2vForm;fal 方言收
   */
  audioInput?: boolean;
  /**
   * 音频时长区间(秒),只对 audioInput 模型有意义。`proMax` = Pro 影子条的
   * 上限(fal:pro 端点最长 10 秒,fast 20 秒)。
   */
  audioSeconds?: { min: number; max: number; proMax?: number };
  /**
   * prompt 与起始帧**二选一**(fal a2v:image_url 缺省时 prompt 必填,给了
   * 首帧 prompt 可空)。工具面级 promptRequired 之外的逐模型放宽。
   */
  promptOrStartFrame?: boolean;
  /**
   * 模型选择器芯片的额外文案(在 features 之后、按真档位生成的分辨率/时长
   * `2-20s`(输出规格与音频时长区间)—— 登记成字面量而不是造假档位。
   */
  extraChips?: string[];
  /**
   * 分辨率芯片的字面写法。只在「我们真实档位
   * 覆盖按档位生成的区间标签;缺省 = 按 resolutions 生成。
   */
  resolutionChipLabel?: string;
  /**
   * 而是功能图标(lip-sync 的 Omni Human 1.5 行是 `Cube`,与设置卡同一颗)。只
   * 作用于模型面板那一行 —— 资产库徽章、模型卡仍按 slug 解品牌(provider-icons
   * 的 resolveBrand 不动)。缺省 = 厂商标。
   */
  panelIcon?: ModelPanelIcon;
}

/** 多档 Mode 卡的一档声明(见 VideoModelDecor.modeTiers)。 */
export interface VideoModeTier {
  /** Mode 卡段钮值 = toolParams.videoMode。 */
  value: string;
  /** 影子条 canonicalModelId;缺省 = 主条自身。 */
  slug?: string;
  /** 与主条不同时才给。 */
  resolutions?: VideoResolution[];
  /** 与主条不同时才给。 */
  durations?: number[];
}

/**
 * 目录投影过闸后的一档影子条(video-catalog 的 VideoModel.tiers;面板与表单共用)。
 * 只列有 `slug` 且四道闸都过了的档 —— 主条那一档不在这里(用主条自己的价与档位)。
 */
export interface VideoModeTierModel {
  value: string;
  slug: string;
  credits: number;
  unit: string;
  creditsByVariant?: Record<string, number>;
  resolutions?: VideoResolution[];
  durations?: number[];
  /** 该档影子条有在线参考图通道时才有(0103:Fast 有、Lite 没有)。 */
  referenceVideo?: VideoReferenceSupport;
}

/** 页面 RSC 注入的模型池(registry 投影,见 models/video-catalog.ts)。 */
export interface AnimateVideoModel extends VideoModelDecor {
  slug: string;
  name: string;
  /** unit='second' 时为每秒积分(迁移 0049),价签 × 所选时长。 */
  credits: number;
  unit: string;
}

export type VideoProvider =
  | 'Kling'
  | 'Google'
  | 'Flux'
  | 'Seedance'
  | 'Wan'
  | 'Sora'
  | 'Minimax'
  | 'Vidu'
  | 'PixVerse'
  | 'xAI'
  | 'HappyHorse'
  | 'LTX';

export type VideoFeatureTag =
  | 'Reference'
  | 'Start/End'
  | 'Start Frame'
  | 'Multi-shots'
  | 'Audio'
  | '4K';

/**
 * MiniMax H3 家族与 seedance 1.x 的 t2v 画幅(端点无 auto;顺序沿用首采)。
 */
const H3_T2V_ASPECTS = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'];
/**
 * t2vAspectDefault)、i2v 面默认 Auto。三条 t2v / ref2v 端点的枚举都收 auto
 * (2.0 / 2.0 mini / 2.5 queue OpenAPI 实证)。
 */
const SEEDANCE_ASPECTS = ['auto', '9:16', '3:4', '1:1', '4:3', '16:9', '21:9'];
const SEEDANCE_T2V_ASPECTS = SEEDANCE_ASPECTS;
const SEEDANCE_I2V_ASPECTS = SEEDANCE_ASPECTS;

const REF_SOURCES_MEDIA = { media: 'Upload Media', entity: 'Characters' };
const REF_SOURCES_IMAGES = {
  media: 'Images',
  entity: 'Characters & Worlds',
};

/**
 * `16:9 | 5s | 720p`)。
 */
const DURATION_FIRST_OUTPUT: ('aspect' | 'resolution' | 'duration')[] = [
  'aspect',
  'duration',
  'resolution',
];

/** canonicalModelId → 装饰。缺条的模型不上架(与 create 面同款纪律)。 */
export const VIDEO_MODEL_DECOR: Record<string, VideoModelDecor> = {
  'seedance-2.5': {
    routeSlug: 'byte-plus-seedance-2-5',
    tagline: 'Seedance video model · 4–30s, up to 720p, reference, start/end, audio',
    durations: [
      5, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
      24, 25, 26, 27, 28, 29, 30,
    ],
    resolutions: ['480p', '720p'],
    t2vAspectRatios: SEEDANCE_T2V_ASPECTS,
    t2vAspectDefault: '16:9',
    audio: true,
    refSourceLabels: REF_SOURCES_MEDIA,
    order: 0,
    provider: 'Seedance',
    flags: ['New'],
    features: ['Reference', 'Start/End', 'Audio'],
    recommended: true,
  },
  /*
   * `480p | 5s`(t2v `16:9 | 480p | 5s`),Resolution 480p / 768p(fal 还有 1080P,
   */
  'minimax-h3-max': {
    routeSlug: 'fal-h3-max',
    tagline: 'Minimax video model · 5–15s, up to 768P, reference, start/end, audio',
    durations: [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    resolutions: ['480P', '768P'],
    t2vAspectRatios: H3_T2V_ASPECTS,
    audio: false,
    refHint: 'JPEG/PNG/WEBP/HEIC/HEIF, 30 MB max, 256–5760 px per side',
    refImagesMax: 12,
    refSourceLabels: REF_SOURCES_MEDIA,
    order: 2.1,
    provider: 'Minimax',
    flags: ['New'],
    features: ['Reference', 'Start/End', 'Audio'],
    resolutionChipLabel: '480p-768p',
    recommended: true,
  },
  'minimax-h3-max-turbo': {
    routeSlug: 'fal-h3-max-turbo',
    tagline: 'Minimax video model · 5–15s, up to 768P, start/end',
    durations: [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    resolutions: ['480P', '768P'],
    t2vAspectRatios: H3_T2V_ASPECTS,
    audio: false,
    /*
     * minimax/h3-max-turbo/reference-to-video(queue OpenAPI 404)。
     */
    supportsReferences: false,
    order: 2.2,
    provider: 'Minimax',
    flags: ['New'],
    features: ['Start/End'],
  },
  'minimax-h3': {
    routeSlug: 'minimax-h3',
    tagline: 'Minimax video model · 4–15s, up to 2K, start/end, audio',
    // 官方 H3 是整数 4–15s(2026-10-21 OpenAPI);H3-Max 才是 5–15s。
    durations: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    // 官方只有 768P / 2K。首项改为 768P:这是本地产品选择的 native768 默认,
    // 不再让端点默认的 2K 在缺省时静默漂移(0083 的 H3-Max 仍保持自己的档位)。
    resolutions: ['768P', '2K'],
    resolutionDefault: '768P',
    t2vAspectRatios: H3_T2V_ASPECTS,
    // 音轨天生带(native audio),端点没有开关字段。
    audio: false,
    // Native H3 R2V is provider-validated but intentionally blocked from the
    // product surface until trusted media metadata and input-cost accounting
    // are complete. Start/End (first/last frame I2V) remains available.
    supportsReferences: false,
    refImagesMax: 0,
    // 之后),Recommended 第三卡也换成了 Wan 3.0 —— 两处一起跟。
    order: 2.7,
    provider: 'Minimax',
    flags: ['New'],
    features: ['Start/End', 'Audio'],
    resolutionChipLabel: '768p-2k',
  },
  'seedance-2.0': {
    /*
     * Mode = Fast | Normal 两档 = fal 两组端点两价(0064;0054 wan-3.0
     * Standard|Prime 同构)。默认档是 **Normal**,也就是主条本身 —— 与 wan
     * 那张卡反着来:那边第二档更贵(Prime),这边更便宜(Fast $0.2419/s vs
     * $0.3034/s)。`proSlug` 这个名字只是「第二档影子条」的位置,不含贵贱。
     *
     * 无描述句,卡面默认写 `Normal`。
     */
    routeSlug: 'byte-plus-seedance-2',
    proSlug: 'seedance-2.0-fast',
    // fast 端点只有这两档(0064 头注);主档见下面的 resolutions。
    proResolutions: ['480p', '720p'],
    tagline: 'Seedance video model · 4–15s, up to 4k, reference, start/end, audio',
    durations: [5, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    /*
     * **4k 已下架(2026-09-04)—— 那一档是负毛利,不是「贵一点」。**
     *
     * 端点收的档是 `['480p','720p','1080p','4k']`(queue OpenAPI 实证),
     * fal 按 token 计价:tokens = (高 × 宽 × 时长 × 24) / 1024,
     * 480p/720p/1080p 是 $0.014/1000 tokens、**4k 是 $0.008/1000**。
     * 4K(3840×2160)每秒 194,400 tokens → **$1.5552/秒**;
     * 而我们按 460 分/秒 × $0.0028286 收 = **$1.3012/秒** —— 每秒净亏 $0.25,
     * 一条 10 秒 4K 片亏约 $2.5。`model_price` 没有分辨率维度,单价是照 720p
     * ($0.3034/秒,毛利 76.7%)标的,所以高档全靠这张表挡着。
     *
     * 1080p($0.682/秒,毛利 47.6%)**暂时留着**:它是正毛利,只是低于 0049 头注
     * 那条「全目录 ≥75%」的地板 27 个点 —— 收不收是定价策略,等 owner 拍板;
     * 4k 是真亏,不需要等。要恢复 4k,先给价表长出分辨率维度(与 seedance-2.5
     * 的 1080p 同一件事)。
     */
    // 4K 于 2026-09-04 因毛利 −19.5% 摘掉,0084 分档价落地后放回(2299 分·秒,毛利 76%);
    resolutions: ['480p', '720p', '1080p', '4k'],
    resolutionDefault: '720p',
    t2vAspectRatios: SEEDANCE_T2V_ASPECTS,
    t2vAspectDefault: '16:9',
    i2vAspectRatios: SEEDANCE_I2V_ASPECTS,
    audio: true,
    brandKit: true,
    refImagesMax: 15,
    order: 2,
    provider: 'Seedance',
    features: ['Reference', 'Start/End', 'Audio'],
    resolutionChipLabel: '480-4k',
    recommended: true,
  },
  'gemini-omni-flash-1.1': {
    /*
     * `name:"Gemini Omni 1.1 Flash",description:"Up to 4K with first/last
     *
     * 端点 google/gemini-omni-flash/v1.1/{text,image}-to-video(OpenAPI
     * 2026-09-01 实证):duration integer 默认 8、aspect_ratio 16:9|9:16、
     * resolution 360p|720p|1080p|4k 默认 720p、i2v 收 image_url +
     * end_image_url(**有**结束帧,与老款 flash 只收起始帧不同)、无音轨
     *
     * `JPEG/PNG/WEBP, 20 MB max`(LQW-67)。
     */
    routeSlug: 'gemini-omni-1-1-flash',
    tagline: 'Google video model · 3–10s, up to 4k, reference, start/end',
    durations: [5, 3, 4, 6, 7, 8, 9, 10],
    resolutions: ['720p', '360p', '1080p', '4k'],
    t2vAspectRatios: ['16:9', '9:16'],
    i2vAspectRatios: ['16:9', '9:16'],
    audio: false,
    refHint: 'JPEG/PNG/WEBP, 20 MB max',
    refImagesMax: 13,
    refSourceLabels: REF_SOURCES_MEDIA,
    order: 2.3,
    provider: 'Google',
    flags: ['New'],
    features: ['Reference', 'Start/End'],
    resolutionChipLabel: '360-4k',
  },
  'wan-3.0': {
    /*
     * (第 3),它顺到第 4 —— order 2.5 不动,2.3 给了 gemini-1.1。
     *
     * 端点 alibaba/wan-3.0/{text,image}-to-video(OpenAPI 2026-08-25 实证):
     * Output 浮层不露 —— 不列。音轨开关键名是 `audio`(方言在 fal/videos.ts)。
     *
     * 面板的 Mode = Standard | Prime 两档 = fal 两端点两价(0047 motion-sync
     * 同构):影子条 wan-3.0-prime 价/路由 0054 入库(0053 被 director 批
     * i2v/t2v 两面同形,Audio ‖ Mode 同行、Output 整行,浮层 Standard|Prime
     * 无描述句、默认 Standard,价签 ✦100/✦175 @480p 5s = 它家 20/35 分·秒
     * 两档,对应我们 89/107)。
     * 多模态参考(reference-to-video 端点)仍不接 —— create-video 车道
     * 没有视频/音频参考通道,参考图待遇与既有池一致。
     */
    routeSlug: 'wan3-0',
    proSlug: 'wan-3.0-prime',
    tagline: 'Wan video model · 2–30s, up to 1080p, reference, start/end, audio',
    durations: [
      5, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21,
      22, 23, 24, 25, 26, 27, 28, 29, 30,
    ],
    resolutions: ['480p', '720p', '1080p'],
    t2vAspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
    audio: true,
    refImagesMax: 20,
    /*
     * `Audio: up to 15s`)。我们**只写图片那一行** —— 视频/音频参考要走
     * 在卡上写两句我们收不了的东西。接上那天把另外两行补回来。
     */
    refHint: 'Images: JPEG/PNG/WEBP, 20 MB',
    refSourceLabels: { media: 'Upload Media', entity: 'Characters & Worlds' },
    order: 2.5,
    provider: 'Wan',
    flags: ['New'],
    features: ['Reference', 'Start/End', 'Audio'],
  },
  'gemini-omni-flash': {
    routeSlug: 'gemini-omni-flash',
    tagline: 'Google video model · 3–10s',
    durations: [5, 3, 4, 6, 7, 8, 9, 10],
    resolutions: [],
    t2vAspectRatios: ['16:9', '9:16'],
    i2vAspectRatios: ['16:9', '9:16'],
    audio: false,
    endFrame: false,
    // 2026-09-01 两面 SSR 快照核对,见接口注。
    t2vCameraPolish: false,
    refHint: 'JPEG/PNG/WEBP, 20 MB max',
    refImagesMax: 5,
    refSourceLabels: REF_SOURCES_MEDIA,
    order: 3,
    provider: 'Google',
    // 端点只出 720p、没有档位表,登记字面量(用法同 LTX 2.5 A2V)。
    features: [],
    extraChips: ['720p'],
  },
  'flux-3-video': {
    routeSlug: 'flux-3-video',
    tagline: 'Flux video model · 5–20s, up to 1080p, start/end, audio',
    durations: [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
    resolutions: ['720p', '1080p'],
    t2vAspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', '2:1'],
    i2vAspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', '2:1'],
    audio: true,
    /*
     * `VideoCountSlot: () => null`)—— 一次只出一条。
     */
    videoCountMax: null,
    refHint: 'Set the look and keep subjects consistent.',
    refImagesMax: 10,
    refSourceLabels: REF_SOURCES_IMAGES,
    order: 4,
    provider: 'Flux',
    flags: ['New'],
    features: ['Start/End', 'Audio'],
  },
  'seedance-2.0-mini': {
    routeSlug: 'byte-plus-seedance-2-mini',
    tagline: 'Seedance video model · 4–15s, up to 720p, reference, start/end, audio',
    durations: [5, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    resolutions: ['480p', '720p'],
    resolutionDefault: '720p',
    t2vAspectRatios: SEEDANCE_T2V_ASPECTS,
    t2vAspectDefault: '16:9',
    i2vAspectRatios: SEEDANCE_I2V_ASPECTS,
    audio: true,
    refImagesMax: 15,
    refSourceLabels: REF_SOURCES_MEDIA,
    order: 5,
    provider: 'Seedance',
    flags: ['New'],
    features: ['Reference', 'Start/End', 'Audio'],
  },
  'kling-3-omni-video': {
    routeSlug: 'kling-3-omni',
    tagline: 'Kling video model · 3–15s, up to 4k, reference, audio',
    durations: [5, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    /*
     * 端点**(o3/{standard,pro,4k}),入参里没有 resolution 字段 —— 所以这三档
     * 不是送给端点的参数,而是 fal 适配器按档换端点(fal/videos.ts klingTier,
     * 与尾帧 / multi_prompt 同一纪律:方言归适配器),同时不下发 resolution 键。
     * 价按档 + 音轨分(迁移 0082:124/177 · 177/248 · 619/619 分·秒,音轨关/开),
     */
    resolutions: ['720p', '1080p', '4k'],
    t2vAspectRatios: ['16:9', '9:16', '1:1'],
    audio: true,
    outputOrder: DURATION_FIRST_OUTPUT,
    // prompt 卡标题行右侧的 Multi-shot(端点 `shot_type` 真收这一位)。
    multiShot: true,
    promptRequired: true,
    refHint: 'JPEG/PNG/WEBP, 10 MB max, at least 300 px per side',
    refImagesMax: 7,
    refSourceLabels: REF_SOURCES_IMAGES,
    order: 6,
    provider: 'Kling',
    features: ['Reference', 'Multi-shots', 'Audio'],
  },
  'grok-imagine-1.5': {
    routeSlug: 'grok-imagine-1-5',
    tagline: 'xAI video model · 1–15s, up to 1080p, audio',
    durations: [5, 1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    resolutions: ['720p', '480p', '1080p'],
    t2vAspectRatios: ['16:9', '9:16', '1:1', '3:2', '2:3', '4:3', '3:4'],
    // 音轨天生带,无开关字段。
    audio: false,
    endFrame: false,
    refHint: '25 MB max, at least 100 px per side',
    refImagesMax: 7,
    refSourceLabels: REF_SOURCES_MEDIA,
    order: 7,
    // Imagine(15)之间;i2v 面位置未动。
    t2vOrder: 14.5,
    provider: 'xAI',
    flags: ['New', 'Fast'],
    features: ['Start Frame', 'Audio'],
  },
  'pixverse-c1': {
    routeSlug: 'pixverseC1',
    tagline: 'PixVerse video model · 1–15s, up to 1080p, start/end, reference, audio',
    durations: [5, 1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    resolutions: ['720p', '360p', '540p', '1080p'],
    t2vAspectRatios: [
      '16:9',
      '9:16',
      '1:1',
      '3:2',
      '2:3',
      '4:3',
      '3:4',
      '21:9',
    ],
    audio: true,
    // 起止帧:i2v 端点没有尾帧键,带尾帧时适配器换到同价的 `…/transition`
    // 端点(first_image_url / end_image_url,LQW-186)。
    refHint: 'JPEG/PNG/WEBP, 20 MB max, up to 10000 px per side',
    refImagesMax: 7,
    refSourceLabels: REF_SOURCES_IMAGES,
    order: 8,
    provider: 'PixVerse',
    flags: ['New'],
    features: ['Start/End', 'Reference', 'Audio'],
  },
  'pixverse-v6': {
    routeSlug: 'pixverseV6',
    tagline: 'PixVerse video model · 1–15s, up to 1080p, start/end, reference, audio',
    durations: [5, 1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    resolutions: ['540p', '360p', '720p', '1080p'],
    t2vAspectRatios: [
      '16:9',
      '9:16',
      '1:1',
      '3:2',
      '2:3',
      '4:3',
      '3:4',
      '21:9',
    ],
    audio: true,
    audioDefault: false,
    // 起止帧:i2v 端点没有尾帧键,带尾帧时适配器换到同价的 `…/transition`
    // 端点(first_image_url / end_image_url,LQW-186)。
    refHint: 'JPEG/PNG/WEBP, 20 MB max, up to 10000 px per side',
    refImagesMax: 7,
    refSourceLabels: REF_SOURCES_IMAGES,
    order: 9,
    provider: 'PixVerse',
    flags: ['New'],
    features: ['Start/End', 'Reference', 'Audio'],
  },
  'happyhorse-1.1': {
    routeSlug: 'happyhorse-1-1',
    tagline: 'HappyHorse video model · 3–15s, up to 1080p, audio',
    durations: [5, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    resolutions: ['720p', '1080p'],
    t2vAspectRatios: [
      '16:9',
      '9:16',
      '1:1',
      '4:3',
      '3:4',
      '4:5',
      '5:4',
      '21:9',
      '9:21',
    ],
    audio: false,
    endFrame: false,
    // (分辨率在前)—— 这一条是全池唯一两面节序不同的,所以只覆盖 t2v。
    t2vOutputOrder: DURATION_FIRST_OUTPUT,
    refHint: 'JPEG/PNG/WEBP, 20 MB max, short side ≥ 400 px',
    refImagesMax: 9,
    refSourceLabels: REF_SOURCES_IMAGES,
    order: 10,
    provider: 'HappyHorse',
    flags: ['New'],
    features: ['Start Frame', 'Audio'],
  },
  happyhorse: {
    retired: true,
    routeSlug: 'happyhorse',
    tagline: 'HappyHorse video model · 3–15s, up to 1080p, audio',
    durations: [5, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    resolutions: ['720p', '1080p'],
    t2vAspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
    audio: false,
    endFrame: false,
    // 两面节序不同,同 1.1(见那条注)。
    t2vOutputOrder: DURATION_FIRST_OUTPUT,
    // 同族两代的限制句不一样(1.1 是 20 MB)—— 别顺手抄成一句。
    refHint: 'JPEG/PNG/WEBP, 10 MB max, short side ≥ 400 px',
    refImagesMax: 9,
    refSourceLabels: REF_SOURCES_IMAGES,
    order: 11,
    provider: 'HappyHorse',
    features: ['Start Frame', 'Audio'],
  },
  'wan-2.7': {
    routeSlug: 'wan2-7',
    tagline: 'Wan video model · 2–15s, up to 1080p, start/end, audio',
    durations: [5, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    resolutions: ['720p', '1080p'],
    t2vAspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
    audio: false,
    promptExpansion: true,
    promptPlaceholder:
      'Describe the action from start to finish to steer the whole clip.',
    refHint: 'JPEG/PNG/BMP/WEBP, 20 MB max',
    refImagesMax: 5,
    refSourceLabels: REF_SOURCES_IMAGES,
    order: 12,
    provider: 'Wan',
    features: ['Start/End', 'Audio'],
  },
  'veo-3.1': {
    /*
     * 仍只挡 i2v。
     */
    retired: ['i2v'],
    routeSlug: 'veo3-1',
    tagline: 'Google video model · 4–8s, up to 4k, reference, start/end, audio',
    durations: [4, 6, 8],
    resolutions: ['720p', '1080p', '4k'],
    resolutionDefault: '1080p',
    /*
     * 端点三个价(0103)。Quality = 主条本身(0098 价);Lite 端点没有 4K。
     */
    modeTiers: [
      { value: 'lite', slug: 'veo-3.1-lite', resolutions: ['720p', '1080p'] },
      { value: 'fast', slug: 'veo-3.1-fast' },
      { value: 'quality' },
    ],
    referenceModeSwitch: { from: 'lite', to: 'fast' },
    durationsByResolution: { '4k': [8] },
    t2vAspectRatios: ['16:9', '9:16'],
    i2vAspectRatios: ['16:9', '9:16'],
    audio: true,
    promptPlaceholder:
      'Describe the action. Reference images keep people and objects consistent.',
    refHint: 'JPEG/PNG/WEBP, 20 MB max',
    refImagesMax: 3,
    refSourceLabels: REF_SOURCES_IMAGES,
    order: 13,
    provider: 'Google',
    features: ['Reference', 'Start/End', 'Audio', '4K'],
  },
  'seedance-1.5-pro': {
    routeSlug: 'byte-plus-seedance-1-5',
    tagline: 'Seedance video model · 4–12s, up to 1080p, start/end, audio',
    durations: [5, 4, 6, 7, 8, 9, 10, 11, 12],
    resolutions: ['720p', '480p', '1080p'],
    t2vAspectRatios: H3_T2V_ASPECTS,
    i2vAspectRatios: H3_T2V_ASPECTS,
    audio: true,
    supportsReferences: false,
    order: 14,
    provider: 'Seedance',
    features: ['Start/End', 'Multi-shots', 'Audio'],
  },
  'grok-imagine-video': {
    routeSlug: 'grok-imagine',
    tagline: 'xAI video model · 1–15s, up to 480p, audio',
    durations: [5, 1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    resolutions: ['720p', '480p'],
    t2vAspectRatios: ['16:9', '4:3', '3:2', '1:1', '2:3', '3:4', '9:16'],
    audio: false,
    endFrame: false,
    supportsReferences: false,
    order: 15,
    provider: 'xAI',
    flags: ['Fast'],
    features: ['Start Frame', 'Audio'],
  },
  'kling-3.0': {
    routeSlug: 'kling-v3',
    tagline: 'Kling video model · 3–15s, start/end, audio',
    durations: [5, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    // 与 kling-3-omni 同因:三档清晰度在 fal 侧是三条端点,不是一个参数
    // (v3/{standard,pro,4k} 全在,价与机制见 kling-3-omni 那条注)。
    resolutions: [],
    t2vAspectRatios: ['16:9', '9:16', '1:1'],
    audio: true,
    outputOrder: DURATION_FIRST_OUTPUT,
    multiShot: true,
    // 来源钮 + 0/3,与 t2v 的双钮形态不同 —— 那一形态另立)。
    supportsReferences: false,
    order: 16,
    // Pro(14)之间;i2v 面位置未动。
    t2vOrder: 13.5,
    provider: 'Kling',
    features: ['Start/End', 'Multi-shots', 'Audio'],
  },
  'kling-2.6': {
    routeSlug: 'kling2-6',
    tagline: 'Kling video model · 5–10s, start/end, audio',
    durations: [5, 10],
    resolutions: [],
    t2vAspectRatios: ['16:9', '9:16', '1:1'],
    audio: true,
    audioDefault: false,
    outputOrder: DURATION_FIRST_OUTPUT,
    supportsReferences: false,
    order: 17,
    provider: 'Kling',
    features: ['Start/End', 'Audio'],
  },
  'wan-2.6': {
    // 库里只有 i2v 能力;fal 今天 Wan 2.6 有 t2v 端点,上 t2v 要迁移决策(LQW-133 决策 E)。
    retired: ['t2v'],
    routeSlug: 'wan2-6',
    tagline: 'Wan video model · 5–15s, up to 720p, audio',
    durations: [5, 10, 15],
    resolutions: ['1080p', '720p'],
    t2vAspectRatios: [],
    audio: false,
    endFrame: false,
    promptExpansion: true,
    supportsReferences: false,
    order: 18,
    provider: 'Wan',
    features: ['Start Frame', 'Multi-shots', 'Audio'],
  },
  'ltx-2.5': {
    /*
     * 的段重定向,列表升到第 8 位(FLUX 3 Video 之后、Seedance 2.0 Mini
     * 我们的 ltx-2.3 条同批 status=hidden(0069),decor 条目让位于此 ——
     * 旧段 /suite/{tool}/ltx2-3 会 404:我们的深链政策是「段死即 404,不回落」
     * runtime-workbench 入口件,不在本批文件权限内,留给主循环。
     *
     * fal 端点 lightricks/ltx-2.5/{text,image}-to-video/{fast,pro}
     * (OpenAPI 2026-09-01 实证):
     *   - resolution 枚举 720p|1080p|1440p|2160p(fast)/ 720p|1080p(pro),
     *     `4K`(映射在 workbench 分辨率节)。
     *   - duration 枚举 6..20 偶数 + 'auto'(fast)/ 6|8|10 + 'auto'(pro),
     *     `Auto` 是它客户端把 auto 折成 landscape 的糖,端点收不了 —— 不摆
     *     假档,i2v 端点的 auto(跟起始帧)才是真档,登记在 i2vAspectRatios。
     *     (不摆行、不发键,端点默认即开,native audio)。
     *
     * Mode 卡 Fast|Pro = fal 两组端点两价(fast $0.09/s、pro $0.17/s @1080p
     * proSlug 影子条 —— 0054/0064 同构。LTX 2.5 A2V(ltx2-5-a2v)仍缓接:
     * 音频上传通道未接,理由与 0046 批那条 a2v 注相同(fal 端点
     * lightricks/ltx-2.5/audio-to-video/{fast,pro} 已实证在,立项照 0069 补)。
     *
     * fal 的 fast schema **不带**这条交叉约束(duration 与 resolution 两维
     * 归上线验收单;若 fal 真拒,再按 proDurations 的样子加一维交叉收窄。
     */
    routeSlug: 'ltx2-5',
    proSlug: 'ltx-2.5-pro',
    proResolutions: ['1080p', '720p'],
    proDurations: [6, 8, 10],
    tagline: 'LTX video model · 6–20s, up to 2160p, start/end, audio',
    durations: [6, 8, 10, 12, 14, 16, 18, 20],
    resolutions: ['1080p', '720p', '1440p', '2160p'],
    t2vAspectRatios: ['16:9', '9:16'],
    i2vAspectRatios: ['auto', '16:9', '9:16'],
    audio: false,
    videoCountMax: 4,
    supportsReferences: false,
    order: 4.5,
    provider: 'LTX',
    flags: ['New', 'Fast'],
    features: ['Start/End', 'Audio'],
  },
  /*
   * 只在 Text to Video 面,列在 LTX 2.5 之后、Seedance 2.0 Mini 之前。表单是
   * Add Audio(必填,MP3/M4A,2–20s)+ 可选起始帧 + 可选提示词 + Mode Fast|Pro
   * 720p/1080p/1440p/4K 四档,但换档价不变、fal 端点也没有 resolution 字段
   * (输出 1080p)—— 不摆假档,Output 里 Resolution 写死 1080p。
   * 秒数 = 音频秒数(probedSeconds),durations 留空;pro 影子条 = fal pro 端点
   * (最长 10 秒)。fal 价 fast $0.13/s、pro $0.17/s,与 ltx-2.5 同成本同价。
   */
  'ltx-2.5-a2v': {
    routeSlug: 'ltx2-5-a2v',
    proSlug: 'ltx-2.5-a2v-pro',
    audioInput: true,
    audioSeconds: { min: 2, max: 20, proMax: 10 },
    promptOrStartFrame: true,
    tagline: 'LTX video model · start/end, audio',
    durations: [],
    resolutions: [],
    t2vAspectRatios: ['auto', '16:9', '9:16'],
    audio: false,
    endFrame: false,
    videoCountMax: 4,
    supportsReferences: false,
    retired: ['i2v'],
    order: 4.7,
    provider: 'LTX',
    flags: ['New'],
    features: ['Start/End', 'Audio'],
    extraChips: ['720p-4K', '2-20s'],
  },
  'kling-2.5': {
    routeSlug: 'kling2-5',
    tagline: 'Kling video model · 5–10s, start/end',
    durations: [5, 10],
    resolutions: [],
    t2vAspectRatios: ['16:9', '9:16', '1:1'],
    audio: false,
    outputOrder: DURATION_FIRST_OUTPUT,
    promptOptional: true,
    supportsReferences: false,
    order: 21,
    provider: 'Kling',
    features: ['Start/End'],
  },
  'kling-o1-flf': {
    // 库里只有 i2v 能力;fal 的 Kling O1 只有 reference 端点 → 迁移决策(LQW-133 决策 E)。
    retired: ['t2v'],
    routeSlug: 'kling-O1',
    tagline: 'Kling video model · 3–10s, reference, start/end',
    durations: [5, 3, 4, 6, 7, 8, 9, 10],
    resolutions: [],
    t2vAspectRatios: [],
    audio: false,
    outputOrder: DURATION_FIRST_OUTPUT,
    order: 22,
    provider: 'Kling',
    features: ['Reference', 'Start/End'],
  },
  /*
   * (i2v 面 /suite/animate-video/veo3 已不认这个段,t2v 面进了它的
   * isDiscontinuedModel 名单,2026-08-31 复量)—— 只剩 veo-3.1。decor 条目
   * 同批删除;历史 job 的产物读面不走这张表,不受影响。
   */
  'wan-2.5': {
    routeSlug: 'wan2-5',
    tagline: 'Wan video model · 5–10s, up to 480p',
    durations: [5, 10],
    resolutions: ['1080p', '720p', '480p'],
    t2vAspectRatios: ['16:9', '9:16', '1:1'],
    audio: false,
    endFrame: false,
    promptExpansion: true,
    supportsReferences: false,
    order: 24,
    provider: 'Wan',
    features: ['Start Frame'],
  },
  'hailuo-02': {
    routeSlug: 'hailuo-02',
    tagline: 'Minimax video model · 6–10s, up to 512P, start/end',
    durations: [6, 10],
    resolutions: ['768P', '512P'],
    t2vAspectRatios: [],
    audio: false,
    supportsReferences: false,
    order: 25,
    provider: 'Minimax',
    features: ['Start/End'],
  },
  'hailuo-2.3': {
    routeSlug: 'hailuo-2-3',
    tagline: 'Minimax video model · 6–10s',
    durations: [6, 10],
    resolutions: [],
    t2vAspectRatios: [],
    audio: false,
    endFrame: false,
    supportsReferences: false,
    order: 26,
    provider: 'Minimax',
    features: ['Start Frame'],
  },
  'kling-2.1': {
    // 库里只有 i2v 能力;fal 的 Kling 2.1 t2v 只有 master 档 → 迁移决策(LQW-133 决策 E)。
    retired: ['t2v'],
    routeSlug: 'kling2-1',
    tagline: 'Kling video model · 5–10s',
    durations: [5, 10],
    resolutions: [],
    t2vAspectRatios: [],
    audio: false,
    /*
     * 我们上的是 v2.1 **standard** 端点,它只有 image_url;`tail_image_url`
     * 在 pro 档(换档就是换价,不在本批)—— 只收起始帧(2026-09-08 OpenAPI 实证)。
     */
    endFrame: false,
    outputOrder: DURATION_FIRST_OUTPUT,
    promptOptional: true,
    supportsReferences: false,
    order: 27,
    provider: 'Kling',
    features: ['Start Frame'],
  },
  'seedance-1.0': {
    routeSlug: 'byte-plus-seedance-1',
    tagline: 'Seedance video model · 2–12s, up to 480p, start/end',
    durations: [5, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12],
    resolutions: ['720p', '1080p', '480p'],
    t2vAspectRatios: H3_T2V_ASPECTS,
    audio: false,
    endFrame: false,
    promptOptional: true,
    supportsReferences: false,
    order: 28,
    provider: 'Seedance',
    features: ['Start/End', 'Multi-shots'],
  },
  'vidu-q3': {
    retired: true,
    routeSlug: 'vidu-q3',
    tagline: 'Vidu video model · 1–16s, up to 1080p, audio',
    durations: [5, 1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16],
    resolutions: ['720p', '360p', '540p', '1080p'],
    t2vAspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
    audio: true,
    endFrame: false,
    supportsReferences: false,
    order: 29,
    provider: 'Vidu',
    features: ['Start Frame', 'Audio'],
  },
  'pixverse-5': {
    routeSlug: 'pixelverse5',
    tagline: 'PixVerse video model · 5–8s, up to 1080p, start/end, audio',
    durations: [5, 8],
    resolutions: ['360p', '540p', '720p', '1080p'],
    t2vAspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
    audio: false,
    // 起止帧:i2v 端点没有尾帧键,带尾帧时适配器换到同价的 `…/transition`
    // 端点(first_image_url / end_image_url,LQW-186)。
    supportsReferences: false,
    order: 30,
    provider: 'PixVerse',
    flags: ['Fast'],
    features: ['Start/End', 'Multi-shots', 'Audio'],
  },
  'wan-2.2': {
    routeSlug: 'wan2-2',
    tagline: 'Wan video model · 5–10s, up to 480p',
    // 端点无 duration 字段:秒数在适配器翻成 num_frames(16fps,4n+1)。
    durations: [5, 6, 7, 8, 9, 10],
    /*
     * 只有 480p|580p|720p(2026-08-31 OpenAPI 复核),720p 就是它的上限。
     * 卡上写 1080p 是骗用户,首项维持 720p。
     */
    resolutions: ['720p', '480p'],
    t2vAspectRatios: ['16:9', '9:16', '1:1'],
    audio: false,
    endFrame: false,
    supportsReferences: false,
    order: 31,
    provider: 'Wan',
    features: ['Start Frame'],
  },
  'vidu-q2': {
    retired: true,
    routeSlug: 'vidu-q2',
    tagline: 'Vidu video model · 2–8s, up to 1080p, reference, start/end',
    durations: [5, 2, 3, 4, 6, 7, 8],
    /*
     * decor 一条模型只有一份档表 —— 取便宜的那档(t2v 的 720p)当首项:
     * 猜高一档意味着用户没动过设置就多付一倍的钱。
     */
    resolutions: ['720p', '1080p'],
    t2vAspectRatios: ['16:9', '9:16', '1:1'],
    audio: false,
    refHint: 'JPEG/PNG/WEBP, 10 MB max',
    refImagesMax: 7,
    refSourceLabels: REF_SOURCES_IMAGES,
    order: 32,
    provider: 'Vidu',
    features: ['Reference', 'Start/End'],
  },
};

export const DEFAULT_ANIMATE_MODEL = 'kling-3-omni';

/**
 * i2v = /suite/animate-video。只在老面路径与 animate-video 页消费。
 */
export const VIDEO_ROUTE_ALIASES: {
  readonly t2v: Readonly<Record<string, string>>;
  readonly i2v: Readonly<Record<string, string>>;
} = {
  t2v: { 'ltx2-3': 'ltx2-5', 'ltx2-3-a2v': 'ltx2-5-a2v' },
  i2v: { 'ltx2-3': 'ltx2-5' },
};

export function videoModelByRouteSlug(
  routeSlug: string
): { canonicalModelId: string; decor: VideoModelDecor } | null {
  for (const [canonicalModelId, decor] of Object.entries(VIDEO_MODEL_DECOR)) {
    if (decor.routeSlug === routeSlug) return { canonicalModelId, decor };
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * Motion Sync 模型池装饰(2026-08-19,迁移 0047)
 *
 * 形状复用 VideoModelDecor(工作台的池机制按它办事),motion 面没有
 * 时长/分辨率/音轨档 —— durations/resolutions 空表、audio false,
 * 与「kling 全系无 resolution 字段 → 空档位表」同一约定。
 * ------------------------------------------------------------------ */

/**
 * motion/lipsync 池装饰。曾经的 `proSlug` 专属位自 wan-3.0 Prime(0054 的
 * Mode 卡接线)起上移到 VideoModelDecor —— 主池与小池同一套影子条机制,
 * 类型也就同一个。
 */
export type MotionModelDecor = VideoModelDecor;

const MOTION_DECOR_BASE = {
  durations: [] as number[],
  resolutions: [] as VideoResolution[],
  t2vAspectRatios: [] as string[],
  audio: false,
};

/** canonicalModelId → 装饰。缺条的模型不进选择器(pro 影子条即靠此隐身)。 */
export const MOTION_MODEL_DECOR: Record<string, MotionModelDecor> = {
  'kling-v3-motion': {
    ...MOTION_DECOR_BASE,
    routeSlug: 'kling-v3',
    tagline: 'Video model',
    proSlug: 'kling-v3-motion-pro',
    order: 0,
  },
  'kling-2-6-motion': {
    ...MOTION_DECOR_BASE,
    routeSlug: 'kling2-6',
    tagline: 'Video model',
    proSlug: 'kling-2-6-motion-pro',
    order: 1,
  },
  // 恢复上架:从本 PR 的父提交把这一条原样放回(routeSlug 'wan2-2',order 2)。
  // 路由段、价行、适配器、历史单都不动。
  'dreamactor-v2': {
    ...MOTION_DECOR_BASE,
    routeSlug: 'byte-plus-dreamactor-m2',
    tagline: 'Video model',
    order: 3,
  },
};

export const DEFAULT_MOTION_MODEL = 'kling-v3';

/* ------------------------------------------------------------------ *
 * Lip-Sync 模型池装饰(2026-08-19,迁移 0048)
 *
 * 换自家牌子)。aurora 的 proSlug 是 Quality(Fast|Pro)的 Pro 影子条 ——
 * 同一端点的 resolution 参数差价 2×,机制与 motion-sync 的 Video Mode
 * 同款(见 MotionModelDecor.proSlug 注)。
 * ------------------------------------------------------------------ */

/** canonicalModelId → 装饰。Hedra (fast) 是拒做项,不在表里。 */
export const LIPSYNC_MODEL_DECOR: Record<string, MotionModelDecor> = {
  'creatify-aurora': {
    ...MOTION_DECOR_BASE,
    routeSlug: 'creatify-aurora',
    flags: ['New'],
    tagline: 'Video model',
    proSlug: 'creatify-aurora-pro',
    order: 0,
  },
  'sync-lipsync-v3': {
    ...MOTION_DECOR_BASE,
    routeSlug: 'house-lipsync',
    tagline: 'Video model',
    order: 1,
  },
  'kling-avatar': {
    ...MOTION_DECOR_BASE,
    routeSlug: 'kling-avatar',
    tagline: 'Video model',
    // Mode 卡的 Pro 档(1080p/48fps):fal …/ai-avatar/v2/pro 独立端点独立价,
    // 迁移 0071;机制同 aurora 的 Quality(Fast|Pro)。
    proSlug: 'kling-avatar-pro',
    order: 2,
  },
  'kling-lipsync-v1': {
    ...MOTION_DECOR_BASE,
    routeSlug: 'kling-lipsync-v1',
    tagline: 'Video model',
    order: 3,
  },
  'omnihuman-1.5': {
    ...MOTION_DECOR_BASE,
    routeSlug: 'byte-plus-omni-human-1-5',
    tagline: 'Video model',
    panelIcon: 'cube',
    order: 4,
  },
};

export const DEFAULT_LIPSYNC_MODEL = 'creatify-aurora';

/* ------------------------------------------------------------------ *
 * Replace Character 模型池装饰
 *
 * 上两条:Body = 我们的白牌 wan-animate-replace(0088),Kling O1 = kling-o1-replace
 * (0089,同一条 fal o1 video-to-video/edit 端点带 @Image1 参考图)。Replace Face
 * ------------------------------------------------------------------ */

/** canonicalModelId → 装饰。 */
export const REPLACE_CHARACTER_MODEL_DECOR: Record<string, MotionModelDecor> =
  {
    'kling-o1-replace': {
      ...MOTION_DECOR_BASE,
      routeSlug: 'kling-O1',
      flags: ['New'],
      tagline: 'Video model · 720p',
      order: 0,
    },
    'wan-animate-replace': {
      ...MOTION_DECOR_BASE,
      routeSlug: 'house-replace-character-body',
      flags: ['New'],
      tagline: 'Video model · 720p',
      order: 1,
    },
  };

export const DEFAULT_REPLACE_CHARACTER_MODEL = 'house-replace-character-body';

/* ------------------------------------------------------------------ *
 * Edit Video 模型池装饰
 *
 * Wan 3.0 / Seedance 2.0 Mini / Gemini Omni Flash(默认)/ Kling O1 / Wan 2.7 /
 * HappyHorse / Kling 3.0 Omni / Grok Imagine / LTX 2.3,逐模型形态不同(账本 §8)。
 * 这一批先上 Kling O1(0032 的 kling-o1-edit,0090 改按秒 + 720p / 1080p 两档);
 * fal 有同名编辑端点的 Gemini / Wan 2.7 / HappyHorse / Grok / LTX 2.3 / Kling 3.0 Omni
 * ------------------------------------------------------------------ */

/**
 * 空着(Seedance 三条 0 / 1 / 3、Wan 3.0 2、LTX 2.3 10),上了直接填进去。
 * 0091 起五条:Gemini / Wan 2.7 / HappyHorse / Grok / Kling 3.0 Omni。
 */
export const EDIT_VIDEO_MODEL_DECOR: Record<string, MotionModelDecor> = {
  'gemini-omni-flash-edit': {
    ...MOTION_DECOR_BASE,
    routeSlug: 'gemini-omni-flash',
    flags: ['New'],
    tagline: 'Video model · 720p',
    resolutions: ['720p'],
    order: 4,
  },
  'kling-o1-edit': {
    ...MOTION_DECOR_BASE,
    routeSlug: 'kling-O1',
    tagline: 'Video model · up to 720p',
    // 的换算在 fal 适配器(0082 kling o3 同一纪律);价按档(0090)。首项即默认。
    resolutions: ['1080p', '720p'],
    /*
     * `Audio | Off` 开关。2026-09-10 晚生产 UI 真跑抓到:
     * 池化(#537)后这一行**消失了** —— 逐模型变形(model-fields)把标题带
     * Audio 的开关按 `decor.audio` 摘,MOTION_DECOR_BASE 是 false。这里 true 的
     * 语义只是「这一面摆音轨开关」;提交侧走 toolParams.keepAudio → fal keep_audio,
     */
    audio: true,
    audioDefault: false,
    order: 5,
  },
  'wan-2.7-edit': {
    ...MOTION_DECOR_BASE,
    routeSlug: 'wan2-7',
    flags: ['New'],
    tagline: 'Video model · up to 1080p',
    resolutions: ['720p', '1080p'],
    order: 6,
  },
  'happyhorse-edit': {
    ...MOTION_DECOR_BASE,
    routeSlug: 'happyhorse',
    tagline: 'Video model · up to 1080p',
    resolutions: ['720p', '1080p'],
    order: 7,
  },
  'kling-3-omni-edit': {
    ...MOTION_DECOR_BASE,
    routeSlug: 'kling-3-omni',
    flags: ['New'],
    tagline: 'Video model · up to 1080p',
    // 720p 走 fal o3/standard 端点,1080p 换 o3/pro(klingOmniEditEndpoint)。
    resolutions: ['720p', '1080p'],
    // 成片默认保留原声(方言 keep_audio 缺省 true)。
    audio: false,
    order: 8,
  },
  'grok-imagine-edit': {
    ...MOTION_DECOR_BASE,
    routeSlug: 'grok-imagine',
    tagline: 'Video model · 480p',
    resolutions: ['480p'],
    order: 9,
  },
  'ltx-2.3-retake': {
    ...MOTION_DECOR_BASE,
    routeSlug: 'ltx2-3',
    flags: ['New'],
    tagline: 'Video model',
    // 端点无分辨率参数(0092);价按选段秒数(提交体一等字段 duration)。
    order: 10,
  },
};

/**
 * 记上次用的(#522 localStorage)。
 */
export const DEFAULT_EDIT_VIDEO_MODEL = 'gemini-omni-flash';

/* ------------------------------------------------------------------ *
 * Extend Video 模型池装饰(2026-09-29,迁移 0102;LQW-61)
 *
 *   Seedance 2.5(`byte-plus-seedance-2-5`)· Gemini Omni 1.1 Flash · FLUX 3 Video
 * fal 有独立扩展端点的只有 FLUX 3 Video 与 LTX 2.3(0102 头注),这两条上;
 * ------------------------------------------------------------------ */

/** FLUX 3 扩展端点的 aspect_ratio 枚举(OpenAPI 原序;面上不给 duration 的 auto)。 */
const FLUX_EXTEND_ASPECTS = [
  'auto',
  '21:9',
  '2:1',
  '16:9',
  '4:3',
  '1:1',
  '3:4',
  '9:16',
];

/** canonicalModelId → 装饰。 */
export const EXTEND_VIDEO_MODEL_DECOR: Record<string, MotionModelDecor> = {
  'flux-3-video-extend': {
    ...MOTION_DECOR_BASE,
    routeSlug: 'flux-3-video',
    tagline: 'Video model · 5–20s, up to 1080p',
    // fal duration auto|5..20 —— 面上不给 auto(按秒计费要确定秒数)。首项 5 即默认。
    durations: [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
    // 端点参数档(不是换端点);价按档(0102:619 / 796 分·秒)。首项即默认。
    resolutions: ['720p', '1080p'],
    t2vAspectRatios: FLUX_EXTEND_ASPECTS,
    t2vAspectDefault: '16:9',
    audio: true,
    audioDefault: true,
    promptRequired: true,
    order: 2,
  },
  'ltx-2.3-extend': {
    ...MOTION_DECOR_BASE,
    routeSlug: 'ltx2-3',
    tagline: 'Video model · 2–10s',
    // fal duration 2..20。端点无分辨率 / 画幅 / 音轨参数。
    durations: [2, 4, 6, 8, 10],
    order: 4,
  },
  'grok-extend-video': {
    ...MOTION_DECOR_BASE,
    routeSlug: 'grok-imagine',
    tagline: 'Video model',
    // 一口价(0052 的 708 / 次,LQW-196 另改按秒);时长滑杆在字段表里(2..10)。
    order: 6,
  },
};

/**
 * 默认的 Seedance 2.5 扩展 fal 无端点);之后裸路由记上次用的(#522 localStorage)。
 */
export const DEFAULT_EXTEND_VIDEO_MODEL = 'ltx2-3';

/* ------------------------------------------------------------------ *
 * Upscale Video 模型池装饰(2026-09-29,迁移 0104;LQW-45)
 *
 *   BytePlus vCube(`byte-plus-vod`,isNew)· Topaz(`topaz-lab`,归 LQW-52)。
 * 这一批上 vCube(fal `fal-ai/bytedance-upscaler/upscale/video`,端点自述即 BytePlus VOD);
 * FlashVSR 按 owner 从这一面撤下(0104 置 hidden)。Topaz 的位次 1 空着。
 * Mode(Standard / Pro)的 Pro 是影子条 byteplus-vcube-pro(不进本表,经 proSlug 被
 * Mode 卡选中),与 motion-sync 的 Video Mode 同一机制。
 * ------------------------------------------------------------------ */

/**
 * vCube 面上露的分辨率档(LQW-45)。`value` = fal `target_resolution` 的枚举字面值,
 * 覆盖哨兵读的都是这一份。
 */
export const VCUBE_UPSCALE_RESOLUTIONS: readonly {
  value: string;
  label: string;
}[] = [
  { value: '1080p', label: '1080p HD' },
  { value: '2k', label: '1440p 2K' },
  { value: '4k', label: '4K' },
];
export const VCUBE_UPSCALE_DEFAULT_RESOLUTION = '2k';

/**
 * 30 / 60 / 120fps;120fps owner 未批(LQW-185「先不开 120fps」,fal 也未公布价),
 * 不摆、不登记价、服务端表单拒收。默认 30。
 */
export const VCUBE_UPSCALE_FRAME_RATES: readonly number[] = [30, 60];
export const VCUBE_UPSCALE_DEFAULT_FRAME_RATE = 30;

/** canonicalModelId → 装饰。 */
export const UPSCALE_MODEL_DECOR: Record<string, MotionModelDecor> = {
  'byteplus-vcube': {
    ...MOTION_DECOR_BASE,
    routeSlug: 'byte-plus-vod',
    flags: ['New'],
    tagline: 'Video model',
    proSlug: 'byteplus-vcube-pro',
    order: 0,
  },
};

/**
 * 记上次用的(#522 localStorage)。
 */
export const DEFAULT_UPSCALE_MODEL = 'byte-plus-vod';
