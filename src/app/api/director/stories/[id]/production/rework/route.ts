import type { KernelDb } from '@/platform/kernel/accept';
import {
  getProductionSnapshot,
  ProductionError,
} from '@/platform/production/runtime';

import { db } from '@/core/db';
import { ProductionRework } from '@/shared/contracts/director-production-run';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { reworkDirectorProduction } from '@/shared/models/director-rework';
import { getSignUser } from '@/shared/models/user';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getSignUser();
  if (!user) return errorJson('unauthenticated', 'Sign in required.');
  const parsed = ProductionRework.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success)
    return errorJson(
      'validation',
      'Choose an explicit rework scope, reason and budget.'
    );
  const { id } = await params;
  try {
    await reworkDirectorProduction(user.id, id, parsed.data);
    return itemJson(await getProductionSnapshot(db() as KernelDb, user.id, id));
  } catch (error) {
    if (error instanceof ProductionError)
      return errorJson('conflict', error.message);
    throw error;
  }
}
