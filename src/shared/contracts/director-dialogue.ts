import { z } from 'zod';

export const DialogueLineInput = z
  .object({
    id: z.string().min(1).max(120),
    shotId: z.string().min(1),
    entityId: z.string().min(1),
    entityVersionId: z.string().min(1),
    locale: z.string().min(2).max(35),
    text: z.string().trim().min(1).max(500),
    captionText: z.string().trim().min(1).max(500).optional(),
    performance: z.string().trim().min(1).max(1000).optional(),
    emotion: z
      .enum([
        'happy',
        'sad',
        'angry',
        'fearful',
        'disgusted',
        'surprised',
        'calm',
      ])
      .optional(),
    speed: z.number().min(0.7).max(1.2).default(1),
    offsetMs: z.number().int().min(0).max(300000).default(0),
    lipsync: z.boolean().default(true),
  })
  .strict();
export type DialogueLineInput = z.infer<typeof DialogueLineInput>;
export const DialogueSave = z
  .object({
    expectedRevision: z.number().int().nonnegative(),
    lines: z.array(DialogueLineInput).max(200),
  })
  .strict();
export type DialogueSave = z.infer<typeof DialogueSave>;
export interface FrozenDialogueVoice {
  provider: 'eleven' | 'minimax' | 'seed' | 'eleven-v4';
  modelSlug: string;
  providerVoiceId: string;
  entityVersionId: string;
  locale: string;
}
export interface DialogueLine extends DialogueLineInput {
  revisionId: string;
  audioRevisionId: string;
  revision: number;
  voice: FrozenDialogueVoice;
}
export interface DialogueSnapshot {
  revision: number;
  lines: DialogueLine[];
  affected?: Array<{ lineId: string; stages: string[] }>;
}

/** Mouth performance depends on speech and onset, never subtitle wording. */
export function dialoguePerformanceKey(
  line: Pick<
    DialogueLine,
    'audioRevisionId' | 'shotId' | 'offsetMs' | 'lipsync'
  >
): string {
  return JSON.stringify([
    line.audioRevisionId,
    line.shotId,
    line.offsetMs,
    line.lipsync,
  ]);
}
