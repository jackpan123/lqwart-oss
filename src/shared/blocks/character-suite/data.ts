/**
 * - Quick Starts 五张卡与 `Use ⌄` 四项是同一组目标:后四张 Quick Start 就是
 *   「选个角色 → 带参跳去对应工具面」,与库页卡片 Use 菜单共用一份词表。
 *   Nano Banana Pro),映射到 registry 的 canonical id;**价格不在这里写死**
 *   —— 由页面服务端从 model_price 投影取,与内核实扣同源。
 *   组装(词从 formAttributes 的 slug 还原,不再带自造短语)。
 */

import { isToolHrefAvailable } from '@/config/tools/availability';

import type { CreativeEntity } from '@/shared/contracts/creative-entities';
import { appHomeAsset } from '@/shared/blocks/home/assets';
import { toolKeyFromHref } from '@/shared/blocks/home/pinned-tools';
import type { SuiteHandoff } from '@/shared/blocks/image-suite/handoff';

/** Describe / Build 全屏视图的 UI 素材(R2 镜像键前缀)。 */
const describeAsset = (name: string) =>
  appHomeAsset(`character-describe/${name}`);

export const DESCRIBE_GLOW = describeAsset('glow.webp');
export const DESCRIBE_HEROES = describeAsset('heroes.webp');

/** Quick Starts 卡的 hover 演示片等素材(R2 镜像键前缀)。 */
const quickstartAsset = (name: string) =>
  appHomeAsset(`character-quickstarts/${name}`);

export const BROWSE_LIBRARY_STRIP = quickstartAsset('browse-library.webp');

/**
 * 「Create a character」三选弹框的卡面演示资源(R2 镜像键前缀)。poster
 * 保持静态首屏,MP4 仅在 hover 时挂载播放。
 */
const createPathAsset = (name: string) =>
  appHomeAsset(`character-create/${name}`);

export const CREATE_PATH_MEDIA = {
  image: {
    poster: createPathAsset('start-from-image.webp'),
    video: createPathAsset('start-from-image.mp4'),
  },
  describe: {
    poster: createPathAsset('describe.webp'),
    video: createPathAsset('describe.mp4'),
  },
  build: {
    poster: createPathAsset('build.webp'),
    video: createPathAsset('build.mp4'),
  },
} as const;

/** Build 向导四步的选卡图(R2 镜像键前缀,332x444)。 */
const buildAsset = (name: string) => appHomeAsset(`character-build/${name}`);

export interface CharacterUseTarget {
  key: string;
  label: string;
  href: string;
  build: (entity: CreativeEntity) => SuiteHandoff;
}

const ALL_CHARACTER_USE_TARGETS: CharacterUseTarget[] = [
  {
    key: 'character-image',
    label: 'Character Image',
    href: '/suite/create-image',
    build: (entity) => ({
      tool: 'create-image',
      characterId: entity.id,
      refs: entity.refs,
      characterName: entity.name,
    }),
  },
  {
    key: 'character-video',
    label: 'Character Video',
    href: '/suite/create-video',
    build: (entity) => ({
      tool: 'create-video',
      characterId: entity.id,
      refs: entity.refs,
      characterName: entity.name,
    }),
  },
  {
    key: 'talking-video',
    label: 'Talking Video',
    href: '/suite/lip-sync',
    build: (entity) => ({
      tool: 'lip-sync',
      characterId: entity.id,
      subject: entity.thumbUrl ?? entity.refs[0],
      characterName: entity.name,
    }),
  },
  {
    key: 'motion-sync',
    label: 'Motion Sync',
    href: '/suite/motion-sync',
    build: (entity) => ({
      tool: 'motion-sync',
      characterId: entity.id,
      subject: entity.thumbUrl ?? entity.refs[0],
      characterName: entity.name,
    }),
  },
];

export interface CharacterQuickStart {
  key: string;
  title: string;
  mediaKey: string;
  video: string;
  badge?: 'new';
  /** 'create' 开三选一;其余 = CHARACTER_USE_TARGETS 的 key。 */
  action: 'create' | string;
}

/**
 * (talking-video / motion-sync 两张派生卡在 assets.ts 里就落在
 * lip-sync / motion-sync 键上,同 catalog.mediaKey 的取舍)。
 *
 * 侧栏 PINNED TOOLS 实证:那个号真钉着 Lip-Sync 与 Motion Sync),不是设计上的
 * 静态角标。钉选态一律从 usePinnedTools 读,键见下面 quickStartPinKey。
 */
const ALL_CHARACTER_QUICK_STARTS: CharacterQuickStart[] = [
  {
    key: 'create-character',
    title: 'Create Character',
    mediaKey: 'create-character',
    video: quickstartAsset('create-character.mp4'),
    badge: 'new',
    action: 'create',
  },
  {
    key: 'character-image',
    title: 'Character Image',
    mediaKey: 'character-image',
    video: quickstartAsset('character-image.mp4'),
    action: 'character-image',
  },
  {
    key: 'character-video',
    title: 'Character Video',
    mediaKey: 'character-video',
    video: quickstartAsset('character-video.mp4'),
    action: 'character-video',
  },
  {
    key: 'talking-video',
    title: 'Talking Video',
    mediaKey: 'lip-sync',
    video: quickstartAsset('talking-video.mp4'),
    action: 'talking-video',
  },
  {
    key: 'motion-sync',
    title: 'Motion Sync',
    mediaKey: 'motion-sync',
    video: quickstartAsset('motion-sync.mp4'),
    action: 'motion-sync',
  },
];

export const CHARACTER_USE_TARGETS = ALL_CHARACTER_USE_TARGETS.filter((entry) => isToolHrefAvailable(entry.href));
export const CHARACTER_QUICK_STARTS = ALL_CHARACTER_QUICK_STARTS.filter((entry) => entry.action === 'create' || CHARACTER_USE_TARGETS.some((target) => target.key === entry.action));

/**
 * 一张 Quick Start 卡的**钉选键**。
 *
 * 键空间与侧栏 / All Tools 弹层 / /suite/ai-tools 目录共用(键 = href 尾段,
 * 见 blocks/home/pinned-tools.ts 的头注),所以这里钉一下侧栏立刻多一行。
 *
 * 取的是「这张卡真正带你去的那个工具页」—— 从 CHARACTER_USE_TARGETS 派生而不是
 * 另写一份常量:目标面以后改路由(先例:#95 把 /tools/* 收敛到 /suite/*),钉选
 * 键跟着一起走,不会出现「钉的是老工具、点进去是新页」的分叉。Create Character
 * 没有 use target —— 它钉的就是本页。
 *
 * 认不出的 action 返回 null(卡照常渲染,只是不长钉选钮)—— 与 pinned-tools 读面
 * 「未知 key 静默过滤」同一条纪律:宁可少一颗按钮,不要钉一个不存在的键。
 */
export function quickStartPinKey(action: string): string | null {
  const href =
    action === 'create'
      ? '/suite/character'
      : CHARACTER_USE_TARGETS.find((target) => target.key === action)?.href;
  return href ? toolKeyFromHref(href) : null;
}

/**
 * 价格由服务端投影补上(CharacterModelOption.credits)。
 */
export const DESCRIBE_MODELS: { canonicalId: string; label: string }[] = [
  { canonicalId: 'seedream-4.0', label: 'Seedream 4' },
  { canonicalId: 'seedream-4.5', label: 'Seedream 4.5' },
  { canonicalId: 'gemini-3-pro-image', label: 'Nano Banana Pro' },
];

export const BUILD_MODEL_ID = 'gemini-3-pro-image';

/** 页面服务端投影出的「模型 + 现行价」;客户端只显示,不定价。 */
export interface CharacterModelOption {
  canonicalId: string;
  label: string;
  credits: number;
  /**
   * registry 的厂商 key,只用来解品牌标。可选:目录里这三条靠 slug 前缀就
   * 能解对品牌,但**只认 provider 的规则在没有这个字段的读面永远失效**
   * (资产卡那次就是这么漏的),投影侧本来就有,带上不花钱。
   */
  provider?: string;
}

/**
 * STYLES 表的 thumbnailUrl 同源系列,已镜像 R2 键
 * character-describe/style-{slug}.webp,不外链)。
 *
 * (`full body shot front view of ${style}. …`),此前那套自造短语是我们
 */
export const CHARACTER_STYLES: {
  label: string;
  thumb: string;
}[] = [
  { label: 'Photorealistic', thumb: describeAsset('style-photorealistic.webp') },
  { label: 'Digital Art', thumb: describeAsset('style-digital-art.webp') },
  { label: 'Anime', thumb: describeAsset('style-anime.webp') },
  { label: '3D', thumb: describeAsset('style-3d.webp') },
  { label: 'Pixar', thumb: describeAsset('style-pixar.webp') },
  { label: 'Fantasy', thumb: describeAsset('style-fantasy.webp') },
  { label: 'RPG', thumb: describeAsset('style-rpg.webp') },
  { label: 'ComicBook', thumb: describeAsset('style-comicbook.webp') },
  { label: 'Clay', thumb: describeAsset('style-clay.webp') },
  { label: 'Vector art', thumb: describeAsset('style-vector-art.webp') },
  { label: 'Minimalist', thumb: describeAsset('style-minimalist.webp') },
  { label: 'WaterColor', thumb: describeAsset('style-watercolor.webp') },
  { label: 'Oil Painting', thumb: describeAsset('style-oil-painting.webp') },
  { label: 'GTA', thumb: describeAsset('style-gta.webp') },
];

/**
 * 肖像),2026-08-24 按 docs/development.md 展示性资源方针镜像进我们自己的 R2。此前这
 * 四步全靠 CSS 渐变加一块圆角黑块占位,同一步的几张长得一模一样。
 */
/*
 * `thumb` 是选卡缩略图(332x444 单张街拍);`reference` 是真正喂给 i2i 的
 * (选卡用 options[].imageUrl,提交用 X 表的 imageUrl),2026-08-31 实拉
 * X 表全图核对过是 5x4 拼版。此前 buildVibeReferences 把选卡照当参考图
 * 8 张全图已按展示性资源方针镜像进我们的 R2(vibe-ref-{slug}.webp)。
 **/
export const LOOK_VIBES: {
  label: string;
  thumb: string;
  reference: string;
  background: string;
  filter: string;
}[] = [
  {
    label: 'Casual',
    thumb: buildAsset('vibe-casual.webp'),
    reference: buildAsset('vibe-ref-casual.webp'),
    background:
      'Full body shot of a character standing on a clean NYC sidewalk next to a glossy black luxury SUV. Sunny sky,solo subject.',
    filter:
      'Professional street photography style, Kodak Portra 400 film stock aesthetic, 35mm grain, lifted black levels on tone curve, subtle cyan-tinted shadows, cold creamy highlights, ,high quailty, 8k resolution',
  },
  {
    label: 'Street',
    thumb: buildAsset('vibe-street.webp'),
    reference: buildAsset('vibe-ref-street.webp'),
    background: 'The coastal streets of the US West Coast',
    filter:
      'retro filter,film texture.The light is soft and highly aesthetic. emphasizing a cinematic, high-quality, 8K, film-like texture',
  },
  {
    label: 'Fashion',
    thumb: buildAsset('vibe-fashion.webp'),
    reference: buildAsset('vibe-ref-fashion.webp'),
    background:
      'A clean and bustling New York street at night, a full-body photo of a person standing in front of a stone building wall,No passersby, the figure has its back to the wall',
    filter:
      'A raw, nocturnal documentary fashion editorial aesthetic. Harsh, direct flash. Dominated by cool, low-saturation colors with visible analog film grain throughout the frame, visible film grain ,high quailty, 8k resolution',
  },
  {
    label: '2000s',
    thumb: buildAsset('vibe-2000s.webp'),
    reference: buildAsset('vibe-ref-2000s.webp'),
    background:
      'A 2000s cluttered personal bedroom space. walls covered in posters, photos, clothing, outdated tech',
    filter:
      '2000s ccd filter, a warm, hazy natural light streaming from a window, A grainy, hazy texture with visible film grain., soulful atmosphere',
  },
  {
    label: 'Dystopian',
    thumb: buildAsset('vibe-dystopian.webp'),
    reference: buildAsset('vibe-ref-dystopian.webp'),
    background:
      'the character standing on a sand dune. Background features vast rolling desert dunes under a soft pink and orange gradient sky at dusk',
    filter:
      '35mm film grain style, High-fidelity textures, natural lighting, desaturated earth tones, photorealistic movie still style,high quality, 8k resolution',
  },
  {
    label: 'Vintage Glam',
    thumb: buildAsset('vibe-vintage-glam.webp'),
    reference: buildAsset('vibe-ref-vintage-glam.webp'),
    background:
      'Interior of a luxury vintage train carriage, dark polished wood paneling, ornate velvet curtains with golden tassels, a small side table with an antique brass lamp and crystal glasses, curved white vaulted ceiling, Art Deco aesthetic, cinematic retro atmosphere',
    filter:
      '90s luxury fashion editorial style, shot on 35mm film, hard on-camera flash, high contrast, heavy film grain, sparkling gold sequins with dazzling light flares, warm amber ambient light in the background, candid motion, low angle shot, vibrant colors, nostalgic glamorous vibe',
  },
  {
    label: 'Avant Garde',
    thumb: buildAsset('vibe-avant-garde.webp'),
    reference: buildAsset('vibe-ref-avant-garde.webp'),
    background:
      'Busy streets in Tokyo at night, at a crossroads,Character stands on the Wet ground',
    filter:
      'Cinematic,50mm, close-up full body,ARRI Camera filter,High noise, cyan-orange low saturation movie tones,Anamorphic Widescreen,high quailty, 8k resolution',
  },
  {
    label: '1920s',
    thumb: buildAsset('vibe-1920s.webp'),
    reference: buildAsset('vibe-ref-1920s.webp'),
    background: 'In the 1920s, a luxurious villa',
    filter: 'Cinematic, glamorous, black gold tones,high quailty, 8k resolution',
  },
];

export const GENDERS: { label: string; thumb: string }[] = [
  { label: 'Male', thumb: buildAsset('gender-male.webp') },
  { label: 'Female', thumb: buildAsset('gender-female.webp') },
  { label: 'Androgynous', thumb: buildAsset('gender-androgynous.webp') },
];

export const ETHNICITIES: { label: string; thumb: string }[] = [
  { label: 'Caucasian', thumb: buildAsset('ethnicity-caucasian.webp') },
  { label: 'African', thumb: buildAsset('ethnicity-african.webp') },
  { label: 'East Asian', thumb: buildAsset('ethnicity-east-asian.webp') },
  { label: 'Latino', thumb: buildAsset('ethnicity-latino.webp') },
];

export const AGE_RANGES: { label: string; thumb: string }[] = [
  { label: 'Teen', thumb: buildAsset('age-teen.webp') },
  { label: 'Young Adult', thumb: buildAsset('age-young-adult.webp') },
  { label: 'Middle-aged', thumb: buildAsset('age-middle-aged.webp') },
  { label: 'Senior', thumb: buildAsset('age-senior.webp') },
];

export const CANDIDATE_COUNT_DEFAULT = 4;
export const CANDIDATE_COUNT_MAX = 8;

/**
 * `full body shot front view of ${style}. ${description} face to viewer,
 */
export function describePrompt(userPrompt: string, styleLabel: string): string {
  return `full body shot front view of ${styleLabel}. ${userPrompt.trim()} face to viewer, background is a suitable beautiful scene`;
}

export interface BuildCharacterParts {
  vibe?: string;
  gender?: string;
  ethnicity?: string;
  /** Custom ethnicity 的自由文本(与 ethnicity 二选一)。 */
  customEthnicity?: string;
  age?: string;
  additional?: string;
}

const optionValue = (label: string) =>
  label.trim().toLowerCase().replace(/\s+/g, '-');

export function buildFormAttributes(
  parts: BuildCharacterParts
): Record<string, string> {
  const attributes: Record<string, string> = {};
  if (parts.vibe) attributes.lookVibe = optionValue(parts.vibe);
  if (parts.gender) attributes.gender = optionValue(parts.gender);
  const ethnicity = parts.customEthnicity?.trim() || parts.ethnicity;
  if (ethnicity) attributes.ethnicity = optionValue(ethnicity);
  if (parts.age) attributes.age = optionValue(parts.age);
  return attributes;
}

/** Build 是 i2i:所选 Vibe 的 20 格穿搭 moodboard(reference,非选卡照)作参考图。 */
export function buildVibeReferences(vibe?: string): string[] {
  const reference = LOOK_VIBES.find((entry) => entry.label === vibe)?.reference;
  return reference ? [reference] : [];
}

/**
 * background/filter 短语、无 vibe 也发兜底段、[Others] 写死 none 等)。
 *
 * `slug.replace(/-/g,' ')` 还原成词 —— 缺省值(Young Adult / Photorealistic)
 * 与段落取舍全照 chunk:
 * - 没选 vibe:整段不产出 [Outfit&Accessories] 与 [Background];
 * - [Outfit&Accessories] 的正文固定是 `{Vibe Image} As a reference …`(带换行);
 * - [Others] 只在用户真填了才追加(不送字面量 none 进模型);
 * - 段间 `\n\n`。
 */
export function buildPrompt(parts: BuildCharacterParts): string {
  const attributes = buildFormAttributes(parts);
  const vibe = LOOK_VIBES.find((entry) => entry.label === parts.vibe);

  const age = attributes.age?.replace(/-/g, ' ') || 'Young Adult';
  const ethnicity = attributes.ethnicity?.replace(/-/g, ' ') || '';
  const gender = attributes.gender?.replace(/-/g, ' ') || '';
  const artStyle = 'Photorealistic';
  const subject = [age, ethnicity, gender].filter(Boolean).join(' ');

  const sections = [
    `[Character]: a full-body model portrait masterpiece featuring a ${subject}, facing the camera`,
  ];
  if (vibe) {
    sections.push(
      '[Outfit&Accessories]:\n{Vibe Image} As a reference for outfit and accessories',
      `[Background]: ${vibe.background || vibe.label}`
    );
  }
  sections.push(
    `[Style&Filter]: ${artStyle}${vibe?.filter ? `, ${vibe.filter}` : ''}`
  );
  const additional = parts.additional?.trim();
  if (additional) sections.push(`[Others]: ${additional}`);
  sections.push(
    '[Negative prompt]: no text, do not display any logo or brand in clothes, shoes, or bags.'
  );
  return sections.join('\n\n');
}
