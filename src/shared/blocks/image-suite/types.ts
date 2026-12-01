/**
 * Image Suite(Create · Image 域)工具面契约。
 *
 * 9 个工具面按声明式 field schema 驱动;Edit Image 是画布编辑器,单独实现。
 */

/** 比例档:逐模型/逐工具配置(lite 10 档、gpt-image-2 11 档),不共用全局常量。 */
export type AspectRatio =
  | '21:9'
  | '16:9'
  | '3:2'
  | '4:3'
  | '5:4'
  | '1:1'
  | '4:5'
  | '3:4'
  | '2:3'
  | '9:16'
  | '9:21'
  /*
   * 枚举双证)。只有该模型摆这几档 —— 模板预设的 ASPECT_RATIOS 白名单不收,
   * 那是跨模型的通用集合。
   */
  | '2:1'
  | '1:2'
  | '20:9'
  | '9:20'
  | '19.5:9'
  | '9:19.5'
  | 'Auto'
  | 'Original'
  | 'Auto';

/**
 * 与资产库的产物标签 `ResolutionLabel` 是两件事 —— 那个只有 K 档。
 */
export type ResolutionTier = '1K' | '2K' | '3K' | '4K' | '1MP' | '2.3MP' | '4MP';

export type ModelFeatureTag =
  | 'Reference'
  | 'Variations'
  | '2K'
  | '3K'
  | '4K'
  | 'SVG'
  | 'Open-source';

/** 模型能力徽章:既标能力,也门控表单字段(无 reference 则不出参考图位)。 */
export type CapabilityBadge = ModelFeatureTag;

export type RecommendedMedia = {
  r2Key: string;
  mediaType: 'image' | 'video';
  contentType: string;
  sha256: string;
};

/** Edit Image 编辑池模型(i2i-only;由 model-catalog 从 registry 投影)。 */
export type EditImageModel = {
  /** registry canonicalModel.id */
  slug: string;
  name: string;
  tagline: string;
  provider: string;
  credits: number;
  /** 实测到的编辑模式禁用闸(装饰表登记;未登记 = 可用) */
  disabledModes: readonly ('describe' | 'area' | 'annotate')[];
};

export type ImageModel = {
  /** registry canonicalModel.id——提交给内核的权威 id,可能含点(gemini-3.1-…) */
  slug: string;
  /**
   * URL 路由段。**必须不含点**:middleware matcher 排除 `.*\..*`(含点路径按
   * (nano-banana-2-lite)而非内部模型 id。
   */
  routeSlug: string;
  name: string;
  /** 一句副题,模型选择器行内显示 */
  tagline: string;
  description: string;
  /** 厂商标识,用于图标底色 */
  provider: string;
  vendorFilter: string;
  badges: CapabilityBadge[];
  featureTags: ModelFeatureTag[];
  /** 列表徽章 */
  flags?: ('New' | 'Fast')[];
  /** 参考图张数上限——逐模型能力字段(实测 10 vs 16),不是全局常量 */
  refImagesMax: number;
  /** 参考图单张体积上限(MB),同样逐模型 */
  refImageMaxMb: number;
  refTotalMaxMb?: number;
  /**
   * 只有 GPT Image 2 有,它的 Add Brand Kit 面板里明写「Brand Kit is only
   * available with Image 2」;其余模型那两格是 `Images` / `Characters & Worlds`)。
   */
  brandKit?: boolean;
  autoPolishDefault?: boolean;
  /** prompt 占位文案逐模型;缺省回落工具级 */
  promptPlaceholder?: string;
  /**
   * 单次生成积分 = 「不给档时该收多少」(`pickVariantPrice(rows, null)`:有分档价
   * 就是最贵那档,fail-closed;没有就是那条不分档的行)。
   */
  credits: number;
  /**
   * 分档价(LQW-220,迁移 0105 起;键 = 小写档名,如 gpt-image-2 的 `~low` /
   * `~medium` / `~high`)。价签一律经 `creditsForVariant(model,
   * billingVariantOf(提交体))` 取价 —— 与内核实扣同一只拼键、同一份规则。
   */
  creditsByVariant?: Record<string, number>;
  /**
   * nano 系 10 档、gpt-image-2 11 档含 9:21)。顺序即 UI 展示序(竖→横)。
   */
  ratios: AspectRatio[];
  /**
   * seedream-4.5=[2K,4K]、5.0-lite=[2K,3K]——徽章推导的「1K..上限连续前缀」
   * 表达不了带洞集合)。缺省回落徽章推导(向后兼容)。
   */
  resolutionTiers?: ResolutionTier[];
  recommended?: boolean;
  recommendedMedia?: RecommendedMedia;
  /** Listed for parity but disabled until its singular provider route is live. */
  available?: boolean;
  /**
   * quality/outputFormat;nano 系没有)。fal 方言均已实证可落地。
   */
  extras?: {
    /** 形状与 model-decor 的 extras.quality 同步:布尔 = gpt 系三档默认 Low,
     *  对象形 = 档位/默认随端点(解析统一走 resolveQualityDecor)。 */
    quality?: boolean | { tiers: string[]; default: string };
    outputFormat?: boolean;
    negativePrompt?: boolean;
    promptExtend?: boolean;
  };
  /**
   * 单次生成张数上限。缺省 = 工具级上限(create-image 为 8)。端点
   * `num_images` 装不下的张数由适配器拆批兑现,所以这只是「允许要几张」,
   * 不是端点能力;flux-2 系(端点无 num_images 字段,一次一张)显式 1。
   */
  countMax?: number;
  /**
   * 是否有 i2i 能力(registry capabilities.i2i)。带源图的工具面
   * (image-variations / image-upscale 等)只列 i2i 模型——纯 t2i 模型
   * (flux-2 系/recraft/z-image)在那里提交必被内核拒。
   */
  i2i?: boolean;
  /**
   * Mode / Format 组合的影子条(LQW-56,0100 迁移):父条之外的每个组合是一条
   * 独立 canonical、一个价、一条 fal 端点(Recraft V4 的 Quality / SVG、
   * Wan 2.7 的 Pro)。只挂**过闸**的(live、有现行价、该能力唯一可路由)——
   * 不在这里的组合,Mode / Format 里整个不出现。影子条永远不单列成选择器行,
   * 组合映射与默认值见 model-decor 的 CreateModelDecor.variants。
   */
  shadows?: { slug: string; credits: number }[];
};

export type SegmentedOption = { value: string; label: string };

/** 提示词框动作钮(见 ToolField prompt 的 `actions`)。 */
export type PromptAction =
  | 'expand'
  | 'scan'
  | 'generateFromImage'
  | 'enhance'
  | 'clear';

/**
 * 仅 cameraType 换成我们 segment 的词表)。
 */
export type CameraAnglePreset = {
  angleX: number;
  angleY: number;
  cameraType?: 'wide' | 'close';
  cameraMove?: 'backward';
};

/** 声明式表单字段。每个 kind 对应一个受控控件。 */
export type ToolField =
  /** 顶部模式双 tab(Create Image ↔ Image Variations、Swap Face ↔ Swap Head) */
  | {
      kind: 'modeTabs';
      options: {
        value: string;
        label: string;
        href?: string;
        thumb?: string | null;
      }[];
      active: string;
    }
  /** 模型卡:点开右面板模型选择器 */
  | { kind: 'modelCard'; label?: string }
  /** 上传区 */
  | {
      kind: 'upload';
      title: string;
      /** 区块副题(如 "This image will have its face replaced") */
      caption?: string;
      label: string;
      hint: string;
      height?: number;
      /**
       * `photos` = 三张照片叠放(112×53),`landscape` = 一张风景照(44×44),
       * `emblem` = 44px 圆底 + 图库图标 + 右下角加号徽标(multi-view),
       * `cube` = 立方体 + 侧面贴一张照片(64×64,camera-angle 那面)。
       * 不给则退化为原来的「图库 + 加号」线框图标。
       */
      art?: 'photos' | 'landscape' | 'emblem' | 'cube';
      /**
       * `h-[220px] md:h-[280px]`,是这批上传区里唯一一处响应式的。
       */
      heightMd?: number;
      /**
       * 投放区没有区块标题也没有卡框,它自己就是第一块内容。
       */
      bare?: boolean;
      /** 副行 History 之后的尾巴,如 `· JPEG/PNG/WEBP, 20 MB max`。 */
      hintTail?: string;
      /**
       * (image-upscale 两面是 `.jpg,.jpeg,.png,.webp,.heic,.heif`),缺省
       */
      accept?: string;
      /**
       * 约束 20MB):超限弹「File too large → Compress & Upload」确认框,
       */
      maxSizeMb?: number;
      /**
       * 已选态的预览形态。`cube` = camera-angle 的可拖拽 3D 机位立方体
       * (拖着转 = 设 angleX/angleY,两根转角杆与它双向同步);缺省 =
       * 平面图预览。
       */
      preview?: 'cube';
      /**
       * `Add new background` 卡就是这个形态:上传区、输入框、工具条三者
       * 共一层 #101112 的框)。
       */
      withPrompt?: boolean;
      /**
       * 这一槽可以空着提交。默认 false —— 带源图的工具面不填图就提交,
       * 是「受理扣费 → 供应商侧失败 → 退款」的白折腾。
       *
       * 加一句 prompt 就能生成。
       */
      optional?: boolean;
    }
  | {
      kind: 'reference';
      title: string;
      label: string;
      optional?: boolean;
    }
  /** 提示词输入 */
  | {
      kind: 'prompt';
      title: string;
      placeholder: string;
      optional?: boolean;
      /** 底部 Auto Polish 开关 */
      autoPolish?: boolean;
      /** "Prompt from Image" 反推按钮 */
      promptFromImage?: boolean;
      /**
       * 2500/5000),所以放字段配置而不是全域常量;缺省不设限。
       */
      maxLength?: number;
      /**
       * 提示词框的动作钮集。缺省 = 今天的行为:标题行 Expand + 底条
       * Scan / Enhance / Clear(底条那几颗仍受渲染处各自的既有门控);
       * advanced 折叠区内的 prompt 子项今天一颗钮都没有,缺省仍是空集。
       * - `expand`:标题行 ⤢(只在带标题行的顶层 prompt 区块卡上有落点)
       * - `scan`:图标钮,打开 Image to Prompt 弹层
       * - `generateFromImage`:文字钮「Generate from image」,打开同一个弹层
       * - `enhance`:魔法棒
       * - `clear`:清空
       */
      actions?: PromptAction[];
      /**
       * 打开时编辑器外层 aria-disabled + pointer-events:none + opacity .5,
       * 占位换成 `placeholder`,提交体的 prompt 置 `''`。状态住在与该
       * prompt 同槽位的 checks 里,切档随分支一起清。缺省 = 无此行。
       * 目前在 advanced 折叠区内的 prompt 子项上兑现(Topaz 那一处)。
       */
      autoPrompt?: { label: string; placeholder: string };
    }
  /** 卡片式选择器(Output / Preset / Aspect Ratio),点开弹层 */
  | {
      kind: 'selectCard';
      title: string;
      /** 卡上显示的当前值 */
      value: string;
      /**
       * 省略时弹层内容由 workbench 按 title 自行编排(Output 卡走那条路)。
       */
      options?: { value: string; label: string; description: string }[];
      icon?: 'sliders' | 'sparkles';
      /**
       * Gigapixel 5 档 3 列、Wonder/Bloom 组 2 列。缺省 3。
       */
      cols?: 2 | 3;
    }
  /** 分段选择器 */
  | {
      kind: 'segmented';
      title: string;
      options: SegmentedOption[];
      value: string;
      /**
       * **按当前档展开的子字段表**(键 = options[].value)。
       *
       * 段、Creative 档才有提示词框。fieldsByModel/fieldsByMode 是整表替换,
       * 表达不了「同一张表内随一个 radio 换后半截」。
       *
       * 区块顺序正是「静态段在前、随档段在后」),静态字段的下标因此跨档稳定
       * (上传图/倍率切档不丢);切档时清掉静态表之后的全部表单状态 —— 分支
       *
       * ⚠️ 带 branches 的面别再在静态表里放 advanced(子槽位下标 ≥100,会被
       * 切档清理误伤);branches 本身也不再嵌套第二层 branches。
       */
      branches?: Record<string, ToolField[]>;
      /**
       * 表单字段)。切档前把旧档控件的值按「种类 + 标题/label」记进一张不随
       * 切档清掉的表,新档里同名控件用记下的值回灌;没记过的回落各自默认。
       * 开关展开项按「开关 label + 展开项标题」记;Preset(selectCard)不跨档
       * 搬值,按档各记各的。缺省 = 切档即重设(上面 branches 的兑现语义)。
       */
      carryAcrossBranches?: boolean;
      /**
       * 与 carryAcrossBranches 搭配:进某档(键 = options[].value)时,把列出
       * 标题的控件回默认并从记忆里抹掉。提示词的 Auto prompt 开关不算在它的
       */
      resetOnEnter?: Record<string, readonly string[]>;
    }
  /** 比例网格(5 档或 10 档) */
  | {
      kind: 'aspectGrid';
      title: string;
      options: AspectRatio[];
      value: AspectRatio;
    }
  /** 滑杆 */
  | {
      kind: 'slider';
      title: string;
      min: number;
      max: number;
      value: number;
      /** 读数后缀,如 '×' / '°' */
      unit: string;
      /** 是否带 Reset */
      resettable?: boolean;
      step?: number;
      /**
       * 独立卡片 + 标题与读数同行(camera-angle 的两根转角杆就是这形态)。
       * `block` = Upscale factor:标题白粗一行、读数**另起一行右对齐**。
       * `inline` = Advanced 折叠区内的紧凑行:标题灰小,与读数同行,无卡框。
       * 「Choose an enhancement level」的 Slider 没传 valueLabel)。
       */
      readout?: 'block' | 'inline' | 'none';
      /** 读数小数位(Advanced 的 0.00 / 1.00);缺省按整数显示 */
      precision?: number;
      signed?: boolean;
    }
  /** 复选框 */
  | { kind: 'checkbox'; label: string; value: boolean }
  | {
      kind: 'switch';
      label: string;
      value: boolean;
      /**
       * 打开后的 Face strength / Face creativity 两杆)。关掉即收起;子字段
       * 不再嵌套。缺省 = 无展开项。
       */
      reveals?: ToolField[];
    }
  /** 提示条(多模型兼容性说明) */
  | { kind: 'notice'; text: string }
  /**
   * 可展开高级设置。`fields` = 折叠区内容(嵌套一层,不再嵌套第二层)。
   * 省略时退化为空折叠区。
   */
  | { kind: 'advanced'; title: string; fields?: ToolField[] };

export type ImageToolConfig = {
  slug: string;
  label: string;
  /** 汇总页卡片名称(过长时的截断由 CSS 处理) */
  cardLabel?: string;
  /** 是否带 /{model} 子路由 */
  hasModelRoute: boolean;
  /** 无 model 段时重定向到的默认模型 slug */
  defaultModel?: string;
  /** 是否支持 multi-model / auto 伪段(create-image 独有);缺省 false */
  supportsPseudoModels?: boolean;
  /** 数量步进器:[默认值, 上限];缺省则该工具无数量控件 */
  count?: [number, number];
  /**
   * - 缺省(change-background 等):内容列 `h-full` + 提交条
   *   `sticky bottom-0 mt-auto` + 95% 底 + 模糊,内容从它下面滚过去;
   * - `inline-submit`(multi-view):提交条是内容列的**最后一项**,静态定位、
   *   无底色 —— 字段少时它就停在字段下方,下面留一片空。
   */
  panelLayout?: 'inline-submit';
  fields: ToolField[];
  /**
   * 逐模型字段覆盖(键 = 模型 routeSlug;裸路由模型的键是空串)。
   *
   * Version 两段且模式档第二项叫 `Refined`(Topaz 那边叫 `Generative`)。
   * 命中时整表替换 `fields`,不做逐项合并 —— 合并语义在「档名不同」这种
   * 差异上无法表达。
   */
  fieldsByModel?: Record<string, ToolField[]>;
  /**
   * 逐**模式 tab** 字段覆盖(键 = `modeTabs.options[].value`)。
   *
   * 两个上传区的文案 —— Swap Face 面写 `its face replaced` / `Upload face
   * image`,Swap Head 面同位写 `its head replaced` / `Upload head image`。
   * 与 `fieldsByModel` 同样是**整表替换**:命中即用,查不到回落 `fields`。
   *
   * 两张表的字段序列必须同形(同 kind、同下标)—— 表单状态按下标索引,
   */
  fieldsByMode?: Record<string, ToolField[]>;
  /**
   * 一句工具简介 + 一段演示媒体。不给则不渲染那颗按钮。
   */
  tip?: {
    text: string;
    /**
     * `/suite/api/how-it-works` 的 previewVideoUrl 自动循环播;原件已按
     * 展示性资源方针转存自有 R2(suite/tips/,2026-09-01),不再放占位静帧
     * —— 早年的「媒体占位纪律」已被 2026-08-19 展示性资源方针替代。
     */
    media?: string | null;
    /** 演示视频(autoPlay muted loop);见 media 注。 */
    video?: string | null;
  };
  /**
   * 这一面**固定提交给哪条模型**(canonicalModelId)。
   *
   * 仅对没有 Model 卡、也没有 model 路由段的面有意义 —— 那些面此前一律
   * 落到模型池首项,而池序是给 create-image 排的,轮不到「这一面需要哪种
   * 能力」说话。2026-08-16 线上实测:face-swap 落到 gpt-image-2,换脸请求
   * 被 OpenAI 的策略直接拒(PROVIDER_REFUSED),这一面点了必失败。
   *
   * 不在池里(未上架/下架)则忽略,回落池首项 —— 写死一个不存在的 id
   * 会让整面提交必被内核拒。
   */
  submitModel?: string;
  /**
   * 的 Fast/Ultra 是**两档真档位**(单价 10/20 分,mode 随体下发);我们
   * 兑现为两条真路由(fast=nano-banana 1、ultra=nano-banana 2),价签与
   * 实扣随档走。命中的 slug 不在池里(未上架)则忽略,回落 submitModel。
   */
  submitModelByMode?: Record<string, string>;
  /**
   * 勾上 = 逐条各发一个独立 job(各自的指令/幂等键/扣费),不是一张拼版图。
   * 价签同步 ×N。cameraType 用我们 segment 的词表(wide/close)。
   */
  anglePresets?: readonly CameraAnglePreset[];
  /**
   * `F="multi-view"===j; A=F?"":prompt`)。这些面的 prompt 是**我们的内部
   * 指令**不是用户输入,展示出来等于把实现细节印在产物上。
   */
  hidePromptOnResult?: boolean;
  /**
   * 面自带的隐含指令,键 = modeTabs 的 value(无模式的面用 `''`)。
   *
   * 这句话是**面的语义**而不是用户输入,所以不进表单、不进记忆快照,
   * 只在提交时补位(用户真填了 prompt 的面以用户输入为准)。
   */
  implicitPrompt?: Record<string, string>;
};
