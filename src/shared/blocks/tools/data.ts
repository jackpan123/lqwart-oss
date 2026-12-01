import type { ToolConfig, ToolSection } from './types';

const VIDEO_HINT = 'MP4/MOV, up to 60MB, 3-30s';
const IMAGE_HINT = 'PNG/JPG, up to 20MB';
const AUDIO_HINT = 'MP3/WAV, up to 50MB';

const up = (title: string, label: string, hint: string): ToolSection => ({
  kind: 'upload',
  title,
  label,
  hint,
});
const tx = (title: string, placeholder: string): ToolSection => ({
  kind: 'text',
  title,
  placeholder,
});
const comm = (title: string): ToolSection => ({ kind: 'community', title });

export const TOOLS: ToolConfig[] = [
  // ---- video ----
  {
    slug: 'frame-to-video',
    label: 'Frame to Video',
    group: 'video',
    model: 'Veo 3.1',
    sections: [
      up('Choose your frames', 'Add a start frame', IMAGE_HINT),
      up('Optional end frame', 'Add an end frame', IMAGE_HINT),
      tx('Describe the motion', 'A slow push-in as the light shifts...'),
    ],
  },
  {
    slug: 'smart-shot',
    label: 'Smart Shot',
    group: 'video',
    model: 'Sora 2',
    sections: [
      up('Character to animate', 'Add image or Character', IMAGE_HINT),
      tx('Describe the shot', 'A sweeping crane shot at golden hour...'),
    ],
  },
  {
    slug: 'edit-video',
    label: 'Edit Video',
    group: 'video',
    model: 'Prisma Edit 2',
    sections: [
      up('Choose a video', 'Add a video to edit', VIDEO_HINT),
      tx('Describe the edit', 'Remove the crowd in the background...'),
    ],
  },
  {
    slug: 'replace-background',
    label: 'Replace Background',
    group: 'video',
    model: 'Prisma Edit 2',
    sections: [
      up('Choose a video', 'Add a video', VIDEO_HINT),
      tx('New background', 'A rain-soaked neon street at night...'),
    ],
  },
  {
    slug: 'relight-video',
    label: 'Relight Video',
    group: 'video',
    model: 'Prisma Edit 2',
    sections: [
      up('Choose a video', 'Add a video', VIDEO_HINT),
      tx('Describe the lighting', 'Warm sunset key light from the left...'),
    ],
  },
  {
    slug: 'motion-sync',
    label: 'Motion Sync',
    group: 'video',
    model: 'Kinetix 2.0',
    sections: [
      up('Character to animate', 'Add image or Character', IMAGE_HINT),
      up('Motion reference', 'Choose a motion clip', VIDEO_HINT),
    ],
  },
  {
    slug: 'lip-sync',
    label: 'Lip-Sync',
    group: 'video',
    model: 'EchoVoice 1.5',
    sections: [
      up('Who is speaking', 'Add an image or video', IMAGE_HINT),
      comm('Sample characters'),
      tx('What they say', 'Type the line they will speak...'),
    ],
  },
  {
    slug: 'upscale-video',
    label: 'Upscale Video',
    group: 'video',
    model: 'Prisma Edit 2',
    sections: [up('Choose a video', 'Add a video to upscale', VIDEO_HINT)],
  },
  {
    slug: 'replace-character',
    label: 'Replace Character',
    group: 'video',
    model: 'Kinetix 2.0',
    sections: [
      up('Choose a video', 'Add a video', VIDEO_HINT),
      up('New character', 'Add image or Character', IMAGE_HINT),
    ],
  },
  {
    slug: 'extend-video',
    label: 'Extend Video',
    group: 'video',
    model: 'Veo 3.1',
    sections: [
      up('Choose a video', 'Add a video to extend', VIDEO_HINT),
      tx('What happens next', 'The camera keeps rising above the rooftops...'),
    ],
  },
  {
    slug: 'add-sound-effect',
    label: 'Add Sound Effect',
    group: 'video',
    model: 'EchoVoice 1.5',
    sections: [
      up('Choose a video', 'Add a video', VIDEO_HINT),
      tx('Describe the sound', 'Soft rain with distant thunder...'),
    ],
  },
  {
    slug: 'restyle-video',
    label: 'Restyle Video',
    group: 'video',
    model: 'Seedream 4',
    sections: [
      up('Choose a video', 'Add a video', VIDEO_HINT),
      tx('Describe the style', 'Hand-painted watercolor with soft edges...'),
    ],
  },
  // ---- image ----
  {
    slug: 'image-variations',
    label: 'Image Variations',
    group: 'image',
    model: 'Seedream 4',
    sections: [
      up('Choose an image', 'Add an image', IMAGE_HINT),
      tx('What to vary', 'Keep the pose, explore new outfits...'),
    ],
  },
  {
    slug: 'edit-image',
    label: 'Edit Image',
    group: 'image',
    model: 'Nano Banana Pro',
    sections: [
      up('Choose an image', 'Add an image to edit', IMAGE_HINT),
      tx('Describe the edit', 'Swap the sky for a starry night...'),
    ],
  },
  {
    slug: 'expand-image',
    label: 'Expand Image',
    group: 'image',
    model: 'Seedream 4',
    sections: [
      up('Choose an image', 'Add an image to expand', IMAGE_HINT),
      tx('What fills the new space', 'Continue the shoreline to the left...'),
    ],
  },
  {
    slug: 'image-upscale',
    label: 'Image Upscale',
    group: 'image',
    // 0030 起这个面走 Topaz 超分专池,不再是生图池的 i2i 子集。
    model: 'Topaz',
    sections: [up('Choose an image', 'Add an image to upscale', IMAGE_HINT)],
  },
  {
    slug: 'change-background',
    label: 'Change Background',
    group: 'image',
    model: 'Nano Banana Pro',
    sections: [
      up('Choose an image', 'Add an image', IMAGE_HINT),
      tx('New background', 'A minimal studio backdrop in warm grey...'),
    ],
  },
  {
    slug: 'multi-view',
    label: 'Multi View',
    group: 'image',
    model: 'Seedream 4',
    sections: [up('Character to animate', 'Add image or Character', IMAGE_HINT)],
  },
  {
    slug: 'camera-angle-control',
    label: 'Camera Angle Control',
    group: 'image',
    model: 'Seedream 4',
    sections: [
      up('Choose an image', 'Add an image', IMAGE_HINT),
      tx('Describe the angle', 'Low angle, looking up, slight tilt...'),
    ],
  },
  {
    slug: 'face-swap',
    label: 'Face Swap',
    group: 'image',
    model: 'Prisma Edit 2',
    sections: [
      up('Target image', 'Add the base image', IMAGE_HINT),
      up('Face reference', 'Add a face photo', IMAGE_HINT),
    ],
  },
  {
    slug: 'skin-enhancer',
    label: 'Skin Enhancer',
    group: 'image',
    model: 'Nano Banana Pro',
    sections: [up('Choose a portrait', 'Add a portrait photo', IMAGE_HINT)],
  },
  // ---- audio ----
  {
    slug: 'create-voice-over',
    label: 'Create Voice-over',
    group: 'audio',
    model: 'EchoVoice 1.5',
    sections: [
      tx('Script', 'Type what the voice should say...'),
      comm('Pick a voice'),
    ],
  },
  {
    slug: 'create-sound-effects',
    label: 'Create Sound Effects',
    group: 'audio',
    model: 'EchoVoice 1.5',
    sections: [
      tx('Describe the sound', 'Footsteps on wet gravel, slow pace...'),
    ],
  },
  {
    slug: 'voice-clone',
    label: 'Voice Clone',
    group: 'audio',
    model: 'EchoVoice 1.5',
    sections: [
      up('Voice sample', 'Add a clean voice recording', AUDIO_HINT),
      tx('Test line', 'Type a line to preview the cloned voice...'),
    ],
  },
  {
    slug: 'voice-changer',
    label: 'Voice Changer',
    group: 'audio',
    model: 'EchoVoice 1.5',
    sections: [
      up('Your recording', 'Add an audio clip', AUDIO_HINT),
      comm('Pick a target voice'),
    ],
  },
  // ---- world ----
  {
    slug: '3d-world-cam',
    label: '3D World Cam',
    group: 'world',
    model: 'Sora 2',
    sections: [
      up('Choose a world', 'Add a world or image', IMAGE_HINT),
      tx('Camera path', 'Orbit slowly around the plaza fountain...'),
    ],
  },
  {
    slug: 'cast-in-scene',
    label: 'Cast in Scene',
    group: 'world',
    model: 'Kinetix 2.0',
    sections: [
      up('Choose a world', 'Add a world or image', IMAGE_HINT),
      up('Who enters the scene', 'Add image or Character', IMAGE_HINT),
    ],
  },
];

export const toolBySlug = (slug: string) =>
  TOOLS.find((tool) => tool.slug === slug);

export const communityThumb = (slug: string, index: number) =>
  `https://picsum.photos/seed/lq-tool-${slug}-${index}/120/120`;
