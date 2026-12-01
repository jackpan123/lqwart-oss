import type { DirectorStartingFrameForm } from '@/shared/contracts/director-starting-frame';
import { errorJson, itemJson } from '@/shared/lib/bff-envelope';
import {
  getDirectorStartingFrameInputs,
  ShotSpecError,
} from '@/shared/models/director-shot-spec';
import { fetchImageModelCatalog } from '@/shared/models/model-catalog';
import { getSignUser } from '@/shared/models/user';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSignUser();
    if (!user) return errorJson('unauthenticated', 'sign in required');
    const data = await getDirectorStartingFrameInputs(
      user.id,
      (await params).id
    );
    const catalog = await fetchImageModelCatalog();
    const models = catalog.createModels.filter(
      (model) =>
        model.available !== false &&
        (!data.references.length ||
          (model.i2i && model.refImagesMax >= data.references.length)) &&
        (!data.revision ||
          model.ratios.includes(data.revision.spec.aspectRatio))
    );
    return itemJson({ ...data, models } satisfies DirectorStartingFrameForm);
  } catch (error) {
    if (error instanceof ShotSpecError)
      return errorJson(error.code, error.message);
    console.error('[shot/frame-form] read failed', error);
    return errorJson('internal', 'Could not load starting frame options');
  }
}
