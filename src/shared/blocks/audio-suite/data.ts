import { isToolAvailable } from '@/config/tools/availability';

/**
 * Audio 域(/suite/audio)的**声明表** —— 5 张 Quick Starts 工具卡 + 域内路由常量。
 *
 * 与 video-suite/data.ts 同一职责:面与面的差异全部落在数据里,组件只认字段。
 * tool slug、各 wb-*.txt 的 h1 与 Generate 标价)。**每一条 label / 模型段 / 标价
 *
 * ## 生成能力现状(2026-08-17 迁移 0033 起:**五个面都真能出声**)
 *
 * 供给侧走 fal 的五条 audio 端点(ElevenLabs TTS / Sound Effects / Voice
 * Changer + Google Lyria 2 + MiniMax Voice Clone),经 registry 三表 + 异步车道。
 * 选型与定价的完整依据在迁移 0033 的头注里。
 *
 * 投影拿不到时的兜底显示。真正画在 Generate 上的数来自 `model_price`(服务端
 * 投影,见 tool-model.ts)。
 *
 * 约 3 倍,面额对齐后这件事直接体现为「我们的数字大约是它的 3 倍」。所以这一列
 * 照旧不能拿去当价签。
 *
 * 记录,删掉就没有对照物了。
 */

export type AudioToolSlug =
  | 'create-voice-over'
  | 'create-music'
  | 'create-sound-effect'
  | 'voice-clone'
  | 'voice-changer';

export type AudioToolConfig = {
  slug: AudioToolSlug;
  cardLabel: string;
  title: string;
  /**
   * 壳页 —— 裸进去无处可落,所以我们的目录/域页链接也必须带段。
   */
  defaultModel: string;
  /**
   * 模型行(「Audio Model」那一行)显示名。**只有两面有**:voice-over 与
   * voice-changer 的工作台才渲染这一行;music / sound-effect / voice-clone
   * 三面没有这一行,留空。
   */
  modelLabel?: string;
  /**
   * `create-sound-effect`(单数),而镜像下来的文件名是 `create-sound-effects`
   * (复数)。桥接放在这里,别去改 R2 上的文件名 —— 那批素材还被
   * /suite/ai-tools 目录页共用,改名会把目录页一起打坏。
   */
  mediaKey: string;
  credits: number;
};

const ALL_AUDIO_TOOLS: AudioToolConfig[] = [
  {
    slug: 'create-voice-over',
    cardLabel: 'Create voice-over',
    title: 'Create voice-over',
    defaultModel: 'minimax-speech-2-8-hd',
    modelLabel: 'MiniMax Speech 2.8 HD',
    mediaKey: 'create-voice-over',
    credits: 5,
  },
  {
    slug: 'create-music',
    cardLabel: 'Create Music',
    title: 'Create Music',
    defaultModel: 'lyria-3',
    mediaKey: 'create-music',
    credits: 25,
  },
  {
    slug: 'create-sound-effect',
    cardLabel: 'Create Sound Effects',
    title: 'Create Sound Effects',
    defaultModel: 'eleven_text_to_sound_v2',
    mediaKey: 'create-sound-effects',
    credits: 10,
  },
  {
    slug: 'voice-clone',
    cardLabel: 'Voice Clone',
    title: 'Voice Clone',
    defaultModel: 'fish-s2-1-pro',
    mediaKey: 'voice-clone',
    // 不要因为「0 看着像没抓到」就顺手补一个数。
    credits: 0,
  },
  {
    slug: 'voice-changer',
    cardLabel: 'Voice Changer',
    title: 'Voice Changer',
    defaultModel: 'eleven_english_sts_v2',
    modelLabel: 'Eleven English STS v2',
    mediaKey: 'voice-changer',
    credits: 1,
  },
];

export const AUDIO_TOOLS: AudioToolConfig[] = ALL_AUDIO_TOOLS.filter((tool) =>
  isToolAvailable(tool.slug)
);

export const AUDIO_SUITE_CARD_ORDER: AudioToolSlug[] = [
  'create-voice-over',
  'create-music',
  'create-sound-effect',
  'voice-clone',
  'voice-changer',
];

const BY_SLUG = new Map<string, AudioToolConfig>(
  AUDIO_TOOLS.map((tool) => [tool.slug, tool])
);

/** slug → 配置。未知 slug 返回 undefined(路由段来自 URL,不可信)。 */
export function audioToolBySlug(slug: string): AudioToolConfig | undefined {
  return BY_SLUG.get(slug);
}

/**
 * 域页卡 / 侧栏跳转 href。**一律带模型段**(见 `defaultModel` 的说明)。
 *
 * ⚠️ 别拿这一串去「对齐」config/tools/catalog.ts:那边的 audio 段写的是**裸
 * 路由**(`/suite/voice-changer`),而且是故意的 —— 目录页的钉选键 = href 尾段,
 * 而 shared/contracts/pinned-tools.ts:29-33 的 `PinnedToolKey` 限死
 * `^[a-z0-9-]+$`;音频这三个模型段带下划线(`eleven_multilingual_v2` /
 * `eleven_text_to_sound_v2` / `eleven_english_sts_v2`),给 catalog 补上模型段会
 * 让那几张卡的钉选 POST 当场 400(完整理由在 catalog.ts:277-292)。
 * 所以两处形态不同是设计而不是漂移:5 个工具各有 `page.tsx` 与
 * `[model]/page.tsx` 两个入口,裸路由与带段路由落到同一个工作台。
 * `slug` 而不是 href 尾段(suite-tool-card.tsx),所以带段在这里不咬人。
 */
export function audioToolHref(tool: AudioToolConfig): string {
  return `/suite/${tool.slug}/${tool.defaultModel}`;
}

/** slug 直取 href(域页拿 slug 循环时省一次查表)。 */
export function audioToolHrefBySlug(slug: AudioToolSlug): string {
  const tool = BY_SLUG.get(slug);
  return tool ? audioToolHref(tool) : `/suite/${slug}`;
}

/** slug → Generate 标价(工作台不必自己再抄一遍数字)。 */
export const AUDIO_TOOL_CREDITS = Object.fromEntries(
  AUDIO_TOOLS.map((tool) => [tool.slug, tool.credits])
) as Record<AudioToolSlug, number>;

/**
 * **数组顺序 = `audio-forms.ts` 里该 tool 四条 spec 的声明顺序**(v2 主档在
 * 前),`loadAudioToolModelVariants('create-voice-over')` 回来的数组与此逐位
 * 对应 —— 两处顺序由这句注释钉死,改一处必改另一处。
 *
 * canonicalModelId 走 variants 数组里那条投影,两套命名并存是既有设计
 * (见 audioToolHref 的注释)。
 */
export type VoiceOverVariant = {
  segment: string;
  family: 'eleven' | 'minimax';
  /** 决定 Voice Control 区渲染哪套滑杆。 */
  controls: 'eleven-v2' | 'none' | 'minimax';
  description: string;
  popular?: boolean;
  panelOrder: number;
};

export const VOICE_OVER_VARIANTS: readonly VoiceOverVariant[] = [
  {
    segment: 'eleven_multilingual_v2',
    family: 'eleven',
    controls: 'eleven-v2',
    description: 'Multilingual text-to-speech.',
    popular: true,
    panelOrder: 1,
  },
  {
    segment: 'eleven_v3',
    family: 'eleven',
    /*
     * v3 **没有 Voice Control 区**:端点入参只有 text / voice / stability /
     * (chunk defaultValues 只有 prompt + voiceId)。
     */
    controls: 'none',
    description: 'Natural, expressive speech.',
    panelOrder: 0,
  },
  {
    segment: 'minimax-speech-2-8-hd',
    family: 'minimax',
    controls: 'minimax',
    description:
      'High-definition text-to-speech with fine-grained voice control.',
    panelOrder: 2,
  },
  {
    segment: 'minimax-speech-2-8-turbo',
    family: 'minimax',
    controls: 'minimax',
    description:
      'Fast and cost-effective text-to-speech with fine-grained voice control.',
    panelOrder: 3,
  },
];

export function voiceOverVariantBySegment(
  segment: string
): VoiceOverVariant | undefined {
  return VOICE_OVER_VARIANTS.find((variant) => variant.segment === segment);
}

/** 域页路由(dock 的 Audio 胶囊、工作台返回箭头都落这里)。 */
export const AUDIO_SUITE_ROUTE = '/suite/audio';

/**
 * (`/suite/audio?create-voice=true`),刷新后弹窗还在。所以它是查询参数而不是
 * 一条路由 —— 谁把它写成 `/suite/create-voice` 谁就丢了这个可分享的特性。
 */
export const CREATE_VOICE_PARAM = 'create-voice';
export const CREATE_VOICE_HREF = `${AUDIO_SUITE_ROUTE}?${CREATE_VOICE_PARAM}=true`;

/**
 * 这里只留一个共享的状态名,免得域页与右面板各起一个词。
 */
export const VOICE_LIBRARY_PANEL = 'my-voice';
