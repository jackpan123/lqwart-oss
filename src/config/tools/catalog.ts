/**
 * Shared Suite tool catalog. Labels and video ordering were checked in the
 * Codex browser on 2026-10-10. The workbench switcher and directory consume
 * these same routes; media keys retain existing R2 asset identities.
 */

import { DUB_LANGUAGES } from '@/shared/contracts/dub-languages';

import { isToolHrefAvailable } from './availability';

/**
 * `WorldHome` / `AudioHome` 把它们当作**网格里的头两格**渲染(与工具卡同一个
 * grid 的前两个 children),用的是入口卡组件(150°/340° 渐变细边,我们这边是
 * `image-suite/suite-entry-card.tsx`)。`variant` 决定卡中间那 40px 的图标:
 * `create` = 该域的线稿图标 + ⊕;`library` = 96×40 的缩略图条 + ›。
 */
export type ToolQuickLink = {
  label: string;
  href: string;
  variant: 'create' | 'library';
};

export type ToolCard = {
  /** 卡唯一 key(= 资产键;派生卡有自己的 key 但可复用素材) */
  key: string;
  title: string;
  /**
   * 描述行也没有原生 tooltip(我们此前挂在 `<a title>` 上,hover 会冒出一个
   * 这张卡「到底干什么」的唯一书面定义。
   */
  description: string;
  /** 我们的落地路由(pin key = 尾段) */
  href: string;
  isNew?: boolean;
  isHot?: boolean;
  /** R2 素材键;缺省 = key(派生卡在 assets 映射层复用) */
  mediaKey?: string;
};

export type ToolCatalogSection = {
  key: 'video' | 'image' | 'character' | 'world' | 'audio';
  label: string;
  quickLinks?: ToolQuickLink[];
  cards: ToolCard[];
};

const ALL_TOOL_CATALOG: ToolCatalogSection[] = [
  {
    key: 'video',
    label: 'Video',
    // 视频工具入口统一使用 /suite/*；目录、钉选与工作台切换共用这些路由。
    // href 落**裸路由**而不是带模型段:带段的默认模型是面自己的事(裸进时补
    // 默认段),目录页写死一个模型 id 会在换默认模型那天变成一条哑链;
    // image-upscale 那条带段是例外,因为它的裸路由本来就不是壳页。
    // 旧 /tools/{slug} 入口在 image-suite/routes.ts 的 LEGACY_TOOL_REDIRECTS 收敛。
    cards: [
      {
        key: 'text-to-video',
        title: 'Create Video',
        description: 'Generate videos from text prompts',
        href: '/suite/create-video',
        isHot: true,
      },
      {
        key: 'frame-to-video',
        title: 'Frame to Video',
        description: 'Generate videos from images',
        href: '/suite/animate-video',
      },
      {
        key: 'smart-shot',
        title: 'Smart Shot',
        description: 'Storyboard sheet + cinematic video',
        href: '/suite/smart-shot',
      },
      {
        key: 'edit-video',
        title: 'Edit Video',
        description: 'Modify or retake videos (Kling O1, LTX-2)',
        href: '/suite/modify-video',
      },
      {
        key: 'dub-video',
        title: 'Dub Video',
        description: `Dub your video into ${DUB_LANGUAGES.length} languages with optional lip sync`,
        href: '/suite/dub-video',
        isNew: true,
      },
      {
        key: 'replace-background',
        title: 'Replace Background',
        description: 'Swap the scene behind your subject',
        href: '/suite/replace-background',
      },
      {
        key: 'relight-video',
        title: 'Relight Video',
        description: 'Relight a video to match a reference look',
        href: '/suite/relight-video',
      },
      {
        key: 'motion-sync',
        title: 'Motion Sync',
        description: 'Sync motion from a reference video',
        href: '/suite/motion-sync',
      },
      {
        key: 'lip-sync',
        title: 'Lip-Sync',
        description: 'Lip-sync videos from audio and image',
        href: '/suite/lip-sync',
      },
      {
        key: 'upscale-video',
        title: 'Upscale Video',
        description: 'Enhance videos to higher resolution',
        href: '/suite/video-upscale',
      },
      {
        key: 'replace-character',
        title: 'Replace Character',
        description: 'Swap characters in videos',
        href: '/suite/replace-character',
      },
      {
        key: 'extend-video',
        title: 'Extend Video',
        description: 'Extend videos from existing video',
        href: '/suite/extend-video',
      },
      {
        key: 'add-sound-effect',
        title: 'Add Sound Effect',
        description: 'Add sound effects to videos',
        href: '/suite/add-sound-effect',
      },
      {
        key: 'restyle-video',
        title: 'Restyle Video',
        description: 'Re-render footage in a new style.',
        href: '/suite/restyle-video',
      },
    ],
  },
  {
    key: 'image',
    label: 'Image',
    cards: [
      {
        key: 'create-image',
        title: 'Create Image',
        description: 'Generate pictures from a prompt.',
        href: '/suite/create-image',
      },
      {
        key: 'image-variations',
        title: 'Image Variations',
        description: 'New takes built from one reference.',
        href: '/suite/image-variations',
      },
      {
        key: 'edit-image',
        title: 'Edit Image',
        description: 'Describe, circle, or annotate the change.',
        href: '/suite/edit-image',
      },
      {
        key: 'expand-image',
        title: 'Expand Image',
        description: 'Grow the frame beyond its edges.',
        href: '/suite/expand-image',
      },
      {
        key: 'image-upscale',
        title: 'Image Upscale',
        description: 'Sharpen and enlarge without repainting.',
        href: '/suite/image-upscale/topaz-lab',
      },
      {
        key: 'change-image-background',
        title: 'Change Background',
        description: 'Put your subject on a new backdrop.',
        href: '/suite/change-image-background',
      },
      {
        key: 'multi-view',
        title: 'Multi View',
        description: 'Nine camera angles from one image.',
        href: '/suite/multi-view',
      },
      {
        key: 'camera-angle-control',
        title: 'Camera Angle Control',
        description: 'Rotate the camera around your subject.',
        href: '/suite/camera-angle-control',
      },
      {
        key: 'face-swap',
        title: 'Face Swap',
        description: 'Move a face onto another picture.',
        href: '/suite/face-swap',
      },
    ],
  },
  {
    key: 'character',
    label: 'Character',
    quickLinks: [
      {
        label: 'Create Character',
        href: '/suite/character',
        variant: 'create',
      },
      {
        label: 'Browse Library',
        href: '/suite/characters-and-worlds',
        variant: 'library',
      },
    ],
    cards: [
      {
        key: 'create-character',
        title: 'Create Character',
        description: 'Build a reusable character from scratch.',
        href: '/suite/character',
        isNew: true,
      },
      {
        key: 'character-image',
        title: 'Character Image',
        description: 'Picture your character in a new scene.',
        href: '/suite/create-image',
      },
      /*
       * 派生卡跟着基础工具一起迁:它们的 href 就是基础工具页,「同 tool 同
       * pin key」是这三张卡的定义。留在 /tools/* 会有两处坏:pin key 变成
       * TOOL_GROUPS 里已不存在的尾段(钉了没反应,PINNED_TOOL_CATALOG 查不到
       * 就静默丢),以及点进去先吃一次 302 才到工作台。
       */
      {
        key: 'character-video',
        title: 'Character Video',
        description: 'Set your character in motion.',
        href: '/suite/animate-video',
      },
      {
        key: 'talking-video',
        title: 'Talking Video',
        description: 'Give your character a speaking part.',
        href: '/suite/lip-sync',
        mediaKey: 'lip-sync',
      },
      {
        key: 'character-motion-sync',
        title: 'Motion Sync',
        description: 'Drive your character with reference motion.',
        href: '/suite/motion-sync',
        mediaKey: 'motion-sync',
      },
    ],
  },
  {
    key: 'world',
    label: 'World',
    // World 域 3 工具已迁 /suite/*(2026-08-19,裸路由 = pin key 纪律,
    // 见 audio 段长注)。Browse Library 落域页(库住在域页右面板)。
    quickLinks: [
      { label: 'Create World', href: '/suite/create-world', variant: 'create' },
      { label: 'Browse Library', href: '/suite/world', variant: 'library' },
    ],
    cards: [
      {
        key: 'create-world',
        title: 'Create World',
        description: 'Build an explorable world from text or image.',
        href: '/suite/create-world',
        // 没有 isNew,`WorldHome` 也不给 HomeCard 传这个 prop —— World 区在
      },
      /*
       * /suite/world?tool=create-3d-world / ?tool=take-photo,World 域首页
       * 消费 ?tool 弹 Choose a World、同页覆盖层开镜头。我们的 href **故意
       * 不改指带 ?tool 的写法**:pin key = href 尾段(本文件头注纪律),
       * `world?tool=…` 会让两张卡的钉选键非法且互撞;改由这两个旧路由页
       * 与老外链都不炸。
       */
      {
        key: '3d-world-cam',
        title: '3D World Cam',
        description: 'A 3D scene you can move the camera through.',
        href: '/suite/3d-world-cam',
      },
      {
        key: 'cast-in-scene',
        title: 'Cast in Scene',
        description: 'Drop a character into a world shot.',
        href: '/suite/cast-in-scene',
      },
    ],
  },
  {
    key: 'audio',
    label: 'Audio',
    // Audio 域 5 项已迁到 /suite/*(工作台,声明表在 audio-suite/data.ts)。
    //
    // href 写**裸路由**,不写 `/suite/{slug}/{model}` —— 这条与 image-upscale
    // 那个「带段例外」相反,原因是钉选:pin key = href 尾段,而音频这几个模型段
    // 带下划线(`eleven_multilingual_v2` / `eleven_text_to_sound_v2` /
    // `eleven_english_sts_v2`),contracts/pinned-tools.ts 的 PinnedToolKey 是
    // `^[a-z0-9-]+$` —— 带段写法会让这三张卡的钉选 POST 当场 400(乐观补丁再翻
    // 回去),按钮就成了点了没反应的空壳。裸路由的尾段恰好 = 域页卡的 tool slug,
    // 于是目录页 / 域页 / 侧栏 / All Tools 弹层四处钉的是同一个键。
    // 裸路由不是哑链:5 个工具各有 page.tsx 与 [model]/page.tsx 两个入口,
    // 裸进去渲染的是同一个工作台。带模型段的那种形态保留在**域页卡**上
    //
    // 素材:href 的 `/suite/{slug}` 段是 ai-tools/assets.ts 反查媒体键的入口,
    // 所以改 href 的同时素材自动接上;`create-sound-effect`(单数 slug)对
    // `create-sound-effects`(复数素材键)的桥接**不需要 mediaKey** —— 反查表
    // 的键是 slug、值是 card.key,天然就是这一对,加 mediaKey 只是重复自己。
    quickLinks: [
      {
        label: 'Create Voice',
        href: '/suite/audio?create-voice=true',
        variant: 'create',
      },
      // 右面板、不改地址;我们落域页 —— 与 World 区 Browse Library 同款取舍
      // (库住在域页,深链开面板要 audio-suite-home 收一个 query,不在本批)。
      { label: 'Voice Library', href: '/suite/audio', variant: 'library' },
    ],
    cards: [
      {
        key: 'create-voice-over',
        title: 'Create voice-over',
        description: 'Natural narration from your script.',
        href: '/suite/create-voice-over',
      },
      {
        key: 'create-music',
        title: 'Create Music',
        description: 'Original tracks from a text brief.',
        href: '/suite/create-music',
      },
      {
        key: 'create-sound-effects',
        title: 'Create Sound Effects',
        description: 'Foley and effects on demand.',
        href: '/suite/create-sound-effect',
      },
      {
        key: 'voice-clone',
        title: 'Voice Clone',
        // 此前是我们自写的近义句 —— 功能性标签文案不在品牌豁免清单里,批⑥抄齐。
        description: 'Clone a voice from a short audio sample.',
        href: '/suite/voice-clone',
      },
      {
        key: 'voice-changer',
        title: 'Voice Changer',
        description: 'Shift a recording into another voice.',
        href: '/suite/voice-changer',
      },
    ],
  },
];

export const TOOL_CATALOG: ToolCatalogSection[] = ALL_TOOL_CATALOG.map(
  (section) => ({
    ...section,
    cards: section.cards.filter((card) => isToolHrefAvailable(card.href)),
    quickLinks: section.quickLinks?.filter((link) =>
      isToolHrefAvailable(link.href)
    ),
  })
);

/** 目录页 tab 词表(All/Pinned + 5 分区;Tutorials 是右侧独立按钮)。 */
export const TOOL_CATALOG_TABS = [
  { key: 'all', label: 'All' },
  { key: 'pinned', label: 'Pinned' },
  ...TOOL_CATALOG.map((section) => ({
    key: section.key,
    label: section.label,
  })),
] as const;
