// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';

import messages from '@/config/locale/messages/zh/pages/director-studio.json';
import { DirectorEditorAssets } from '@/shared/blocks/director/director-editor-assets';
import { DirectorTransformControls } from '@/shared/blocks/director/director-transform-controls';
import {
  clipEditState,
  inverseClipEdit,
} from '@/shared/contracts/director-clip-edit';

vi.mock('@/shared/lib/director-lut', () => ({
  loadDirectorLut: vi.fn(async () => ({ size: 2, pixels: new Uint8Array(24) })),
}));
const state = vi.hoisted(() => ({ resources: [] as any[] }));
vi.mock('@/shared/blocks/director/use-director-resources', () => ({
  useDirectorStoryResources: () => ({
    resources: state.resources,
    isLoading: false,
    reload: vi.fn(),
  }),
}));
vi.mock('@/shared/blocks/director/import-media-dialog', () => ({
  ImportMediaDialog: () => null,
}));
vi.mock('@/shared/blocks/director/import-audio-popover', () => ({
  ImportAudioPopover: () => null,
}));
const wrap = (node: React.ReactNode) => (
  <NextIntlClientProvider
    locale="zh"
    messages={{ pages: { 'director-studio': messages } }}
  >
    {node}
  </NextIntlClientProvider>
);
afterEach(cleanup);
const clip: any = {
  id: 'dcl_test',
  trackId: 'story:video',
  kind: 'resource',
  resourceUrl: 'https://media.example.com/test.mp4',
  resourceType: 'video',
  timelineStartMs: 0,
  sourceInMs: 0,
  sourceOutMs: 4000,
  durationMs: null,
  volume: 1,
  speed: 1,
  style: null,
};
describe('editor panel', () => {
  it('shows four persistent tabs and adds existing media without generation', async () => {
    state.resources = [
      {
        id: 'video',
        kind: 'video',
        status: 'completed',
        title: '验收视频',
        url: clip.resourceUrl,
        durationMs: 4000,
      },
      {
        id: 'audio',
        kind: 'audio',
        status: 'completed',
        title: '背景音',
        url: 'https://media.example.com/test.wav',
        durationMs: 1000,
      },
    ];
    const createClip = vi.fn(async () => 'dcl_added'),
      select = vi.fn();
    render(
      wrap(
        <DirectorEditorAssets
          board={{ story: { id: 'story' } } as any}
          timeline={{ clips: [clip], createClip } as any}
          selected={null}
          details={null}
          onAddCaption={vi.fn()}
          onSelectClip={select}
        />
      )
    );
    expect(screen.getAllByRole('tab').map((e) => e.textContent)).toEqual([
      '素材',
      '滤镜',
      '文字',
      '详情',
    ]);
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: '背景' },
    });
    expect(
      screen.queryByRole('button', { name: '再次将 验收视频 添加到时间轴' })
    ).toBeNull();
    fireEvent.click(
      screen.getByRole('button', { name: '将 背景音 加入时间轴' })
    );
    await waitFor(() =>
      expect(createClip).toHaveBeenCalledWith(
        expect.objectContaining({
          track: 'bgm',
          kind: 'resource',
          resourceUrl: 'https://media.example.com/test.wav',
          durationMs: 1000,
        })
      )
    );
    fireEvent.click(screen.getByRole('tab', { name: '滤镜' }));
    expect(
      screen
        .getByRole('button', { name: '添加 黑白 滤镜' })
        .hasAttribute('disabled')
    ).toBe(false);
    fireEvent.click(
      screen.getByRole('button', { name: '添加 黑白 滤镜' })
    );
    await waitFor(() =>
      expect(createClip).toHaveBeenCalledWith(
        expect.objectContaining({
          track: 'filters',
          kind: 'filter',
          durationMs: 3000,
          style: { filter: expect.objectContaining({ intensity: 1 }) },
        })
      )
    );
  });
  it('saves transform and volume in one reversible edit, including previously null style', async () => {
    const editClips = vi.fn(async (_edit: any) => true),
      preview = vi.fn();
    render(
      wrap(
        <DirectorTransformControls
          clip={clip}
          timeline={{ editClips } as any}
          onPreview={preview}
        />
      )
    );
    fireEvent.change(screen.getByRole('spinbutton', { name: '画面宽度' }), {
      target: { value: '80' },
    });
    fireEvent.change(screen.getByRole('spinbutton', { name: '旋转' }), {
      target: { value: '30' },
    });
    fireEvent.blur(screen.getByRole('spinbutton', { name: '旋转' }));
    await waitFor(() => expect(editClips).toHaveBeenCalledTimes(1));
    const op = editClips.mock.calls[0][0] as any;
    expect(op.changes[0].next.style.visual).toEqual({
      width: 80,
      x: 50,
      y: 50,
      rotation: 30,
    });
    expect(inverseClipEdit(op).changes[0].next).toEqual(clipEditState(clip));
    expect(preview).toHaveBeenCalledWith({
      width: 80,
      x: 50,
      y: 50,
      rotation: 30,
    });
  });
  it('allows clearing a number before entering a negative rotation', async () => {
    const editClips = vi.fn(async (_edit: any) => true);
    render(
      wrap(
        <DirectorTransformControls
          clip={clip}
          timeline={{ editClips } as any}
          onPreview={vi.fn()}
        />
      )
    );
    const rotation = screen.getByRole('spinbutton', {
      name: '旋转',
    }) as HTMLInputElement;
    fireEvent.change(rotation, { target: { value: '' } });
    expect(rotation.value).toBe('');
    expect(editClips).not.toHaveBeenCalled();
    fireEvent.change(rotation, { target: { value: '-30' } });
    fireEvent.blur(rotation);
    await waitFor(() => expect(editClips).toHaveBeenCalledTimes(1));
    expect(
      editClips.mock.calls[0][0].changes[0].next.style.visual.rotation
    ).toBe(-30);
  });
  it('restores controls and preview after a rejected concurrent edit', async () => {
    const preview = vi.fn();
    render(
      wrap(
        <DirectorTransformControls
          clip={clip}
          timeline={{ editClips: async () => false } as any}
          onPreview={preview}
        />
      )
    );
    fireEvent.change(screen.getByRole('spinbutton', { name: '水平位置' }), {
      target: { value: '75' },
    });
    await act(async () =>
      fireEvent.blur(screen.getByRole('spinbutton', { name: '水平位置' }))
    );
    expect(
      (screen.getByRole('spinbutton', { name: '水平位置' }) as HTMLInputElement)
        .value
    ).toBe('50');
    expect(preview).toHaveBeenLastCalledWith(null);
  });
});
