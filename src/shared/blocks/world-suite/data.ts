/**
 * - 域首页与 Character 域完全同构(双入口卡 + Quick Starts 三卡),卡面素材
 *   复用 ai-tools 卡的 R2 镜像(create-world / 3d-world-cam / cast-in-scene
 *   三键已随 #285 的搬运批就位)。
 *   (Aspect Ratio 弹层 / Focal Length 滑杆截图)。
 * - 价格不在这里写死 —— 页面服务端从 model_price 投影取,与内核实扣同源。
 */
import { appHomeAsset } from '@/shared/blocks/home/assets';
import { toolKeyFromHref } from '@/shared/blocks/home/pinned-tools';

/**
 * Browse Library 入口卡中间那张 96×40 的世界拼图(4 个圆形世界缩略图叠成一条)。
 *
 * 2026-08-31 按 docs/development.md 展示性资源方针镜像进我们自己的 R2
 * 域那张 5 头像条(character-quickstarts/browse-library.webp)同一条通道。
 *
 * 此前这一格是拿三张 Quick Start poster 现拼的圆形头像叠层 —— 形似而已:
 */
export const WORLD_BROWSE_LIBRARY_STRIP = appHomeAsset(
  'world-quickstarts/browse-library.webp'
);

/**
 * 「Create World」两选弹框的卡面演示图(R2 镜像键)。
 *
 * UI 浮层,只贴图即可;这里图里只有一张倾斜的照片,暗底卡 / 提示词横条 / 品牌
 * 色圆徽章全是 DOM 画的,所以 create-world-dialog 仍要叠一层 DOM。
 */
const createWorldAsset = (name: string) => appHomeAsset(`world-create/${name}`);

export const WORLD_CREATE_THUMBS = {
  image: createWorldAsset('from-image.png'),
  describe: createWorldAsset('describe.webp'),
} as const;

/**
 * 「Create from image」0 张图空态的三件套(2026-09-01 按展示性资源方针从
 * 旋 -8.64°)+ 整块 40% 透明度的背景贴图。
 */
export const WORLD_CREATE_EMPTY = {
  collageA: createWorldAsset('empty-collage-a.webp'),
  collageB: createWorldAsset('empty-collage-b.webp'),
  background: createWorldAsset('empty-bg.webp'),
} as const;

/**
 * Preview 360° Pano 的预计耗时文案 —— 按钮价签副行与 pano 步 loading 行
 * **同源同值**(此前两处各写一遍)。
 *
 * LQW-137 三单 8m37s–9m06s(docs/validation-runs/LQW-137.json 的 observations);
 * 此前写的 ~3 min 已过期。后端换快了只改这一行。
 */
export const PANO_ETA_LABEL = '~9 min';

/**
 * 弹框两阶段的预估秒数(LQW-173 超时提示用;本地计时 ≥ 它 × 1.75 仍在跑
 * 就说「比平常久」)。全景与上面的 ~9 min 同源;3D 沿用弹框里「~5 min」。
 * 不是 world-forms.ts 的 deadlineMs —— 那是硬超时上限,不是典型耗时。
 */
export const PANO_ESTIMATED_SECONDS = 540;
export const SCENE_ESTIMATED_SECONDS = 300;

/**
 * Create World 弹框顶栏「Watch Tutorial」要播的教程片(YouTube embed URL)。
 *
 * 两点与别处不同,改之前先知道:
 * - 这是**全站唯一一处外链**。展示性资源方针要求「禁止热链外站 URL」,但那条
 *
 * 置回 null 则按钮与播放弹层一并不渲染(不留死按钮),换成我们自己的教程片
 * 也只改这一行。
 */
export const WORLD_TUTORIAL_VIDEO_URL: string | null =
  'https://www.youtube.com/embed/C8nllzmFBc4?start=91';

/**
 * `image_ZTFqcvcv` / `image_tt0nv51l` 与我们 `ai-tools/{key}.webp` sha256 全等,
 * mp4 同样全等。所以这里继续复用 toolCardMedia,不另开一套键
 * (Character 域反而必须另开:那边域首页的 mediaUrl 与 catalog 不是同一支)。
 */
export const WORLD_QUICK_STARTS: {
  key: string;
  title: string;
  /** ai-tools R2 素材键(poster + hover 演示片)。 */
  mediaKey: string;
  action: 'create' | 'cam' | 'cast';
  /** 这张卡真正带你去的工具页 —— 同时是钉选键的来源。 */
  href: string;
}[] = [
  {
    key: 'create-world',
    title: 'Create World',
    mediaKey: 'create-world',
    action: 'create',
    href: '/suite/create-world',
  },
  {
    key: '3d-world-cam',
    title: '3D World Cam',
    mediaKey: '3d-world-cam',
    action: 'cam',
    href: '/suite/3d-world-cam',
  },
  {
    key: 'cast-in-scene',
    title: 'Cast in Scene',
    mediaKey: 'cast-in-scene',
    action: 'cast',
    href: '/suite/cast-in-scene',
  },
];

/**
 * sidebar`,与 Character 域同一颗按钮)。
 *
 * 键空间与侧栏 / All Tools 弹层 / /suite/ai-tools 目录共用(键 = href 尾段,
 * 见 blocks/home/pinned-tools.ts 头注),三条都在 TOOL_GROUPS 的 World 段里,
 * 所以这里钉一下侧栏立刻多一行。从 href 派生而不是另写一份常量:目标面以后改
 * 路由,钉选键跟着一起走。
 */
export function worldQuickStartPinKey(key: string): string | null {
  const href = WORLD_QUICK_STARTS.find((card) => card.key === key)?.href;
  return href ? toolKeyFromHref(href) : null;
}

export const WORLD_SHOT_ASPECTS = [
  '9:16',
  '2:3',
  '3:4',
  '1:1',
  '4:3',
  '3:2',
  '16:9',
  '21:9',
] as const;

export const LENS_STOPS = [23, 35, 50, 85, 135, 200, 300] as const;
export const LENS_MIN = 23;
export const LENS_MAX = 300;
export const DEFAULT_LENS_MM = 85;

/**
 * `[[23,120],[35,105],[50,90],[85,75],[135,60],[200,45],[300,30]]`;漫游相机
 * 初始 fov=75,`[`/`]` 在 30–120 之间调。此前我们按 35mm 全幅片高算
 * (另一半是 .spz 档位,见 splat-viewer.tsx 头注)。
 */
export const LENS_FOV_TABLE: readonly (readonly [mm: number, fov: number])[] = [
  [23, 120],
  [35, 105],
  [50, 90],
  [85, 75],
  [135, 60],
  [200, 45],
  [300, 30],
];
/** 漫游相机的初始 FOV(= 默认 85mm 那一档)。 */
export const ROAM_DEFAULT_FOV = 75;

/** 焦距(mm)→ FOV(度):刻度之间按段线性插值,越界夹到两端。 */
export function lensToFov(lensMm: number): number {
  const t = LENS_FOV_TABLE;
  if (lensMm <= t[0][0]) return t[0][1];
  if (lensMm >= t[t.length - 1][0]) return t[t.length - 1][1];
  for (let i = 0; i < t.length - 1; i += 1) {
    const [mm0, fov0] = t[i];
    const [mm1, fov1] = t[i + 1];
    if (lensMm <= mm1)
      return fov0 + ((lensMm - mm0) / (mm1 - mm0)) * (fov1 - fov0);
  }
  return t[t.length - 1][1];
}

/** FOV(度)→ 焦距(mm):lensToFov 的反函数(表是单调递减的,段内互逆)。 */
export function fovToLens(fov: number): number {
  const t = LENS_FOV_TABLE;
  if (fov >= t[0][1]) return t[0][0];
  if (fov <= t[t.length - 1][1]) return t[t.length - 1][0];
  for (let i = 0; i < t.length - 1; i += 1) {
    const [mm0, fov0] = t[i];
    const [mm1, fov1] = t[i + 1];
    if (fov >= fov1) return mm0 + ((fov0 - fov) / (fov0 - fov1)) * (mm1 - mm0);
  }
  return t[t.length - 1][0];
}

/*
 * samples 是 `WORLD_TEMPLATES.slice(0,4)` 的世界模板卡(名字+caption),
 * 不是随机填死数组 —— 现在弹框直接吃传进来的 templates,数据同源。
 */

export function worldNameFromPrompt(prompt: string): string {
  const words = prompt
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 5);
  if (words.length === 0) return 'Untitled World';
  return words
    .map((w) => (w.length > 2 ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ')
    .slice(0, 60);
}

/** 单个 World 面的模型投影(服务端注入;null = 未上架,按钮闸死)。 */
export interface WorldModelOption {
  slug: string;
  credits: number;
}

/** 域页/工作台一次拿齐的三面模型(+ take-photo 的 2× 影子档)。 */
export interface WorldSuiteModels {
  pano: WorldModelOption | null;
  scene: WorldModelOption | null;
  shot: WorldModelOption | null;
  /**
   * Take Shot 三态计价的 2× 档(world.shot_cast 影子 canonical,迁移 0070)。
   * null = 影子行未上架 —— 价签与提交一起退回基准档(world-forms.ts 同注)。
   */
  shotCast: WorldModelOption | null;
}

/**
 * cdn `image_JfnLt-Af_168x168` 原件,2026-09-01 按展示性资源方针转存我们 R2)。
 */
export const WORLD_CAM_CHARACTER_LIBRARY_ICON = appHomeAsset(
  'world-cam/character-library.webp'
);
