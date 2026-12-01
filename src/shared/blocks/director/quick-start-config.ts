/**
 * Quick Start dialog configuration for the ten Director story types: the form
 * fields each type asks for, its copy, and the function that turns the answers
 * into the brief sent to the Director agent. Icons are referenced by name and
 * rendered in quick-start-dialog.tsx.
 */
import {
  DIRECTOR_EPISODE_SECONDS_DEFAULT,
  DIRECTOR_EPISODE_SECONDS_MAX,
  DIRECTOR_EPISODE_SECONDS_MIN,
} from '@/shared/contracts/director-episode-duration';
import type {
  DirectorSeriesPayload,
  ScriptParseOutput,
} from '@/shared/contracts/director-script';

import type { StoryType } from './story-types';

/** Icon names used by the dialog (mapped to lucide glyphs in quick-start-dialog.tsx). */
export type QuickStartIconName =
  | 'AiTextGeneration'
  | 'AotoBold'
  | 'BookOpenBold'
  | 'ColorSwatch'
  | 'EditBold'
  | 'FaceBold'
  | 'Generate'
  | 'Gift'
  | 'HeartBold'
  | 'HumanScanBold'
  | 'IconsaxAiFlask'
  | 'IconsaxAiMagicHat'
  | 'IconsaxAiPaintBrush'
  | 'IconsaxComedyMask'
  | 'IconsaxDiamonds'
  | 'IconsaxFilmingCamera'
  | 'IconsaxJoker'
  | 'IconsaxLovely'
  | 'IconsaxMoustacheCircle'
  | 'IconsaxSkull2'
  | 'Microphone'
  | 'ReverseTimeArrowBold'
  | 'Sparkles'
  | 'TransferBold'
  | 'UploadArrowBold'
  | 'VideoBold';

/** Media key prefix for the dialog's showcase media (resolved via assetUrl). */
export const DIRECTOR_V2_PREFIX = 'suite/presets/director/v2';

/** Default limit for `reference` fields without an explicit `max`. */
export const QUICK_START_REFERENCE_MAX = 4;
/** Helper line under an empty `reference` field. */
export const QUICK_START_REFERENCE_SUBTITLE =
  'Up to 4 files. Audio files are added one at a time.';
/** Illustration beside an empty `reference` field. */
export const QUICK_START_REFERENCE_GLYPH_KEY = `${DIRECTOR_V2_PREFIX}/dialog/glyphs/reference-upload.webp`;
/** Illustration on the "Import character" card. */
export const QUICK_START_CHARACTER_GLYPH_KEY = `${DIRECTOR_V2_PREFIX}/dialog/glyphs/character-import.webp`;

/* ------------------------------------------------------------------ */
/* Field definitions                                                  */
/* ------------------------------------------------------------------ */

export interface ChipOption {
  id: string;
  label: string;
  icon?: QuickStartIconName;
  /** The Custom chip opens a free-text input when selected. */
  custom?: boolean;
}

export interface StyleOption {
  id: string;
  label: string;
  /** Media key resolved through assetUrl. */
  imageKey: string;
}

/** Media types an upload or reference field accepts. */
export type QuickStartMediaType = 'image' | 'video' | 'audio';

export type QuickStartField =
  | {
      kind: 'textarea';
      key: string;
      label: string;
      placeholder: string;
      maxLength: number;
      optional?: boolean;
      /** Optional height override for the text area. */
      controlClassName?: string;
      /** Characters picked in this field key are offered as @mention chips. */
      mentionsFromKey?: string;
      icon?: QuickStartIconName;
    }
  | {
      kind: 'name';
      key: string;
      sectionLabel: string;
      placeholder: string;
      optional?: boolean;
      sectionIcon?: QuickStartIconName;
    }
  | {
      kind: 'chips';
      key: string;
      sectionLabel: string;
      options: ChipOption[];
      optional?: boolean;
      sectionIcon?: QuickStartIconName;
    }
  | {
      kind: 'style';
      key: string;
      sectionLabel: string;
      options: StyleOption[];
      optional?: boolean;
      sectionIcon?: QuickStartIconName;
    }
  | {
      kind: 'duration';
      key: string;
      sectionLabel: string;
      /** Values are strings with a unit, e.g. `"45s"`. */
      defaultValue: string;
      min: number;
      max: number;
      step: number;
      optional?: boolean;
      sectionIcon?: QuickStartIconName;
    }
  | {
      kind: 'select';
      key: string;
      sectionLabel: string;
      options: Array<{ id: string; label: string }>;
      defaultValue: string;
      optional?: boolean;
      sectionIcon?: QuickStartIconName;
    }
  | {
      kind: 'upload';
      key: string;
      sectionLabel: string;
      uploadTitle: string;
      uploadSubtitle?: string;
      /** Name used to @mention this upload in the brief. */
      referenceLabel: string;
      mediaTypes: QuickStartMediaType[];
      max?: number;
      optional?: boolean;
      /** Optional illustration key shown beside the upload area. */
      glyphKey?: string;
      glyphIcon?: QuickStartIconName;
      sectionIcon?: QuickStartIconName;
    }
  | {
      kind: 'reference';
      key: string;
      sectionLabel: string;
      max?: number;
      showCount?: boolean;
      uploadSubtitle?: string;
      mediaTypes?: QuickStartMediaType[];
      optional?: boolean;
      sectionIcon?: QuickStartIconName;
    }
  | {
      kind: 'characters';
      key: string;
      sectionLabel: string;
      max: number;
      optional?: boolean;
      sectionIcon?: QuickStartIconName;
    }
  | {
      /*
       * Script file import for the micro-drama series: read in the browser
       * (.txt/.md), stored in values[key] and truncated to maxChars.
       */
      kind: 'scriptfile';
      key: string;
      sectionLabel: string;
      maxChars: number;
      optional?: boolean;
    };

/** Dialog headline as segments; `highlight` marks the accented words. */
export interface HeadlineSegment {
  text: string;
  highlight?: boolean;
}

export interface QuickStartSlide {
  id: string;
  posterKey: string;
  videoKey: string;
  label: string;
}

/** A picked character: from the library (image) or written (description). */
export interface CharacterPick {
  id: string;
  /** Only library picks have a persistent asset identity. */
  entityId?: string;
  label: string;
  kind: 'image' | 'description';
  description?: string;
  thumbUrl?: string | null;
}

/** An uploaded reference. The URL travels in the payload; the brief uses @label. */
export interface UploadedRef {
  label: string;
  url: string;
}

export interface BriefContext {
  /** Scalar values (textarea / name / chips / style / duration / select). */
  text: Record<string, string>;
  /** Single uploads, keyed by `referenceLabel` (e.g. `assets.Audio`). */
  assets: Record<string, UploadedRef | undefined>;
  /** Multi-file uploads, keyed by field key. */
  assetLists: Record<string, UploadedRef[]>;
  /** Reference fields, keyed by field key. */
  references: Record<string, UploadedRef[]>;
  /** Character fields, keyed by field key. */
  characters: Record<string, CharacterPick[]>;
}

export interface QuickStartVariant {
  id: string;
  label: string;
  badge?: string;
  description: string;
  examplePosterKey: string;
  exampleVideoKey: string;
  coverObjectPosition?: string;
  fields: QuickStartField[];
  buildBrief: (ctx: BriefContext) => string;
}

export interface QuickStartSpec {
  id: StoryType;
  headline: HeadlineSegment[];
  subtitle: string;
  ctaLabel: string;
  /** Dialog cover media (separate from the grid card). */
  coverPosterKey: string;
  coverVideoKey: string;
  coverPosterMobileKey?: string;
  coverObjectPosition?: string;
  /** Example clips; vertical 9:16 unless `previewVariant` is landscape. */
  slides: QuickStartSlide[];
  previewVariant?: 'landscape';
  fields: QuickStartField[];
  buildBrief: (ctx: BriefContext) => string;
  variants?: {
    pickerSubtitle: string;
    switcherCaption: string;
    options: QuickStartVariant[];
  };
  /** Field mapping for values prefilled from SEO landing pages. */
  seoPrefill?: {
    assets?: Array<{
      key: string;
      seoField: string;
      mediaType: QuickStartMediaType;
    }>;
    text?: Array<{ key: string; seoField: string }>;
  };
}

/* ------------------------------------------------------------------ */
/* Brief helpers                                                      */
/* ------------------------------------------------------------------ */

/** Joins non-empty sections with blank lines between them. */
function sections(...parts: Array<string | null | false | undefined>): string {
  return parts.filter((part): part is string => Boolean(part && part.trim())).join('\n\n');
}

/** `Label: value`, or nothing when the value is empty. */
function field(label: string, value?: string | null): string | null {
  const v = value?.trim();
  return v ? `${label}: ${v}` : null;
}

/** `Label: @a, @b`, or nothing when there are no uploads. */
function mentions(label: string, items?: UploadedRef[]): string | null {
  if (!items?.length) return null;
  return `${label}: ${items.map((item) => `@${item.label}`).join(', ')}`;
}

/** A bulleted cast list; library picks are referenced by @mention. */
function castList(title: string, picks: CharacterPick[] = []): string | null {
  if (picks.length === 0) return null;
  const lines = picks.map((pick) =>
    pick.kind === 'image'
      ? `- ${pick.label}: use @${pick.label} for appearance`
      : `- ${pick.label}: ${pick.description ?? ''}`.trimEnd()
  );
  return [title, ...lines].join('\n');
}

/* ------------------------------------------------------------------ */
/* Shared fields and options                                          */
/* ------------------------------------------------------------------ */

const PRODUCT_UPLOAD_TITLE =
  'Product photos: several angles, the packaging, the product in use';
/** Default value of the two Ad Remake selects. */
const FOLLOW_REFERENCE = 'Same as the original';

const slide = (type: string, n: 1 | 2 | 3): QuickStartSlide => ({
  id: `${type}-${n}`,
  posterKey: `${DIRECTOR_V2_PREFIX}/dialog/slides/${type}-${n}.webp`,
  videoKey: `${DIRECTOR_V2_PREFIX}/dialog/slides/${type}-${n}.mp4`,
  label: 'Example',
});

const slides = (type: string): QuickStartSlide[] => [
  slide(type, 1),
  slide(type, 2),
  slide(type, 3),
];

const cover = (type: StoryType) => ({
  coverPosterKey: `${DIRECTOR_V2_PREFIX}/dialog/${type}-cover.webp`,
  coverVideoKey: `${DIRECTOR_V2_PREFIX}/dialog/${type}-cover.mp4`,
});

const VISUAL_STYLE_CHIPS: ChipOption[] = [
  { id: 'custom', label: 'Custom', icon: 'EditBold', custom: true },
  { id: 'cinematic', label: 'Cinematic', icon: 'IconsaxFilmingCamera' },
  { id: 'documentary', label: 'Documentary', icon: 'IconsaxMoustacheCircle' },
  { id: 'dreamlike', label: 'Dreamlike', icon: 'IconsaxAiFlask' },
  { id: 'animated', label: 'Animated', icon: 'IconsaxAiMagicHat' },
  { id: 'painterly', label: 'Painterly', icon: 'IconsaxAiPaintBrush' },
];

const GENRE_CHIPS: ChipOption[] = [
  { id: 'custom', label: 'Custom', icon: 'EditBold', custom: true },
  { id: 'action', label: 'Action' },
  { id: 'adventure', label: 'Adventure' },
  { id: 'comedy', label: 'Comedy' },
  { id: 'drama', label: 'Drama' },
  { id: 'fantasy', label: 'Fantasy' },
  { id: 'horror', label: 'Horror' },
  { id: 'mystery', label: 'Mystery' },
  { id: 'sci-fi', label: 'Sci-Fi' },
];

const VIBE_CHIPS: ChipOption[] = [
  { id: 'custom', label: 'Custom', icon: 'EditBold', custom: true },
  { id: 'relaxed', label: 'Relaxed', icon: 'IconsaxLovely' },
  { id: 'playful', label: 'Playful', icon: 'IconsaxJoker' },
  { id: 'uplifting', label: 'Uplifting', icon: 'IconsaxComedyMask' },
  { id: 'edgy', label: 'Edgy', icon: 'IconsaxSkull2' },
  { id: 'premium', label: 'Premium', icon: 'IconsaxDiamonds' },
];

const DRAMA_VIBE_CHIPS: ChipOption[] = [
  { id: 'custom', label: 'Custom', icon: 'EditBold', custom: true },
  { id: 'romance', label: 'Romance', icon: 'IconsaxLovely' },
  { id: 'suspense', label: 'Suspense', icon: 'IconsaxJoker' },
  { id: 'comedy', label: 'Comedy', icon: 'IconsaxComedyMask' },
  { id: 'dark', label: 'Dark', icon: 'IconsaxSkull2' },
];

const SONG_UPLOAD: QuickStartField = {
  kind: 'upload',
  key: 'song',
  sectionIcon: 'UploadArrowBold',
  sectionLabel: 'Song',
  uploadTitle: 'Upload the track',
  uploadSubtitle: 'MP3, WAV or M4A, up to 50 MB',
  glyphKey: `${DIRECTOR_V2_PREFIX}/dialog/glyphs/song-upload.webp`,
  mediaTypes: ['audio'],
  referenceLabel: 'Audio',
};

const VISUAL_DIRECTION: Extract<QuickStartField, { kind: 'textarea' }> = {
  kind: 'textarea',
  key: 'visualDirection',
  icon: 'Generate',
  label: 'Look and feel',
  optional: true,
  placeholder: 'Locations, lighting, colour palette, mood, references…',
  maxLength: 500,
};

const MV_NARRATIVE_FIELDS: QuickStartField[] = [
  SONG_UPLOAD,
  {
    kind: 'characters',
    key: 'cast',
    sectionIcon: 'FaceBold',
    sectionLabel: 'Performer',
    optional: true,
    max: 1,
  },
  { ...VISUAL_DIRECTION, mentionsFromKey: 'cast' },
];

const MV_ASSET_FIELDS: QuickStartField[] = [
  SONG_UPLOAD,
  {
    kind: 'reference',
    key: 'assets',
    sectionIcon: 'UploadArrowBold',
    sectionLabel: 'Visual references',
    optional: true,
    max: 10,
    showCount: true,
    mediaTypes: ['image', 'video'],
    uploadSubtitle: 'Up to 10 images or videos',
  },
  VISUAL_DIRECTION,
];

const buildMusicVideoBrief = ({ text, assets, characters }: BriefContext) =>
  sections(
    'Brief: a narrative music video.',
    'Build scenes and performance moments that follow the structure and tempo of the song; cut on the beat.',
    assets.Audio ? 'Track: @Audio' : null,
    castList('Performer:', characters.cast ?? []),
    field('Look and feel', text.visualDirection)
  );

const makeAssetVariantBrief =
  (name: string, direction: string) =>
  ({ text, assets, references }: BriefContext) =>
    sections(
      `Brief: a ${name.toLowerCase()} video.`,
      direction,
      assets.Audio ? 'Track: @Audio' : null,
      mentions('Visual references', references.assets),
      field('Look and feel', text.visualDirection)
    );

/* ------------------------------------------------------------------ */
/* Story types                                                        */
/* ------------------------------------------------------------------ */

/** `satisfies` makes a missing or misspelled story type a type error. */
const SPECS = {
  'short-film': {
    id: 'short-film',
    ...cover('short-film'),
    coverObjectPosition: 'top',
    headline: [{ text: 'Make a ' }, { text: 'Short Film', highlight: true }],
    subtitle: 'Tell a complete story in a few minutes.',
    slides: slides('short-film'),
    previewVariant: 'landscape',
    ctaLabel: 'Plan my short film',
    fields: [
      {
        kind: 'textarea',
        key: 'story',
        icon: 'BookOpenBold',
        label: 'What is the story?',
        placeholder: 'A plot, a single scene, or just a mood you want to capture…',
        maxLength: 5000,
        controlClassName: 'h-[120px]',
      },
      {
        kind: 'chips',
        key: 'visualStyle',
        sectionIcon: 'Generate',
        sectionLabel: 'Visual style',
        options: VISUAL_STYLE_CHIPS,
      },
      {
        kind: 'duration',
        key: 'duration',
        sectionIcon: 'ReverseTimeArrowBold',
        sectionLabel: 'Length',
        defaultValue: '45s',
        min: 4,
        max: 180,
        step: 1,
      },
      {
        kind: 'reference',
        key: 'assets',
        sectionIcon: 'UploadArrowBold',
        sectionLabel: 'References',
        optional: true,
      },
    ],
    buildBrief: ({ text, references }) =>
      sections(
        'Brief: a short narrative film.',
        'Tell it as a self-contained story with a beginning, a turning point and an ending. Favour real-looking places, natural light and restrained acting over advertising or social-media styles.',
        field('Story', text.story),
        field('Visual style', text.visualStyle),
        field('Target length', `about ${text.duration ?? '45s'}`),
        mentions('References', references.assets)
      ),
  },

  'music-video': {
    id: 'music-video',
    ...cover('music-video'),
    coverObjectPosition: 'center 20%',
    headline: [{ text: 'Make a ' }, { text: 'Music Video', highlight: true }],
    subtitle: 'Start from your track and choose how it is cut.',
    slides: slides('music-video'),
    ctaLabel: 'Plan my music video',
    variants: {
      pickerSubtitle: 'Each format edits the same track differently. Pick one to continue.',
      switcherCaption: 'Switch formats to see a different kind of music video.',
      options: [
        {
          id: 'narrative',
          label: 'Narrative',
          description: 'Story scenes and performance shots edited to the song',
          examplePosterKey: `${DIRECTOR_V2_PREFIX}/dialog/music-video-variants/narrative.webp`,
          exampleVideoKey: `${DIRECTOR_V2_PREFIX}/dialog/music-video-variants/narrative.mp4`,
          coverObjectPosition: 'center 32%',
          fields: MV_NARRATIVE_FIELDS,
          buildBrief: buildMusicVideoBrief,
        },
        {
          id: 'lyrics-video',
          label: 'Lyrics Video',
          badge: 'New',
          description: 'On-screen lyrics timed to the vocals and woven into the visuals',
          examplePosterKey: `${DIRECTOR_V2_PREFIX}/dialog/music-video-variants/lyrics-video.webp`,
          exampleVideoKey: `${DIRECTOR_V2_PREFIX}/dialog/music-video-variants/lyrics-video.mp4`,
          coverObjectPosition: 'center 38%',
          fields: MV_ASSET_FIELDS,
          buildBrief: makeAssetVariantBrief(
            'Lyrics',
            'Show the lyrics on screen in time with the vocals and make the typography part of each scene.'
          ),
        },
        {
          id: 'visualizer',
          label: 'Visualizer',
          badge: 'New',
          description: 'Abstract motion graphics that react to the music',
          examplePosterKey: `${DIRECTOR_V2_PREFIX}/dialog/music-video-variants/visualizer.webp`,
          exampleVideoKey: `${DIRECTOR_V2_PREFIX}/dialog/music-video-variants/visualizer.mp4`,
          coverObjectPosition: 'center 45%',
          fields: MV_ASSET_FIELDS,
          buildBrief: makeAssetVariantBrief(
            'Visualizer',
            'Create abstract, loop-friendly visuals whose movement and intensity follow the rhythm and energy of the track.'
          ),
        },
      ],
    },
    fields: MV_NARRATIVE_FIELDS,
    buildBrief: buildMusicVideoBrief,
    seoPrefill: {
      assets: [{ key: 'song', seoField: 'audioReference', mediaType: 'audio' }],
    },
  },

  'product-ads': {
    id: 'product-ads',
    ...cover('product-ads'),
    coverObjectPosition: 'center 20%',
    headline: [{ text: 'Make a ' }, { text: 'Product Ad', highlight: true }],
    subtitle: 'Show the product, its details and why it matters.',
    slides: slides('product-ads'),
    ctaLabel: 'Plan my product ad',
    fields: [
      {
        kind: 'upload',
        key: 'image',
        sectionIcon: 'UploadArrowBold',
        sectionLabel: 'Product photos',
        uploadTitle: PRODUCT_UPLOAD_TITLE,
        referenceLabel: 'Image',
        mediaTypes: ['image'],
        max: 8,
      },
      {
        kind: 'name',
        key: 'productName',
        sectionIcon: 'EditBold',
        sectionLabel: 'Product name',
        placeholder: 'e.g. Trailhead Water Bottle',
      },
      {
        kind: 'textarea',
        key: 'whyBuy',
        icon: 'Gift',
        label: 'What makes it worth buying?',
        placeholder: 'Main benefits, what it does better, how it feels to use.',
        maxLength: 300,
      },
    ],
    buildBrief: ({ text, assetLists }) =>
      sections(
        'Brief: a product commercial.',
        'Keep the product at the centre of every shot. Open with a striking close-up, show materials and details in use, and end on a clean hero shot with the name.',
        mentions('Product photos', assetLists.image),
        field('Product name', text.productName),
        field('Selling points', text.whyBuy)
      ),
    seoPrefill: {
      assets: [{ key: 'image', seoField: 'image', mediaType: 'image' }],
      text: [{ key: 'whyBuy', seoField: 'whyBuy' }],
    },
  },

  'video-clone': {
    id: 'video-clone',
    ...cover('video-clone'),
    coverPosterMobileKey: `${DIRECTOR_V2_PREFIX}/dialog/video-clone-cover-mobile.webp`,
    headline: [{ text: 'Remake an ' }, { text: 'Ad', highlight: true }],
    subtitle: 'Keep the structure of an existing video and swap in your own product or cast.',
    slides: slides('video-clone'),
    ctaLabel: 'Start the remake',
    fields: [
      {
        kind: 'upload',
        key: 'video',
        sectionIcon: 'UploadArrowBold',
        sectionLabel: 'Original video',
        uploadTitle: 'Upload video',
        glyphIcon: 'VideoBold',
        referenceLabel: 'Video',
        mediaTypes: ['video'],
      },
      {
        kind: 'upload',
        key: 'product',
        sectionIcon: 'UploadArrowBold',
        sectionLabel: 'Your product',
        uploadTitle: PRODUCT_UPLOAD_TITLE,
        referenceLabel: 'Product',
        mediaTypes: ['image'],
        optional: true,
        max: 8,
      },
      {
        kind: 'characters',
        key: 'character',
        sectionIcon: 'FaceBold',
        sectionLabel: 'Your character',
        optional: true,
        max: 1,
      },
      {
        kind: 'select',
        key: 'language',
        sectionIcon: 'TransferBold',
        sectionLabel: 'Language',
        optional: true,
        options: [
          { id: 'follow', label: FOLLOW_REFERENCE },
          { id: 'english', label: 'English' },
          { id: 'chinese', label: 'Chinese' },
          { id: 'japanese', label: 'Japanese' },
          { id: 'korean', label: 'Korean' },
          { id: 'spanish', label: 'Spanish' },
        ],
        defaultValue: FOLLOW_REFERENCE,
      },
      {
        kind: 'select',
        key: 'aspectRatio',
        sectionIcon: 'AotoBold',
        sectionLabel: 'Aspect ratio',
        optional: true,
        options: [
          { id: 'follow', label: FOLLOW_REFERENCE },
          { id: '9:16', label: '9:16' },
          { id: '1:1', label: '1:1' },
          { id: '16:9', label: '16:9' },
          { id: '4:5', label: '4:5' },
        ],
        defaultValue: FOLLOW_REFERENCE,
      },
      {
        kind: 'textarea',
        key: 'instructions',
        icon: 'Generate',
        label: 'Anything else to change?',
        placeholder: 'e.g. Same pacing, brighter mood, move it outdoors',
        maxLength: 500,
        optional: true,
      },
    ],
    buildBrief: ({ text, assets, assetLists, characters }) => {
      const pick = (characters.character ?? [])[0];
      const who = pick
        ? pick.kind === 'image'
          ? `@${pick.label}`
          : (pick.description ?? null)
        : null;
      const products = assetLists.product ?? [];
      const changes = [
        products.length > 0
          ? `- Product: replace it with ${products.map((p) => `@${p.label}`).join(', ')}`
          : null,
        who ? `- Character: replace them with ${who}` : null,
        text.language && text.language !== FOLLOW_REFERENCE
          ? `- Language: ${text.language}`
          : '- Language: same as the original',
        text.aspectRatio && text.aspectRatio !== FOLLOW_REFERENCE
          ? `- Aspect ratio: ${text.aspectRatio}`
          : '- Aspect ratio: same as the original',
        text.instructions ? `- Other changes: ${text.instructions}` : null,
      ].filter(Boolean);
      return sections(
        'Brief: remake an existing ad.',
        assets.Video ? 'Original: @Video' : null,
        'Keep the original concept, shot order, pacing and script structure, and make only these changes:',
        changes.join('\n')
      );
    },
  },

  'social-content': {
    id: 'social-content',
    ...cover('social-content'),
    headline: [{ text: 'Make a ' }, { text: 'Social Video', highlight: true }],
    subtitle: 'A creator talking to camera, ready to post.',
    slides: slides('social-content'),
    ctaLabel: 'Plan my video',
    fields: [
      {
        kind: 'characters',
        key: 'creator',
        sectionIcon: 'FaceBold',
        sectionLabel: 'Creator',
        max: 1,
      },
      {
        kind: 'textarea',
        key: 'talkingAbout',
        mentionsFromKey: 'creator',
        icon: 'Microphone',
        label: 'What do they talk about?',
        placeholder: 'The topic, the key points, or a rough script…',
        maxLength: 500,
      },
      {
        kind: 'chips',
        key: 'vibe',
        sectionIcon: 'Generate',
        sectionLabel: 'Tone',
        options: VIBE_CHIPS,
      },
    ],
    buildBrief: ({ text, characters }) =>
      sections(
        'Brief: creator-style social video.',
        'Make it feel like something a person filmed on their phone and posted themselves: one creator, handheld framing, natural light, quick cuts. Avoid a polished commercial look.',
        castList('Creator:', characters.creator ?? []),
        field('Talking points', text.talkingAbout),
        field('Tone', text.vibe)
      ),
  },

  'ugc-ads': {
    id: 'ugc-ads',
    ...cover('ugc-ads'),
    coverObjectPosition: 'center 20%',
    headline: [{ text: 'Make a ' }, { text: 'UGC Ad', highlight: true }],
    subtitle: 'A real person showing your product on camera.',
    slides: slides('ugc-ads'),
    ctaLabel: 'Plan my UGC ad',
    fields: [
      {
        kind: 'upload',
        key: 'image',
        sectionIcon: 'UploadArrowBold',
        sectionLabel: 'Product photos',
        uploadTitle: PRODUCT_UPLOAD_TITLE,
        referenceLabel: 'Image',
        mediaTypes: ['image'],
        optional: true,
        max: 8,
      },
      {
        kind: 'name',
        key: 'productName',
        sectionIcon: 'EditBold',
        sectionLabel: 'Product name',
        placeholder: 'e.g. Trailhead Water Bottle',
      },
      {
        kind: 'textarea',
        key: 'special',
        mentionsFromKey: 'actor',
        icon: 'Generate',
        label: 'Selling points',
        placeholder: 'e.g. Keeps drinks cold all day, fits a cup holder, dishwasher safe',
        maxLength: 500,
      },
      {
        kind: 'characters',
        key: 'actor',
        sectionIcon: 'FaceBold',
        sectionLabel: 'Presenter',
        optional: true,
        max: 1,
      },
    ],
    buildBrief: ({ text, assetLists, characters }) =>
      sections(
        'Brief: a creator-led UGC ad.',
        'One presenter talks to camera, handles the product and gives a clear reason to buy. Phone-style framing and natural light; it should look like a creator post, not a studio commercial.',
        mentions('Product photos', assetLists.image),
        field('Product name', text.productName),
        field('Selling points', text.special),
        castList('Presenter:', characters.actor ?? [])
      ),
  },

  'micro-drama': {
    id: 'micro-drama',
    ...cover('micro-drama'),
    headline: [{ text: 'Make a ' }, { text: 'Micro Drama', highlight: true }],
    subtitle: 'A vertical series told in short episodes.',
    slides: slides('micro-drama'),
    ctaLabel: 'Plan my series',
    fields: [
      {
        kind: 'name',
        key: 'seriesName',
        sectionIcon: 'EditBold',
        sectionLabel: 'Series title',
        placeholder: 'e.g. The Last Train Home',
      },
      {
        kind: 'characters',
        key: 'characters',
        sectionIcon: 'FaceBold',
        sectionLabel: 'Characters',
        optional: true,
        max: 4,
      },
      {
        kind: 'textarea',
        key: 'story',
        mentionsFromKey: 'characters',
        icon: 'BookOpenBold',
        label: 'Season outline',
        placeholder: 'Premise, the main conflict, and how the season unfolds…',
        maxLength: 10000,
      },
      {
        kind: 'select',
        key: 'episodes',
        sectionIcon: 'VideoBold',
        sectionLabel: 'Number of episodes',
        options: [
          { id: '3', label: '3' },
          { id: '5', label: '5' },
          { id: '10', label: '10' },
          { id: '20', label: '20' },
          { id: '40', label: '40' },
          { id: '60', label: '60' },
          { id: '80', label: '80' },
        ],
        defaultValue: '5',
      },
      {
        kind: 'duration',
        key: 'episodeLength',
        sectionIcon: 'ReverseTimeArrowBold',
        sectionLabel: 'Episode length',
        defaultValue: `${DIRECTOR_EPISODE_SECONDS_DEFAULT}s`,
        min: DIRECTOR_EPISODE_SECONDS_MIN,
        max: DIRECTOR_EPISODE_SECONDS_MAX,
        step: 1,
      },
      {
        kind: 'chips',
        key: 'vibe',
        sectionIcon: 'ColorSwatch',
        sectionLabel: 'Tone',
        optional: true,
        options: DRAMA_VIBE_CHIPS,
      },
      {
        kind: 'scriptfile',
        key: 'script',
        sectionLabel: 'Import a script',
        maxChars: 50000,
        optional: true,
      },
    ],
    buildBrief: ({ text, characters }) =>
      sections(
        'Brief: a vertical micro-drama series.',
        'Plan a serialized story across several episodes in 9:16. Each episode needs a quick opening hook, a clear goal for its characters, rising conflict and an ending that makes viewers want the next one. Keep to the genre of the outline, and finish the episode scripts before generating any footage.',
        field('Series', text.seriesName),
        `Episodes: ${text.episodes ?? '5'} × ${text.episodeLength ?? `${DIRECTOR_EPISODE_SECONDS_DEFAULT}s`}`,
        castList('Characters:', characters.characters ?? []),
        field('Season outline', text.story),
        field('Tone', text.vibe),
        text.script?.trim()
          ? 'A full script was imported; read it with read_series_script.'
          : null
      ),
  },

  'branding-ads': {
    id: 'branding-ads',
    ...cover('branding-ads'),
    coverObjectPosition: 'top',
    headline: [{ text: 'Make a ' }, { text: 'Brand Film', highlight: true }],
    subtitle: 'Put what your brand believes in on screen.',
    slides: slides('branding-ads'),
    ctaLabel: 'Plan my brand film',
    fields: [
      {
        kind: 'name',
        key: 'brandName',
        sectionIcon: 'EditBold',
        sectionLabel: 'Brand name',
        placeholder: 'e.g. Northwind Coffee',
      },
      {
        kind: 'textarea',
        key: 'standsFor',
        icon: 'BookOpenBold',
        label: 'What does the brand stand for?',
        placeholder: 'Mission, values and what sets it apart…',
        maxLength: 500,
      },
      {
        kind: 'textarea',
        key: 'feeling',
        icon: 'HeartBold',
        label: 'How should viewers feel at the end?',
        placeholder: 'e.g. Calm and confident',
        maxLength: 100,
      },
      {
        kind: 'reference',
        key: 'assets',
        sectionIcon: 'UploadArrowBold',
        sectionLabel: 'References',
        optional: true,
      },
    ],
    buildBrief: ({ text, references }) =>
      sections(
        'Brief: a brand film.',
        'Lead with mood, people and values rather than product features; the product can appear late or briefly. End with a clear brand moment.',
        field('Brand', text.brandName),
        field('What the brand stands for', text.standsFor),
        field('Feeling to leave viewers with', text.feeling),
        mentions('References', references.assets)
      ),
  },

  explainer: {
    id: 'explainer',
    ...cover('explainer'),
    coverObjectPosition: 'center 20%',
    headline: [{ text: 'Make an ' }, { text: 'Explainer', highlight: true }],
    subtitle: 'Break a topic down into clear, simple steps.',
    slides: slides('explainer'),
    ctaLabel: 'Plan my explainer',
    fields: [
      {
        kind: 'textarea',
        key: 'topic',
        icon: 'BookOpenBold',
        label: 'What should it explain?',
        placeholder: 'e.g. How tides work, or how to set up your new account…',
        maxLength: 500,
      },
      {
        kind: 'name',
        key: 'audience',
        sectionIcon: 'HumanScanBold',
        sectionLabel: 'Audience',
        placeholder: 'e.g. Beginners, students, new customers',
      },
      {
        kind: 'style',
        key: 'visualStyle',
        sectionIcon: 'Sparkles',
        sectionLabel: 'Visual style',
        options: [
          { id: 'cinematic', label: 'Cinematic', imageKey: `${DIRECTOR_V2_PREFIX}/dialog/explainer-styles/cinematic.webp` },
          { id: 'whiteboard', label: 'Whiteboard', imageKey: `${DIRECTOR_V2_PREFIX}/dialog/explainer-styles/whiteboard.webp` },
          { id: 'minimal', label: 'Minimal', imageKey: `${DIRECTOR_V2_PREFIX}/dialog/explainer-styles/minimal.webp` },
          { id: 'illustrated', label: 'Illustrated', imageKey: `${DIRECTOR_V2_PREFIX}/dialog/explainer-styles/illustrated.webp` },
        ],
      },
      {
        kind: 'reference',
        key: 'assets',
        sectionIcon: 'UploadArrowBold',
        sectionLabel: 'References',
        optional: true,
      },
    ],
    buildBrief: ({ text, references }) =>
      sections(
        'Brief: an explainer video.',
        'Organise it around one clear idea, explained step by step with voice-over, diagrams and supporting footage. Clarity matters more than atmosphere.',
        field('Topic', text.topic),
        field('Audience', text.audience),
        field('Visual style', text.visualStyle),
        mentions('References', references.assets)
      ),
  },

  'film-trailer': {
    id: 'film-trailer',
    ...cover('film-trailer'),
    coverObjectPosition: 'center 20%',
    headline: [{ text: 'Make a ' }, { text: 'Film Trailer', highlight: true }],
    subtitle: 'Sell the world of a film in under two minutes.',
    slides: slides('film-trailer'),
    previewVariant: 'landscape',
    ctaLabel: 'Plan my trailer',
    fields: [
      {
        kind: 'textarea',
        key: 'concept',
        icon: 'BookOpenBold',
        label: 'Film concept',
        placeholder: 'e.g. A lighthouse keeper finds a door at the bottom of the sea…',
        maxLength: 500,
      },
      {
        kind: 'chips',
        key: 'genre',
        sectionIcon: 'ColorSwatch',
        sectionLabel: 'Genre',
        options: GENRE_CHIPS,
      },
      {
        kind: 'reference',
        key: 'assets',
        sectionIcon: 'UploadArrowBold',
        sectionLabel: 'References',
        optional: true,
      },
    ],
    buildBrief: ({ text, references }) =>
      sections(
        'Brief: a film trailer.',
        'Cut it as a trailer rather than a complete story: set up the world, build tension, peak, then end on the title card. Use fast cuts and title cards between beats.',
        field('Concept', text.concept),
        field('Genre', text.genre),
        mentions('References', references.assets)
      ),
  },
} satisfies Record<StoryType, QuickStartSpec>;

/**
 * Exposed as `Record<string, …>` because deep links carry arbitrary strings;
 * completeness is enforced by the `satisfies` clause above.
 */
export const QUICK_START_SPECS: Record<string, QuickStartSpec> = SPECS;

/** Typed lookup by story type. */
export function quickStartSpec(type: StoryType): QuickStartSpec {
  return SPECS[type];
}

/** A field is required unless it is explicitly marked `optional: true`. */
export function isFieldOptional(field: QuickStartField): boolean {
  return field.optional === true;
}

/** Key a field's value is stored under (uploads use referenceLabel). */
export function fieldValueKey(field: QuickStartField): string {
  return field.kind === 'upload' ? field.referenceLabel : field.key;
}

/**
 * Micro-drama series: form values → the `series` payload of the stories POST.
 * Story types without a seriesName field return undefined. Validation happens
 * in the route (DirectorSeriesPayload).
 */
export function buildSeriesPayload(
  fields: QuickStartField[],
  text: Record<string, string>,
  parsed: ScriptParseOutput | null
): DirectorSeriesPayload | undefined {
  if (!fields.some((field) => field.key === 'seriesName')) return undefined;
  const name = (text.seriesName ?? '').trim();
  if (!name) return undefined;
  const script = text.script?.trim();
  /* Episode titles are editable in the preview; empty ones fall back to a number. */
  const safeParsed = parsed
    ? {
        ...parsed,
        episodes: parsed.episodes.map((episode) => ({
          ...episode,
          title: episode.title.trim() || `Episode ${episode.index}`,
          synopsis: episode.synopsis.trim(),
          sceneBeats: episode.sceneBeats
            .map((beat) => beat.trim())
            .filter(Boolean),
        })),
      }
    : null;
  return {
    name,
    episodeCount: Number.parseInt(text.episodes ?? '', 10) || 5,
    episodeSeconds:
      Number.parseInt(text.episodeLength ?? '', 10) ||
      DIRECTOR_EPISODE_SECONDS_DEFAULT,
    outline: (text.story ?? '').trim(),
    ...(script ? { scriptText: script } : {}),
    ...(safeParsed && safeParsed.episodes.length > 0
      ? { parsed: safeParsed }
      : {}),
  };
}
