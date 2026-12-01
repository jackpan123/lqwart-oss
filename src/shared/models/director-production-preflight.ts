import { PRODUCT_PROVIDER_SLUGS } from '@/platform/registry/provider-policy';
import 'server-only';

import { resolveCapabilityRoute } from '@/platform/registry/capability-routes';
import { and, asc, desc, eq, inArray, lte } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  canonicalModel,
  directorProductionStep,
  modelPrice,
  modelProviderRoute,
} from '@/config/db/schema';
import { creationFormId, resolveCreationForm } from '@/config/tools';
import {
  DIRECTOR_RENDER_TIERS,
  exportResolution,
} from '@/shared/contracts/director';
import { directorProductionResolutionFor } from '@/shared/contracts/director-production';
import type {
  DirectorProductionPreflight,
  ProductionPreflightIssue,
  ProductionPreflightShot,
} from '@/shared/contracts/director-production-preflight';
import type { ProductionStart } from '@/shared/contracts/director-production-run';
import {
  isNativeMinimaxH3Route,
  minimaxH3UpstreamCost,
} from '@/shared/contracts/minimax-h3';
import {
  billingVariantOf,
  pickVariantPrice,
} from '@/shared/models/price-variant';
import type { VideoModel } from '@/shared/models/video-catalog';

import {
  compileDialogueGeneration,
  getDirectorDialogue,
} from './director-dialogue';
import { computeLipsyncDuration, LIPSYNC_CONSTRAINTS } from './director-lipsync';
import { compileProductionShot } from './director-production-run';
import { getDirectorShotSpec } from './director-shot-spec';
import { fetchVideoModelCatalog } from './video-catalog';
import { matchResolution } from './video-resolution';
import { validateProductionLipsyncDialogue } from '@/shared/contracts/director-production-validation';

const DIRECTOR_ASPECTS = ['16:9', '9:16', '1:1', '4:3', '3:4'] as const;
type DirectorAspect = (typeof DIRECTOR_ASPECTS)[number];
function directorAspect(value: string): DirectorAspect {
  return (DIRECTOR_ASPECTS as readonly string[]).includes(value)
    ? (value as DirectorAspect)
    : '16:9';
}

type VideoRoute = {
  id: string;
  providerSlug: string;
  providerModelId: string;
  constraints: string | null;
  priority: number;
};

async function resolveVideoRoute(
  canonicalModelId: string,
  capability: string,
  input: Record<string, unknown>
): Promise<
  | {
      ok: true;
      route: VideoRoute;
      price: { id: string; credits: number; unit: string; variant: string | null } | null;
    }
  | { ok: false; reason: string }
> {
  const [model] = await db()
    .select({
      status: canonicalModel.status,
      capabilities: canonicalModel.capabilities,
    })
    .from(canonicalModel)
    .where(eq(canonicalModel.id, canonicalModelId));
  if (!model || model.status !== 'live')
    return { ok: false as const, reason: 'MODEL_NOT_LIVE' };
  if (model.capabilities) {
    try {
      const flags = JSON.parse(model.capabilities) as Record<string, unknown>;
      const wanted = capability.split('.').pop() ?? capability;
      if (wanted in flags && flags[wanted] !== true)
        return { ok: false as const, reason: 'CAPABILITY_UNSUPPORTED' };
    } catch {
      // Bad JSON is treated as undeclared, matching the kernel.
    }
  }
  const routes = await db()
    .select({
      id: modelProviderRoute.id,
      providerSlug: modelProviderRoute.providerSlug,
      providerModelId: modelProviderRoute.providerModelId,
      constraints: modelProviderRoute.constraints,
      priority: modelProviderRoute.priority,
    })
    .from(modelProviderRoute)
    .where(
      and(
        eq(modelProviderRoute.canonicalModelId, canonicalModelId),
        eq(modelProviderRoute.enabled, true),
        inArray(modelProviderRoute.providerSlug, [...PRODUCT_PROVIDER_SLUGS])
      )
    )
    .orderBy(asc(modelProviderRoute.priority));
  const resolved = resolveCapabilityRoute(routes, capability);
  if (resolved.outcome !== 'selected')
    return {
      ok: false as const,
      reason:
        resolved.outcome === 'ambiguous'
          ? 'AMBIGUOUS_ENABLED_ROUTES'
          : 'NO_ENABLED_ROUTE',
    };
  const priceRows = await db()
    .select({
      id: modelPrice.id,
      credits: modelPrice.credits,
      unit: modelPrice.unit,
      variant: modelPrice.variant,
      effectiveAt: modelPrice.effectiveAt,
    })
    .from(modelPrice)
    .where(
      and(
        eq(modelPrice.canonicalModelId, canonicalModelId),
        lte(modelPrice.effectiveAt, new Date())
      )
    );
  const price = pickVariantPrice(priceRows, billingVariantOf(input)) as
    | (typeof priceRows)[number]
    | null;
  return {
    ok: true as const,
    route: resolved.route as unknown as VideoRoute,
    price: price
      ? {
          id: price.id,
          credits: price.credits,
          unit: price.unit,
          variant: price.variant ?? null,
        }
      : null,
  };
}

function imageEstimate(
  form: Awaited<ReturnType<typeof resolveCreationForm>>,
  input: Record<string, unknown>
): number | null {
  if (!form) return null;
  try {
    return form.estimateCredits(input);
  } catch {
    return null;
  }
}

/**
 * Read-only production preflight/quote.
 *
 * It deliberately reuses the exact acceptance compilers (`compileProductionShot`
 * / `compileDialogueGeneration`) and creation-form estimates instead of
 * duplicating per-shot semantics in a script. No job is accepted and no credit
 * is reserved here; the caller only gets a readiness report + a quote.
 */
export async function preflightDirectorProduction(
  userId: string,
  storyId: string,
  input: ProductionStart
): Promise<DirectorProductionPreflight> {
  const issues: ProductionPreflightIssue[] = [];
  const notes: string[] = [];
  const videoModel: VideoModel | undefined = (
    await fetchVideoModelCatalog('video.i2v')
  ).find((model) => model.slug === input.videoModelSlug);
  if (!videoModel) {
    return {
      ok: false,
      model: null,
      resolution: null,
      route: null,
      nativeMinimaxH3: false,
      lipsyncNative768: 'not_applicable',
      dimensions: null,
      shots: [],
      costs: {
        imageCredits: null,
        videoCredits: null,
        dialogueCredits: null,
        lipsyncCredits: null,
        reviewBudgetUsd: input.autoReview?.budgetUsd ?? null,
        totalKnownCredits: null,
        complete: false,
        assumption: 'all_regeneration',
        upstream: null,
        notes: ['The selected video model is not currently available.'],
      },
      issues: [
        {
          code: 'MODEL_UNAVAILABLE',
          message: 'The selected video model is not currently available.',
        },
      ],
    };
  }

  const resolution = matchResolution(videoModel.resolutions, input.resolution);
  const productResolution = directorProductionResolutionFor(
    videoModel.resolutions,
    input.resolution
  );
  if (!resolution)
    issues.push({
      code: 'RESOLUTION_UNSUPPORTED',
      message: `The selected model does not support ${input.resolution}. Available: ${videoModel.resolutions.join(', ')}.`,
    });

  const routeResult = await resolveVideoRoute(videoModel.slug, 'video.i2v', {
    resolution,
    generateAudio: false,
    duration: 5,
  });
  if (!routeResult.ok)
    issues.push({
      code: `ROUTE_${routeResult.reason}`,
      message: `The video route is not executable (${routeResult.reason}). No request can be accepted until the route configuration is complete.`,
    });
  const nativeMinimaxH3 =
    videoModel.slug === 'minimax-h3' &&
    routeResult.ok &&
    isNativeMinimaxH3Route(routeResult.route);
  if (
    videoModel.slug === 'minimax-h3' &&
    routeResult.ok &&
    !nativeMinimaxH3
  )
    issues.push({
      code: 'ROUTE_NOT_NATIVE_MINIMAX_H3',
      message: `MiniMax-H3 must resolve to the native minimax/MiniMax-H3 route; it currently resolves to ${routeResult.route.providerSlug}/${routeResult.route.providerModelId}. Refusing to bill a fallback or H3-Max as H3.`,
    });
  const routePriceUnavailable = !routeResult.ok || !routeResult.price;
  if (routeResult.ok && !routeResult.price)
    issues.push({
      code: 'PRICE_UNAVAILABLE',
      message:
        'The selected video route has no active price row. Production would be rejected before acceptance; fix the price configuration.',
    });

  const includeMedia = Boolean(input.media);
  const shots: ProductionPreflightShot[] = [];
  const dialogue = await getDirectorDialogue(userId, storyId);
  if (includeMedia && dialogue.revision !== input.media!.dialogueRevision)
    issues.push({
      code: 'DIALOGUE_REVISION_STALE',
      message:
        'The dialogue changed. Reload before starting production; no run was created.',
    });
  const selectedLines = dialogue.lines.filter((line) =>
    input.shotIds.includes(line.shotId)
  );
  const linesByShot = new Map<string, typeof selectedLines>();
  for (const line of selectedLines) {
    const list = linesByShot.get(line.shotId) ?? [];
    list.push(line);
    linesByShot.set(line.shotId, list);
  }
  const specByShot = new Map<
    string,
    NonNullable<Awaited<ReturnType<typeof getDirectorShotSpec>>>
  >();

  let imageTotal = 0;
  let imageUnknown = false;
  let videoTotal = 0;
  let videoUnknown = false;
  let dialogueTotal = 0;
  let dialogueUnknown = false;
  let lipsyncTotal = 0;
  let lipsyncCostUnknown = false;
  let lipsyncPendingMeasurement = false;
  let lipsyncApplicable = false;
  let dimension: { width: number; height: number } | null = null;
  let upstream: ReturnType<typeof minimaxH3UpstreamCost> | null = null;

  const addUpstream = (cost: ReturnType<typeof minimaxH3UpstreamCost>) => {
    if (!upstream) {
      upstream = { ...cost };
      return;
    }
    upstream.outputUsd = roundUsd(upstream.outputUsd + cost.outputUsd);
    upstream.inputVideoUsd = roundUsd(
      upstream.inputVideoUsd + cost.inputVideoUsd
    );
    upstream.extraImageUsd = roundUsd(
      upstream.extraImageUsd + cost.extraImageUsd
    );
    upstream.totalUsd = roundUsd(upstream.totalUsd + cost.totalUsd);
    upstream.extraImageCount += cost.extraImageCount;
  };

  const videoForm = await resolveCreationForm(
    creationFormId('animate-video', videoModel.slug)
  );
  const imageForm = await resolveCreationForm(
    creationFormId('create-image', input.imageModelSlug)
  );

  for (const shotId of input.shotIds) {
    const spec = await getDirectorShotSpec(userId, storyId, shotId);
    if (!spec) {
      issues.push({
        code: 'SHOT_SPEC_MISSING',
        message: 'Save a shot specification before producing this shot.',
        shotId,
      });
      imageUnknown = true;
      videoUnknown = true;
      shots.push({
        shotId,
        title: null,
        durationSeconds: null,
        aspectRatio: null,
        frameReady: false,
        videoReady: false,
        speakingCharacters: 0,
        lipsync: false,
      });
      continue;
    }
    specByShot.set(shotId, spec);
    const durationSeconds = spec.spec.targetDurationMs / 1000;
    const tier = DIRECTOR_RENDER_TIERS.find(
      (item) => item.toLowerCase() === productResolution
    );
    if (tier && !dimension)
      dimension = exportResolution(directorAspect(spec.spec.aspectRatio), tier);
    if (!videoModel.durations.includes(durationSeconds))
      issues.push({
        code: 'DURATION_UNSUPPORTED',
        message: `The selected model supports ${videoModel.durations.join(', ')} seconds; this shot is ${durationSeconds}s.`,
        shotId,
      });

    let frameReady = false;
    try {
      const frame = await compileProductionShot(
        userId,
        storyId,
        shotId,
        spec.id,
        'create-image',
        input.imageModelSlug,
        {
          prompt: spec.spec.initialState ?? spec.spec.action,
          aspectRatio: spec.spec.aspectRatio,
          imageCount: 1,
        }
      );
      frameReady = true;
      const estimate = imageEstimate(imageForm, frame.input);
      if (estimate === null) {
        imageUnknown = true;
        issues.push({
          code: 'IMAGE_COST_UNAVAILABLE',
          message:
            'The starting-frame price could not be resolved; the quote is incomplete.',
          shotId,
        });
      } else imageTotal += estimate;
    } catch (error) {
      imageUnknown = true;
      issues.push({
        code: 'FRAME_INPUT_UNREADY',
        message:
          error instanceof Error
            ? error.message
            : 'The frame input is not ready.',
        shotId,
      });
    }

    const lines = linesByShot.get(shotId) ?? [];
    if (includeMedia) {
      for (const line of lines) {
        try {
          const frozen = await compileDialogueGeneration(line);
          const form = await resolveCreationForm(
            creationFormId('create-voice-over', line.voice.modelSlug)
          );
          const estimate = imageEstimate(form, frozen.input);
          if (estimate === null) {
            dialogueUnknown = true;
            issues.push({
              code: 'DIALOGUE_COST_UNAVAILABLE',
              message:
                'The dialogue price could not be resolved; the quote is incomplete.',
              shotId,
              lineId: line.id,
            });
          } else dialogueTotal += estimate;
        } catch (error) {
          dialogueUnknown = true;
          issues.push({
            code: 'VOICE_UNREADY',
            message:
              error instanceof Error
                ? error.message
                : 'The frozen voice is not executable.',
            shotId,
            lineId: line.id,
          });
        }
      }
    }

    const videoEstimate = videoForm
      ? imageEstimate(videoForm, {
          duration: durationSeconds,
          resolution,
          generateAudio: false,
        })
      : null;
    if (videoEstimate === null) {
      videoUnknown = true;
      issues.push({
        code: 'VIDEO_COST_UNAVAILABLE',
        message:
          'The selected video price could not be resolved; the quote is incomplete.',
        shotId,
      });
    } else videoTotal += videoEstimate;

    if (
      videoModel.slug === 'minimax-h3' &&
      resolution &&
      (resolution === '768P' || resolution === '2K')
    )
      addUpstream(
        minimaxH3UpstreamCost({
          resolution,
          outputSeconds: durationSeconds,
          referenceImageCount: 1,
        })
      );

    const lipsyncLines = lines.filter((line) => line.lipsync);
    if (lipsyncLines.length > 0) {
      lipsyncApplicable = true;
      if (!includeMedia) {
        issues.push({
          code: 'LIPSYNC_MEDIA_NOT_INCLUDED',
          message:
            'This shot has lip-sync lines but the production request does not include the media/dialogue pass.',
          shotId,
        });
      } else if (!input.media?.lipsyncModelSlug) {
        lipsyncCostUnknown = true;
        issues.push({
          code: 'LIPSYNC_MODEL_MISSING',
          message: 'Choose a lip-sync model before producing dialogue.',
          shotId,
        });
      } else {
        const constraint = LIPSYNC_CONSTRAINTS[input.media.lipsyncModelSlug];
        if (!constraint || constraint.lane !== 'video+audio') {
          lipsyncCostUnknown = true;
          issues.push({
            code: 'LIPSYNC_MODEL_UNSUPPORTED',
            message:
              'Choose an available lip-sync model that consumes video and audio.',
            shotId,
          });
        }
        const lipRoute = await resolveVideoRoute(
          input.media.lipsyncModelSlug,
          'video.lipsync',
          { duration: durationSeconds }
        );
        if (!lipRoute.ok) {
          lipsyncCostUnknown = true;
          issues.push({
            code: `LIPSYNC_ROUTE_${lipRoute.reason}`,
            message: `The lip-sync route is not executable (${lipRoute.reason}).`,
            shotId,
          });
        } else if (!lipRoute.price) {
          lipsyncCostUnknown = true;
          issues.push({
            code: 'LIPSYNC_PRICE_UNAVAILABLE',
            message:
              'The lip-sync route has no active price row; the quote is incomplete.',
            shotId,
          });
        }
        const lipForm = await resolveCreationForm(
          creationFormId('lip-sync', input.media.lipsyncModelSlug)
        );
        if (!lipForm) {
          lipsyncCostUnknown = true;
          issues.push({
            code: 'LIPSYNC_COST_UNAVAILABLE',
            message:
              'The lip-sync price could not be resolved; the quote is incomplete.',
            shotId,
          });
        }
        for (const line of lipsyncLines) {
          const [step] = await db()
            .select({ output: directorProductionStep.output })
            .from(directorProductionStep)
            .where(
              and(
                eq(directorProductionStep.stage, 'dialogue'),
                eq(directorProductionStep.subjectId, line.id),
                eq(
                  directorProductionStep.subjectRevision,
                  line.audioRevisionId
                ),
                eq(directorProductionStep.status, 'succeeded')
              )
            )
            .orderBy(desc(directorProductionStep.createdAt))
            .limit(1);
          const audio = step?.output as
            | { type?: string; durationMs?: number | null }
            | null;
          const audioSeconds =
            audio?.type === 'audio' && audio.durationMs && audio.durationMs > 0
              ? audio.durationMs / 1000
              : null;
          if (!audioSeconds) {
            lipsyncPendingMeasurement = true;
            continue;
          }
          const computed = computeLipsyncDuration({
            slug: input.media.lipsyncModelSlug,
            audioSeconds,
            videoSeconds: durationSeconds,
          });
          if (!computed.ok) {
            lipsyncCostUnknown = true;
            issues.push({
              code: 'LIPSYNC_DURATION_UNSUPPORTED',
              message: computed.message,
              shotId,
              lineId: line.id,
            });
            continue;
          }
          const estimate = imageEstimate(lipForm, {
            videoUrl: 'https://media.example.com/preflight/video.mp4',
            audioUrl: 'https://media.example.com/preflight/audio.mp3',
            duration: computed.durationSec,
          });
          if (estimate === null) {
            lipsyncCostUnknown = true;
            issues.push({
              code: 'LIPSYNC_COST_UNAVAILABLE',
              message:
                'The lip-sync price could not be resolved; the quote is incomplete.',
              shotId,
              lineId: line.id,
            });
          } else lipsyncTotal += estimate;
        }
      }
    }

    shots.push({
      shotId,
      title: spec.spec.action.slice(0, 80),
      durationSeconds,
      aspectRatio: spec.spec.aspectRatio,
      frameReady,
      videoReady: false,
      speakingCharacters: new Set(lines.map((line) => line.entityId)).size,
      lipsync: includeMedia && lipsyncLines.length > 0,
    });
  }

  if (includeMedia) {
    const dialogueIssues = validateProductionLipsyncDialogue({
      specByShot,
      lines: selectedLines,
    });
    for (const issue of dialogueIssues)
      issues.push({
        code: issue.code,
        message: issue.message,
        shotId: issue.shotId,
        lineId: issue.lineId,
      });
  }

  if (input.reuseSelected)
    notes.push(
      'Quote assumes every selected frame, video and dialogue line is regenerated; reuseSelected is not deducted.'
    );
  if (lipsyncPendingMeasurement)
    notes.push(
      'TTS and lip-sync costs for lines without a measured audio revision are not included; they are billed at actual measured duration after TTS.'
    );
  const lipsyncNative768: DirectorProductionPreflight['lipsyncNative768'] =
    lipsyncApplicable && productResolution === '768p'
      ? 'unverified'
      : 'not_applicable';
  if (lipsyncNative768 === 'unverified')
    notes.push(
      'Native 768 lip-sync output is not provider-verified in this session; a result below the 768 short edge is rejected before acceptance, not claimed as a quality pass.'
    );

  const knownCosts = [
    imageUnknown ? null : imageTotal,
    videoUnknown ? null : videoTotal,
    includeMedia ? (dialogueUnknown ? null : dialogueTotal) : 0,
    includeMedia
      ? lipsyncCostUnknown || lipsyncPendingMeasurement
        ? null
        : lipsyncTotal
      : 0,
  ].filter((value): value is number => value !== null);
  const totalKnownCredits = knownCosts.length
    ? knownCosts.reduce((sum, value) => sum + value, 0)
    : null;

  const complete =
    !imageUnknown &&
    !videoUnknown &&
    !routePriceUnavailable &&
    (!includeMedia ||
      (!dialogueUnknown &&
        !lipsyncCostUnknown &&
        !lipsyncPendingMeasurement));

  const aspectForDimensions = directorAspect(
    shots.find((shot) => shot.aspectRatio)?.aspectRatio ?? '16:9'
  );
  const tier = DIRECTOR_RENDER_TIERS.find(
    (item) => item.toLowerCase() === productResolution
  );
  const dimensions = tier
    ? exportResolution(aspectForDimensions, tier)
    : dimension;

  return {
    ok: issues.length === 0,
    model: { slug: videoModel.slug, name: videoModel.name },
    resolution: resolution ?? null,
    route: routeResult.ok
      ? {
          id: routeResult.route.id,
          providerSlug: routeResult.route.providerSlug,
          providerModelId: routeResult.route.providerModelId,
          priority: routeResult.route.priority,
        }
      : null,
    nativeMinimaxH3,
    lipsyncNative768,
    dimensions,
    shots,
    costs: {
      imageCredits: imageUnknown ? null : imageTotal,
      videoCredits: videoUnknown ? null : videoTotal,
      dialogueCredits: includeMedia
        ? dialogueUnknown
          ? null
          : dialogueTotal
        : 0,
      lipsyncCredits: includeMedia
        ? lipsyncCostUnknown || lipsyncPendingMeasurement
          ? null
          : lipsyncTotal
        : 0,
      reviewBudgetUsd: input.autoReview?.budgetUsd ?? null,
      totalKnownCredits,
      complete,
      assumption: 'all_regeneration',
      upstream,
      notes,
    },
    issues,
  };
}

function roundUsd(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}
