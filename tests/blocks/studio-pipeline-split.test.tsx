// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DirectorTimelineApi } from '@/shared/blocks/director/use-director-timeline';
import {
  PipelineShotMediaEdit,
  PipelineSplitStrip,
} from '@/shared/blocks/studio/studio-pipeline-split';
import { probeVideoAudioTrack } from '@/shared/lib/video-audio-probe';

import { renderDirector } from '../helpers/director-intl';

vi.mock('@/shared/blocks/director/timeline-video-frames', () => ({
  useVideoTileFrames: () => new Map(),
}));
vi.mock('@/shared/blocks/director/use-director-board', () => ({
  probeMediaMetadataFromUrl: vi.fn(async () => ({ duration: 4.042 })),
}));
vi.mock('@/shared/lib/video-audio-probe', () => ({
  probeVideoAudioTrack: vi.fn(async () => 'present'),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
describe('inline split controls', () => {
  it('previews the source point, clamps both halves and cancels without writing', () => {
    const save = vi.fn(),
      close = vi.fn(),
      preview = vi.fn();
    renderDirector(
      <PipelineSplitStrip
        url="https://media.example.com/test.mp4"
        inMs={500}
        outMs={3500}
        onConfirm={save}
        onCancel={close}
        onPreview={preview}
      />
    );
    const slider = screen.getByRole('slider', { name: '视频分割' });
    fireEvent.keyDown(slider, { key: 'ArrowLeft', shiftKey: true });
    expect(preview).toHaveBeenLastCalledWith({
      inMs: 500,
      outMs: 3500,
      seekMs: 1000,
    });
    fireEvent.keyDown(slider, { key: 'ArrowLeft', shiftKey: true });
    expect((slider as HTMLInputElement).value).toBe('600');
    fireEvent.click(screen.getByRole('button', { name: '取消分割' }));
    expect(close).toHaveBeenCalledOnce();
    expect(save).not.toHaveBeenCalled();
  });
  it('holds the chosen point on failure and prevents duplicate submits', async () => {
    let resolve!: (value: boolean) => void;
    const save = vi.fn(
      () =>
        new Promise<boolean>((r) => {
          resolve = r;
        })
    );
    renderDirector(
      <PipelineSplitStrip
        url="https://media.example.com/test.mp4"
        inMs={0}
        outMs={4042}
        onConfirm={save}
        onCancel={vi.fn()}
      />
    );
    fireEvent.keyDown(screen.getByRole('slider'), { key: 'ArrowRight' });
    fireEvent.click(screen.getByRole('button', { name: '确定分割' }));
    fireEvent.click(screen.getByRole('button', { name: '确定分割' }));
    expect(save).toHaveBeenCalledExactlyOnceWith(2121);
    resolve(false);
    await screen.findByRole('alert');
    expect((screen.getByRole('slider') as HTMLInputElement).value).toBe('2121');
  });
  it('creates both halves in a single edit and waits for timeline loading', async () => {
    const editClips = vi.fn(
        async (
          _edit: import('@/shared/contracts/director-clip-edit').DirectorClipEdit
        ) => true
      ),
      close = vi.fn();
    const timeline = {
      clips: [],
      loaded: false,
      editClips,
    } as unknown as DirectorTimelineApi;
    const view = renderDirector(
      <PipelineShotMediaEdit
        kind="split"
        shotId="shot"
        url="https://media.example.com/test.mp4"
        timeline={timeline}
        disabled={false}
        onClose={close}
      />
    );
    expect(screen.queryByRole('slider')).toBeNull();
    view.rerender(<></>); // Re-render with the same provider through a fresh mount.
    cleanup();
    renderDirector(
      <PipelineShotMediaEdit
        kind="split"
        shotId="shot"
        url="https://media.example.com/test.mp4"
        timeline={{ ...timeline, loaded: true }}
        disabled={false}
        onClose={close}
      />
    );
    await screen.findByRole('slider');
    fireEvent.click(screen.getByRole('button', { name: '确定分割' }));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(editClips).toHaveBeenCalledOnce();
    expect(editClips.mock.calls[0][0].changes).toHaveLength(2);
  });
});

describe('inline audio eligibility', () => {
  it.each(['absent', 'unknown'] as const)(
    'blocks %s audio without writing clips',
    async (state) => {
      vi.mocked(probeVideoAudioTrack).mockResolvedValueOnce(state);
      const editClips = vi.fn(async () => true);
      renderDirector(
        <PipelineShotMediaEdit
          kind="audio"
          shotId="shot"
          url="https://media.example.com/test.mp4"
          timeline={
            {
              clips: [],
              loaded: true,
              editClips,
            } as unknown as DirectorTimelineApi
          }
          disabled={false}
          onClose={vi.fn()}
        />
      );
      const button = await screen.findByRole('button', {
        name: '分离音频 · 免费',
      });
      await waitFor(() =>
        expect(screen.getByRole('status').textContent).toContain(
          state === 'absent' ? '没有音轨' : '无法确认'
        )
      );
      expect((button as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(button);
      expect(editClips).not.toHaveBeenCalled();
    }
  );
  it('allows a verified audio track in a single reversible edit', async () => {
    vi.mocked(probeVideoAudioTrack).mockResolvedValueOnce('present');
    const editClips = vi.fn(async () => true),
      close = vi.fn();
    renderDirector(
      <PipelineShotMediaEdit
        kind="audio"
        shotId="shot"
        url="https://media.example.com/test.mp4"
        timeline={
          {
            clips: [],
            loaded: true,
            editClips,
          } as unknown as DirectorTimelineApi
        }
        disabled={false}
        onClose={close}
      />
    );
    const button = await screen.findByRole('button', {
      name: '分离音频 · 免费',
    });
    await waitFor(() =>
      expect((button as HTMLButtonElement).disabled).toBe(false)
    );
    fireEvent.click(button);
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(editClips).toHaveBeenCalledOnce();
  });
});
