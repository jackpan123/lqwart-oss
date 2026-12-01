import { showcaseMediaUrl } from '@/shared/lib/demo-media';

export const RECOMMENDED_MEDIA = {
  'gpt-image-2': {
    src: showcaseMediaUrl(`suite/create-image/models/2026-08-13/gpt-image-2.mp4`) ?? '',
    r2Key: 'suite/create-image/models/2026-08-13/gpt-image-2.mp4',
    mediaType: 'video',
    contentType: 'video/mp4',
    sha256: '6ef1c23e8a9e31b405e373514dac8fdf5ff8bead9de6e77b4b3de29306d70cc3',
  },
  'gemini-3.1-flash-lite-image': {
    src: showcaseMediaUrl(`suite/create-image/models/2026-08-13/nano-banana-2-lite.mp4`) ?? '',
    r2Key: 'suite/create-image/models/2026-08-13/nano-banana-2-lite.mp4',
    mediaType: 'video',
    contentType: 'video/mp4',
    sha256: 'aa123b6e56ff731df7c5bbab8446bb94b4ce879f37fa79b1941a32a567e81963',
  },
  'seedream-5.0-pro': {
    src: showcaseMediaUrl(`suite/create-image/models/2026-08-13/seedream-5-pro.mp4`) ?? '',
    r2Key: 'suite/create-image/models/2026-08-13/seedream-5-pro.mp4',
    mediaType: 'video',
    contentType: 'video/mp4',
    sha256: '68fb814c55b81990ebd8ee2877da1519adc5e10df24b697082db540a3d89a6d0',
  },
} as const;

export type RecommendedModelId = keyof typeof RECOMMENDED_MEDIA;
