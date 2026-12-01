/**
 * Video Suite(Create · Video 域)工具面契约。
 *
 * 与 image-suite 的 `ToolField` 是**两套** —— 图像域那套的每个 kind 都在处理
 * 「比例 / 张数 / 参考图 / multi-model」这几件图像专属的事,视频面要的是
 * 「一段视频进、一段视频出」外加时长与音轨。把两者合并意味着两边每个分支
 * 都要多问一句「现在是图还是视频」,那才是真正的重复。共用的部分(外壳
 * SuiteShell、资产库 AssetLibrary、生成占位卡 LiveGenerationCell、提交总线)
 * 一概复用,不另起炉灶。
 */

export type VideoCardIcon =
  /**
   * 而那张卡是 half:多一颗 40px 图标,标题就被挤成两行。
   */
  | 'none'
  | 'sliders'
  | 'layers'
  | 'brush'
  | 'magicStar'
  | 'videoPlay'
  | 'video'
  | 'rgbMode'
  | 'setting'
  | 'cube'
  | 'model';

/**
 * 声明式表单字段。每个 kind 对应一个受控控件(fields.tsx 逐个实现)。
 *
 * 与图像域同款纪律:控件只认 kind,不认工具 —— 面与面的差异全部落在数据里,
 * 渲染器里不出现 `if (tool.slug === …)`。
 */
/**
 * 上传槽喂给提交体的哪个键。
 *
 * 与 `pickerUpload.art`(空态插画)**刻意分开**:art 是长相,slot 是语义。
 * 实情,两者不该互相迁就。
 */
export type VideoSlot = 'video' | 'image' | 'audio';

/** pickerUpload 有货态 hover 钮(见 pickerUpload.filledActions)。 */
export type PickerFilledAction =
  | 'preview'
  | 'upload'
  | 'history'
  | 'replace'
  | 'remove';

/**
 * 选择卡浮层里一个参数的**落点**。
 *
 * - `core` —— 提交体一等字段(duration / resolution / aspectRatio),服务端
 *   表单还会按模型档位再夹一次(video-forms 的 cappedParams);
 * - `tool` —— 进 `toolParams`,键是中性语义名,端点方言由
 *   extensions/ai/fal/videos.ts 的方言表翻译。
 *
 * 没接内核能力的面(smart-shot)选了也提交不出去 —— 参数落点只在提交体
 * 组装时被读,capability 闸在它之前。
 */
export type VideoPanelParam =
  | { scope: 'core'; key: 'duration' | 'resolution' | 'aspectRatio' }
  | { scope: 'tool'; key: string };

/**
 * 分段钮组(Aspect ratio / Resolution / Mode …)、滑杆(Duration)、以及
 * 我们自己补的一种「静态说明位」(端点不吃该参数时,写真话而不是画假开关)。
 *
 * `model*` 三种是**模型驱动**节:选项/值域来自当前模型的真实档位
 * (video-decor 逐模型登记、fal OpenAPI 实证),不在 data.ts 里写死 ——
 * 写死的档位在切换模型后必然变成假话。
 */
export type VideoPanelSection =
  | {
      kind: 'segmented';
      param: VideoPanelParam;
      title: string;
      options: {
        label: string;
        value: string | number | boolean;
        description?: string;
        /**
         * 卡面上显示的短名(缺省 = label)。LTX 2.3 Retake 的 Replace Mode:
         */
        faceLabel?: string;
      }[];
      /** 缺省一行摆满;Upscale 的 4 档是 4 列。 */
      cols?: number;
      /** 选项上方画宽高比示意框(Output 的 Aspect ratio 那排)。 */
      ratioIcons?: boolean;
      /** 缺省 = options[0].value。 */
      defaultValue?: string | number | boolean;
    }
  | {
      kind: 'slider';
      param: VideoPanelParam;
      title: string;
      min: number;
      max: number;
      step?: number;
      /** 值的显示后缀(秒 → `5s`)。 */
      unit?: string;
      defaultValue: number;
    }
  /** 端点不吃该参数时的真话位:显示一个不可选的固定值(如 `Auto`)。 */
  | { kind: 'static'; title: string; value: string }
  /**
   * 时长滑杆,值域取当前模型 durations(gcd 步长,吸附到合法档)。
   * `defaultValue`:初始档想落在非首项时给(Smart Shot 默认 15s,而 wan
   * 的 durations 首项是 5)—— 不在当前模型档位里时静默回落首项。
   */
  | {
      kind: 'modelDuration';
      title?: string;
      defaultValue?: number;
      /**
       * 滑杆下那行「上限说明」(2026-08-31,Smart Shot)。只有声明了
       * `modePair` 的面能开:文案里的秒数取**高档那条模型的真实最大时长**
       * (不写死),已经在高档时只留一句陈述,在低档时后面跟一颗
       * `Switch to Pro` 直接切档。
       */
      proNote?: boolean;
    }
  /**
   * 分辨率分段钮,选项取当前模型 resolutions。
   *
   * 的分辨率是固定枚举、与 Video Mode 切到哪条模型无关。给了它,渲染器取
   * `options ∩ 当前模型档位`(交集,防「选得到但提交 422」),交集为空回落
   * 模型档位。`defaultValue`:初始档(在值域里才生效,否则回落首项)。
   */
  | {
      kind: 'modelResolution';
      title?: string;
      options?: string[];
      defaultValue?: string;
    }
  /**
   * 宽高比分段钮。选项按面取档:t2v 面读装饰的 `t2vAspectRatios`,i2v 面读
   * `i2vAspectRatios` —— 后者 2026-08-31 才通电,此前 i2v 面一律不摆这一节
   * 收 aspect_ratio)。两边都空 = 整节不摆。
   */
  | {
      kind: 'modelAspect';
      title?: string;
      /** 工具级固定档覆盖 + 初始档(语义同 modelResolution 的同名位)。 */
      options?: string[];
      defaultValue?: string;
    }
  /**
   * Video Mode 分段钮(2026-08-31,Smart Shot)。两档不是同一条模型的参数,
   * 而是**两条真模型**(见 VideoToolConfig.modePair):选 Standard 提交
   * seedance-2.0、选 Pro 提交 seedance-2.5,时长/分辨率档位跟着换。
   *
   * 工具没声明 modePair、或声明的两条里有一条不在注入的池里时,这一节
   * 整个不摆 —— 与 modelResolution 空档位同一纪律:宁可少一节,也不摆一个
   * 选了就提交不出去的假开关。
   */
  | { kind: 'modelMode'; title?: string };

/**
 * 选择卡的浮层声明。给了它,卡就能点开真浮层选值;不给,卡是纯展示
 *
 * `16:9 | 480p | 5s` 就是 Aspect→Resolution→Duration 三节的顺序)。
 */
export interface VideoCardPanel {
  /**
   * 浮层标题。缺省 = 卡名 —— 多数面两者同名;Smart Shot 的 Shot Plan 卡
   * 点开叫 `Shot Plan Detail`,那种面才声明这一位。
   */
  title?: string;
  /** 标题下的一行灰字(Shot Plan Detail 的「Choose how detailed …」)。 */
  subtitle?: string;
  /**
   * 拉成很扁的一条。
   */
  width?: number;
  /**
   * (FormRadioGroup)的紧凑壳:外壳 p-8 / r16、标题行 p-8 字 13/20 medium、
   * 选项组 r12 + 1px 描边、选项 px8 py10 gap4 —— 单节无描述 100 高、带描述
   * 120 高(宽仍由 `width` 给,320)。缺省 = 现行通用壳(p-20 / gap-16 /
   * 标题 14/20 semibold),Output 等多节浮层不受影响。
   */
  variant?: 'radio';
  /**
   * 选中一项即收起浮层(LQW-45:Upscale 的 Resolution / Frame Rate / Mode 三张单选卡,
   */
  closeOnPick?: boolean;
  sections: VideoPanelSection[];
}

/** 预设画廊里的一项(背景/灯光/风格共用一种形状)。 */
export interface VideoCardGalleryItem {
  id: string;
  /** 画廊里那行字,也是选中后的卡面值。 */
  label: string;
  /**
   * 缩略图的 R2 键(经 asset-url 拼媒体域;缺位 → 渐变占位块)。
   * `feedsReferenceImage` 的画廊里它还是**功能件**:选中项的这张图就是
   * 下发给端点的参考图(Replace Background 的 relit_cond_img_url)。
   */
  imageKey?: string;
  /** 选中后生效的提示词(写进输入框或直接作为提交 prompt,见 gallery 注)。 */
  prompt: string;
}

/**
 * 预设画廊(2026-08-18):Replace Background 的背景、Relight 的灯光、
 *
 * 与 `panel`(参数浮层)是两种交互,不揉在一起:panel 选的是端点参数的
 * 一个值,gallery 选的是一份「名字 + prompt(+参考图)」的组合。
 */
export interface VideoCardGallery {
  /** 模态标题(Background / Lighting / Style)。 */
  title: string;
  /** 网格首格摆 Upload 磁贴(用户上传自己的参考图;仅对吃图的画廊有意义)。 */
  upload?: boolean;
  /**
   * 摆 Presets|Creations|Uploads|Favorites 四个来源 tab(2026-09-01 批④,
   * (Background / Lighting);Restyle 那面未复量,不顺手全上。
   */
  sources?: boolean;
  /** 分组(背景单组无组名;灯光三组、风格八组带组名)。 */
  groups: { label?: string; items: VideoCardGalleryItem[] }[];
  /**
   * 选中项的图作为 `toolParams.referenceImageUrl` 下发。
   * Replace Background 独有:那张图就是「换成什么背景」,是必填参数。
   */
  feedsReferenceImage?: boolean;
  /**
   * 预填跟着换,用户可继续改)。没有输入框的面(Restyle)不用这个 ——
   * 它走卡上的 `feedsPrompt`(选中项的 prompt 直接作为提交 prompt)。
   */
  feedsPromptInput?: boolean;
}

export type VideoField =
  /**
   * 顶部模式 tab。**只有图卡一种皮**:每项 74 高 / r12 / 一张 56×28 缩略图
   * + 文案,active 紫渐变底。
   *
   * 此前那个 `variant: 'text'`(纯文字 40 高)于 2026-08-17 复量后删除 ——
   */
  | {
      kind: 'modeTabs';
      options: {
        value: string;
        label: string;
        /** 切 tab 即切路由时给;不给则原地换 fieldsByMode */
        href?: string;
        thumb?: string | null;
        /**
         * switchx 三面的玻璃图标用)。给了就走 `absolute max-w-none` + 这组
         */
        thumbCrop?: {
          height: string;
          left: string;
          top: string;
          width: string;
        };
      }[];
      active: string;
    }
  /** 模型卡:左 40×40 厂商图标 + `Model` / 模型名 + ArrowRight */
  | { kind: 'modelCard' }
  /**
   * 视频上传区(9 面同款)。空态 = Video 图标叠 Add + 两行文案。
   * `hint` 是标题下那行灰字(格式/体积/时长限制),逐面不同,不给则不渲染。
   */
  | {
      kind: 'videoUpload';
      title: string;
      hint?: string;
      /** 接在空态 `choose from History` 后的限制短句(`up to 30s`),见 fields.tsx。 */
      historySuffix?: string;
      height?: number;
      /**
       * 源视频时长硬上限(秒)。选片/上传时前端探测 metadata,超限直接拒收
       * 并报人话 —— 否则要等供应商 422(Extend 实测:15s 成片被 grok 拒,
       * 积分退款但用户白等一轮)。探测失败(跨域/超时)放行,供应商仍兜底。
       */
      maxDurationSeconds?: number;
      /**
       * 源视频时长下限(秒)。与上限同一道闸(2026-09-01,批④):kling o1
       * edit 收 3–10s、grok extend 收 2–15s,只闸上限时太短的片照收照扣费,
       * 到供应商才 422。
       */
      minDurationSeconds?: number;
      /**
       * 源视频体积上限(字节)。在**上传前**按 `file.size` 拦(2026-09-01,
       * 批④):此前 hint 写着「200MB max」却没有任何体积闸,超限片白走一轮
       * 直传 + 供应商拒单。History 选的旧素材不过这道(拿不到 File 对象,
       * 供应商仍兜底)。
       */
      maxFileBytes?: number;

      maxSide?: number;
      /**
       * 源视频最短边下限:Kling O1 / Kling 3.0 Omni
       * least Npx.`;探测失败放行,同上。
       */
      minSide?: number;

      maxSideMessage?: string;
      /**
       * hint 里的「MP4/MOV」同源);grok extend 端点只吃 MP4,那一面收窄成
       * `.mp4`。此前写死 `video/*`,文件框列得出 mkv/webm 而端点不吃。
       */
      accept?: string;
    }
  /**
   * 双/三入口上传区(Motion Sync / Lip-Sync / Replace Character)。
   * 空态居中显示插画 + 主副标题;hover 时框内浮出 `entries` 那几个入口钮。
   */
  | {
      kind: 'pickerUpload';
      title: string;
      /** 标题下的副题(灰字一行) */
      caption?: string;
      /**
       * 入口在不同面用不同图(motion/replace-character 的 Upload Image 用
       * 通用 upload 图,lip-sync 的 Upload image 用 image 专属图 ——
       */
      entries: {
        value: string;
        label: string;
        sub?: string;
        thumbKey?: string;
      }[];
      /** 空态主标题 */
      emptyTitle: string;
      /** 空态副标题 */
      emptyHint: string;
      /** 空态插画:人像 / 视频 / 图片 / 音波 */
      art?: 'character' | 'video' | 'image' | 'audio';
      /** 空态插画贴图键覆盖(R2 稳定键;缺省按 art 用共享插画,见
       *  fields.tsx 的 DEFAULT_ART_KEY)。 */
      artKey?: string;
      /**
       * 缺省 120×56 —— 其余面按旧值,别一刀切。
       */
      artWidth?: number;
      artHeight?: number;
      height?: number;
      /**
       * 入口钮排布。缺省按 `ceil(n/2)` 分两行(2 项各占一整行、3 项 2 + 1,
       * 都是 Choose Audio‖Record Audio 并排 323×64 / 238×64;Lip-)。
       */
      entryLayout?: 'row';
      /** 这一槽喂给提交体的哪个键(见 VideoSlot);缺省按 `art` 猜。 */
      slot?: VideoSlot;
      /**
       * 音频槽的时长区间(秒)。三个消费方读同一份数(2026-08-31,批④):
       * 录音弹框的 `${min}s–${max}s available` 副题、落槽后的超限判定
       * 原话)、提交前的资金闸(超限不提交 —— 供应商 422 时钱已扣)。
       * `maxByResolution`:上限随分辨率卡收窄的模型(omnihuman 1080p 档
       * 端点只收 <30s)按当前 resolution 覆盖 max。
       */
      audioConstraints?: {
        min: number;
        max: number;
        maxByResolution?: Record<string, number>;
        /**
         * 上限随 Mode 卡(videoMode)收窄:LTX 2.5 A2V 的 Pro 端点只收 ≤10s
         * 音频、Fast 收 20s(0085)。键 = videoMode 的值(standard | pro)。
         */
        maxByMode?: Record<string, number>;
      };
      /**
       * choose an audio file」+ History 链),点击/拖放直传,有货态是波形播放
       * 瓦片(audio-suite 的 AudioPlayerTile)。缺省是插画 + hover 入口钮的
       * 形态(Motion Sync / Lip-Sync)。
       */
      variant?: 'dropzone';
      /** dropzone 直传的 accept 串(缺省 `audio/*`)。 */
      accept?: string;
      /**
       * 原话拒收。`partialMaxSeconds` = Character Orientation 切到 Partial
       * (characterOrientation='image')时的时长上限(kling 3–10s),hint
       * 文案与判定都随它切。
       */
      videoConstraints?: {
        minSeconds: number;
        maxSeconds: number;
        partialMaxSeconds?: number;
        minSide?: number;
        maxSide?: number;
      };
      /**
       * 体积上限(字节;LQW-167)。与 videoUpload 同名字段同一判据
       * (`mediaUploadSizeRejection`,和中转通道上限取小):选完文件本地先判,
       * 超限就地拒收,不让文件白走一趟直传。只有声明了 `videoConstraints` 的
       * 视频参考槽用得上(Motion Sync 动作参考槽 100MB)。
       */
      maxFileBytes?: number;
      /**
       * 有货态 hover 右上那排钮(按声明取,渲染顺序固定 preview → upload →
       * history → replace → remove)。缺省沿用旧行为:图片 Expand preview /
       * Upload / History / Remove 四颗、视频 Upload / History / Remove 三颗。
       * 主体槽三颗 preview / replace / remove、3-4 参考片槽
       * Replace 开同一只隐藏 input[type=file]。
       */
      filledActions?: readonly PickerFilledAction[];
    }
  /**
   * 并排双参考卡(Smart Shot 的 Characters & Objects ‖ Environment)。
   * 每张卡右上角是 `0/N` 计数,底部一行 `History` 下划线入口。
   */
  | {
      kind: 'refPair';
      title: string;
      optional?: boolean;
      cards: { value: string; label: string; max: number; art: string }[];
    }
  /** 提示词框 */
  | {
      kind: 'prompt';
      /** 空串 = 不渲染标题行(Motion Sync 那面的 prompt 没有标题) */
      title: string;
      placeholder: string;
      optional?: boolean;
      /**
       * (motion-sync 的并卡 prompt 一直在)。
       */
      requiresHostValue?: boolean;
      /**
       * 投放区与 prompt 裹在 `bg-…-sunken rounded-xl border` 的盒里,投放区
       * prompt 没有这层框,缺省不包。
       */
      hostFrame?: boolean;
      /**
       * Retake 的 `Select the shot range …`、Grok 的 `Use xAI's Grok …`)。
       * 缺省不摆。
       */
      caption?: string;
      /**
       * 某个 toolParams 取某值时提示词可空(LQW-38:LTX 2.3 Retake 的
       * !==n&&!o?.trim()`)。服务端同一条规则在 video-forms 的
       * buildEditVideoForms。缺省 = 按面级 promptRequired。
       */
      optionalWhen?: { param: string; value: string };
      /** 标题行右侧 Maximize(展开)按钮 */
      maximizable?: boolean;
      /** 标题行右侧 Multi-shot 开关(仅 Frame to Video) */
      multiShot?: boolean;
      /** 工具条左侧的 Camera / Scan / Magicpen 三件套 */
      promptTools?: boolean;
      /**
       * `false` = 三件套里**不摆 Camera 钮**(与其后的分隔线),Scan /
       * 形态(decor.t2vCameraPolish,model-fields 变形时落到这里)。
       */
      cameraTool?: boolean;
      /** Current icon-only toolbar with optional brand-kit action. */
      compactTools?: boolean;
      /**
       * Grok / LTX 2.3 Retake 的 Actions 只有 ImageToPrompt + ClearPrompt。
       * 缺省 = 摆(现行为)。
       */
      enhanceTool?: boolean;
      /**
       * Enhance 钮要等**起始帧就位**才可点:
       * `Upload a start frame to enhance the prompt`。缺省 = 不挡(现行为)。
       */
      enhanceNeedsStartFrame?: boolean;
      /** 工具条右侧 Auto Polish 开关 */
      autoPolish?: boolean;
      /** 工具条右侧字数 `N / max` */
      counterMax?: number;
      /** 预填正文(Replace Background / Relight Video 两 tab 实测有) */
      preset?: string;
      /**
       * 工具条上的 `Prompt Examples` 按钮 + 一键填入的模板(2026-09-01 批④,
       * 点条目把 value 整段灌进输入框。缺省不摆。
       */
      examples?: { id: string; label: string; value: string }[];
      /**
       * 文本区渲染成**独立输入面**:深一档的底(#101112)+ 一圈描边,
       *
       * 缺省(false)是裸文本区 —— 直接铺在卡底色上(Text to Video 的
       * prompt 与参考图卡本来就是同一块连续的卡,再套一层描边会多出一条
       * 卡中卡的边界)。2026-09-01 复量补充:Edit Video(kling/gemini/wan
       * 时,渲染器把两者裹进同一层框(见 workbench 并卡分支),别各自带框。
       */
      inset?: boolean;
      /**
       * **纯输入框**外观:不摆工具条(连清空钮也没有),框 `min-h 120 /
       * `min-h-[120px] text-[15px] leading-[22px] px-[6px] py-[4px]
       * rounded-[14px] mt-[12px]`,2026-09-24 读)是提示词套件里单独的
       * 输入件,不带 ClearPrompt。缺省(false)仍是带工具条的共用外观。
       */
      plain?: boolean;
      /**
       * Body / Face 表单的 `min-h-[120px] text-[15px] leading-[22px]`,工具条
       * 照旧。缺省 = 现行为(可写区最小高 100、字号 13 / 行高 20)。
       */
      inputSize?: 'lg';
    }
  /**
   * 参考图区(Text to Video 那面的 `Add visual references`)。
   * 粉描边卡 + `Optional` 徽章 + 右上 `0/max` + 一行格式限制。
   */
  | {
      kind: 'reference';
      /** Separate media tiles, as observed on current Create Video. */
      layout?: 'tiles';
      title: string;
      /**
       * 标题下那行灰字(Edit Video 的 `Add up to 4 elements in total`,
       */
      caption?: string;
      label: string;
      hint: string;
      max: number;
      optional?: boolean;
      /**
       * 分两套:能收视频/音频的叫 `Upload Media`、只收图的叫 `Images`;第二颗
       * 按能不能选世界分 `Characters` / `Characters & Worlds`。真值在
       * video-decor 的 `refSourceLabels`。
       */
      sourceLabels?: { media: string; entity: string };
      /** 标题行右侧 Maximize */
      maximizable?: boolean;
      /**
       * 也收视频参考(2026-08-18,Reference Video 面):History 弹层放行
       * references in total」的语义),提交时按扩展名分流(见
       * VideoToolConfig.videoRefsParam)。
       */
      acceptVideo?: boolean;
    }
  /**
   * 起止帧双格(Frame to Video 独有)。两格中间悬浮一颗 ArrowSwap 交换钮;
   */
  | {
      kind: 'frameSlots';
      layout?: 'reference';
      title: string;
      /** 标题右侧的 `Optional` 小标(LTX 2.5 A2V:起始帧可选,0085)。 */
      optional?: boolean;
      startLabel: string;
      /**
       * `Set start frame`,标题也跟着变)—— 交换钮一并不摆。
       * 逐模型的真值在 video-decor 的 `endFrame`,由 model-fields 变形写入。
       */
      endLabel: string | null;
    }
  /** 遮罩选择块(VFX 的 `Areas to Keep`) */
  | {
      kind: 'maskPicker';
      title: string;
      label: string;
      hint: string;
    }
  /**
   * 「AI 生成 或 上传」双卡块(VFX 的 `Target Look of Output`)。
   */
  | {
      kind: 'targetLook';
      title: string;
      caption: string;
      footer: string;
    }
  /** 社区样本条(Lip-Sync 的 `Sample characters`,单行横滚 6 张) */
  | {
      kind: 'sampleStrip';
      title: string;
      count: number;
      /** 从第几张起带视频角标(实测后 3 张) */
      videoFrom?: number;
      /**
       * 样例素材(R2 稳定键)。给了就渲染真缩略图,**点击把素材(key 指向
       * 的原件)带进前面最近的主体槽**;缺位退化纯色块。素材按 docs/development.md
       * R2 —— 引用的必须是我们的键,禁止热链外站。
       */
      samples?: {
        /** 点击带入的原件键(图或视频)。 */
        key: string;
        /** 缩略图键;缺省时图用 key 本身、视频取 CF 帧。 */
        thumbKey?: string;
        video?: boolean;
      }[];
      /** 视频角标时长文案(素材的真实时长)。 */
      duration?: string;
    }
  /**
   * (Output / Resolution / Mode / Quality / Style / Strength / Frame Rate /
   * Sheet Quality / Character Orientation / Video Mode / Background / Lighting)。
   */
  | {
      kind: 'selectCard';
      title: string;
      /**
       * reference background / lighting:标题与挑选行是**同一张卡的上下
       * 两段**,行本身再套一层抬高胶囊)。缺省 = 裸卡。与独立的
       * `sectionTitle` 字段不同 —— 那个是真的卡外裸标题(Replace
       * Character 的 Settings)。
       */
      section?: string;
      value: string;
      icon?: VideoCardIcon;
      /**
       * - `true` —— 图标位照常放 `icon`,**值左侧**再插一个 32×32 缩略
       *   (Restyle 的 Style:🖌 + 样式缩略 + `Blocky LEGO design`);
       * - `'lead'` —— **缩略图就占图标位**,值旁边什么都不放
       *   (Replace Background 的 Background、Relight 的 Lighting)。
       *   这一档不渲染 `icon`。
       */
      swatch?: boolean | 'lead';
      /** 与相邻 selectCard 同行各占一半 */
      half?: boolean;
      /**
       * 点开后的设置浮层(分段钮/滑杆/静态位;见 VideoCardPanel)。
       * 宁可不开浮层也不画一排点了没效果的假选项。
       */
      panel?: VideoCardPanel;
      /** 点开后的预设画廊大模态(背景/灯光/风格;与 panel 互斥,gallery 优先)。 */
      gallery?: VideoCardGallery;
      /**
       * 这张卡的值**当 prompt 用**(该面没有 prompt 输入框时)。
       *
       * Resolution 三张卡,没有任何文字输入 —— 而我们接的 `decart/lucy-restyle`
       * 把 prompt 标成必填。此前的结果是 UI 上根本填不出 prompt,提交必然被服务
       *
       * 走数据标记而不是在渲染器里认 slug:下一个「只有预设、没有输入框」的面
       * 照样是加一行数据的事。
       */
      feedsPrompt?: boolean;
    }
  /**
   * 开关行:左图标 + 「标题 / On·Off」两行 + 右 Switch。
   *
   * 状态字**不是可选项**(2026-08-17 复量):实测四面全有,且一律在标题
   * 下方 —— 它就是这张卡的「值」,与 selectCard 的值同一个位。此前那个
   * `showState` 开关删了,一个只有一种取法的形态不该留一个能取错的旋钮。
   */
  | {
      kind: 'switchRow';
      label: string;
      value: boolean;
      /** `lips` = Dub Video 的 Lip Sync 行(LQW-110,自绘嘴唇)。 */
      icon?: 'volume' | 'audio' | 'trim' | 'sparkle' | 'lips';
      half?: boolean;
      /**
       * 值行文案覆盖(缺省 = On/Off)。Motion Sync(dreamactor)的 Trim
       * Transition 卡值行是固定说明句 `Crop 1s intro transition`(2026-08-19
       * 实测),不随开关变 —— 开关状态由右侧 Switch 本身表达。
       */
      valueLabel?: string;
      /**
       * 开关值的 toolParams 落点(中性语义名,方言表翻译;2026-08-19,0047)。
       * 缺省 = 纯形态开关不进提交体(接内核能力前的旧面就是这样)。Motion
       * Sync 的 Keep Original Sound(kling `keep_original_sound`)与 Trim
       * Transition(dreamactor `trim_first_second`)靠它通电。
       */
      param?: string;
    }
  /** 纯区块标题(Replace Character 的 `Settings`) */
  | { kind: 'sectionTitle'; title: string }
  /**
   * 多选语言(LQW-110,Dub Video 的 `Target language`):区块头 `title (n/M)` +
   * 右上一颗开侧板的箭头钮;空态是整行 `Choose language` 钮,有选中时换成芯片墙;
   * 侧板贴左栏右缘(与画廊侧板同一只外壳),首行全选 / 全清,其下 M 行复选。
   *
   * 先后无关。落点:`param` 进 toolParams;`fanOut` = 按选中项扇出成多单 ——
   * 每单的 toolParams[param] 是那一项的 value,条数(与价签乘数)= 选中数,
   * 不走数量步进器。选中数为 0 视同缺主输入(钮灰;quietUntilReady 时不出数字)。
   */
  | {
      kind: 'languagePicker';
      title: string;
      /** 可选项(value = 提交码;图标按 value 取,见 language-flags.tsx)。 */
      options: readonly { value: string; label: string }[];
      /** toolParams 落点。 */
      param: string;
      /** 按选中项各出一单(见上)。 */
      fanOut?: boolean;
      /** 空态整行钮文案(`Choose language`)。 */
      chooseLabel: string;
      /** 侧板首行(`All language`)。 */
      allLabel: string;
      /** 侧板底部灰字。 */
      footer?: string;
      /** 右上箭头钮的 aria-label。 */
      openLabel: string;
    }
  /**
   * 时间段选择(LQW-38,LTX 2.3 Retake 的 `Select Time Range to Retake`):
   * 一根双柄滑杆(0.1 s 步长)+ 两端读数 + 有片时上方两格 Start / End 预览帧。
   * 值域取本面第一个 videoUpload 槽里源片的真实时长;槽空时整根禁用。
   *
   * 落点:核心 duration(提交体一等字段、也是计价秒数)= ceil(选段秒数);
   * `startParam` / `spanParam` 进 toolParams(起点一位小数 / 精确选段秒数),
   * fal 方言在 extensions/ai/fal/videos.ts 翻译。
   */
  | {
      kind: 'retakeRange';
      title: string;
      /** 两柄最小间距(秒;fal duration 下限 2)。 */
      minSpan: number;
      /** 选段最长(秒;fal duration 上限 20)。 */
      maxSpan: number;
      /** 步长(秒);缺省 0.1。 */
      step?: number;
      /** 起点的 toolParams 键。 */
      startParam: string;
      /** 精确选段秒数的 toolParams 键。 */
      spanParam: string;
    };

export type VideoToolConfig = {
  slug: string;
  /** banner 标题 + 域页卡片名 */
  label: string;
  /** 域页卡片名(过长由 CSS truncate,不改文案) */
  cardLabel?: string;
  /** Current tool banner and shared tool picker. Absent = legacy header. */
  toolHeader?: { domain: 'video'; contentInset: number };
  /** banner 右侧那颗 ⓘ。Edit Video 实测**没有**,故可关。 */
  tutorials?: boolean;
  /**
   * 视频 + 一颗 Watch Tutorials」;`blurb` 是那句简介,`demoKey` 是演示片的
   *
   * 两位都缺时这一层退回一句「教程还没上」的实话 —— 不编工具简介,也不摆
   * 一块空的视频位。
   */
  tutorialTip?: {
    blurb: string;
    demoKey?: string;
    hideWatch?: boolean;
  };
  /** 面级默认模型显示名(无 Model 卡的面不给) */
  modelName?: string;
  /** 模型卡左侧厂商图标键(provider-icons 的 key) */
  modelIcon?: string;
  /** 数量步进器 [默认值, 上限];缺省则该面无数量控件 */
  count?: [number, number];
  /**
   * 提交条落位。缺省 = sticky 吸底 + 模糊;`inline-submit` = 内容列最后一项、
   * 静态定位、下方留白(Restyle Video 实测形态)。
   */
  panelLayout?: 'inline-submit';
  /**
   * 连续的设置卡(selectCard/switchRow)收进一层面板外壳(motion-sync:
   */
  settingsShell?: boolean;
  /**
   * 双提交按钮(Smart Shot 独有:左 `Preview Shot Plan` 浅底、右 `Create Video` 粉)。
   */
  submitPair?: {
    secondary: { label: string; credits: number };
    primary: { label: string; credits: number };
  };
  /**
   * Video Mode 两档 → **两条真模型**(2026-08-31,Smart Shot)。
   *
   * `byte-plus-seedance-2:text2video` / `…-2-5:…`),两档的时长上限
   * 15s / 30s 正是这两条端点各自的真实包络 —— 我们池里两条都在,所以
   * 这不是装饰开关:选哪档,提交就打哪条 canonical,价签跟着那条走。
   *
   * 与 `VideoModelDecor.proSlug` 的 Mode 卡不是一回事:那个是同一条模型的
   * 高档**影子条**(不进选择器);这里是池里两条各自上架的模型。
   *
   * 两条里有一条没投影进来(下架/缺价/不在该池)时整节不摆,面回落成
   * 单模型面 —— 不摆选了必 400 的档。
   */
  modePair?: {
    standard: { label: string; slug: string };
    pro: { label: string; slug: string };
  };
  /** 单提交按钮的价签;不给则按钮不显数字(必填未满足的面实测无数字) */
  credits?: number;
  fields: VideoField[];
  /**
   * 逐**模式 tab** 字段覆盖(键 = `modeTabs.options[].value`)。整表替换,
   * 与 image-suite 的 `fieldsByMode` 同一语义:命中即用,查不到回落 `fields`。
   */
  fieldsByMode?: Record<string, VideoField[]>;
  /**
   * 切模式 tab(跳路由)时把已填的表单值经 handoff 带去目标面(2026-09-01
   * 值全保留;我们是三条路由,此前一切换视频/prompt 全清。开了这个,tab
   * 点击先 stashHandoff(源视频/用户改过的 prompt/遮罩/Target Look)再
   * 导航,目标面 mount 时 consumeHandoff 回填。只在三面共用高度重合字段表
   * 的家族上开 —— 别的 tab 家族(Frame‖Text 等)归各自的账,不顺手全上。
   */
  tabSwitchKeepsForm?: boolean;
  /**
   * 逐**模型**字段覆盖(键 = canonicalModelId;2026-08-19,0047)。整表替换,
   * 查不到回落 `fields`。Motion Sync 用:kling 两条(缺省表)有 Keep Original
   * Sound / Character Orientation / Video Mode,wan 条是 Motion Sync Style,
   * dreamactor 条是 Trim Transition 且**无 prompt**(端点 schema 没有,不留
   * 骗人的输入框)—— 同一面、逐模型三种形态,靠数据分叉,渲染器不认模型名。
   * 优先级低于 fieldsByMode(有模式 tab 的面模式先说话)。
   */
  fieldsByModel?: Record<string, VideoField[]>;
  /**
   * 这一面接哪条内核能力。**只有登记了的面才允许提交** ——
   * 未登记(undefined)的面 Generate 恒 disabled 并在按钮下给一行灰字。
   *
   * 纪律来源:face-swap 曾因落到无该能力的模型「点了必失败」,用户已经付过钱
   * 才发现。宁可按钮不能点,也不做假提交。
   *
   * 尾段(`.` 之后那一段)就是选路依据:`model_provider_route.constraints`
   * 里含它才算命中。清单见 config/tools/video-forms.ts 的 VIDEO_TOOL_SPECS
   * 与迁移 0032。
   */
  capability?: string;
  /**
   * 提交必需的主输入。缺件时 Generate 置灰并在按钮下说清**缺哪一样**。
   *
   * 与 `config/tools/video-forms.ts` 的 `VIDEO_TOOL_SPECS.needs` 重复声明,
   * 这是**故意的**:那边是服务端闸(直接打 API 的请求也要兜住),这边只是
   * 提前置灰。前端不能 import 那张表 —— 它挂着 video-catalog 的
   * `server-only`,拖进客户端包会当场炸。两处不一致的后果是「按钮能点但
   * 提交被拒」,而不是白扣费。
   */
  needs?: readonly VideoSlot[];
  /**
   * 逐**模型**主输入覆盖(键 = canonicalModelId;2026-08-19,0048)。
   * Lip-Sync 池里 aurora/kling-avatar/omnihuman 吃 image+audio,白牌与
   * kling-lipsync-v1 吃 video+audio —— 命中即用,查不到回落 `needs`。
   * 服务端的同一份事实在 video-forms 的 LIPSYNC_NEEDS_BY_MODEL(前端
   * 不能 import 那张表,理由同 `needs` 注)。
   */
  needsByModel?: Record<string, readonly VideoSlot[]>;
  /**
   * 主体类型 ↔ 模型的自动切换。
   * 图片模型面放视频 → 自动切到 `video` 那条(Kling Lipsync V1),视频模型面放
   * 素材保留;从选择器切到不吃当前主体类型的模型时主体清空、音频保留。
   * 键 = canonicalModelId。声明了它的面,`slot` 不匹配的素材不再转帧图落槽。
   */
  subjectSwitch?: { image: string; video: string };
  /**
   * 主输入没齐时钮**不带价签**、钮下也**不摆**「Add … to continue.」那行
   * `Generate ✨`,下面什么都没有,齐了才出 `✦90`)。Motion Sync / Replace
   * Character / Edit Video 同款:空态与缺件时灰钮无数字。
   */
  quietUntilReady?: boolean;
  /**
   * 钮下**不摆**缺件(`Add … to continue.`)与缺提示词两行,价签照旧、钮照旧灰
   * quietUntilReady 不同,它不藏价签。缺省 = 摆(现行为)。
   */
  quietMissingHint?: boolean;
  /**
   * quietUntilReady 的逐模型例外(键 = canonicalModelId,按池里的父条判):
   * 这些模型只要按秒池的秒数已探出,即使还缺别的主输入也出价签(钮照旧灰)。
   */
  priceWhileMissingModels?: readonly string[];
  /**
   * 源片槽空时的价签秒数:
   * HappyHorse 按 `秒 ?? 5` 算、其余按秒模型报 0。声明了的模型在主输入没齐时
   * 钮上出 `每秒价 × 该秒数`(0 也照出),钮照旧灰、钮下仍无字;没声明的模型
   * 走 quietUntilReady 的现行为(无数字)。
   */
  emptyPriceSeconds?: Record<string, number>;
  /**
   * saveForm 存该模型的表单值、切入时恢复该模型的缓存;共享的只有 prompt /
   * 参考 / 源片等工具级参数。键 = switchRow.param 或浮层节的 param.key。
   * 第一次进某模型用它自己的默认(开关按声明值、Output 取声明默认)。
   * 缺省 = 现行为(按字段下标保留)。
   */
  modelScopedParams?: readonly string[];
  /**
   * `max(ceil(d), 10)`)。按秒计价面的计费秒数 = max(探出秒数, 下限),同一个数
   * 作为提交体 duration —— 服务端 video-forms 的 spec.minBillableSeconds 同值。
   */
  minBillableSeconds?: number;
  /**
   * 源片秒数必须探出才许提交(LQW-110):探不出时钮灰、不按上限报价,点击
   * 缺省 = 现行为(探不出按该能力上限报价并放行,与内核 fail-closed 同数)。
   */
  requireProbedSeconds?: { message: string };
  /**
   * 面级固定参数,键是**中性语义名**(`relightMode` / `maskPrompt` /
   * `upscaleFactor` …),端点方言由 `extensions/ai/fal/videos.ts` 的方言表翻译。
   *
   * 现在只有一个用处,但那个用处是刚需:Replace Background 与 Relight Video
   * 共用同一条模型(`fal-ai/lightx/relight`),**靠 `relightMode` 分档** ——
   * 'bg' 换背景、'ic' 重打光。没有这一位,两个面提交出去是同一件事。
   */
  toolParams?: Record<string, unknown>;
  /** 提交用的工具段(formId 前半);缺省 = slug */
  formTool?: string;
  /**
   * 端点把 prompt 标成 required 的面(2026-08-18)。与服务端
   * VIDEO_TOOL_SPECS.promptRequired 是同一份事实的两处登记(理由同 needs
   * 的注:前端不能 import 那张表)。置真 = prompt 空时 Generate 置灰并
   * 提示,而不是让服务端 422 挡回一个亮着的按钮。
   */
  promptRequired?: boolean;
  /**
   * Smart Shot 的两段式流程(2026-08-18)。置真 = submitPair 的左钮跑
   * 「分镜预约」(LLM 出导演词 + 提交一张 director's sheet 预览图),右钮
   * 用导演词(没预约过就先预约)提交 t2v。这是**数据字段分叉**,不是按
   * slug 分叉 —— 下一个两段式面照样是加一行数据的事。
   */
  shotPlan?: boolean;
  /**
   * 参考图数组的 toolParams 落点(2026-08-18,Reference Video 用)。
   *
   * 声明了它,提交时把收集到的参考图(`sourceImages`)以该键放进 toolParams
   * 而**不再**作为 `imageUrls` 一等字段送出 —— lane 的 imageUrl 是单值语义
   * (首图即起始帧),而 ref2v 端点要的是 `reference_image_urls` 数组,两种
   * 语义不能共用一个键。方言翻译照旧在适配器。
   */
  refsParam?: string;
  /**
   * 参考**视频**数组的 toolParams 落点(acceptVideo 的 reference 字段选中的
   * 视频按扩展名分流到这里;wan ref2v 的 `reference_video_urls`)。
   */
  videoRefsParam?: string;
};
