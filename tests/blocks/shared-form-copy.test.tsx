// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { VoiceLibraryOverlay } from '@/shared/blocks/audio-suite/voice-library-overlay';
import { Block, GenerateButton } from '@/shared/blocks/image-suite/fields';
import {
  DirectorFormCopyProvider,
  useSharedFormCopy,
} from '@/shared/blocks/studio/shared-form-copy';
import {
  CardSettingsPanel,
  SwitchRow,
} from '@/shared/blocks/video-suite/fields';

vi.mock('next-intl', () => ({ useLocale: () => 'zh' }));
vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children }: any) => children,
}));
afterEach(cleanup);
function Probe() {
  const copy = useSharedFormCopy();
  return (
    <>
      <span>{copy('Seedream 5 Pro')}</span>
      <span>{copy('My original prompt')}</span>
    </>
  );
}
it('localizes Director display without changing shared Suite defaults or user/model text', () => {
  const ui = render(
    <>
      <GenerateButton credits={214} onClick={() => {}} />
      <DirectorFormCopyProvider>
        <Block title="Describe your image">
          <GenerateButton credits={214} onClick={() => {}} />
          <Probe />
        </Block>
      </DirectorFormCopyProvider>
    </>
  );
  expect(ui.getByRole('button', { name: /Generate/ })).toBeTruthy();
  expect(ui.getByRole('button', { name: /生成/ })).toBeTruthy();
  expect(ui.getByText('描述你的图片')).toBeTruthy();
  expect(ui.getByText('Seedream 5 Pro')).toBeTruthy();
  expect(ui.getByText('My original prompt')).toBeTruthy();
});

it('localizes resolved output headings and switch state without translating submitted values', () => {
  const onChange = vi.fn();
  const ui = render(
    <DirectorFormCopyProvider>
      <SwitchRow label="Audio" value={true} onChange={() => {}} />
      <CardSettingsPanel
        anchor={document.createElement('button')}
        title="Output"
        sections={[
          {
            key: 'resolution',
            title: 'Resolution',
            kind: 'segmented',
            value: '480p',
            options: [
              { label: '480p', value: '480p' },
              { label: '720p', value: '720p' },
            ],
          },
        ]}
        onChange={onChange}
        onClose={() => {}}
      />
    </DirectorFormCopyProvider>
  );
  expect(ui.getByText('开启')).toBeTruthy();
  expect(ui.getByText('分辨率')).toBeTruthy();
  expect(ui.queryByText('Resolution')).toBeNull();
  fireEvent.click(ui.getByRole('radio', { name: '720p' }));
  expect(onChange).toHaveBeenCalledWith('resolution', '720p');
});
