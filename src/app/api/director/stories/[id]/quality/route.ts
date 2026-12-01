import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  getDirectorQualityState,
  saveDirectorQualityReview,
} from '@/shared/models/director-quality';
import { getSignUser } from '@/shared/models/user';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const { id } = await params;
    const state = await getDirectorQualityState(
      user.id,
      id,
      new URL(request.url).searchParams.get('exportId') ?? undefined
    );
    return state ? itemJson(state) : errorJson('not_found', 'story not found');
  } catch (error) {
    console.error('[director/quality] read failed', error);
    return errorJson('internal', 'quality review could not be loaded');
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const { id } = await params;
    const result = await saveDirectorQualityReview(
      user.id,
      id,
      await request.json().catch(() => null)
    );
    return result.ok
      ? itemJson(result.state)
      : errorJson(result.code, result.message);
  } catch (error) {
    console.error('[director/quality] save failed', error);
    return errorJson('internal', 'quality review could not be saved');
  }
}
