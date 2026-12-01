import { ProductionStart } from '@/shared/contracts/director-production-run';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { preflightDirectorProduction } from '@/shared/models/director-production-preflight';
import { getSignUser } from '@/shared/models/user';

type Context = { params: Promise<{ id: string }> };

/**
 * POST /api/director/stories/[id]/production/preflight
 *
 * Read-only dry run: the same model/resolution/duration/reference/voice
 * validators as start, plus the resolved provider route, native output
 * dimensions and a known-cost quote. It accepts no job and reserves no credit.
 */
export async function POST(request: Request, { params }: Context) {
  const user = await getSignUser();
  if (!user) return errorJson('unauthenticated', 'Sign in required.');
  const { id } = await params;
  const parsed = ProductionStart.safeParse(
    await request.json().catch(() => null)
  );
  if (!parsed.success)
    return errorJson('validation', 'Choose shots and production models.');
  try {
    return itemJson(await preflightDirectorProduction(user.id, id, parsed.data));
  } catch (error) {
    console.error('[director production preflight] failed', error);
    return errorJson(
      'internal',
      'Unable to preflight production. No job was submitted and no credits were reserved.'
    );
  }
}
