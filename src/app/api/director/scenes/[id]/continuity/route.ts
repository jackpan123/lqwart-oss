import { z } from 'zod';

import {
  SceneContinuity,
  SegmentContinuity,
} from '@/shared/contracts/director-continuity';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { saveDirectorContinuity } from '@/shared/models/director-continuity';
import { getSignUser } from '@/shared/models/user';

const Input = z
  .object({
    storyId: z.string().min(1).max(120),
    expectedSavedAt: z.string().datetime(),
    continuity: SceneContinuity,
    shotId: z.string().min(1).max(120),
    segmentContinuity: SegmentContinuity,
    videoPrompt: z.string().trim().min(1).max(4000).optional(),
  })
  .strict();

/** Saves text and review selections only. No model, job or credit operation. */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getSignUser();
  if (!user) return errorJson('unauthenticated', 'Sign in required.');
  const input = Input.safeParse(await request.json().catch(() => null));
  if (!input.success)
    return errorJson('validation', 'Invalid continuity settings.');
  const result = await saveDirectorContinuity(
    user.id,
    (await params).id,
    input.data
  );
  if (!result.ok) return errorJson(result.code, result.message);
  return itemJson(result);
}
