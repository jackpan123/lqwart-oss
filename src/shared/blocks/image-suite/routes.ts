/**
 * Image Suite 路由工具。
 **/
import type { ImageToolConfig } from './types';

export const SUITE_BASE = '/suite';

/** 汇总页卡片 / 侧栏跳转用的工具面 href(带 model 段的补默认模型)。 */
export function toolHref(tool: ImageToolConfig): string {
  if (tool.hasModelRoute && tool.defaultModel) {
    return `${SUITE_BASE}/${tool.slug}/${tool.defaultModel}`;
  }
  return `${SUITE_BASE}/${tool.slug}`;
}

/**
 * `/suite/{tool}[/{model}]` 里的工具段(非 suite 路径返回 undefined)。
 *
 * 侧栏高亮与顶栏面包屑都要靠它认「当前在哪个工具面」——**不能**用路径前缀
 * 比较:这两处的目录 href 可能带 model 段(image-upscale 指 `topaz-lab`),
 * 就住裸路由),前缀比较必然漏掉其中一头。
 * 用 indexOf 而不是固定下标:locale 前缀存在与否都能认。
 */
export function suiteToolSegment(path: string): string | undefined {
  const parts = path.split('/').filter(Boolean);
  const at = parts.indexOf('suite');
  return at >= 0 ? parts[at + 1] : undefined;
}

/**
 * 旧 /tools/{slug} 与 /ai-image-generator 的收敛目标(不破链)。
 *
 * 唯一消费者是 `app/[locale]/(app)/tools/[slug]/page.tsx`:命中即 302 到 suite
 * 面,查不到才回落老的 ToolWorkbench。所以**键 = 旧 /tools 尾段**,值 = 新
 *
 * 值一律落**裸路由**:带模型段的面裸进时会自己补默认段,而在这里写死一个
 * 模型 id,换默认模型那天这条老链就指向一个不存在的模型页。
 */
export const LEGACY_TOOL_REDIRECTS: Record<string, string> = {
  'edit-image': `${SUITE_BASE}/edit-image`,
  'expand-image': `${SUITE_BASE}/expand-image`,
  'image-variations': `${SUITE_BASE}/image-variations`,
  'image-upscale': `${SUITE_BASE}/image-upscale`,
  'change-background': `${SUITE_BASE}/change-image-background`,
  'multi-view': `${SUITE_BASE}/multi-view`,
  'camera-angle-control': `${SUITE_BASE}/camera-angle-control`,
  'face-swap': `${SUITE_BASE}/face-swap`,
  /*
   * Video 域 14 面(2026-08-16)。`text-to-video` 从来没有过 /tools 页
   * (它的老入口是营销落地页 /ai-video-generator,那页不动 —— 落地页有它自己的
   * 可能落到这个尾段,给它一个正确的去处比给一个 404 强。
   */
  // World 域 3 面(2026-08-19)。create-world 从没有过 /tools 页,给一条
  // 与音频 text-to-video 同理的正确去处。
  'create-world': `${SUITE_BASE}/create-world`,
  '3d-world-cam': `${SUITE_BASE}/3d-world-cam`,
  'cast-in-scene': `${SUITE_BASE}/cast-in-scene`,
  'frame-to-video': `${SUITE_BASE}/animate-video`,
  'text-to-video': `${SUITE_BASE}/create-video`,
  'smart-shot': `${SUITE_BASE}/smart-shot`,
  'edit-video': `${SUITE_BASE}/modify-video`,
  'replace-background': `${SUITE_BASE}/replace-background`,
  'relight-video': `${SUITE_BASE}/relight-video`,
  // VFX 已关停(LQW-302):旧 /tools/vfx 落同组 tab 的 Replace Background。
  vfx: `${SUITE_BASE}/replace-background`,
  'motion-sync': `${SUITE_BASE}/motion-sync`,
  'lip-sync': `${SUITE_BASE}/lip-sync`,
  'upscale-video': `${SUITE_BASE}/video-upscale`,
  'replace-character': `${SUITE_BASE}/replace-character`,
  'extend-video': `${SUITE_BASE}/extend-video`,
  'add-sound-effect': `${SUITE_BASE}/add-sound-effect`,
  'restyle-video': `${SUITE_BASE}/restyle-video`,
};

/**
 * 自己的产品命名(byte-plus- 渠道前缀、wan2-7-image、大写 O 的 kling-O1)。
 * 对齐是破坏性变更 —— 站内引用改一遍就完了,用户书签和站外链接改不了,
 * 所以老段在这里收 302 到新段,不破链。
 *
 * 那两款模型确实没有了,404 才是诚实的答复。
 */
export const LEGACY_CREATE_MODEL_SLUGS: Record<string, string> = {
  'seedream-5-pro': 'byte-plus-seedream-5-pro',
  'seedream-5.0-pro': 'byte-plus-seedream-5-pro',
  'seedream-5-lite': 'byte-plus-seedream-5-lite',
  'seedream-4-5': 'byte-plus-seedream-4-5',
  'seedream-4': 'byte-plus-seedream-4',
  'wan-2-7': 'wan2-7-image',
  'kling-o1': 'kling-O1',
};
