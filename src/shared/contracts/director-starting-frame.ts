import type { ImageModel } from '@/shared/blocks/image-suite/types';

import type {
  DirectorReferenceManifest,
  DirectorShotSpecRevision,
} from './director-shot-spec';

export interface DirectorStartingFrameForm {
  models: ImageModel[];
  revision: DirectorShotSpecRevision | null;
  references: DirectorReferenceManifest;
}
