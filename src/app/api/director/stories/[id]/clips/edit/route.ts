import { DirectorClipEdit } from '@/shared/contracts/director-clip-edit';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { applyDirectorClipEdit } from '@/shared/models/director-clip-edit';
import { getSignUser } from '@/shared/models/user';

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const parsed = DirectorClipEdit.safeParse(await request.json());
    if (!parsed.success)
      return errorJson('validation', 'invalid timeline edit');
    const { id } = await params;
    if (!(await applyDirectorClipEdit(user.id, id, parsed.data)))
      return errorJson(
        'validation',
        'timeline changed or production is active; reload before editing'
      );
    return itemJson({ updated: true });
  } catch (error) {
    console.error('[director/clip-edit]', error);
    return errorJson('internal', 'timeline edit failed');
  }
}
