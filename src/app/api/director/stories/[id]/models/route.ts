import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import { readDirectorProjectState } from '@/shared/models/director-media-tools';
import { getSignUser } from '@/shared/models/user';

/** The same executable catalogue that the Director tools see, with no mock models. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getSignUser();
  if (!user) return errorJson('unauthenticated', 'Sign in required.');
  const state = await readDirectorProjectState(user.id, (await params).id);
  if (!state) return errorJson('validation', 'Story not found.');
  const compact = (items: { slug: string; name: string }[]) => [
    ...new Map(
      items.map((item) => [item.slug, { slug: item.slug, name: item.name }])
    ).values(),
  ];
  return itemJson({
    image: compact(state.catalog.image),
    video: compact([...state.catalog.videoT2V, ...state.catalog.videoI2V]),
    audio: compact([
      ...state.catalog.ttsModels,
      ...(state.catalog.music ? [state.catalog.music] : []),
    ]),
  });
}
