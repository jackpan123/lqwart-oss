/**
 * Media slots used by the app home and a few workbenches. Keys resolve through
 * the shared demo-media resolver (src/shared/lib/demo-media.ts): placeholders by
 * default, or a deployment's own media under NEXT_PUBLIC_DEMO_MEDIA_BASE_URL.
 */
import { createDemoMediaResolver } from '@/shared/lib/demo-media';

export const appHomeAsset = createDemoMediaResolver('app-home');

/** Thumbnails for the tool cards on the home grid. */
export const SUITE_IMAGES = {
  smartShot: appHomeAsset('suite/smart-shot.webp'),
  adRemake: appHomeAsset('suite/ad-remake.webp'),
  replaceBackground: appHomeAsset('suite/replace-background.webp'),
  relightVideo: appHomeAsset('suite/relight-video.webp'),
  motionSync: appHomeAsset('suite/motion-sync.webp'),
  lipSync: appHomeAsset('suite/lip-sync.webp'),
  editVideo: appHomeAsset('suite/edit-video.webp'),
  editImage: appHomeAsset('suite/edit-image.webp'),
  imageUpscale: appHomeAsset('suite/image-upscale.webp'),
  frameToVideo: appHomeAsset('suite/frame-to-video.webp'),
  textToVideo: appHomeAsset('suite/text-to-video.webp'),
  createImage: appHomeAsset('suite/create-image.webp'),
  createMusic: appHomeAsset('suite/create-music.webp'),
  createVoiceOver: appHomeAsset('suite/create-voice-over.webp'),
  multiView: appHomeAsset('suite/multi-view.webp'),
  cameraAngleControl: appHomeAsset('suite/camera-angle-control.webp'),
} as const;

/** Media used inside /suite/* workbenches (not home thumbnails). */
export const SUITE_WORKBENCH_MEDIA = {
  /** Demo clip on the edit-image empty state (also used as a blurred backdrop). */
  editImageDemo: appHomeAsset('suite/edit-image-demo.mp4'),
  /** Shared background for audio cards in the asset library. */
  audioCardBackground: appHomeAsset('suite/audio-card-bg.webp'),
} as const;

/** Rating faces in the feedback dialog, angriest first; `key` is the API value. */
export const FEEDBACK_EMOJIS = [
  { key: 'very-angry', label: 'Very unhappy', emoji: '😠' },
  { key: 'disappointed', label: 'Unhappy', emoji: '🙁' },
  { key: 'neutral', label: 'Neutral', emoji: '😐' },
  { key: 'relieved', label: 'Happy', emoji: '🙂' },
  { key: 'star-struck', label: 'Very happy', emoji: '🤩' },
] as const;

/** Sample stills used as reference-image examples on the image tools. */
export function sampleStill(slot: string): string {
  return appHomeAsset(`samples/${slot}.webp`);
}
