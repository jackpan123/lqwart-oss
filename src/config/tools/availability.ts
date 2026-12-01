/** 2026-10-26 supply audit. No verified enabled route on the three suppliers,
 * or the current specialized form is tied to a retired model/helper.
 * Do not silently substitute a general image generator for a specialized tool.
 */
export const RETIRED_TOOL_SLUGS = new Set([
  'smart-shot',
  'modify-video',
  'dub-video',
  'replace-background',
  'relight-video',
  'motion-sync',
  'video-upscale',
  'replace-character',
  'extend-video',
  'add-sound-effect',
  'restyle-video',
  'vfx',
  'reference-video',
  'image-variations',
  'edit-image',
  'expand-image',
  'image-upscale',
  'change-image-background',
  'multi-view',
  'camera-angle-control',
  'face-swap',
  'skin-enhancer',
  'create-music',
  'create-sound-effect',
  'voice-clone',
  'voice-changer',
  'design-voice',
  'transcribe-audio',
  'create-world',
  'create-pano',
  'create-3d-world',
  'cast-in-scene',
  'take-photo',
]);

export function isToolAvailable(slug: string): boolean {
  return !RETIRED_TOOL_SLUGS.has(slug);
}
export function isToolHrefAvailable(href: string): boolean {
  if (href.includes('create-voice=true')) return false;
  const match = href.match(/\/(?:suite|tools)\/([^/?#]+)/);
  return !match || isToolAvailable(match[1]);
}
