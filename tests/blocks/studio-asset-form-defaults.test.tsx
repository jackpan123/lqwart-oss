// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { StudioAssetForm } from '@/shared/blocks/studio/studio-asset-form';

const seen = vi.hoisted(() => ({ video: vi.fn(), voice: vi.fn() }));
vi.mock('next-intl', () => ({ useLocale: () => 'zh' }));
vi.mock('@/shared/blocks/image-suite/creation-form-panel', () => ({
  CreationFormPanel: () => null,
}));
vi.mock('@/shared/blocks/video-suite/video-form-panel', () => ({
  VideoFormPanel: (props: unknown) => {
    seen.video(props);
    return null;
  },
}));
vi.mock('@/shared/blocks/audio-suite/voice-over-form-panel', () => ({
  VoiceOverFormPanel: (props: unknown) => {
    seen.voice(props);
    return null;
  },
}));
vi.mock('@/shared/blocks/audio-suite/music-form-panel', () => ({
  MusicFormPanel: () => null,
}));
vi.mock('@/shared/blocks/audio-suite/sound-effect-form-panel', () => ({
  SoundEffectFormPanel: () => null,
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const catalog = {
  images: [],
  videos: [{ slug: 'seedance-2.5' }],
  startFrameVideos: [],
  voices: [null, null, { slug: 'minimax-speech-2.8-hd' }],
  music: [],
  soundEffect: null,
} as any;
const props = {
  catalog,
  onSubmit: vi.fn(),
  onClose: vi.fn(),
  onUploadFile: vi.fn(),
  onDraftChange: vi.fn(),
  initialInput: {},
};
const node = (kind: 'video' | 'audio') => ({
  id: 'new',
  type: 'asset' as const,
  ref: null,
  inputRevision: 0,
  position: { x: 0, y: 0 },
  data: { mediaKind: kind },
});
it('supplies the official default before a new video form mounts with empty hydrated input', () => {
  render(<StudioAssetForm {...props} node={node('video')} />);
  expect(seen.video).toHaveBeenCalledWith(
    expect.objectContaining({
      initialModelSlug: 'seedance-2.5',
      initialInput: {},
    })
  );
});
it('starts new audio on a supplied live model and preserves explicitly saved choices', () => {
  const ui = render(<StudioAssetForm {...props} node={node('audio')} />);
  expect(seen.voice).toHaveBeenCalledWith(
    expect.objectContaining({ initialModelSlug: 'minimax-speech-2.8-hd' })
  );
  ui.unmount();
  render(
    <StudioAssetForm
      {...props}
      node={{
        ...node('video'),
        data: {
          mediaKind: 'video',
          form: {
            formId: 'create-video:retired-model',
            values: { prompt: 'keep me' },
          },
        },
      }}
    />
  );
  expect(seen.video).toHaveBeenCalledWith(
    expect.objectContaining({ initialModelSlug: 'retired-model' })
  );
});
