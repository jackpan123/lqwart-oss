import { AudioLines, Clapperboard, Globe, Image as ImageGlyph, UserRound } from 'lucide-react';

import { isToolHrefAvailable } from '@/config/tools/availability';
import { TOOL_CATALOG } from '@/config/tools/catalog';
import {
  OaAllTools,
  OaAllToolsFill,
  OaAudio,
  OaAudioFill,
  OaBlog,
  OaBrandKit,
  OaBrandKitFill,
  OaCharacter,
  OaCharacterFill,
  OaDirector,
  OaDirectorFill,
  OaDirectorProjects,
  OaDirectorProjectsFill,
  OaDockChat,
  OaImageFill,
  OaImageOutline,
  OaMedia,
  OaMediaFill,
  OaVideo,
  OaVideoFill,
  OaWorld,
  OaWorldFill,
} from '@/shared/blocks/icons/oa';

import { SUITE_IMAGES } from './assets';
import type { SidebarGroup, SuiteTool, ToolGroup } from './types';

/**
 * Sidebar navigation. A group's `label` is also the key app-sidebar.tsx uses to
 * look the group up (a missing group throws), so rename both together.
 */
export const SIDEBAR_GROUPS: SidebarGroup[] = [
  {
    label: 'Agents',
    items: [
      {
        label: 'Chat',
        href: '/suite/chat',
        icon: OaDockChat,
        subtitle: 'Ask once, get a finished result',
      },
      {
        label: 'Director',
        href: '/suite/director',
        icon: OaDirector,
        iconActive: OaDirectorFill,
        subtitle: 'Plan and produce a whole piece',
      },
    ],
  },
  {
    label: 'Tools',
    items: [
      { label: 'Video', href: '/suite/create-video', icon: OaVideo, iconActive: OaVideoFill },
      { label: 'Image', href: '/suite/create-image', icon: OaImageOutline, iconActive: OaImageFill },
      { label: 'World', href: '/suite/world', icon: OaWorld, iconActive: OaWorldFill },
      { label: 'Character', href: '/suite/character', icon: OaCharacter, iconActive: OaCharacterFill },
      { label: 'Audio', href: '/suite/audio', icon: OaAudio, iconActive: OaAudioFill },
    ],
  },
  {
    label: 'Assets',
    items: [
      {
        label: 'Director Projects',
        href: '/suite/director/projects',
        icon: OaDirectorProjects,
        iconActive: OaDirectorProjectsFill,
      },
      {
        label: 'Characters & Worlds',
        href: '/suite/characters-and-worlds',
        icon: OaCharacter,
        iconActive: OaCharacterFill,
      },
      { label: 'Brand Kit', href: '/suite/brand-kit', icon: OaBrandKit, iconActive: OaBrandKitFill },
      { label: 'Media', href: '/suite/media', icon: OaMedia, iconActive: OaMediaFill },
    ],
  },
  {
    label: 'Inspire',
    items: [
      { label: 'Blog', href: '/blog', icon: OaBlog },
    ],
  },
  {
    label: 'Pinned Tools',
    items: [
      /* Pinned tools are per-user data rendered by usePinnedTools; only the
         "All Tools" entry is static. */
      {
        label: 'All Tools',
        href: '#',
        icon: OaAllTools,
        iconActive: OaAllToolsFill,
        chevron: true,
      },
    ],
  },
];

const ALL_TOOL_GROUPS: ToolGroup[] = [
  {
    key: 'video',
    label: 'Video',
    icon: Clapperboard,
    items: TOOL_CATALOG.find((section) => section.key === 'video')!.cards.map(
      (card) => ({ label: card.title, href: card.href })
    ),
  },
  {
    key: 'image',
    label: 'Image',
    icon: ImageGlyph,
    items: [
      { label: 'Create Image', href: '/suite/create-image' },
      { label: 'Image Variations', href: '/suite/image-variations' },
      { label: 'Edit Image', href: '/suite/edit-image' },
      { label: 'Expand Image', href: '/suite/expand-image' },
      { label: 'Image Upscale', href: '/suite/image-upscale/topaz-lab' },
      { label: 'Change Background', href: '/suite/change-image-background' },
      { label: 'Multi View', href: '/suite/multi-view' },
      { label: 'Camera Angle Control', href: '/suite/camera-angle-control' },
      { label: 'Face Swap', href: '/suite/face-swap' },
      { label: 'Skin Enhancer', href: '/tools/skin-enhancer' },
    ],
  },
  {
    key: 'audio',
    label: 'Audio',
    icon: AudioLines,
    items: [
      { label: 'Create Voice-over', href: '/suite/create-voice-over' },
      { label: 'Create Music', href: '/suite/create-music' },
      { label: 'Create Sound Effects', href: '/suite/create-sound-effect' },
      { label: 'Voice Clone', href: '/suite/voice-clone' },
      { label: 'Voice Changer', href: '/suite/voice-changer' },
    ],
  },
  {
    key: 'world',
    label: 'World',
    icon: Globe,
    items: [
      { label: 'Create World', href: '/suite/create-world' },
      { label: '3D World Cam', href: '/suite/3d-world-cam' },
      { label: 'Cast in Scene', href: '/suite/cast-in-scene' },
    ],
  },
  {
    key: 'character',
    label: 'Character',
    icon: UserRound,
    items: [
      { label: 'Create Character', href: '/suite/character' },
      { label: 'Browse Library', href: '/suite/characters-and-worlds' },
    ],
  },
];

export const TOOL_GROUPS: ToolGroup[] = ALL_TOOL_GROUPS.map((group) => ({
  ...group,
  items: group.items.filter((item) => isToolHrefAvailable(item.href)),
})).filter((group) => group.items.length > 0);

/**
 * Cards on the home "Start with a tool" grid. Pinned-tool thumbnails are looked
 * up by the last path segment of `href` (or `toolSlug` when the link points
 * somewhere other than the tool's own workbench), so keep those in sync with
 * TOOL_GROUPS.
 */
const ALL_SUITE_TOOLS: SuiteTool[] = [
  { title: 'Smart Shot', description: 'Plan a shot as stills, then turn it into video', href: '/tools/smart-shot', image: SUITE_IMAGES.smartShot },
  { title: 'Ad Remake', description: 'Re-create an ad with your own product and cast', href: '/tools/ad-remake', image: SUITE_IMAGES.adRemake },
  { title: 'Replace Background', description: 'Put your subject in a new setting', href: '/tools/replace-background', image: SUITE_IMAGES.replaceBackground },
  { title: 'Relight Video', description: 'Change the lighting of a clip from a reference', href: '/tools/relight-video', image: SUITE_IMAGES.relightVideo },
  { title: 'Motion Sync', description: 'Animate a character with motion from another clip', href: '/tools/motion-sync', image: SUITE_IMAGES.motionSync },
  { title: 'Lip-Sync', description: 'Match mouth movement to speech', href: '/tools/lip-sync', image: SUITE_IMAGES.lipSync },
  { title: 'Edit Video', description: 'Change or re-take a clip with a prompt', href: '/suite/modify-video', image: SUITE_IMAGES.editVideo },
  { title: 'Edit Image', description: 'Make targeted changes to an image', href: '/suite/edit-image', image: SUITE_IMAGES.editImage },
  { title: 'Image Upscale', description: 'Increase resolution and recover detail', href: '/suite/image-upscale/topaz-lab', image: SUITE_IMAGES.imageUpscale },
  { title: 'Frame to Video', description: 'Bring a still image to life', href: '/suite/animate-video', image: SUITE_IMAGES.frameToVideo },
  { title: 'Text to Video', description: 'Describe a scene and generate the clip', href: '/suite/create-video', image: SUITE_IMAGES.textToVideo },
  { title: 'Create Image', description: 'Describe an image and generate it', href: '/suite/create-image', image: SUITE_IMAGES.createImage },
  { title: 'Create Music', description: 'Generate an original track from a description', href: '/suite/create-music', image: SUITE_IMAGES.createMusic },
  { title: 'Create voice-over', description: 'Turn a script into spoken audio', href: '/suite/create-voice-over', image: SUITE_IMAGES.createVoiceOver },
  { title: 'Multi View', description: 'See one subject from several angles', href: '/suite/multi-view', image: SUITE_IMAGES.multiView },
  { title: 'Camera Angle Control', description: 'Re-frame a shot from a new viewpoint', href: '/suite/camera-angle-control', image: SUITE_IMAGES.cameraAngleControl },
];

export const SUITE_TOOLS = ALL_SUITE_TOOLS.filter((tool) => isToolHrefAvailable(tool.href));
