/**
 * MiniMax H3 native video contract — shared by the provider adapter, the
 * creation forms, the preview/quote path and the tests.
 *
 * Official evidence: `POST /v2/video_generation` OpenAPI snapshot fetched
 * 2026-10-21 and the video pricing page.
 * Only `MiniMax-H3` is the product target here; `MiniMax-H3-Max` is kept in
 * the adapter for its existing route but is not what Director selects.
 *
 * This module is intentionally pure (client + server safe): no DB, no
 * `server-only`, no provider SDK. The adapter and the forms must agree on the
 * same limits so a request is rejected before the kernel reserves credits,
 * not after the provider returns a 422.
 */
export const MINIMAX_H3_MODEL = 'MiniMax-H3';
export const MINIMAX_H3_MAX_MODEL = 'MiniMax-H3-Max';

export type MinimaxVideoModelId =
  | typeof MINIMAX_H3_MODEL
  | typeof MINIMAX_H3_MAX_MODEL;

/** Endpoint literals, in provider spelling. */
export const MINIMAX_H3_RESOLUTIONS = ['768P', '2K'] as const;
export const MINIMAX_H3_MAX_RESOLUTIONS = ['480P', '768P'] as const;
export type MinimaxH3Resolution = (typeof MINIMAX_H3_RESOLUTIONS)[number];
export type MinimaxVideoResolution =
  | MinimaxH3Resolution
  | (typeof MINIMAX_H3_MAX_RESOLUTIONS)[number];

export const MINIMAX_H3_DURATION = { min: 4, max: 15 } as const;
export const MINIMAX_H3_MAX_DURATION = { min: 5, max: 15 } as const;

/** OpenAPI media limits (2026-10-21 snapshot). */
export const MINIMAX_VIDEO_LIMITS = {
  maxPromptChars: 7000,
  maxRequestBytes: 64 * 1024 * 1024,
  maxReferenceImages: 9,
  maxReferenceVideos: 3,
  maxReferenceAudios: 3,
  maxFirstFrames: 1,
  maxLastFrames: 1,
  maxImageBytes: 30 * 1024 * 1024,
  maxVideoBytes: 50 * 1024 * 1024,
  maxAudioBytes: 15 * 1024 * 1024,
  minMediaEdge: 256,
  maxMediaEdge: 5760,
  minAspect: 0.4,
  maxAspect: 2.5,
  /** Per reference video/audio clip, and the total across one media type. */
  referenceClipSeconds: { min: 2, max: 15 } as const,
  referenceTotalSeconds: 15,
} as const;

/** Concrete ratios accepted by the official schema. */
export const MINIMAX_VIDEO_RATIOS = [
  'adaptive',
  '21:9',
  '16:9',
  '4:3',
  '1:1',
  '3:4',
  '9:16',
] as const;
export type MinimaxVideoRatio = (typeof MINIMAX_VIDEO_RATIOS)[number];

const UPPER_RESOLUTIONS: Record<MinimaxVideoModelId, readonly string[]> = {
  [MINIMAX_H3_MODEL]: MINIMAX_H3_RESOLUTIONS,
  [MINIMAX_H3_MAX_MODEL]: MINIMAX_H3_MAX_RESOLUTIONS,
};

/**
 * Normalize a resolution token at the one correct boundary: the provider
 * request. Contract/UI values may be lowercase (`768p`); the endpoint spelling
 * is uppercase (`768P`, `2K`). Returns undefined for an unsupported token so
 * callers can reject rather than silently downgrade.
 */
export function normalizeMinimaxResolution(
  model: string,
  value: string | undefined
): MinimaxVideoResolution | undefined {
  if (!value) return undefined;
  const upper = value.trim().toUpperCase();
  const allowed = UPPER_RESOLUTIONS[model as MinimaxVideoModelId];
  return allowed?.includes(upper)
    ? (upper as MinimaxVideoResolution)
    : undefined;
}

export function minimaxDurationRange(model: string):
  | { min: number; max: number }
  | undefined {
  if (model === MINIMAX_H3_MODEL) return MINIMAX_H3_DURATION;
  if (model === MINIMAX_H3_MAX_MODEL) return MINIMAX_H3_MAX_DURATION;
  return undefined;
}

/** Integer-only duration. No silently clamped request ever reaches billing. */
export function validateMinimaxDuration(
  model: string,
  durationSeconds: number | undefined
): string | null {
  const range = minimaxDurationRange(model);
  if (!range) return `unknown MiniMax video model ${model}`;
  if (durationSeconds === undefined) return null; // adapter defensive default
  if (!Number.isInteger(durationSeconds))
    return `MiniMax ${model} duration must be an integer number of seconds`;
  if (durationSeconds < range.min || durationSeconds > range.max)
    return `MiniMax ${model} duration must be ${range.min}–${range.max} seconds`;
  return null;
}

export interface MinimaxVideoContent {
  firstFrame?: string;
  lastFrame?: string;
  referenceImages?: string[];
  referenceVideos?: string[];
  referenceAudios?: string[];
}

export type MinimaxVideoMode = 't2v' | 'i2v' | 'r2v';

/**
 * Classify and validate a content combination against the official
 * mutual-exclusion rules. Returns the mode plus any terminal input errors.
 * A request with errors must be rejected before acceptance/charging.
 */
export function validateMinimaxVideoContent(content: MinimaxVideoContent): {
  mode: MinimaxVideoMode;
  errors: string[];
} {
  const errors: string[] = [];
  const first = content.firstFrame?.trim() || undefined;
  const last = content.lastFrame?.trim() || undefined;
  const images = (content.referenceImages ?? []).filter(Boolean);
  const videos = (content.referenceVideos ?? []).filter(Boolean);
  const audios = (content.referenceAudios ?? []).filter(Boolean);
  const anyReference =
    images.length + videos.length + audios.length > 0;

  if (last && !first)
    errors.push('last_frame requires a first_frame (the two are paired)');
  if (anyReference && (first || last))
    errors.push(
      'first_frame/last_frame are mutually exclusive with every reference_* role'
    );
  if (images.length > MINIMAX_VIDEO_LIMITS.maxReferenceImages)
    errors.push(
      `reference images ${images.length} exceed ${MINIMAX_VIDEO_LIMITS.maxReferenceImages}`
    );
  if (videos.length > MINIMAX_VIDEO_LIMITS.maxReferenceVideos)
    errors.push(
      `reference videos ${videos.length} exceed ${MINIMAX_VIDEO_LIMITS.maxReferenceVideos}`
    );
  if (audios.length > MINIMAX_VIDEO_LIMITS.maxReferenceAudios)
    errors.push(
      `reference audio ${audios.length} exceed ${MINIMAX_VIDEO_LIMITS.maxReferenceAudios}`
    );

  const mode: MinimaxVideoMode = anyReference
    ? 'r2v'
    : first || last
      ? 'i2v'
      : 't2v';
  return { mode, errors };
}

/** Explicit ratios accepted for R2V; 9:16 is a first-class value. */
export function minimaxR2vRatio(
  ratio: string | undefined
): MinimaxVideoRatio | undefined {
  if (ratio === undefined) return undefined;
  return (MINIMAX_VIDEO_RATIOS as readonly string[]).includes(ratio)
    ? (ratio as MinimaxVideoRatio)
    : undefined;
}

/**
 * Upstream (provider) cost estimate. This is deliberately separate from the
 * platform's retail credit price: `model_price.credits` is what the user pays,
 * while this helper records what MiniMax charges us. Official H3 rates:
 *   768P $0.08/output s · 2K $0.13/output s
 *   first 5 reference images free, extra $0.04/image
 *   reference audio input free; reference video input $0.08/s at 768P
 */
export interface MinimaxH3Cost {
  outputUsd: number;
  inputVideoUsd: number;
  extraImageUsd: number;
  totalUsd: number;
  extraImageCount: number;
}

const H3_OUTPUT_USD_PER_SECOND: Record<MinimaxH3Resolution, number> = {
  '768P': 0.08,
  '2K': 0.13,
};
const H3_INPUT_VIDEO_USD_PER_SECOND = 0.08;
const H3_FREE_REFERENCE_IMAGES = 5;
const H3_EXTRA_IMAGE_USD = 0.04;

export function minimaxH3UpstreamCost(params: {
  resolution: MinimaxH3Resolution;
  outputSeconds: number;
  inputVideoSeconds?: number;
  referenceImageCount?: number;
}): MinimaxH3Cost {
  const outputSeconds = Math.max(0, params.outputSeconds);
  const inputVideoSeconds = Math.max(0, params.inputVideoSeconds ?? 0);
  const referenceImageCount = Math.max(0, params.referenceImageCount ?? 0);
  const extraImageCount = Math.max(
    0,
    referenceImageCount - H3_FREE_REFERENCE_IMAGES
  );
  const outputUsd =
    Math.round(outputSeconds * H3_OUTPUT_USD_PER_SECOND[params.resolution] * 1e6) /
    1e6;
  const inputVideoUsd =
    Math.round(inputVideoSeconds * H3_INPUT_VIDEO_USD_PER_SECOND * 1e6) / 1e6;
  const extraImageUsd =
    Math.round(extraImageCount * H3_EXTRA_IMAGE_USD * 1e6) / 1e6;
  return {
    outputUsd,
    inputVideoUsd,
    extraImageUsd,
    totalUsd: Math.round((outputUsd + inputVideoUsd + extraImageUsd) * 1e6) / 1e6,
    extraImageCount,
  };
}

/**
 * True when the provider is the native H3 model (not H3-Max and not a fal
 * route). Director preflight uses this to refuse a silent fallback.
 */
export function isNativeMinimaxH3Route(route: {
  providerSlug: string;
  providerModelId: string;
}): boolean {
  return (
    route.providerSlug === 'minimax' &&
    route.providerModelId === MINIMAX_H3_MODEL
  );
}
