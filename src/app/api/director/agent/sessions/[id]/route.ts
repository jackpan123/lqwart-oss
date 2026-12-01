/**
 * PATCH /api/director/agent/sessions/[id] —— 会话偏好(批②):
 * composer 的模型选择器写 agentModel(白名单,contracts 单一真相源)、
 * Ask/Auto 模式写 autoMode(只收 enabled,level/gatePolicy 服务端归一化 ——
 * gate 细粒度是后续批次的事,不让前端提前伪造粒度)。
 */
import { z } from 'zod';

import { DirectorAgentModelId } from '@/shared/contracts/director';
import { DirectorProductionInput } from '@/shared/contracts/director-production';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { updateDirectorAgentSession } from '@/shared/models/director-agent';
import { getSignUser } from '@/shared/models/user';

const PatchInput = z
  .object({
    agentModel: DirectorAgentModelId.optional(),
    autoMode: z.object({ enabled: z.boolean() }).optional(),
    productionSettings: DirectorProductionInput.optional(),
  })
  .refine(
    (value) =>
      value.agentModel !== undefined ||
      value.autoMode !== undefined ||
      value.productionSettings !== undefined,
    'nothing to update'
  );

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');

    const parsed = PatchInput.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return errorJson('validation', 'invalid session patch');
    }

    const { id } = await params;
    const session = await updateDirectorAgentSession(user.id, id, {
      agentModel: parsed.data.agentModel,
      productionSettings: parsed.data.productionSettings,
      autoMode:
        parsed.data.autoMode !== undefined
          ? {
              enabled: parsed.data.autoMode.enabled,
              level: 'full',
              gatePolicy: parsed.data.autoMode.enabled
                ? { soft: 'auto_approve', credit: 'auto_approve' }
                : { soft: 'ask', credit: 'ask' },
            }
          : undefined,
    });
    if (!session) return errorJson('validation', 'session not found');

    return itemJson(session);
  } catch (err) {
    console.error('[api/director/agent/sessions/:id] PATCH failed', err);
    return errorJson('internal', 'update failed');
  }
}
