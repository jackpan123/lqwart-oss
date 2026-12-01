import { AutoModelUnavailableError } from '@/platform/kernel/auto-image-model';

import { acceptUpstreamToEnvelope } from '@/shared/lib/accept-envelope';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { enforceMinIntervalRateLimit } from '@/shared/lib/rate-limit';
import {
  CanvasError,
  submitDirectorCanvasExecution,
} from '@/shared/models/director-canvas';
import { getActiveOwner, getSignUser } from '@/shared/models/user';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getSignUser();
  if (!user) return errorJson('unauthenticated', 'Sign in required');
  try {
    const limited = await enforceMinIntervalRateLimit(request, {
      intervalMs: Number(process.env.JOBS_SUBMIT_MIN_INTERVAL_MS) || 1000,
      keyPrefix: 'jobs-submit',
      extraKey: user.id,
    });
    if (limited)
      return errorJson('rate_limited', 'Too many submissions, slow down', {
        retryable: true,
        retryAfterMs: (Number(limited.headers.get('retry-after')) || 1) * 1000,
      });
    const owner = (await getActiveOwner()) ?? {
      ownerType: 'user' as const,
      ownerId: user.id,
    };
    const result = await submitDirectorCanvasExecution(
      user.id,
      (await params).id,
      await request.json(),
      owner
    );
    if (result.upstream.status !== 200 && result.upstream.status !== 202)
      return acceptUpstreamToEnvelope(result.upstream);
    const accepted = result.upstream.body as { jobId: string; state: string };
    return itemJson({
      jobId: accepted.jobId,
      state: accepted.state,
      nodeId: result.nodeId,
      inputRevision: result.inputRevision,
    });
  } catch (error) {
    if (error instanceof CanvasError)
      return errorJson(error.code, error.message);
    if (error instanceof AutoModelUnavailableError)
      return errorJson('model_unavailable', 'No eligible model for Auto');
    console.error('[director canvas] execute failed', error);
    return errorJson(
      'internal',
      'Could not confirm acceptance. Retry the same request to recover its saved job.',
      { retryable: true }
    );
  }
}
