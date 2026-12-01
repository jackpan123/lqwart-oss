import { z } from 'zod';

import { DialogueLineInput } from './director-dialogue';
import { ProductionStart } from './director-production-run';
import { DirectorShotSpec } from './director-shot-spec';
import { DirectorSoundDesign } from './director-sound-design';

const key = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const binding = z.object({ entity: key, appearance: key }).strict();
/** A saved editorial document, not an executable script. All generation uses shared forms. */
export const EpisodePreparationInput = z
  .object({
    schemaVersion: z.literal(1),
    requestKey: key,
    entities: z
      .array(
        z
          .object({
            key,
            entityId: z.string().optional(),
            baseVersionId: z.string().optional(),
            referenceShotVersionId: z.string().optional(),
            name: z.string().trim().min(1).max(100),
            kind: z.enum(['character', 'world', 'object']),
            description: z.string().trim().min(1).max(2000),
            voiceId: z.string().optional(),
            locale: z.string().default('zh-CN'),
            appearances: z
              .array(
                z
                  .object({
                    key,
                    description: z.string().min(1).max(2000),
                    reuseAppearanceId: z.string().optional(),
                    prompt: z.string().max(4000).optional(),
                  })
                  .strict()
                  .refine(
                    (a) => Boolean(a.reuseAppearanceId) !== Boolean(a.prompt),
                    'Reuse a saved appearance or describe a new one.'
                  )
              )
              .min(1)
              .max(12),
          })
          .strict()
      )
      .max(30),
    scenes: z
      .array(
        z
          .object({
            key,
            sceneId: z.string().optional(),
            description: z.string().max(500),
          })
          .strict()
      )
      .min(1)
      .max(30),
    shots: z
      .array(
        z
          .object({
            key,
            shotId: z.string().optional(),
            scene: key,
            title: z.string().max(120),
            reuseSpecRevisionId: z.string().optional(),
            cast: z.array(binding).max(12),
            location: binding.nullable(),
            props: z.array(binding).max(12),
            camera: DirectorShotSpec.shape.camera,
            initialState: DirectorShotSpec.shape.initialState,
            action: DirectorShotSpec.shape.action,
            soundDesign: DirectorSoundDesign.optional(),
            sourceDurationMs: z.number().int().min(500).max(60000),
            editDurationMs: z.number().int().min(500).max(60000),
          })
          .strict()
      )
      .min(1)
      .max(200),
    dialogue: z
      .array(
        DialogueLineInput.omit({
          shotId: true,
          entityId: true,
          entityVersionId: true,
        })
          .extend({
            shot: key,
            entity: key,
            voiceVersionId: z.string().optional(),
          })
          .strict()
      )
      .max(200),
    production: ProductionStart.omit({
      requestKey: true,
      shotIds: true,
      reuseSelected: true,
      media: true,
    })
      .extend({
        autoReview: ProductionStart.shape.autoReview.unwrap(),
        lipsyncModelSlug: z.string().min(1),
        subtitles: z.boolean(),
        endCard: z
          .object({
            text: z.string().min(1).max(200),
            durationMs: z.number().int().min(500).max(10000),
          })
          .strict()
          .optional(),
      })
      .strict(),
  })
  .strict()
  .superRefine((value, ctx) => {
    for (const [name, rows] of [
      ['entities', value.entities],
      ['scenes', value.scenes],
      ['shots', value.shots],
    ] as const)
      if (new Set(rows.map((row) => row.key)).size !== rows.length)
        ctx.addIssue({
          code: 'custom',
          message: `${name} keys must be unique`,
        });
    const entities = new Map(value.entities.map((e) => [e.key, e]));
    const scenes = new Set(value.scenes.map((s) => s.key));
    const shots = new Set(value.shots.map((s) => s.key));
    for (const shot of value.shots) {
      if (
        !scenes.has(shot.scene) ||
        shot.editDurationMs > shot.sourceDurationMs
      )
        ctx.addIssue({
          code: 'custom',
          message: `Invalid scene or source duration for ${shot.key}`,
        });
      for (const b of [
        ...shot.cast,
        ...shot.props,
        ...(shot.location ? [shot.location] : []),
      ])
        if (
          !entities
            .get(b.entity)
            ?.appearances.some((a) => a.key === b.appearance)
        )
          ctx.addIssue({
            code: 'custom',
            message: `Unknown appearance in ${shot.key}`,
          });
    }
    if (new Set(value.dialogue.map((l) => l.id)).size !== value.dialogue.length)
      ctx.addIssue({ code: 'custom', message: 'Dialogue IDs must be unique' });
    for (const line of value.dialogue)
      if (
        !shots.has(line.shot) ||
        !entities.has(line.entity) ||
        !value.shots
          .find((s) => s.key === line.shot)
          ?.cast.some((b) => b.entity === line.entity)
      )
        ctx.addIssue({
          code: 'custom',
          message: `Unknown speaking character in ${line.id}`,
        });
  });
export type EpisodePreparationInput = z.infer<typeof EpisodePreparationInput>;
