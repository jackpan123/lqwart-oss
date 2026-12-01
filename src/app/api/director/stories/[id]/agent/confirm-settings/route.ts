/**
 * GET/PUT /api/director/stories/[id]/agent/confirm-settings —— 二次确认设置
 * 规则)。设置按 story 所属 director project 落库;缺行读缺省值。
 */
import { z } from 'zod';

import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  getDirectorSpendConfirmSettings,
  updateDirectorSpendConfirmSettings,
} from '@/shared/models/director-spend-quote';
import { getSignUser } from '@/shared/models/user';

const ConfirmSettingsPatch = z
  .object({
    skipImage: z.boolean(),
    skipAudio: z.boolean(),
    skipVideo: z.boolean(),
    cooldownEnabled: z.boolean(),
    thresholdCredits: z.number().int().min(0).max(1_000_000),
  })
  .partial();

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const { id } = await params;
    return itemJson(await getDirectorSpendConfirmSettings(user.id, id));
  } catch (err) {
    console.error('[api/director/stories/:id/agent/confirm-settings] get', err);
    return errorJson('internal', 'confirm settings read failed');
  }
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const parsed = ConfirmSettingsPatch.safeParse(
      await request.json().catch(() => null)
    );
    if (!parsed.success) return errorJson('validation', 'invalid settings');
    const { id } = await params;
    const saved = await updateDirectorSpendConfirmSettings(
      user.id,
      id,
      parsed.data
    );
    if (!saved) return errorJson('validation', 'story not found');
    return itemJson(saved);
  } catch (err) {
    console.error('[api/director/stories/:id/agent/confirm-settings] put', err);
    return errorJson('internal', 'confirm settings write failed');
  }
}
