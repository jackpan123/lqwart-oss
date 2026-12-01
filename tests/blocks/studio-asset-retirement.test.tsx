// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

import { StudioAssetForm } from '@/shared/blocks/studio/studio-asset-form';

vi.mock('@/shared/blocks/audio-suite/music-form-panel', () => ({
  MusicFormPanel: () => <div>Music form</div>,
}));
vi.mock('@/shared/blocks/audio-suite/sound-effect-form-panel', () => ({
  SoundEffectFormPanel: () => <div>Sound form</div>,
}));
vi.mock('@/shared/blocks/audio-suite/voice-over-form-panel', () => ({
  VoiceOverFormPanel: ({ initialInput }: { initialInput?: unknown }) => (
    <div>Voice form {JSON.stringify(initialInput)}</div>
  ),
}));
vi.mock('@/shared/blocks/image-suite/creation-form-panel', () => ({
  CreationFormPanel: () => null,
}));
vi.mock('@/shared/blocks/video-suite/video-form-panel', () => ({
  VideoFormPanel: () => null,
}));
it('preserves a retired audio draft, hides its generation form, and allows a fresh supported form', async () => {
  const element = document.createElement('div');
  const root = createRoot(element);
  const submit = vi.fn();
  const draft = {
    formId: 'create-music:cassette',
    values: { prompt: 'Original music draft' },
  };
  await act(async () =>
    root.render(
      <StudioAssetForm
        node={
          {
            id: 'a',
            type: 'asset',
            data: { mediaKind: 'audio', form: draft },
          } as never
        }
        catalog={{ voices: [] } as never}
        onSubmit={submit}
        onClose={vi.fn()}
        onUploadFile={vi.fn()}
        onDraftChange={vi.fn()}
      />
    )
  );
  expect(element.textContent).toContain('Your saved draft is preserved');
  expect(element.textContent).not.toContain('Music form');
  expect(
    [...element.querySelectorAll('button')].map((x) => x.textContent)
  ).toEqual(['Voice']);
  await act(async () => element.querySelector('button')!.click());
  expect(element.textContent).toContain('Voice form');
  expect(element.textContent).not.toContain('Original music draft');
  expect(draft.values.prompt).toBe('Original music draft');
  expect(submit).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});

vi.mock('@/shared/blocks/studio/studio-copy', () => ({ useStudioCopy: () => (text: string) => text }));
