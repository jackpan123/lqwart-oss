/**
 * /suite/ai-tools 工具卡媒体:R2 镜像键 → poster/video URL 的显式映射。
 *
 * 键 = catalog 卡的 mediaKey(缺省 = card.key)。素材由
 * `pnpm home-assets:stage -- --catalog app-home` + `home-assets:upload`
 * 段)。**不拼 URL 不猜文件名**(#102 教训):缺键返回 null,卡片退化为
 * 渐变占位块而不是坏图。
 */
import { TOOL_CATALOG } from '@/config/tools/catalog';
import { appHomeAsset } from '@/shared/blocks/home/assets';

export type ToolCardMedia = { poster: string; video: string };

/** poster 后缀不统一(relight-video 源头就是 jpg),逐键显式。 */
const pair = (
  key: string,
  posterExt: 'webp' | 'jpg' = 'webp'
): ToolCardMedia => ({
  poster: appHomeAsset(`ai-tools/${key}.${posterExt}`),
  video: appHomeAsset(`ai-tools/${key}.mp4`),
});

const AI_TOOL_MEDIA: Record<string, ToolCardMedia> = {
  'frame-to-video': pair('frame-to-video'),
  'text-to-video': pair('text-to-video'),
  'smart-shot': pair('smart-shot'),
  'edit-video': pair('edit-video'),
  'dub-video': pair('dub-video'),
  'replace-background': pair('replace-background'),
  'relight-video': pair('relight-video', 'jpg'),
  'motion-sync': pair('motion-sync'),
  'lip-sync': pair('lip-sync'),
  'upscale-video': pair('upscale-video'),
  'replace-character': pair('replace-character'),
  'extend-video': pair('extend-video'),
  'add-sound-effect': pair('add-sound-effect'),
  'restyle-video': pair('restyle-video'),
  'create-image': pair('create-image'),
  'image-variations': pair('image-variations'),
  'edit-image': pair('edit-image'),
  'expand-image': pair('expand-image'),
  'image-upscale': pair('image-upscale'),
  'change-image-background': pair('change-image-background'),
  'multi-view': pair('multi-view'),
  'camera-angle-control': pair('camera-angle-control'),
  'face-swap': pair('face-swap'),
  'create-character': pair('create-character'),
  'character-image': pair('character-image'),
  'character-video': pair('character-video'),
  // talking-video / character-motion-sync 两张派生卡经 catalog.mediaKey
  // 落到 lip-sync / motion-sync 键,这里不再登记。
  'create-world': pair('create-world'),
  '3d-world-cam': pair('3d-world-cam'),
  'cast-in-scene': pair('cast-in-scene'),
  'create-voice-over': pair('create-voice-over'),
  'create-music': pair('create-music'),
  'create-sound-effects': pair('create-sound-effects'),
  'voice-clone': pair('voice-clone'),
  'voice-changer': pair('voice-changer'),
};

export const toolCardMedia = (mediaKey: string): ToolCardMedia | null =>
  AI_TOOL_MEDIA[mediaKey] ?? null;

/**
 * `/suite/{slug}` 里的工具段 —— **不是** href 末段:image-upscale 的目录 href
 * 带模型段(`/suite/image-upscale/topaz-lab`),按末段取会得到 `topaz-lab`。
 */
export const suiteSlugFromHref = (href: string): string | null =>
  /^\/suite\/([^/?#]+)/.exec(href)?.[1] ?? null;

/**
 * suite 域页 slug → 媒体键。**只扫 video / image / audio 三段**,不是全 catalog:
 * character 段有三张派生卡的 href 指回 video/image 两段的工具面
 * (character-image → /suite/create-image、character-video → /suite/animate-video),
 * 全扫会让它们的媒体键把域页卡覆盖掉 —— 那正是 #102 那批「九张里四张贴错图」
 * 的同一个坑,只不过换了个入口。
 *
 * 2026-08-17 扩到 audio 段(此前 audio 的 href 还是 `/tools/*` 营销页,压根扫不出
 * suite slug,5 张卡一律无图)。**为什么这次不会重蹈覆辙**:覆盖只会发生在两张卡
 * 的 `/suite/{slug}` 段撞名时,而 audio 的 5 个 slug
 * (create-voice-over / create-music / create-sound-effect / voice-clone /
 * voice-changer)与 video、image 两段的全部 slug 都不相交 —— 它们是这一域自己的
 * 五条新路由,不是指回别处的派生卡。character / world 两段仍然不扫。
 *
 * `create-sound-effects`(复数,R2 文件名),桥接是这张表天然给的 —— 键是 href
 * 里的 slug、值是 card.key,不需要额外的 mediaKey。
 */
const SUITE_MEDIA_KEY_BY_SLUG: Record<string, string> = Object.fromEntries(
  TOOL_CATALOG.filter(
    (section) =>
      section.key === 'video' ||
      section.key === 'image' ||
      section.key === 'audio'
  ).flatMap((section) =>
    section.cards.flatMap((card) => {
      const slug = suiteSlugFromHref(card.href);
      return slug ? [[slug, card.mediaKey ?? card.key] as const] : [];
    })
  )
);

/**
 * /suite/image 与 /suite/video 汇总页卡片的 poster + hover 演示片。
 *
 * 键是**域页的 tool slug**(与 catalog 卡 key 常常不同名:animate-video 的素材
 * 键是 frame-to-video、video-upscale 的是 upscale-video),映射由 catalog 的
 * href 反查得到 —— 目录页与域页因此天然同图,不存在第二张手写表可以写歪。
 **/
export const suiteToolMedia = (slug: string): ToolCardMedia | null => {
  const mediaKey = SUITE_MEDIA_KEY_BY_SLUG[slug];
  return mediaKey ? toolCardMedia(mediaKey) : null;
};
