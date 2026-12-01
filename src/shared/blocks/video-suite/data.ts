import { isToolAvailable } from '@/config/tools/availability';
import { TOOL_CATALOG } from '@/config/tools/catalog';
/**
 * Video Suite 14 工具面的**声明表**。
 *
 * 与 image-suite/data.ts 同一职责与同一纪律:面与面的差异全部落在这份数据里,
 * 渲染器(workbench.tsx)只认 `field.kind`,从不认 slug —— 第 15 个面上线时该
 * 改的是这个文件,不是渲染器。
 *
 * 提交能力(`capability`)**15/15 面已登记**(2026-08-18 起,含第 15 面
 * Reference Video):`animate-video` → `video.i2v`、`create-video` →
 * `video.t2v`,其余各接一条专属能力(迁移 0032/0038/0040)。最后三面的
 * 开闸经过(此前故意不登记的原因与解法)写在各自那条上:
 * - `smart-shot`      两段式 → LLM 分镜 + create-image sheet + t2v;
 * - `replace-background` → 预设画廊供图(video-presets.ts);
 * - (VFX 与 Reference Video 两面随阿里系模型下架关停,LQW-302 2026-10-22。)
 *
 * 不登记 = Generate 恒 disabled 且绝不发请求(见 types.ts 的 `capability` 注)。
 * 纪律来源:face-swap 曾因落到无该能力的模型「点了必失败」,用户已经付过钱才
 * 发现。宁可按钮不能点,也不做假提交。
 *
 * 2026-08-18:选择卡**通电**(此前 14 面的设置卡全是点了没反应的死控件)。
 * 参数的卡(lip-sync Quality / replace-character Resolution / restyle
 * Strength)保持纯展示并在各自条目上写明原因 —— 宁可点了不开,也不画一排
 * 选了没效果的假选项。upscale 的 Frame Rate 卡曾在此列(FlashVSR 没有帧率
 * 参数),2026-09-29 换 BytePlus vCube(0104,LQW-45)后是真卡(target_fps)。
 */
import { appHomeAsset } from '@/shared/blocks/home/assets';
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import {
  VCUBE_UPSCALE_DEFAULT_FRAME_RATE,
  VCUBE_UPSCALE_DEFAULT_RESOLUTION,
  VCUBE_UPSCALE_FRAME_RATES,
  VCUBE_UPSCALE_RESOLUTIONS,
} from '@/shared/blocks/image-suite/video-decor';
import { DUB_LANGUAGES } from '@/shared/contracts/dub-languages';
import {
  FLUX_EXTEND_MAX_BYTES,
  MEDIA_UPLOAD_MAX_BYTES,
} from '@/shared/lib/upload-limits';

import type { VideoField, VideoToolConfig } from './types';
import {
  VIDEO_BG_PRESETS,
  VIDEO_LIGHT_GROUPS,
  VIDEO_RESTYLE_GROUPS,
} from './video-presets';

/* ------------------------------------------------------------------ *
 * 复用片段
 *
 * 抄第二遍就抽常量:同一串实测文案散落在多面时,漏改一处就是一处静默的
 * 像素级偏差,而这种偏差没有测试会抓。
 * ------------------------------------------------------------------ */

const EDIT_VIDEO_TITLE = 'Choose a video to edit';

/** 「上传图 / 挑角色」这一对入口在 3 面复用(大小写逐面不同,故不并成一个)。 */
const CHARACTER_EMPTY_TITLE = 'Add image or Character';
const CHARACTER_EMPTY_HINT = 'Use an image or one of your saved characters.';

const REPLACE_CHARACTER_SUBJECT_FIELD: VideoField = {
  kind: 'pickerUpload',
  title: 'Pick the new character',
  entries: [
    {
      value: 'upload-image',
      label: 'Upload image',
      thumbKey: 'suite/presets/upload-art/upload.webp',
    },
    { value: 'pick-character', label: 'Pick a Character' },
  ],
  emptyTitle: CHARACTER_EMPTY_TITLE,
  emptyHint: CHARACTER_EMPTY_HINT,
  art: 'character',
  artKey: 'suite/presets/upload-art/replace-character.webp',
  artWidth: 106,
  artHeight: 56,
  // 的槽是 Expand preview / Replace / Remove;两面共用本常量,一起变。
  filledActions: ['preview', 'replace', 'remove'],
};

/**
 * 「只此一档 720」的静态分辨率卡(、Motion Sync 账本
 * 不给 panel(渲染成静态行、点了不开浮层)、不给 param(端点没有 resolution
 * 字段,多发一个键可能 422 而钱已扣)。1080 缺口各自留在账本的供应商缺口行。
 * 卡面值逐面写真话:Replace Character 端点钉 720p,写 '720p';Motion Sync 白牌
 * half 用于与同行另一张半卡并排。
 */
function singleTier720ResolutionCard(opts: {
  value: '720p' | 'Auto';
  half?: boolean;
}): VideoField {
  return {
    kind: 'selectCard',
    title: 'Resolution',
    value: opts.value,
    ...(opts.half ? { half: true } : {}),
  };
}

/* Motion Sync 的三个共享字段(0047 起该面按模型分叉出三张字段表,主体/动作*/

const MOTION_SUBJECT_FIELD: VideoField = {
  kind: 'pickerUpload',
  title: 'Character to animate',
  caption: "This character will copy the movement of the clip below.",
  entries: [
    {
      value: 'upload-image',
      label: 'Upload Image',
      thumbKey: 'suite/presets/upload-art/upload.webp',
    },
    { value: 'pick-character', label: 'Pick a Character' },
  ],
  emptyTitle: CHARACTER_EMPTY_TITLE,
  emptyHint: CHARACTER_EMPTY_HINT,
  art: 'character',
  artWidth: 106,
  artHeight: 56,
  // 有货态 hover 三颗。
  filledActions: ['preview', 'replace', 'remove'],
};

/**
 * 动作参考视频槽。时长区间逐模型不同(kling 3–30s 且 Partial 档收窄到
 * `MP4/MOV, 100MB max. ${min}–${max}s, 340–3850px per side`,2026-08-31
 * 落槽时前端真校验(见 workbench),不是只写在灰字里。
 */
function motionReferenceField(constraints: {
  minSeconds: number;
  maxSeconds: number;
  partialMaxSeconds?: number;
}): VideoField {
  return {
    kind: 'pickerUpload',
    title: 'Motion reference',
    caption: 'A clip whose movement the character will follow.',
    entries: [
      // `imageUrl:UPLOAD_IMAGE_CONFIG.upload,title:"Upload video"`),
      // video 专属图是 lip-sync 主体槽那颗 —— 数据覆盖语义映射。
      {
        value: 'upload-video',
        label: 'Upload video',
        thumbKey: 'suite/presets/upload-art/upload.webp',
      },
      { value: 'record-video', label: 'Record video' },
    ],
    emptyTitle: 'Choose a motion clip',
    // 渲染器按 characterOrientation=Partial 时用 partialMaxSeconds 重拼。
    emptyHint: `MP4/MOV, 60MB max. ${constraints.minSeconds}–${constraints.maxSeconds}s, 340–3850px per side`,
    /*
     * 三图拼贴(uploadThumbnailSquare,508×240)—— 此前错拿了同组的粉色
     * 摄像机图标(那是入口钮贴图 video 键,1200×896),md5 对比坐实
     * (2026-08-31)。只覆盖这一格,DEFAULT_ART_KEY.video 是别的面的缺省。
     */
    art: 'video',
    artKey: 'suite/presets/upload-art/upload-thumbnail-square.webp',
    artWidth: 112,
    artHeight: 56,
    videoConstraints: {
      ...constraints,
      minSide: 340,
      maxSide: 3850,
    },
    // 体积闸(LQW-167):hint 写着「100MB max」,History 弹层 Upload Videos
    // 磁贴那条路此前没有任何体积校验。
    maxFileBytes: MEDIA_UPLOAD_MAX_BYTES,
    filledActions: ['preview', 'upload', 'history', 'remove'],
  };
}

const MOTION_PROMPT_FIELD: VideoField = {
  kind: 'prompt',
  title: '',
  placeholder:
    'Describe the setting and anything else about the shot.\n\nWhen only part of the motion is taken from the reference, also describe the camera move and which way the character faces.',
  hostFrame: true,
};

/* Lip-Sync 的共享字段(0048 起该面按模型分叉:aurora/kling-avatar/omnihuman
 * 吃 image+audio,白牌与 kling-lipsync-v1 吃 video+audio —— 主体槽两形、
 * 音频槽只差时长文案,抽成构造器)。 */

/**
 * 「Add an image or video / Or pick a saved Character」。归位仍按端点
 * 实情走 `slot`(image 组收图、video 组收视频);image 组用户选了视频时,
 */
function lipSyncSubjectField(slot: 'image' | 'video'): VideoField {
  return {
    kind: 'pickerUpload',
    title: 'Who is speaking',
    caption: "Their lips will follow the audio you add below.",
    entries: [
      { value: 'upload-image', label: 'Upload image' },
      { value: 'upload-video', label: 'Upload video' },
      { value: 'pick-character', label: 'Pick a Character' },
    ],
    emptyTitle: 'Add an image or video',
    emptyHint: 'Or pick a saved Character',
    art: 'character',
    artKey: 'suite/presets/upload-art/lipsync-who-talks.webp',
    artWidth: 106,
    artHeight: 56,
    slot,
  };
}

/**
 * 主体槽的并卡 prompt(六个模型面共用;2026-08-31 补 —— 此前整面没有
 * `n&&Input`:主体槽选完素材才浮出、就渲染在素材下方同一张卡里
 * (requiresHostValue),位置正是收起的样例条让出来的那一格。
 */
const LIPSYNC_PROMPT_FIELD: VideoField = {
  kind: 'prompt',
  title: '',
  placeholder:
    'Describe the facial expression and small movements the character makes while talking.',
  requiresHostValue: true,
  plain: true,
};

const LIPSYNC_SAMPLES_FIELD: VideoField = {
  kind: 'sampleStrip',
  title: 'Sample characters',
  count: 6,
  videoFrom: 3,
  /*
   * url 逐项对位),按 docs/development.md 展示性资源方针(2026-08-19 owner 拍板)
   * 转存到自有 R2 稳定键再引用。点击带进上面的主体槽。
   */
  samples: [
    {
      key: 'suite/presets/lipsync-samples/s1.webp',
      thumbKey: 'suite/presets/lipsync-samples/s1-thumb.webp',
    },
    {
      key: 'suite/presets/lipsync-samples/s2.webp',
      thumbKey: 'suite/presets/lipsync-samples/s2-thumb.webp',
    },
    {
      key: 'suite/presets/lipsync-samples/s3.webp',
      thumbKey: 'suite/presets/lipsync-samples/s3-thumb.webp',
    },
    {
      key: 'suite/presets/lipsync-samples/s4.mp4',
      thumbKey: 'suite/presets/lipsync-samples/s4-thumb.webp',
      video: true,
    },
    {
      key: 'suite/presets/lipsync-samples/s5.mp4',
      thumbKey: 'suite/presets/lipsync-samples/s5-thumb.webp',
      video: true,
    },
    {
      key: 'suite/presets/lipsync-samples/s6.mp4',
      thumbKey: 'suite/presets/lipsync-samples/s6-thumb.webp',
      video: true,
    },
  ],
  duration: '0:10',
};

/**
 * `Duration: ${min}s - ${max}s`、subtitle `Upload or record. Up to ${max}s`,
 * 第二行手抄成了 `2s - 60s`,构造器拼串后这类漂移在结构上不可能再发生)。
 * 同一份区间还喂给录音弹框与超限判定(见 types.ts audioConstraints 注)。
 */
function lipSyncAudioField(
  min: number,
  max: number,
  maxByResolution?: Record<string, number>
): VideoField {
  return {
    kind: 'pickerUpload',
    title: 'What they say',
    caption: `Duration: ${min}s - ${max}s`,
    entries: [
      { value: 'choose-audio', label: 'Choose Audio' },
      { value: 'record-audio', label: 'Record Audio' },
    ],
    emptyTitle: 'Choose audio',
    emptyHint: `Upload or record. Up to ${max}s`,
    art: 'audio',
    entryLayout: 'row',
    // 2026-08-31)。别动 fields.tsx 的缺省 176 —— 那是 14 个面共用的。
    height: 148,
    artWidth: 112,
    artHeight: 60,
    audioConstraints: { min, max, maxByResolution },
  };
}

/**
 * Frame to Video ‖ Text to Video 的图卡型 tab 对。
 *
 * 两面各住一条路由,切 tab = 切路由(给 `href`),所以两处共用同一份 options、
 * 只有 `active` 不同 —— 用 spread 覆盖那一个键,避免把两行标签抄两遍。
 *
 * poster —— 复用目录 poster 会把一张方图硬塞进 56×28 的框里。两张按展示性
 * 资源方针镜像在 app-home 的 suite-video 段。
 *
 * `/suite/create-video/byte-plus-seedance-2-5`,切回来又是 seedance-2),不是
 * 写死的默认段。我们的模型记忆只在裸路由恢复(带段 = 用户/深链指定),所以
 * 这里不能再带默认模型段 —— 带了就永远回到 kling-3-omni,草稿虽在、模型丢了。
 */
const FRAME_TEXT_TABS: Extract<VideoField, { kind: 'modeTabs' }> = {
  kind: 'modeTabs',
  options: [
    {
      value: 'image-to-video',
      label: 'Start/End Frame',
      href: '/suite/animate-video',
      thumb: appHomeAsset('suite-video/mode-frame-to-video.webp'),
    },
    {
      value: 'text-to-video',
      label: 'Text with Reference',
      href: '/suite/create-video',
      thumb: appHomeAsset('suite-video/mode-text-with-reference.webp'),
    },
  ],
  active: 'image-to-video',
};

/**
 * Replace Background ‖ Relight Video 的 tab 对(VFX 第三 tab 随 wan-vace 下架关停,LQW-302)。
 *
 * 与 Frame ‖ Text 那一对**同一种皮**(图卡型,145×74,整条 84 高) ——
 * 2026-08-17 复量把此前的「纯文字 40 高」纠正过来了。
 *
 * `switchx-v1`),所以这里是三条 VideoToolConfig 共用一份 tab 表 + 各自的
 * schema 原地换表(radiogroup,值全保留),我们是三条路由 —— 已填的
 * 视频/prompt/遮罩靠 handoff 跨路由带过去(workbench 的 modeTabs 分支),
 * 值不再丢;零重载的原地切换要把三面的 toolModel 都注进同一页,另立一单。
 *
 * 中段(背景卡 / 灯光卡 / 遮罩+目标图)因此**不需要 `fieldsByMode`** —— 每条
 * 路由渲染自己那份 `fields` 就已经是对的那一段。
 *
 * (tile-icon-*.png,1200×880 透明底),此前塞的是 ai-tools 目录卡那张
 * 1080 方图剧照 —— 被 56×28 的 cover 裁成一条人脸横条。按展示性资源方针
 * (`absolute max-w-none` + 这组值,把玻璃图标在 56×28 框里摆正),
 * 用 style 而不是类串 —— 任意值类名藏在数据串里会漏出 Tailwind 的扫描。
 */
const SWITCHX_TABS_OPTIONS = [
  {
    value: 'background',
    label: 'Replace Background',
    href: '/suite/replace-background',
    thumb: assetUrl('suite/presets/mode-tiles/replace-background.png'),
    thumbCrop: { height: '101.31%', left: '16.08%', top: '0', width: '67.84%' },
  },
  {
    value: 'lighting',
    label: 'Relight Video',
    href: '/suite/relight-video',
    thumb: assetUrl('suite/presets/mode-tiles/relight-video.png'),
    thumbCrop: {
      height: '113.57%',
      left: '12.69%',
      top: '-4.64%',
      width: '76.05%',
    },
  },
];

const switchxTabs = (
  active: string
): Extract<VideoField, { kind: 'modeTabs' }> => ({
  kind: 'modeTabs',
  options: SWITCHX_TABS_OPTIONS,
  active,
});

/**
 * Kling 3.0 Omni / Wan 2.7 / HappyHorse 四个模型面都摆这颗钮)—— 对一个用
 * @Image/@Video 写指令的工具,没有模板等于用户不知道该怎么写。
 */
/** Prompt templates for the Edit Video tools (placeholders in square brackets). */
const EDIT_VIDEO_PROMPT_EXAMPLES = [
  { id: 'Inpainting', label: 'Add an object', value: 'Put [the object] from [@Image] into [@Video], placed [where]' },
  { id: 'Outpainting', label: 'Remove an object', value: 'Take [the object] out of [@Video] and fill the space naturally' },
  { id: 'ChangingAngleOrComposition', label: 'New angle or framing', value: 'Show [@Video] from [a new angle or shot size, e.g. a low-angle close-up]' },
  { id: 'ModifySubject', label: 'Swap the subject', value: 'Replace [the current subject] in [@Video] with [the new subject]' },
  { id: 'ModifyVideoBackground', label: 'New background', value: 'Keep the subject of [@Video] and set it in [the new location]' },
  { id: 'LocalizedModification', label: 'Change one detail', value: 'In [@Video], turn [this detail] into [that detail] and leave everything else as it is' },
  { id: 'Restyle', label: 'Restyle', value: 'Render [@Video] in the visual style of [@Image]' },
  { id: 'ChangeItemColor', label: 'Recolour an item', value: 'Make the [item] in [@Video] [new colour]' },
  { id: 'ChangeWeatherEnvironment', label: 'Weather or time of day', value: 'Make [@Video] take place [in heavy snow / at night / on a foggy morning]' },
  { id: 'GreenScreenKeying', label: 'Green screen', value: 'Replace everything except [what to keep] in [@Video] with a flat green screen' },
];

/** Edit Video 各模型面共用的提示词卡标题。 */
const EDIT_VIDEO_PROMPT_TITLE = 'Describe the edit';

/** Placeholder for the Kling edit models, which accept text, images and elements. */
const KLING_EDIT_PLACEHOLDER =
  'Describe the edit: swap an object or the background, add or remove something, change the framing or camera move, or re-render in another style.\nType @ to pick an uploaded asset.';

/**
 * Edit Video 的参考图区(2026-09-01 批④ / 0091 池化):与紧邻 prompt 并成一卡
 * (reference-video 同款结构),来源钮是「只收图」那一套(Images / Characters &
 * visualReferenceConstraints),这里只固定共同骨架。
 */
const editVideoReference = (
  caption: string,
  hint: string,
  max: number
): VideoField => ({
  kind: 'reference',
  title: EDIT_VIDEO_PROMPT_TITLE,
  caption,
  label: 'Add visual references',
  hint,
  max,
  optional: true,
  maximizable: true,
  sourceLabels: { media: 'Images', entity: 'Characters & Worlds' },
});

/**
 * Edit Video 的 Output 卡(0090 / 0091):浮层 320 宽「Resolution」分段,
 * key='resolution' 走提交体一等字段;价按档(model_price variant 同名),
 * 档 → 端点在 fal 适配器换。`options` 首项即默认。
 */
const editVideoOutput = (options: readonly string[]): VideoField => ({
  kind: 'selectCard',
  title: 'Output',
  value: options[0],
  icon: 'setting',
  half: true,
  panel: {
    width: 320,
    sections: [
      {
        kind: 'segmented',
        param: { scope: 'tool', key: 'resolution' },
        title: 'Resolution',
        options: [...options]
          .sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
          .map((value) => ({ label: value, value })),
        defaultValue: options[0],
      },
    ],
  },
});

/**
 * frameMode:{maxFrames:240}}` —— 此前 hint 抄了「up to 240 frames」却一道闸
 * 都没有,30s 4K 片照收,钱扣完供应商才拒。240 帧按 30fps 折 8s(帧率前端
 * 我们先做「拒收 + 报数」保底,裁剪 UI 另立一单。
 */
const SWITCHX_MAX_SIDE_MESSAGE =
  'The video exceeds the maximum supported resolution. Upload a video that is 1920×1080 (1080p) or lower and try again.';

const SWITCHX_UPLOAD: VideoField = {
  kind: 'videoUpload',
  title: EDIT_VIDEO_TITLE,
  hint: 'Supports MP4 / MOV, up to 240 frames (~8s at 30fps).',
  maxDurationSeconds: 8,
  maxSide: 1920,
  maxSideMessage: SWITCHX_MAX_SIDE_MESSAGE,
};

/**
 * 预填走 `preset` 而不是初始 state:用户没动过时显示它,清空后就是空 ——
 */
const switchxPrompt = (preset?: string): VideoField => ({
  kind: 'prompt',
  title: 'Describe your idea',
  placeholder:
    "Describe the new look, e.g. 'An old harbour town at dusk, painted in gouache.'",
  counterMax: 500,
  inset: true,
  preset,
});

/**
 * Replace Background / Relight 两面共用的分辨率卡(纯展示,渲染成静态行)。
 *
 * 接的是 lightx-relight —— 2026-09-01 重拉该端点 OpenAPI 复核,入参只有
 * video_url / prompt / relit_cond_type / relit_cond_img_url /
 * 672×384(还把 8s 源片截成 4.9s)。卡上写 `1080p` 就是一句假话,偏离
 * 理由继续成立。此前它还带着 chevron 假装能点,现在 selectCard 无
 * panel/gallery 即渲染成静态行(workbench openable 判定),不再骗点击。
 */
const SWITCHX_RESOLUTION: VideoField = {
  kind: 'selectCard',
  title: 'Resolution',
  value: 'Auto',
  icon: 'setting',
};

/**
 * 两处特殊,都别顺手「改齐」:
 *    顺序,卡面初值写 `Normal`;
 *  - 第二档 `Fast` 比主档**便宜**($0.2419 vs $0.3034/s,372 vs 460 分·秒)。
 *    内部值仍沿用 `standard|pro` 那对(workbench 只认这对,0047 motion-sync
 *    的 Video Mode 同机制),`pro` 在这里的意思是「第二档影子条」,不是「更贵的档」。
 *
 * 加了回来,08-31 复量重新落回。
 */
const SEEDANCE_MODE_FIELD: VideoField = {
  kind: 'selectCard',
  title: 'Mode',
  value: 'Normal',
  icon: 'rgbMode',
  half: true,
  panel: {
    // 缺省的 540 是多节浮层(Output)的宽,单节的 Mode 拉到 540 就成了一条扁带。
    width: 360,
    sections: [
      {
        kind: 'segmented',
        param: { scope: 'tool', key: 'videoMode' },
        title: 'Mode',
        options: [
          { label: 'Fast', value: 'pro' },
          { label: 'Normal', value: 'standard' },
        ],
        defaultValue: 'standard',
      },
    ],
  },
};

/**
 * `Mode | Fast`,浮层两段钮 Fast | Pro,默认 **Fast**。fal 侧是两组端点两价
 * (fast $0.09/s、pro $0.17/s @1080p → 195/266 分·秒):主条即 fast 端点,
 * Pro 走 proSlug 影子条(ltx-2.5-pro)—— 内部值仍是 workbench 只认的
 * standard|pro 那对(standard=Fast 主条,pro=Pro 影子)。Pro 档的值域更窄
 * (720p|1080p、6|8|10s),由 decor 的 proResolutions / proDurations 收口。
 */
const LTX_MODE_FIELD: VideoField = {
  kind: 'selectCard',
  title: 'Mode',
  value: 'Fast',
  icon: 'rgbMode',
  half: true,
  panel: {
    // 缺省的 540 是多节浮层(Output)的宽,单节的 Mode 拉到 540 就成了一条扁带。
    width: 360,
    sections: [
      {
        kind: 'segmented',
        param: { scope: 'tool', key: 'videoMode' },
        title: 'Mode',
        options: [
          { label: 'Fast', value: 'standard' },
          { label: 'Pro', value: 'pro' },
        ],
        defaultValue: 'standard',
      },
    ],
  },
};

/**
 * Audio ‖ Mode 同行、Output 整行在下(与另外三张 Mode 卡同形同宽 360)。
 *
 * Quality 的内部值叫 normal,我们用卡面名),由 decor 的 modeTiers 声明每档打哪条
 * canonical(Lite / Fast 是影子条,Quality 是主条)—— 与两档卡的 standard|pro 那对
 * 互不相干,那套一行不动。
 */
const VEO_MODE_FIELD: VideoField = {
  kind: 'selectCard',
  title: 'Mode',
  value: 'Lite',
  icon: 'rgbMode',
  half: true,
  panel: {
    width: 360,
    sections: [
      {
        kind: 'segmented',
        param: { scope: 'tool', key: 'videoMode' },
        title: 'Mode',
        options: [
          { label: 'Lite', value: 'lite' },
          { label: 'Fast', value: 'fast' },
          { label: 'Quality', value: 'quality' },
        ],
        defaultValue: 'lite',
      },
    ],
  },
};

/**
 * 第二份 —— 基表改动自动跟进,抄一份就是两处要同步的真相。下标因此从
 * Output 起整体 +1:consumeHandoff 按目标模型的生效表找下标,不受影响。
 */
const withModeCard =
  (modeField: VideoField) =>
  (fields: VideoField[]): VideoField[] =>
    fields.flatMap((field) =>
      field.kind === 'selectCard' && field.title === 'Output'
        ? [modeField, { ...field, half: false }]
        : [field]
    );

const withSeedanceModeCard = withModeCard(SEEDANCE_MODE_FIELD);
const withLtxModeCard = withModeCard(LTX_MODE_FIELD);
const withVeoModeCard = withModeCard(VEO_MODE_FIELD);

/**
 * → Describe your video(Optional,Camera 三件套 + Auto Polish)→ Mode Fast|Pro ‖
 * 换档价不变、fal 端点没有这个字段)。没有 Audio 开关行(native audio)。
 */
const LTX_A2V_FIELDS: VideoField[] = [
  { ...FRAME_TEXT_TABS, active: 'text-to-video' },
  { kind: 'modelCard' },
  {
    kind: 'pickerUpload',
    variant: 'dropzone',
    title: 'Add Audio',
    caption:
      'The video is generated from this audio: 2–20 seconds, MP3 or M4A.',
    entries: [{ value: 'choose-audio', label: 'Choose Audio' }],
    emptyTitle: 'Upload or choose an audio file',
    emptyHint: '',
    art: 'audio',
    slot: 'audio',
    height: 144,
    accept: '.mp3,.wav,.m4a,.flac,.aac,.webm',
    audioConstraints: { min: 2, max: 20, maxByMode: { pro: 10 } },
  },
  {
    kind: 'frameSlots',
    title: 'Set start frame',
    optional: true,
    startLabel: 'Add a start frame',
    endLabel: null,
  },
  {
    kind: 'prompt',
    title: 'Describe your video',
    optional: true,
    placeholder:
      'Describe what happens from the first frame to the last: camera moves, actions and any scene changes.',
    maximizable: true,
    promptTools: true,
    autoPolish: true,
  },
  LTX_MODE_FIELD,
  {
    kind: 'selectCard',
    title: 'Output',
    value: 'Auto | 1080p',
    half: true,
    panel: {
      sections: [
        { kind: 'modelAspect' },
        { kind: 'static', title: 'Resolution', value: '1080p' },
      ],
    },
  },
];

/** Frame to Video(animate-video)基表;Mode 卡变体见 withModeCard。 */
const ANIMATE_VIDEO_FIELDS: VideoField[] = [
  FRAME_TEXT_TABS,
  { kind: 'modelCard' },
  {
    kind: 'frameSlots',
    title: 'Set start & end frame',
    startLabel: 'Add a start frame',
    endLabel: 'Add an end frame',
  },
  {
    kind: 'prompt',
    title: 'Describe your video',
    placeholder:
      'Describe what happens from the first frame to the last: camera moves, actions and any scene changes.',
    maximizable: true,
    // 起始帧没就位时 Enhance 灰 + 原句。
    enhanceNeedsStartFrame: true,
    /*
     * `Multi-shot` 开关**逐模型**摆(video-decor 的 `multiShot`,今天是
     * kling-3-omni 与 kling-3.0 两条)—— 2026-08-17 那条「已下架」的复量
     * 端点侧也真收(`shot_type` customize|intelligent)。
     */
    promptTools: true,
  },
  // Audio ‖ Output 同行各半(2026-08-17 复量修正:此前是各占整行)。
  // 这一行**逐模型**变形:端点没有音轨字段的整条摘掉、wan 那三条换成
  // Prompt expansion、默认值按 decor(见 model-fields.ts)。
  { kind: 'switchRow', label: 'Audio', value: true, icon: 'audio', half: true },
  {
    kind: 'selectCard',
    title: 'Output',
    value: '5s | 720p',
    half: true,
    /*
     * 的档)。我们的值域走 `model*` 节,取**当前真模型**的档
     * 摆一排选了也发不出去的假值。
     *
     * 2026-08-31 起 i2v 面**也有** Aspect 节(此前这里写着「画幅由起始帧
     * `i2vAspectRatios`,没登记的模型这一节自动跳过。节序缺省是
     * 画幅→分辨率→时长,kling 全系与 HappyHorse 走 decor.outputOrder 换序。
     */
    panel: {
      sections: [
        { kind: 'modelAspect' },
        { kind: 'modelResolution' },
        { kind: 'modelDuration' },
      ],
    },
  },
];

/** Text to Video(create-video)基表;Mode 卡变体见 withModeCard。 */
const CREATE_VIDEO_FIELDS: VideoField[] = [
  { kind: 'modelCard' },
  // 2026-10-10 browser: references and prompt are now separate sections.
  {
    kind: 'reference',
    /*
     * 逐模型不同(Veo 3.1 是 `0/3` + `20 MB max`、HappyHorse 是 `0/9` +
     * `short side ≥ 400 px`、FLUX 3 干脆不写限制而是一句说明),真值在
     * video-decor 的 refHint / refImagesMax / refSourceLabels。
     * 兜底值取 seedance 2.5 那一套 —— 它是本面的默认模型族。
     */
    title: 'Add reference',
    layout: 'tiles',
    label: 'Add visual references',
    hint: 'JPEG/PNG/WEBP, 30 MB max, 300–6000 px per side',
    max: 50,
    optional: true,
  },
  {
    kind: 'prompt',
    title: 'Describe your video',
    maximizable: true,
    inset: true,
    placeholder:
      'Describe the video and how the reference images should be combined in it.',
    promptTools: true,
    compactTools: true,
    autoPolish: true,
  },
  // Base layout: Audio and Output share a row. Model decor can add Mode
  // (Seedance 2.0 observed 2026-10-10); visibility follows model capabilities.
  { kind: 'switchRow', label: 'Audio', value: true, icon: 'audio', half: true },
  {
    kind: 'selectCard',
    title: 'Output',
    value: '16:9 | 480p | 5s',
    half: true,
    /*
     * Resolution → Duration 滑杆,卡面值就是三节按此顺序拼接 —— 节的
     * 声明顺序即卡面顺序,这不是巧合是同构。值域同样走 `model*` 节取
     * 真模型档(t2v 三端点的 aspect_ratio 枚举各不相同,见 video-decor)。
     */
    panel: {
      sections: [
        { kind: 'modelAspect' },
        { kind: 'modelResolution' },
        { kind: 'modelDuration' },
      ],
    },
  },
];

/* ------------------------------------------------------------------ *
 * Upscale Video · BytePlus vCube 面(2026-09-29,迁移 0104;LQW-45,并入 LQW-57)
 *
 * 2k / 30fps / Standard。三张卡都是真卡,档位取 video-decor 的 VCUBE_UPSCALE_*(服务端表单闸
 * 与价表覆盖哨兵读同一份):
 *  - Resolution → 提交体一等字段 resolution(fal target_resolution):1080p HD / 1440p 2K / 4K。
 *    owner 未批(LQW-185「先不开 120fps」)—— 不摆。此前 FlashVSR 没有帧率参数,这张卡是
 *    写 `Auto` 的静态行(LQW-57「死卡」),自此是真卡;
 *  - Mode → toolParams.videoMode:Standard / Pro。Pro 是影子条 byteplus-vcube-pro(工作台读
 *    它切换提交打哪条 canonical,价签跟着换;服务端表单再按 canonical 把 videoMode 钉死)。
 * 价签 = 所选「分辨率 × 帧率」档的每秒积分 × ceil(源片秒数)(与内核同一只 composeVariant)。
 * ------------------------------------------------------------------ */
const VCUBE_UPSCALE_FIELDS: VideoField[] = [
  { kind: 'modelCard' },
  {
    kind: 'videoUpload',
    title: 'Choose a video to upscale',
    hint: 'MP4, MOV — up to 60MB, 1 min',
    /*
     * 同值(也是 video.upscale 的计费秒数上限,内核 / 表单 / 面板三处同表)。体积闸 =
     * LQW-123 二期换预签名直传后放回端点真值。
     */
    maxDurationSeconds: 60,
    maxFileBytes: MEDIA_UPLOAD_MAX_BYTES,
    // 14 面里唯一一个 200 高的上传框(其余 176,即 videoUpload 的缺省)。
    height: 200,
  },
  {
    kind: 'selectCard',
    title: 'Resolution',
    value: VCUBE_UPSCALE_RESOLUTIONS.find(
      (item) => item.value === VCUBE_UPSCALE_DEFAULT_RESOLUTION
    )!.label,
    icon: 'cube',
    panel: {
      closeOnPick: true,
      sections: [
        {
          kind: 'segmented',
          param: { scope: 'core', key: 'resolution' },
          title: '',
          options: VCUBE_UPSCALE_RESOLUTIONS.map((item) => ({
            label: item.label,
            value: item.value,
          })),
          defaultValue: VCUBE_UPSCALE_DEFAULT_RESOLUTION,
        },
      ],
    },
  },
  {
    kind: 'selectCard',
    title: 'Frame Rate',
    value: `${VCUBE_UPSCALE_DEFAULT_FRAME_RATE}fps`,
    icon: 'videoPlay',
    panel: {
      closeOnPick: true,
      sections: [
        {
          kind: 'segmented',
          param: { scope: 'tool', key: 'frameRate' },
          title: '',
          options: VCUBE_UPSCALE_FRAME_RATES.map((fps) => ({
            label: `${fps}fps`,
            value: fps,
          })),
          defaultValue: VCUBE_UPSCALE_DEFAULT_FRAME_RATE,
        },
      ],
    },
  },
  {
    kind: 'selectCard',
    title: 'Mode',
    value: 'Standard',
    icon: 'magicStar',
    panel: {
      closeOnPick: true,
      sections: [
        {
          kind: 'segmented',
          param: { scope: 'tool', key: 'videoMode' },
          title: '',
          options: [
            { label: 'Standard', value: 'standard' },
            { label: 'Pro', value: 'pro' },
          ],
          defaultValue: 'standard',
        },
      ],
    },
  },
];

/* ------------------------------------------------------------------ *
 * 14 面
 * ------------------------------------------------------------------ */

const ALL_VIDEO_TOOLS: VideoToolConfig[] = [
  {
    slug: 'animate-video',
    label: 'Frame to Video',
    tutorials: true,
    /*
     * Watch Tutorials 钮(how-it-works 接口里 image-to-video 的 tutorials 为空)。
     * 简介与演示片都取自该接口(desc / previewVideoUrl),演示片已转存 R2
     * (与右栏 Templates 头卡同一支)。
     */
    tutorialTip: {
      blurb: 'Animate a still image into a short clip',
      demoKey: 'suite/presets/templates/v1/intro/image-to-video/video.mp4',
      hideWatch: true,
    },
    modelName: 'Kling 3.0 Omni',
    // resolveBrand(provider-icons)认 provider 名也认 slug 前缀,'kling' 两条
    // 都中 —— 有真模型池时这个键让位给池里的 canonical id。
    modelIcon: 'kling',
    count: [1, 8],
    credits: 175,
    // 本轮两个可提交面之一:图生视频,必须有起始帧(闸在 workbench 的
    // missingSource,表单侧还有 video-forms.ts 那道)。
    capability: 'video.i2v',
    // 钮下不摆缺件 / 缺提示词两行,价签照旧。
    quietMissingHint: true,
    fields: ANIMATE_VIDEO_FIELDS,
    fieldsByModel: {
      'seedance-2.0': withSeedanceModeCard(ANIMATE_VIDEO_FIELDS),
      'ltx-2.5': withLtxModeCard(ANIMATE_VIDEO_FIELDS),
    },
  },
  {
    slug: 'create-video',
    label: 'Create Video',
    toolHeader: { domain: 'video', contentInset: 5 },
    quietMissingHint: true,
    tutorials: true,
    // 同上(how-it-works 的 text-to-video 条目)。
    tutorialTip: {
      blurb: 'Generate a video clip from a written description',
      demoKey: 'suite/presets/templates/v1/intro/text-to-video/video.mp4',
      hideWatch: true,
    },
    // 两条都只是**无池回落值** —— 有模型池时面上显示的是 registry 的模型与
    modelName: 'Seedance 2.5',
    // 'bytedance' → resolveBrand 的 seedream 品牌标(Seedance / Seedream 同厂)。
    modelIcon: 'bytedance',
    count: [1, 8],
    credits: 300,
    capability: 'video.t2v',
    // 放行只会 422 而钱先冻结)。i2v 面是逐模型的 promptRequired,这一面一律必填。
    promptRequired: true,
    fields: CREATE_VIDEO_FIELDS,
    fieldsByModel: {
      'seedance-2.0': withSeedanceModeCard(CREATE_VIDEO_FIELDS),
      'ltx-2.5': withLtxModeCard(CREATE_VIDEO_FIELDS),
      // Veo 3.1 只上 t2v 面(LQW-74);Frame to Video 面另票。
      'veo-3.1': withVeoModeCard(CREATE_VIDEO_FIELDS),
      // 音频输入形:整张表另起(见 LTX_A2V_FIELDS 头注)。
      'ltx-2.5-a2v': LTX_A2V_FIELDS,
    },
    // 音频是它的主输入:没放音频 Generate 灰 + 按钮下说缺什么(服务端表单同闸)。
    needsByModel: {
      'ltx-2.5-a2v': ['audio'],
    },
  },
  {
    slug: 'smart-shot',
    label: 'Smart Shot',
    tutorials: true,
    tutorialTip: {
      blurb: 'Plan a scene as storyboard frames, then render it as video',
      demoKey: 'suite/presets/smart-shot/v1/tutorial.mp4',
    },
    /*
     * Sheet Quality → Shot Plan、Output → Video Output、多出 Video Mode 一节、
     * 默认从 15s/Medium 改成 20s/Pro)。
     *
     * Preview Shot Plan = LLM 出逐秒导演词 + 一张「Director's Sheet」预览图
     * (色板/主体参考/场景设计/分镜格/风格注记,走 create-image);
     * Create Video = 导演词提交 t2v。没预约过直接点 Create 就先预约再提交。
     */
    shotPlan: true,
    capability: 'video.t2v',
    formTool: 'create-video',
    promptRequired: true,
    /*
     * 提交条**不吸底**(2026-08-17 复量修正):这一面的两颗钮是内容列最后
     * 之前还垫了一个 `min-h-0 flex-1` 的零高占位,把条推到面板底边。
     */
    panelLayout: 'inline-submit',
    /*
     * 近黑字,2026-08-31 复量纠正 —— 此前抄成了深灰次级底)、右 `Create Video`
     * 粉色,两颗等宽各半。这里的数字只是**无供给时的回落值**:有真模型时
     * 左钮报 sheet 图那条的现行价、右钮报 sheet + 视频两段之和。
     */
    submitPair: {
      secondary: { label: 'Preview Shot Plan', credits: 150 },
      primary: { label: 'Create Video', credits: 1055 },
    },
    /*
     * Video Mode 两档 = 池里两条真模型(见 types.ts modePair 注)。
     * 它切的也是这两个端点。
     */
    modePair: {
      standard: { label: 'Standard', slug: 'seedance-2.0' },
      pro: { label: 'Pro', slug: 'seedance-2.5' },
    },
    fields: [
      {
        kind: 'prompt',
        title: 'Describe your scene',
        placeholder:
          'e.g. A cyclist racing through narrow streets at dawn, energetic music-video style, about 20 seconds. Type @ to reference an uploaded character, object or location image.',
        maximizable: true,
        // 不是直接铺在卡底色上的裸文本区。
        inset: true,
      },
      {
        kind: 'refPair',
        title: 'Add references',
        optional: true,
        // `art` 是插画选择键:RefPairArt 认串里有没有 'environment',其余一律
        // 走人像叠放那张。写全名而不是 'env',免得哪天缩写与判断错开。
        cards: [
          {
            value: 'characters',
            label: 'Characters & Objects',
            max: 3,
            art: 'characters',
          },
          {
            value: 'environment',
            label: 'Environment',
            max: 1,
            art: 'environment',
          },
        ],
      },
      {
        kind: 'selectCard',
        title: 'Shot Plan',
        value: 'Pro',
        half: true,
        /*
         * Low/Medium/High 改叫 **Basic/Standard/Pro**(值仍是 low/medium/high,
         * 浮层宽 320(单节浮层,540 会把三档钮拉成很扁的一条)。
         */
        panel: {
          title: 'Shot Plan Detail',
          subtitle: 'How many shots and how much detail to plan.',
          width: 320,
          sections: [
            {
              kind: 'segmented',
              param: { scope: 'tool', key: 'sheetQuality' },
              // 节标题空:浮层标题已是 Shot Plan Detail,不重复一遍。
              title: '',
              options: [
                { label: 'Basic', value: 'low' },
                { label: 'Standard', value: 'medium' },
                { label: 'Pro', value: 'high' },
              ],
              defaultValue: 'high',
            },
          ],
        },
      },
      {
        kind: 'selectCard',
        title: 'Video Output',
        // 回落串与真默认同源(480p,见下面 modelResolution 的注)。
        value: '16:9 | 480p | Pro | 20s',
        half: true,
        /*
         * 固定枚举**(chunk eS/ew 两个写死数组),不随 Video Mode 切到哪条
         * 模型而增减 —— 此前跟模型走,切到 Standard 档凭空多出 4k、21:9,
         * 且顺序逐颗错位。改成 options 固定档(渲染器取 options ∩ 模型真
         * 档位,防「选得到但提交 422」):
         *   model_price 还没有分辨率这一维(fal 1080p 成本是 720p 的 2.25×,
         *   同价开放 = 每单倒贴,Text to Video 批留的同一笔账),两条
         *   seedance 的 decor 值域也止于 720p。1080p 随计价补维一起开。
         */
        panel: {
          sections: [
            {
              kind: 'modelAspect',
              options: ['9:16', '1:1', '16:9', '3:4', '4:3'],
              defaultValue: '16:9',
            },
            {
              kind: 'modelResolution',
              options: ['480p', '720p'],
              defaultValue: '480p',
            },
            { kind: 'modelMode', title: 'Video Mode' },
            { kind: 'modelDuration', defaultValue: 20, proNote: true },
          ],
        },
      },
    ],
  },
  {
    slug: 'modify-video',
    needs: ['video'],
    capability: 'video.edit',
    promptRequired: true,
    label: 'Edit Video',
    // 来是为了让「不是漏了」这件事写在纸上。
    tutorials: false,
    /*
     * 11 条,这一批先上 Kling O1(按秒 + 720p / 1080p 两档),页面注入
     * fetchEditVideoCatalog() 的池;模型卡的名字走 registry(0090 把 display_name
     *
     * 按秒算出 ✦240。我们按秒模型没探到秒数会按 30 s 上限报价 —— 所以缺件时
     * 仍走 quietUntilReady(motion / lip-sync / replace-character 同款收法),
     *);片落槽探到秒数后数字照常按秒算。
     */
    quietUntilReady: true,
    /*
     * Gemini `50 × max(1, floor(秒 ?? 5))`、Wan 2.7 `… × floor(秒 ?? 5)`、
     * HappyHorse `… × min(15, floor(秒 ?? 5))` → 5 s;Kling O1 / Kling 3.0 Omni /
     * Grok / LTX 无片为 0。
     */
    emptyPriceSeconds: {
      'gemini-omni-flash-edit': 5,
      'kling-o1-edit': 0,
      'kling-3-omni-edit': 0,
      'grok-imagine-edit': 0,
      'ltx-2.3-retake': 0,
    },
    /*
     * 时 saveForm、切入时恢复该模型的缓存,只共享 prompt / 参考 / 源片 / 选段。
     */
    modelScopedParams: ['resolution', 'keepAudio'],
    modelName: 'Kling O1',
    modelIcon: 'kling',
    credits: 248,
    /*
     * 参考图数组的 toolParams 落点(2026-09-01 批④):kling o1 edit 端点
     * 真吃 `image_urls`(≤4,提示词里 @Image1 引用),方言翻译在
     * extensions/ai/fal/videos.ts 的 Edit Video 条。
     */
    refsParam: 'referenceImageUrls',
    fields: [
      { kind: 'modelCard' },
      {
        kind: 'videoUpload',
        title: EDIT_VIDEO_TITLE,
        /*
         * 面(100MB/1s–10s),而我们跑的是 Kling O1 —— 端点 schema 原话
         * 「Only .mp4/.mov formats supported, 3-10 seconds duration,
         * constraints 逐位相同。三个数字自此是真闸(时长两端 + 体积)。
         */
        hint: 'Supports MP4/MOV files, 60MB max file size, 3s–10s duration, 720px–2160px resolution',
        minDurationSeconds: 3,
        maxDurationSeconds: 10,
        // 体积闸 = upload-media 中转通道上限(LQW-124):端点收 200MB,但文件
        // 得先过 Worker 中转;LQW-123 二期换预签名直传后放回端点真值。
        maxFileBytes: MEDIA_UPLOAD_MAX_BYTES,
        // {minSide:720, maxSide:2160}。
        minSide: 720,
        maxSide: 2160,
      },
      /*
       * 参考图区(2026-09-01 批④):与紧邻 prompt 并成一卡(reference-video
       * (KLING_VIDEO_EDIT_IMAGE_CONSTRAINTS:10MB / ≥300px / ≤4 张);
       * 来源钮是「只收图」那一套(Images / Characters & Worlds)。
       */
      editVideoReference(
        'Add up to 4 elements in total',
        'JPEG/PNG/WEBP, 10 MB max, at least 300 px per side',
        4
      ),
      {
        kind: 'prompt',
        title: EDIT_VIDEO_PROMPT_TITLE,
        placeholder: KLING_EDIT_PLACEHOLDER,
        // 它的子节点(并卡 + inset 的共同外框见 workbench 并卡分支)。
        inset: true,
        /*
         * 对一个用 @Image/@Video 写指令的工具,没有模板等于用户不知道
         * 该怎么写。
         */
        examples: EDIT_VIDEO_PROMPT_EXAMPLES,
      },
      /*
       * (defaultValues sound:false);端点 keep_audio 默认 false,方言侧
       */
      {
        kind: 'switchRow',
        label: 'Audio',
        value: false,
        icon: 'audio',
        param: 'keepAudio',
        half: true,
      },
      /*
       * 720p ‖ 1080p」默认 1080p,选 720p 价签 240 → 180。我们 720p = fal
       * `o1/standard/video-to-video/edit`、1080p = `o1/video-to-video/edit`,
       * 档 → 端点在 fal 适配器换(0082 kling o3 同一纪律);价按档
       * (0090:195 / 248 分·秒)。key='resolution' 走提交体一等字段。
       */
      editVideoOutput(['1080p', '720p']),
    ],
    /*
     * 上限与文案、Prompt Examples 有无、Audio 文案、Output 档各不相同。缺省表
     * = Kling O1 面(上面),下面五条整表覆盖。fal 端点入参见 0091 头注。
     */
    fieldsByModel: {
      /*
       * `100MB / 1s–10s / 720px–2160px` + 单行提示词,无参考区 / Prompt
       * Examples / Audio / Output(固定价 ✦250)。fal v1.1/edit 端点默认 720p,
       * 我们只露这一档,适配器按 720p 发。
       */
      'gemini-omni-flash-edit': [
        { kind: 'modelCard' },
        {
          kind: 'videoUpload',
          title: EDIT_VIDEO_TITLE,
          hint: 'Supports MP4/MOV files, 60MB max file size, 1s–10s duration, 720px–2160px resolution',
          minDurationSeconds: 1,
          maxDurationSeconds: 10,
          maxFileBytes: MEDIA_UPLOAD_MAX_BYTES,
        },
        {
          kind: 'prompt',
          title: EDIT_VIDEO_PROMPT_TITLE,
          placeholder: 'Describe the change you want to make to the video.',
          inset: true,
        },
      ],
      /*
       * Kling 3.0 Omni(oa-kling3omni-empty):与 Kling O1 面同构(`0/4`、Prompt
       * 原声;我们不做音效,摘掉这颗开关,成片默认保留原声。
       */
      'kling-3-omni-edit': [
        { kind: 'modelCard' },
        {
          kind: 'videoUpload',
          title: EDIT_VIDEO_TITLE,
          hint: 'Supports MP4/MOV files, 60MB max file size, 3s–10s duration, 720px–2160px resolution',
          minDurationSeconds: 3,
          maxDurationSeconds: 10,
          // 体积闸 = upload-media 中转通道上限(LQW-124):端点收 200MB,但文件
          // 得先过 Worker 中转;LQW-123 二期换预签名直传后放回端点真值。
          maxFileBytes: MEDIA_UPLOAD_MAX_BYTES,
          // 边长闸:与 Kling O1 同 720–2160。
          minSide: 720,
          maxSide: 2160,
        },
        editVideoReference(
          'Add up to 4 elements in total',
          'JPEG/PNG/WEBP, 10 MB max, at least 300 px per side',
          4
        ),
        {
          kind: 'prompt',
          title: EDIT_VIDEO_PROMPT_TITLE,
          placeholder: KLING_EDIT_PLACEHOLDER,
          inset: true,
          examples: EDIT_VIDEO_PROMPT_EXAMPLES,
        },
        editVideoOutput(['720p', '1080p']),
      ],
      /*
       * Grok Imagine(oa-grok-empty):上传句 `Support MP4/MOV, 200MB max. 3–8s
       * duration (truncated to 8s), max 854×480.`;提示词框带 Prompt from Image
       * 钮;无参考区 / Audio / Output(fal 端点把源片压到 854×480,只露 480p)。
       * 是裁剪弹框,我们一律拒收。
       */
      'grok-imagine-edit': [
        { kind: 'modelCard' },
        {
          kind: 'videoUpload',
          title: EDIT_VIDEO_TITLE,
          hint: 'Support MP4/MOV, 60MB max. 3–8s duration (truncated to 8s), max 854×480.',
          minDurationSeconds: 3,
          maxDurationSeconds: 8,
          // 文件得先过 Worker 中转;LQW-123 二期换预签名直传后放回端点真值。
          maxFileBytes: MEDIA_UPLOAD_MAX_BYTES,
        },
        {
          kind: 'prompt',
          title: EDIT_VIDEO_PROMPT_TITLE,
          caption:
            "Edit the clip with a text instruction, powered by xAI Grok Imagine.",
          placeholder:
            'Describe the edit, e.g. recolour it, change the style or add an effect. Type @ to reference the uploaded video.',
          inset: true,
          promptTools: true,
          cameraTool: false,
          enhanceTool: false,
        },
      ],
      /*
       * 重做):上传 `MP4/MOV/MKV, 100MB max. 3–21s duration, max 4K (3840×2160).`;
       * 工具条只有 Prompt from Image / Clear Prompt;其下独立一段内联选段
       * `Range to retake (at least 2 seconds)`(双柄 0.1 s、两柄最小间距 2.0、
       * 最长 20.0 = fal duration 上限;起止预览帧);`Replace Mode` 卡独占一行,
       * 卡面短名 Audio + Video / Video only / Audio only。Audio only 时提示词可空
       * 精确选段走 toolParams.retakeSeconds,起点 toolParams.startTime。
       */
      'ltx-2.3-retake': [
        { kind: 'modelCard' },
        {
          kind: 'videoUpload',
          title: EDIT_VIDEO_TITLE,
          hint: 'MP4/MOV/MKV, 60MB max. 3–21s duration, max 4K (3840×2160).',
          minDurationSeconds: 3,
          maxDurationSeconds: 21,
          maxFileBytes: MEDIA_UPLOAD_MAX_BYTES,
          accept: '.mp4,.mov,.qt,.mkv',
        },
        {
          kind: 'prompt',
          title: 'Describe the retake',
          caption:
            'Pick the range to redo and say what should change, e.g. a different camera direction or new dialogue.',
          placeholder:
            'Describe what should happen differently in the selected section. Type @ to reference the uploaded video.',
          inset: true,
          promptTools: true,
          cameraTool: false,
          enhanceTool: false,
          optionalWhen: { param: 'retakeMode', value: 'replace_audio' },
        },
        {
          kind: 'retakeRange',
          title: 'Range to retake (at least 2 seconds)',
          minSpan: 2,
          maxSpan: 20,
          step: 0.1,
          startParam: 'startTime',
          spanParam: 'retakeSeconds',
        },
        {
          kind: 'selectCard',
          title: 'Replace Mode',
          value: 'Audio + Video',
          icon: 'setting',
          panel: {
            title: 'Replace Mode',
            width: 320,
            sections: [
              {
                kind: 'segmented',
                param: { scope: 'tool', key: 'retakeMode' },
                title: '',
                cols: 1,
                options: [
                  {
                    label: 'Replace audio and video',
                    value: 'replace_audio_and_video',
                    faceLabel: 'Audio + Video',
                  },
                  {
                    label: 'Replace video only',
                    value: 'replace_video',
                    faceLabel: 'Video only',
                  },
                  {
                    label: 'Replace audio only',
                    value: 'replace_audio',
                    faceLabel: 'Audio only',
                  },
                ],
                defaultValue: 'replace_audio_and_video',
              },
            ],
          },
        },
      ],
    },
  },
  {
    slug: 'replace-background',
    // 与另一个面共用 `fal-ai/lightx/relight`,靠这一档分换背景。
    toolParams: { relightMode: 'bg' },
    needs: ['video'],
    /*
     * 2026-08-18 **开闸**。此前不登记的原因是端点的 'bg' 档条件必填一张
     * 背景参考图(relit_cond_img_url)而这一面没有图 —— 现在 Background 卡
     * 接上了预设画廊:20 张预设是我们自己生成、落在 R2 稳定键上的真图
     * (video-presets.ts 头注),选中项的图就是下发的参考图,默认项
     * (Clean Creator Studio)保证了「不动任何设置直接 Generate」也有图。
     * 画廊里还有 Upload 磁贴,用户可上传自己的背景。
     */
    capability: 'video.relight',
    label: 'Replace Background',
    tutorials: true,
    count: [1, 8],
    credits: 75,
    fields: [
      switchxTabs('background'),
      SWITCHX_UPLOAD,
      {
        kind: 'selectCard',
        title: 'Background',
        /*
         * 上下两段**(卡壳 p-1 + 标题 px-3 py-2 + 行再套一层抬高胶囊),与
         * 上面 Choose a video to edit 完全同构;此前拆成独立 sectionTitle,
         * 标题光秃秃飘在卡外。
         */
        section: 'Choose reference background',
        value: 'Clean Creator Studio',
        /*
         * 左侧就是背景图本身,没有另一颗设置图标(2026-08-16 线上复量修正:
         * 此前是「推杆图标 + 值左小方块」,多出一颗图标)。
         */
        swatch: 'lead',
        /*
         * Presets/Creations/Uploads/Favorites,网格首格是 Upload 磁贴 +
         * `sources`,资产库取数)。选中联动:卡面值/缩略图换 + prompt
         * 输入框预填换 + 参考图下发。
         */
        gallery: {
          title: 'Background',
          upload: true,
          sources: true,
          groups: [{ items: VIDEO_BG_PRESETS }],
          feedsReferenceImage: true,
          feedsPromptInput: true,
        },
      },
      // 2026-08-17 复量:结尾有句点(与 Relight 那条同批漏抄)。
      switchxPrompt(VIDEO_BG_PRESETS[0].prompt),
      SWITCHX_RESOLUTION,
    ],
    tabSwitchKeepsForm: true,
  },
  {
    slug: 'relight-video',
    // 与另一个面共用 `fal-ai/lightx/relight`,靠这一档分重打光。
    toolParams: { relightMode: 'ic' },
    needs: ['video'],
    capability: 'video.relight',
    label: 'Relight Video',
    tutorials: true,
    count: [1, 8],
    credits: 75,
    fields: [
      switchxTabs('lighting'),
      SWITCHX_UPLOAD,
      {
        kind: 'selectCard',
        title: 'Lighting',
        // 与 Background 那张同构:标题进卡(见那条的 section 注)。
        section: 'Choose reference lighting',
        value: 'Golden Hour Glow',
        // 与 Background 那张同形:缩略图占图标位。
        swatch: 'lead',
        /*
         * 旧注「IC-Light 档不吃参考图」已过期(2026-09-01 批④,重拉
         * fal-ai/lightx/relight OpenAPI 复核):`relit_cond_type` 枚举是
         * ic|ref|hdr|bg,其中 **ref 档正好吃 `relit_cond_img_url`**,而
         * fal/videos.ts 的方言分支早就把 referenceImageUrl 写进去了 ——
         * 就是光照参考(feedsReferenceImage),有图时 workbench 把
         * relightMode 从 'ic' 切到 'ref'(见 galleryParams 注),纯 prompt
         */
        gallery: {
          title: 'Lighting',
          upload: true,
          sources: true,
          groups: VIDEO_LIGHT_GROUPS,
          feedsReferenceImage: true,
          feedsPromptInput: true,
        },
      },
      // 2026-08-17 复量:结尾是 `cinematic glow.`(带句点,共 118 字)——
      // 此前抄成 `flattering look`,面上的 `118 / 500` 也就跟着差了。
      switchxPrompt(VIDEO_LIGHT_GROUPS[0].items[0].prompt),
      SWITCHX_RESOLUTION,
    ],
    tabSwitchKeepsForm: true,
  },
  {
    slug: 'motion-sync',
    needs: ['video', 'image'],
    capability: 'video.motion',
    label: 'Motion Sync',
    tutorials: true,
    /*
     * 无 Watch Tutorials(how-it-works 接口 motion-sync 的 tutorials 为空)。演示片与
     * Templates 头卡同一支(templates/v1/intro/motion-sync,已在 R2)。
     */
    tutorialTip: {
      blurb: 'Move your character the way someone moves in a reference clip',
      demoKey: 'suite/presets/templates/v1/intro/motion-sync/video.mp4',
      hideWatch: true,
    },
    /*
     * 能力的计价函数只读参考片时长,computeCreationCredits 只在抛错时不出数 ——
     * 所以四条模型都是秒数探出即出价(LQW-120)。quietUntilReady 仍收空态与只放主体。
     */
    quietUntilReady: true,
    priceWhileMissingModels: [
      'kling-v3-motion',
      'kling-2-6-motion',
      'dreamactor-v2',
    ],
    modelName: 'Kling 3.0',
    modelIcon: 'kling',
    settingsShell: true,
    /*
     * kling2-6 / wan2-2 / byte-plus-dreamactor-m2),页面注入
     * fetchMotionSyncCatalog() 的池。三种表单形态逐模型分叉
     */
    fields: [
      { kind: 'modelCard' },
      MOTION_SUBJECT_FIELD,
      motionReferenceField({
        minSeconds: 3,
        maxSeconds: 30,
        partialMaxSeconds: 10,
      }),
      MOTION_PROMPT_FIELD,
      {
        kind: 'switchRow',
        label: 'Keep Original Sound',
        value: true,
        icon: 'volume',
        // kling motion-control 的 `keep_original_sound`(端点默认 true)。
        param: 'keepOriginalSound',
      },
      {
        kind: 'selectCard',
        title: 'Character Orientation',
        /*
         * 「无图标」已过时。标题折行的顾虑由 truncate 兜住。
         */
        icon: 'setting',
        value: 'Exact',
        half: true,
        /*
         * 0047 起接的是 kling motion-control 的**同名真参数**
         * `character_orientation`(此前这一面背后是 wan-motion,这张卡借
         * adapt_motion 凑近似语义):
         *   Exact   → 'video'(朝向跟参考视频,复杂动作,≤30s)
         *   Partial → 'image'(朝向跟主体图,跟随镜头运动,≤10s)
         * 端点把它标成 required,方言侧兜 'video'(= 这里的默认档)。
         */
        panel: {
          width: 320,
          sections: [
            {
              kind: 'segmented',
              param: { scope: 'tool', key: 'characterOrientation' },
              title: '',
              options: [
                { label: 'Exact', value: 'video' },
                { label: 'Partial', value: 'image' },
              ],
              defaultValue: 'video',
            },
          ],
        },
      },
      {
        kind: 'selectCard',
        title: 'Video Mode',
        value: 'Standard',
        icon: 'video',
        half: true,
        /*
         * Standard|Pro 在 fal 侧是**两个端点两个价**(…/standard/… 与
         * …/pro/…),所以这个参数不进提交体的端点键 —— 工作台读它切换
         * 提交打哪条 canonical(池条目的 pro 影子模型,见 video-catalog
         * 的 MotionSyncModel.pro),价签跟着换。
         */
        panel: {
          width: 320,
          sections: [
            {
              kind: 'segmented',
              param: { scope: 'tool', key: 'videoMode' },
              title: '',
              options: [
                { label: 'Standard', value: 'standard' },
                { label: 'Pro', value: 'pro' },
              ],
              defaultValue: 'standard',
            },
          ],
        },
      },
    ],
    fieldsByModel: {
      /*
       * DreamActor M2.0(dreamactor-v2 条)。端点 schema 只有 image_url /
       * 同款处理:摆,方言表只挑已知键,这里写的字不会下发。动作模板时长
       */
      'dreamactor-v2': [
        { kind: 'modelCard' },
        MOTION_SUBJECT_FIELD,
        motionReferenceField({ minSeconds: 1, maxSeconds: 30 }),
        MOTION_PROMPT_FIELD,
        {
          kind: 'switchRow',
          label: 'Trim Transition',
          valueLabel: 'Crop 1s intro transition',
          value: true,
          icon: 'trim',
          // dreamactor 的 `trim_first_second`(端点默认 true)。
          param: 'trimTransition',
        },
      ],
    },
  },
  {
    slug: 'lip-sync',
    // 缺省 = 池默认条 aurora 的口径(image+audio);逐模型覆盖在 needsByModel。
    needs: ['image', 'audio'],
    capability: 'video.lipsync',
    label: 'Lip-Sync',
    tutorials: true,
    /*
     * 没有 Watch Tutorials 钮(how-it-works 接口里 lip-sync 的 tutorials 为空)。
     * 简介与演示片都取自该接口(desc / previewVideoUrl),演示片已转存 R2。
     */
    tutorialTip: {
      blurb: 'Match a character’s mouth to your audio track',
      demoKey: 'suite/presets/lip-sync/v1/tutorial.mp4',
      hideWatch: true,
    },
    modelName: 'Creatify Aurora',
    modelIcon: 'creatify',
    /*
     * (Hedra 拒做:fal 无端点)。表单形态逐模型分叉:
     * - 缺省表 = aurora(image+audio + Quality Fast|Pro —— 真身是同端点的
     *   resolution 480p/720p 价差 2×,走 pro 影子条机制,见迁移 0048 头注);
     * - kling-avatar:Mode 卡 Standard|Pro(fal 两端点两价,0071 补 pro
     *   影子条 —— 此前误记「无质量轴」整张缺席);
     * - omnihuman:Mode(turbo_mode,默认 Pro)+ Resolution(720p|1080p,
     *   默认 1080p,音频上限随档收窄);
     * - 白牌 / kling-lipsync-v1:video+audio 形。
     * image 组三面另有主体槽并卡 prompt(2026-08-31 补,选完素材才浮出)。
     */
    fields: [
      { kind: 'modelCard' },
      lipSyncSubjectField('image'),
      // 并卡 prompt 紧跟主体槽(选完素材才浮出;样例条同时收起 —— 位置
      // 就是它让出来的)。
      LIPSYNC_PROMPT_FIELD,
      LIPSYNC_SAMPLES_FIELD,
      // 复核:aurora 1-60 / kling-avatar 2-300 / 白牌与 omnihuman 3-60 /
      // kling-lipsync 2-60),两行文案由构造器拼出。
      lipSyncAudioField(1, 60),
      {
        kind: 'selectCard',
        title: 'Quality',
        value: 'Fast',
        icon: 'cube',
        panel: {
          width: 320,
          variant: 'radio',
          sections: [
            {
              kind: 'segmented',
              // videoMode 是 pro 影子条的切换键(workbench 读它换提交与
              // 价签,机制同 motion-sync 的 Video Mode)。
              param: { scope: 'tool', key: 'videoMode' },
              title: '',
              options: [
                { label: 'Fast', value: 'standard' },
                { label: 'Pro', value: 'pro' },
              ],
              defaultValue: 'standard',
            },
          ],
        },
      },
    ],
    needsByModel: {
      'creatify-aurora': ['image', 'audio'],
      'kling-avatar': ['image', 'audio'],
      'omnihuman-1.5': ['image', 'audio'],
      'sync-lipsync-v3': ['video', 'audio'],
      'kling-lipsync-v1': ['video', 'audio'],
    },
    fieldsByModel: {
      'kling-avatar': [
        { kind: 'modelCard' },
        lipSyncSubjectField('image'),
        LIPSYNC_PROMPT_FIELD,
        LIPSYNC_SAMPLES_FIELD,
        lipSyncAudioField(2, 300),
        {
          kind: 'selectCard',
          title: 'Mode',
          value: 'Standard',
          icon: 'cube',
          /*
           * 缺席,Pro 档拿不到):Standard|Pro 在 fal 侧是两个端点两个价
           * (…/ai-avatar/v2/standard $0.0562/s 与 …/v2/pro $0.115/s,
           * 2026-09-01 实证),走 videoMode → pro 影子条机制(迁移 0071,
           * 1080p/48fps 是两个端点的真实输出规格)。
           */
          panel: {
            width: 320,
            // 单选浮层紧凑壳:带描述 320×120。
            variant: 'radio',
            sections: [
              {
                kind: 'segmented',
                param: { scope: 'tool', key: 'videoMode' },
                title: '',
                options: [
                  {
                    label: 'Standard',
                    value: 'standard',
                    description: '720p, 24fps',
                  },
                  {
                    label: 'Pro',
                    value: 'pro',
                    description: '1080p, 48fps',
                  },
                ],
                defaultValue: 'standard',
              },
            ],
          },
        },
      ],
      'omnihuman-1.5': [
        { kind: 'modelCard' },
        lipSyncSubjectField('image'),
        LIPSYNC_PROMPT_FIELD,
        LIPSYNC_SAMPLES_FIELD,
        /*
         * 端点实证(2026-09-01 复核):1080p 档只收 <30s 音频,720p 档才到
         * `Up to 60s` 是它自己的假话(1080p 默认档下 35s 音频必 422),
         * 这里刻意偏离:面上写的必须是真的。
         */
        lipSyncAudioField(3, 60, { '1080p': 30 }),
        {
          kind: 'selectCard',
          /*
           * (chunk defaultValues `mode:"pro"`,与 fal 端点 turbo_mode 缺省
           * false 一致 —— 缺省就是高质量档);此前抄成 Quality/Fast 两处
           * (aurora 那张确实叫 Quality 且默认 Fast,别一起改。)
           */
          title: 'Mode',
          value: 'Pro',
          icon: 'cube',
          half: true,
          panel: {
            width: 320,
            // 单选浮层紧凑壳:无描述 320×100。
            variant: 'radio',
            sections: [
              {
                kind: 'segmented',
                // omnihuman 的真身是 turbo_mode(快省 vs 质量,fal 不改价)。
                param: { scope: 'tool', key: 'turboMode' },
                title: '',
                options: [
                  { label: 'Fast', value: true },
                  { label: 'Pro', value: false },
                ],
                defaultValue: false,
              },
            ],
          },
        },
        {
          kind: 'selectCard',
          title: 'Resolution',
          value: '1080p',
          icon: 'cube',
          half: true,
          /*
           * 2026-08-31 补(此前方言恒发 720p、整行缺席):fal OpenAPI
           * resolution 枚举 ['720p','1080p'] 默认 1080p,真参数真档位。
           * key='resolution' 走提交体一等字段(panelParams.core),方言层
           * 原样下发。
           */
          panel: {
            width: 320,
            // 单选浮层紧凑壳:无描述 320×100。
            variant: 'radio',
            sections: [
              {
                kind: 'segmented',
                param: { scope: 'tool', key: 'resolution' },
                title: '',
                options: [
                  { label: '720p', value: '720p' },
                  { label: '1080p', value: '1080p' },
                ],
                defaultValue: '1080p',
              },
            ],
          },
        },
      ],
      /*
       * 白牌与 kling-lipsync-v1 两条 video+audio 形**也摆** LIPSYNC_PROMPT_FIELD
       * fal-ai/sync-lipsync/v3 与 …/lipsync/audio-to-video 的 OpenAPI 没有 prompt
       * (2026-09-01 / 09-10 两次实证),方言表只挑已知键,这里写的字不会下发 ——
       * 音频):表单状态按字段下标存,此前视频表少一位,从 Kling Avatar 切到
       * Kling Lipsync V1 时音频(下标 4 → 3)会凭空消失。
       */
      'sync-lipsync-v3': [
        { kind: 'modelCard' },
        lipSyncSubjectField('video'),
        LIPSYNC_PROMPT_FIELD,
        LIPSYNC_SAMPLES_FIELD,
        lipSyncAudioField(3, 60),
      ],
      'kling-lipsync-v1': [
        { kind: 'modelCard' },
        // 端点约束(mp4/mov ≤100MB、2–10s)由供应商错误原话兜底(#234),
        lipSyncSubjectField('video'),
        LIPSYNC_PROMPT_FIELD,
        LIPSYNC_SAMPLES_FIELD,
        lipSyncAudioField(2, 60),
      ],
    },
    /*
     * 图片面放视频 → Kling Lipsync V1;视频面放图片 → Kling Avatar(不是池首的
     */
    subjectSwitch: { image: 'kling-avatar', video: 'kling-lipsync-v1' },
    quietUntilReady: true,
  },
  {
    slug: 'video-upscale',
    needs: ['video'],
    capability: 'video.upscale',
    label: 'Upscale Video',
    tutorials: true,
    /*
     * Topaz),页面注入 fetchUpscaleCatalog() 的池,先上 vCube(Topaz 待 LQW-52);
     * FlashVSR 按 owner 撤下。模型卡的名字走 registry(0104 display_name =
     * `BytePlus vCube`),下面两位只是无供给时的回落。
     */
    modelName: 'BytePlus vCube',
    modelIcon: 'bytedance',
    /*
     * CreationPanelSection r16/p4 裹三张行卡、行间 4 —— 与 motion-sync
     * 同一形态,此前三卡散排、行间 8)。
     */
    settingsShell: true,
    // 缺省表 = vCube 面(无池回落 / Director 读同一份);逐模型整表覆盖在 fieldsByModel。
    fields: VCUBE_UPSCALE_FIELDS,
    fieldsByModel: {
      'byteplus-vcube': VCUBE_UPSCALE_FIELDS,
    },
  },
  {
    slug: 'replace-character',
    needs: ['video', 'image'],
    capability: 'video.actor',
    label: 'Replace Character',
    tutorials: true,
    /*
     * 演示片,无 Watch Tutorials(how-it-works 接口 replace-character 的 tutorials
     * 为空)。演示片已转存 R2(suite/presets/replace-character/v1/tutorial.mp4,
     * 原件 how-it-works previewVideoUrl file_JJfTM5M9,docs/development.md 展示性资源方针)。
     */
    tutorialTip: {
      blurb:
        'Put a different character into a clip and keep the original movement',
      demoKey: 'suite/presets/replace-character/v1/tutorial.mp4',
      hideWatch: true,
    },
    /*
     * 前两条,页面注入 fetchReplaceCharacterCatalog() 的池。两种表单形态逐模型
     * 分叉(fieldsByModel):缺省表 = Body 面(源片 + 角色图 + Prompt + Resolution),
     * Kling O1 面整表覆盖(无 Prompt,Settings 只有 Replace Type)。
     */
    quietUntilReady: true,
    // 无供给时的回落名;有供给时 DB 的 display_name(0088 'Lqwart Replace Body')盖过它。
    modelName: 'Lqwart Replace Body',
    modelIcon: 'house',
    fields: [
      { kind: 'modelCard' },
      /*
       * 空态第二行 `Click or drag to upload / choose from History · up to 30s`
       * 后来把时长接在 History 后面,不是另起灰字行)。无 hint 的面框高 200。
       */
      {
        kind: 'videoUpload',
        title: EDIT_VIDEO_TITLE,
        height: 200,
        historySuffix: 'up to 30s',
        // wan animate/replace 同上限。超限在落槽时就拒,不等供应商。
        maxDurationSeconds: 30,
      },
      REPLACE_CHARACTER_SUBJECT_FIELD,
      {
        kind: 'prompt',
        title: 'Prompt',
        placeholder: 'Describe the new character, or the traits to keep.',
        // leading-[22px]`;工具条仍只有 Clear Prompt。
        inputSize: 'lg',
      },
      { kind: 'sectionTitle', title: 'Settings' },
      /*
       * `fal-ai/wan/v2.2-14b/animate/replace`,端点档是 480p|580p|720p、
       * 没有 1080p;适配器钉 720p(0088 价也按 720p 定),所以卡面写 720p
       * 供应商没有;要不要露 480p/580p 另开批)。
       */
      singleTier720ResolutionCard({ value: '720p' }),
    ],
    fieldsByModel: {
      /*
       * Prompt 区**(提示词由 Full Body / Face Only 两段模板在提交时生成)、
       * Settings 只有一张 Replace Type 卡(浮层 320 宽、两段无描述)。表单
       * schema 里还有 mode std|pro(默认 pro)、sound / voice(默认关)三个
       * 键,面上不摆 —— 我们同样只上 pro 端点(fal o1 video-to-video/edit)。
       */
      'kling-o1-replace': [
        { kind: 'modelCard' },
        {
          kind: 'videoUpload',
          title: EDIT_VIDEO_TITLE,
          height: 200,
          historySuffix: '3s–10s',
          minDurationSeconds: 3,
          maxDurationSeconds: 10,
          // 体积闸 = upload-media 中转通道上限(LQW-124):端点收 200MB,但文件
          // 得先过 Worker 中转;LQW-123 二期换预签名直传后放回端点真值。
          maxFileBytes: MEDIA_UPLOAD_MAX_BYTES,
          // 边长闸:同 Edit Video Kling O1 面
          minSide: 720,
          maxSide: 2160,
        },
        REPLACE_CHARACTER_SUBJECT_FIELD,
        { kind: 'sectionTitle', title: 'Settings' },
        {
          kind: 'selectCard',
          title: 'Replace Type',
          value: 'Full Body',
          icon: 'setting',
          /*
           * 值进 toolParams.replaceType(body|face),适配器按它选提示词模板 ——
           * 不是端点参数,端点吃的是拼好的 prompt + image_urls。
           */
          panel: {
            width: 320,
            sections: [
              {
                kind: 'segmented',
                param: { scope: 'tool', key: 'replaceType' },
                title: '',
                options: [
                  { label: 'Full Body', value: 'body' },
                  { label: 'Face Only', value: 'face' },
                ],
                defaultValue: 'body',
              },
            ],
          },
        },
      ],
    },
  },
  {
    slug: 'extend-video',
    needs: ['video'],
    capability: 'video.extend',
    label: 'Extend Video',
    tutorials: true,
    /*
     * Video / LTX 2.3 两条(fal 有独立扩展端点)+ 0032 的 Grok 扩展(末位),页面注入
     * fetchExtendVideoCatalog() 的池;裸路由落 owner 定的默认 LTX 2.3。逐模型形态整表
     * 走它)。模型卡的名字走 registry,下面两位只是无供给时的回落。
     *
     * 2026-09-01(批④)旧注:名与标与真模型同一条(此前是「Wan 的紫标 + Grok 的名」)。
     */
    modelName: 'Grok Imagine Extend',
    modelIcon: 'xai',
    credits: 125,
    /*
     * 只共享 prompt / 源片)。model* 三节与音轨开关天然按模型记;Grok 的时长滑杆与
     * LTX 的方向是普通节,点名加进来。
     */
    modelScopedParams: ['duration', 'extendMode'],
    fields: [
      { kind: 'modelCard' },
      {
        kind: 'videoUpload',
        // Gemini/FLUX 档才是 'Choose a video to extend'(2026-09-01 批④)。
        title: 'What will be extended?',
        /*
         * (200MB/2s–10s/720–2160px),三个数字有两个与我们的真包络打架。
         * grok extend 端点 OpenAPI 原话「Must be MP4 format (H.264, H.265,
         * or AV1 codec), 2-15 seconds long」—— 只吃 MP4(MOV 都不收)、
         * 2–15s,没有体积/边长约束,hint/accept/闸三处同源这份事实。
         * (上限 15.0s 另有 fal 422 实证,2026-08-18。)
         */
        hint: 'Supports MP4 files, 2s–15s duration',
        accept: '.mp4',
        minDurationSeconds: 2,
        maxDurationSeconds: 15,
      },
      {
        kind: 'prompt',
        title: 'Describe how the video should continue',
        placeholder: 'Optional: describe what happens next',
      },
      {
        kind: 'selectCard',
        title: 'Output',
        /*
         * 我们接的 `xai/grok-imagine-video/extend-video` 的 duration 是
         * 2..10 整数、默认 6,且**没有** resolution 参数(输出跟随源片)。
         * Duration 滑杆是真参数,Resolution 是静态说明位(Auto = 跟随源片)。
         */
        value: '6s | Auto',
        panel: {
          sections: [
            {
              kind: 'slider',
              param: { scope: 'core', key: 'duration' },
              title: 'Duration',
              min: 2,
              max: 10,
              unit: 's',
              defaultValue: 6,
            },
            { kind: 'static', title: 'Resolution', value: 'Auto' },
          ],
        },
      },
    ],
    fieldsByModel: {
      /*
       * `Choose a video to extend` · 限制句 · 提示词 · Audio On · `16:9 | 720p | 5s`。
       * 限制句写**我们的真闸**:fal 端点原话「MP4, under 50 MB and under 15 seconds」,
       * Output 三节取 decor 的真档位:画幅 auto…9:16 默认 16:9、720p ‖ 1080p、5–20 s
       * (不给 auto —— 按秒计费要确定秒数)。
       */
      'flux-3-video-extend': [
        { kind: 'modelCard' },
        {
          kind: 'videoUpload',
          title: 'Choose a video to extend',
          hint: 'Supports MP4 files, 50MB max file size, 2s–15s duration',
          accept: '.mp4',
          minDurationSeconds: 2,
          maxDurationSeconds: 15,
          maxFileBytes: FLUX_EXTEND_MAX_BYTES,
        },
        {
          kind: 'prompt',
          title: 'Describe how the video should continue',
          placeholder:
            'Describe what happens after the last frame',
        },
        // Audio ‖ Output 同行各半(与 Text to Video 同一对)。音轨开关不分价。
        {
          kind: 'switchRow',
          label: 'Audio',
          value: true,
          icon: 'audio',
          half: true,
        },
        {
          kind: 'selectCard',
          title: 'Output',
          value: '16:9 | 720p | 5s',
          half: true,
          panel: {
            sections: [
              { kind: 'modelAspect', defaultValue: '16:9' },
              { kind: 'modelResolution' },
              { kind: 'modelDuration' },
            ],
          },
        },
      ],
      /*
       * (2026-09-25 SSR):`Choose a video to extend` · `MP4/MOV/MKV, 100MB max. 3–21s
       * duration, max 4K (3840×2160).` · Direction `Append (end)` · Output `4s`,**没有
       * 提示词卡**。限制句写我们收的格式(MP4/MOV;体积闸 = 中转通道 100MB)。
       * Direction → toolParams.extendMode(fal mode end | start);Output 只有时长一节,
       * 值域取 decor 2 / 4 / 6 / 8 / 10,默认 4。
       */
      'ltx-2.3-extend': [
        { kind: 'modelCard' },
        {
          kind: 'videoUpload',
          title: 'Choose a video to extend',
          hint: 'MP4/MOV, 60MB max. 3–21s duration.',
          accept: '.mp4,.mov,.qt',
          minDurationSeconds: 3,
          maxDurationSeconds: 21,
          maxFileBytes: MEDIA_UPLOAD_MAX_BYTES,
        },
        {
          kind: 'selectCard',
          title: 'Direction',
          value: 'Append (end)',
          icon: 'setting',
          panel: {
            title: 'Direction',
            width: 320,
            sections: [
              {
                kind: 'segmented',
                param: { scope: 'tool', key: 'extendMode' },
                title: '',
                cols: 1,
                options: [
                  { label: 'Append (end)', value: 'end' },
                  { label: 'Prepend (start)', value: 'start' },
                ],
                defaultValue: 'end',
              },
            ],
          },
        },
        {
          kind: 'selectCard',
          title: 'Output',
          value: '4s',
          panel: {
            sections: [{ kind: 'modelDuration', defaultValue: 4 }],
          },
        },
      ],
    },
  },
  {
    slug: 'add-sound-effect',
    needs: ['video'],
    capability: 'video.sfx',
    label: 'Add Sound Effect',
    tutorials: true,
    modelName: 'Mirelo',
    modelIcon: 'mirelo',
    fields: [
      { kind: 'modelCard' },
      {
        kind: 'videoUpload',
        title: EDIT_VIDEO_TITLE,
        hint: 'Supports MP4/MOV files, 60MB max file size, up to 60s duration',
        // 14 面里最矮的一个上传框(2026-08-17 实测 144)。
        height: 144,
      },
      {
        kind: 'prompt',
        title: 'Describe the Sound Effect',
        placeholder:
          'Describe the sound, e.g. footsteps on gravel.',
        optional: true,
      },
      {
        kind: 'switchRow',
        label: 'Keep Original Sound',
        // 14 面里唯一默认 **off** 的开关(状态字所有面都有,见 types.ts)。
        value: false,
        icon: 'volume',
      },
    ],
  },
  {
    slug: 'restyle-video',
    needs: ['video'],
    capability: 'video.restyle',
    label: 'Restyle Video',
    tutorials: true,
    /*
     * 2026-08-17 复量**撤销**此前的 `panelLayout: 'inline-submit'` ——
     * 那是把 sticky 的正常行为误读成了另一种布局。
     *
     * (rgb(53,0,1)/0.95),而面板高 801:它不是「静态无底色的内容项」,
     * 它就是同一条 `sticky bottom-0`,只不过这一面内容短(到 y=472),
     * 粘性元素在内容不足时本来就停在自己的正常流位置。
     *
     * 真正不吸底的只有 Smart Shot 那一面(双钮、无底色)。
     */
    fields: [
      // 无 hint 的面同样是 200 高(与 Replace Character / Upscale 一档)。
      { kind: 'videoUpload', title: EDIT_VIDEO_TITLE, height: 200 },
      {
        kind: 'selectCard',
        title: 'Style',
        value: 'Blocky LEGO design',
        icon: 'brush',
        // 值左侧带 32×32 样式缩略图;素材未投递 → 纯色块。
        swatch: true,
        /*
         * 把 prompt 标成必填 —— 所以这张卡的值就是 prompt。
         *
         * 2026-08-18 接画廊后的**纠真**:提交的 prompt 是选中风格的真句子
         * (`Turn it into the LEGO style.`),不再是卡面那行展示名 ——
         */
        feedsPrompt: true,
        gallery: {
          title: 'Style',
          groups: VIDEO_RESTYLE_GROUPS,
        },
      },
      /*
       * 的 OpenAPI 里没有任何强度参数 —— 纯展示,不开浮层(2026-08-18 复核)。
       */
      { kind: 'selectCard', title: 'Strength', value: '1.2', half: true },
      {
        kind: 'selectCard',
        title: 'Resolution',
        /*
         * 的 resolution 枚举**只有 720p** —— 卡上写 480p 就是把别人的档位
         * 当自己的承诺。写真值,不开浮层(单档没得选)。
         */
        value: '720p',
        icon: 'layers',
        half: true,
      },
    ],
  },
  /*
   * 按秒计价:max(ceil(源片秒), 10) × 每秒价 × 语言数。目录入口共用 TOOL_CATALOG。
   */
  {
    slug: 'dub-video',
    needs: ['video'],
    capability: 'video.dub',
    label: 'Dub Video',
    quietUntilReady: true,
    minBillableSeconds: 10,
    requireProbedSeconds: { message: 'Video duration is required.' },
    fields: [
      {
        kind: 'videoUpload',
        title: 'Choose a video to dub',
        hint: 'MP4, MOV — up to 60MB, 3 min',
        height: 144,
        maxDurationSeconds: 180,
        maxFileBytes: MEDIA_UPLOAD_MAX_BYTES,
      },
      {
        kind: 'languagePicker',
        title: 'Target language',
        options: DUB_LANGUAGES.map(({ code, label }) => ({
          value: code,
          label,
        })),
        param: 'targetLanguage',
        fanOut: true,
        chooseLabel: 'Choose language',
        allLabel: 'All language',
        footer: 'More languages will be added.',
        openLabel: 'Choose target languages',
      },
      {
        kind: 'switchRow',
        label: 'Lip Sync',
        value: true,
        icon: 'lips',
        param: 'lipSync',
      },
    ],
  },
];

export const VIDEO_TOOLS: VideoToolConfig[] = ALL_VIDEO_TOOLS.filter((tool) =>
  isToolAvailable(tool.slug)
);

export const videoToolBySlug = (slug: string): VideoToolConfig | undefined =>
  VIDEO_TOOLS.find((tool) => tool.slug === slug);

/**
 * 视频域入口与目录、工作台切换共用工具顺序。2026-10-11 浏览器确认参考
 * `/suite/video` 与切换面板均为同序 15 项；域页其余布局仍待对齐。
 */
export const VIDEO_SUITE_CARD_ORDER: string[] = TOOL_CATALOG.find(
  (section) => section.key === 'video'
)!.cards.map((card) => card.href.split('/')[2]!);

/*
 * 域页卡片封面(poster + hover 演示片)不在这里:素材与 /suite/ai-tools
 * 目录卡同一批,查表在 `ai-tools/assets.ts` 的 `suiteToolMedia`,由 catalog 的
 * href 反查 —— 两处同图是结构保证的,不靠人各写一张表对齐。
 */
