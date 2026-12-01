import { z } from 'zod';

import { DirectorEpisodeSeconds } from '@/shared/contracts/director-episode-duration';
import { ScriptParseOutput } from '@/shared/contracts/director-script';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  getDirectorSeriesDocForUser,
  reviseDirectorSeriesPlan,
} from '@/shared/models/director-series-doc';
import { getSignUser } from '@/shared/models/user';

const Revision = z
  .object({
    expectedUpdatedAt: z.number().int().nonnegative(),
    parsed: ScriptParseOutput,
    episodeSeconds: DirectorEpisodeSeconds,
  })
  .strict();

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getSignUser();
  if (!user) return errorJson('unauthenticated', 'sign in required');
  const { id } = await params;
  const plan = await getDirectorSeriesDocForUser(user.id, id);
  return plan
    ? itemJson(plan)
    : errorJson('not_found', 'series plan not found');
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getSignUser();
  if (!user) return errorJson('unauthenticated', 'sign in required');
  const parsed = Revision.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return errorJson('validation', 'invalid series plan');
  const { id } = await params;
  try {
    return itemJson(await reviseDirectorSeriesPlan(user.id, id, parsed.data));
  } catch (error) {
    return errorJson(
      'conflict',
      error instanceof Error ? error.message : 'series plan changed'
    );
  }
}
