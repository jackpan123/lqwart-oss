import { z } from 'zod';

const id = z.string().trim().min(1).max(120);
const note = z.string().trim().min(1).max(2000);

export const CreativeEntityVersionSpec = z
  .object({
    schemaVersion: z.literal(1),
    identity: z
      .object({
        name: z.string().trim().min(1).max(200).optional(),
        description: note,
        distinguishingFeatures: z.string().max(2000),
      })
      .strict(),
    appearances: z
      .array(
        z
          .object({
            id,
            name: z.string().trim().min(1).max(100),
            description: z.string().max(2000),
            referenceViews: z
              .array(
                z
                  .object({
                    id,
                    angle: z.enum([
                      'front',
                      'side',
                      'three_quarter',
                      'back',
                      'full_body',
                      'other',
                    ]),
                    url: z.string().url(),
                  })
                  .strict()
              )
              .min(1)
              .max(8),
          })
          .strict()
      )
      .min(1)
      .max(12),
    voices: z
      .array(
        z
          .object({
            locale: z.string().trim().min(2).max(35),
            voiceId: z.string().min(1).max(200).optional(),
            voiceAssetId: id.optional(),
            resolved: z
              .object({
                provider: z.enum(['eleven', 'minimax', 'seed', 'eleven-v4']),
                modelSlug: id,
                providerVoiceId: z.string().min(1).max(200),
              })
              .strict()
              .optional(),
          })
          .strict()
          .refine(
            (v) => Boolean(v.voiceId || v.voiceAssetId),
            'Choose a saved or catalog voice'
          )
      )
      .max(20),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (
      new Set(value.appearances.map((a) => a.id)).size !==
      value.appearances.length
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Appearance IDs must be unique',
      });
    for (const appearance of value.appearances)
      if (
        new Set(appearance.referenceViews.map((v) => v.id)).size !==
        appearance.referenceViews.length
      )
        ctx.addIssue({
          code: 'custom',
          message: 'Reference view IDs must be unique within an appearance',
        });
    if (
      new Set(value.voices.map((v) => v.locale.toLowerCase())).size !==
      value.voices.length
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Choose one voice per language',
      });
  });
export type CreativeEntityVersionSpec = z.infer<
  typeof CreativeEntityVersionSpec
>;
export const CreativeEntityVersion = z.object({
  id,
  entityId: id,
  revision: z.number().int().positive(),
  spec: CreativeEntityVersionSpec,
  createdAt: z.number(),
});
export type CreativeEntityVersion = z.infer<typeof CreativeEntityVersion>;
export const CreativeEntityVersionInput = z
  .object({
    baseRevisionId: id.nullable(),
    spec: CreativeEntityVersionSpec,
  })
  .strict();

export const DirectorEntityBinding = z
  .object({
    entityId: id,
    entityVersionId: id,
    appearanceId: id,
    referenceViewIds: z.array(id).min(1).max(8),
  })
  .strict();
export type DirectorEntityBinding = z.infer<typeof DirectorEntityBinding>;
export const DirectorShotSpec = z
  .object({
    schemaVersion: z.literal(1),
    cast: z.array(DirectorEntityBinding).max(12),
    location: DirectorEntityBinding.nullable(),
    props: z.array(DirectorEntityBinding).max(12),
    camera: z.object({ framing: note, angle: note, movement: note }).strict(),
    initialState: note.optional(),
    action: note,
    targetDurationMs: z.number().int().min(500).max(60_000),
    aspectRatio: z.enum(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']),
    continuity: z.discriminatedUnion('mode', [
      z.object({ mode: z.literal('independent') }).strict(),
      z.object({ mode: z.literal('frame'), sourceVersionId: id }).strict(),
    ]),
  })
  .strict();
export type DirectorShotSpec = z.infer<typeof DirectorShotSpec>;
export const DirectorShotSpecRevision = z.object({
  id,
  shotId: id,
  revision: z.number().int().positive(),
  spec: DirectorShotSpec,
  createdAt: z.number(),
});
export type DirectorShotSpecRevision = z.infer<typeof DirectorShotSpecRevision>;
export const DirectorShotSpecInput = z
  .object({
    baseRevisionId: id.nullable(),
    spec: DirectorShotSpec,
  })
  .strict();
export const DirectorReferenceManifest = z.array(
  z.object({
    role: z.enum(['character', 'location', 'prop', 'continuity']),
    entityId: id.optional(),
    entityVersionId: id.optional(),
    appearanceId: id.optional(),
    referenceViewId: id.optional(),
    sourceVersionId: id.optional(),
    angle: z.string().optional(),
    description: z.string().optional(),
    url: z.string().url(),
  })
);
export type DirectorReferenceManifest = z.infer<
  typeof DirectorReferenceManifest
>;
