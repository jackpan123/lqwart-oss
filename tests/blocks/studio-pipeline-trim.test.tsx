// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DirectorTimelineApi } from '@/shared/blocks/director/use-director-timeline';
import {
  PipelineShotTrim,
  PipelineTrimStrip,
} from '@/shared/blocks/studio/studio-pipeline-trim';
import type { DirectorClip } from '@/shared/contracts/director';

import { renderDirector } from '../helpers/director-intl';

vi.mock('@/shared/blocks/director/timeline-video-frames', () => ({
  useVideoTileFrames: () => new Map(),
}));
vi.mock('@/shared/blocks/director/use-director-board', () => ({
  probeMediaMetadataFromUrl: vi.fn(async () => ({ duration: 4 })),
}));
afterEach(cleanup);
const clip = {
  id: 'clip1',
  shotId: 'shot1',
  kind: 'shot',
  trackId: 'story:video',
  sourceInMs: 500,
  sourceOutMs: 3500,
  timelineStartMs: 0,
  speed: 1,
  durationMs: null,
} as DirectorClip;
const api = (clips: DirectorClip[]) =>
  ({
    clips,
    loaded: true,
    patchClip: vi.fn(async () => true),
    createClip: vi.fn(async () => 'created'),
  }) as unknown as DirectorTimelineApi;

describe('inline source trimming', () => {
  it('clamps handles to a 100 ms interval and cancels without saving', () => {
    const confirm = vi.fn(),
      cancel = vi.fn(),
      preview = vi.fn();
    renderDirector(
      <PipelineTrimStrip
        url="https://media.example.com/test.mp4"
        totalMs={4000}
        clip={clip}
        onConfirm={confirm}
        onCancel={cancel}
        onPreview={preview}
      />
    );
    fireEvent.keyDown(screen.getByRole('slider', { name: '裁剪起点手柄' }), {
      key: 'End',
    });
    expect(
      screen
        .getByRole('slider', { name: '裁剪起点手柄' })
        .getAttribute('aria-valuenow')
    ).toBe('3400');
    fireEvent.keyDown(screen.getByRole('slider', { name: '裁剪终点手柄' }), {
      key: 'Home',
    });
    expect(
      screen
        .getByRole('slider', { name: '裁剪终点手柄' })
        .getAttribute('aria-valuenow')
    ).toBe('3500');
    expect(preview).toHaveBeenLastCalledWith({
      inMs: 3400,
      outMs: 3500,
      seekMs: 3450,
    });
    fireEvent.click(screen.getByRole('button', { name: '取消裁剪' }));
    expect(cancel).toHaveBeenCalledOnce();
    expect(confirm).not.toHaveBeenCalled();
  });
  it('retains range after a failed save and prevents duplicate requests while saving', async () => {
    let resolve!: (ok: boolean) => void;
    const confirm = vi.fn(
      () =>
        new Promise<boolean>((r) => {
          resolve = r;
        })
    );
    const cancel = vi.fn();
    renderDirector(
      <PipelineTrimStrip
        url="https://media.example.com/test.mp4"
        totalMs={4000}
        clip={clip}
        onConfirm={confirm}
        onCancel={cancel}
      />
    );
    fireEvent.keyDown(screen.getByRole('slider', { name: '裁剪起点手柄' }), {
      key: 'ArrowRight',
    });
    fireEvent.click(screen.getByRole('button', { name: '确定裁剪' }));
    fireEvent.click(screen.getByRole('button', { name: '确定裁剪' }));
    expect(confirm).toHaveBeenCalledExactlyOnceWith(600, 3500);
    resolve(false);
    await screen.findByRole('alert');
    expect(
      screen
        .getByRole('slider', { name: '裁剪起点手柄' })
        .getAttribute('aria-valuenow')
    ).toBe('600');
    expect(cancel).not.toHaveBeenCalled();
  });
  it('appends the first trimmed shot after existing video content without generation', async () => {
    const timeline = api([
      { ...clip, id: 'other', shotId: 'other', timelineStartMs: 1000 },
    ]);
    const close = vi.fn();
    renderDirector(
      <PipelineShotTrim
        shotId="shot1"
        url="https://media.example.com/test.mp4"
        timeline={timeline}
        disabled={false}
        onClose={close}
      />
    );
    const start = await screen.findByRole('slider', { name: '裁剪起点手柄' });
    fireEvent.keyDown(start, { key: 'ArrowRight', shiftKey: true });
    fireEvent.click(screen.getByRole('button', { name: '确定裁剪' }));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(timeline.createClip).toHaveBeenCalledExactlyOnceWith({
      track: 'video',
      kind: 'shot',
      shotId: 'shot1',
      timelineStartMs: 4000,
      sourceInMs: 1000,
      sourceOutMs: 4000,
      speed: 1,
      volume: 1,
    });
    expect(timeline.patchClip).not.toHaveBeenCalled();
  });
  it('edits only the explicitly selected timeline occurrence', async () => {
    const timeline = api([
      clip,
      { ...clip, id: 'clip2', timelineStartMs: 5000 },
    ]);
    renderDirector(
      <PipelineShotTrim
        shotId="shot1"
        url="https://media.example.com/test.mp4"
        timeline={timeline}
        disabled={false}
        onClose={vi.fn()}
      />
    );
    fireEvent.change(
      await screen.findByRole('combobox', { name: '选择时间轴片段' }),
      { target: { value: 'clip2' } }
    );
    fireEvent.keyDown(screen.getByRole('slider', { name: '裁剪终点手柄' }), {
      key: 'ArrowLeft',
      shiftKey: true,
    });
    fireEvent.click(screen.getByRole('button', { name: '确定裁剪' }));
    await waitFor(() =>
      expect(timeline.patchClip).toHaveBeenCalledExactlyOnceWith('clip2', {
        sourceInMs: 500,
        sourceOutMs: 2500,
      })
    );
    expect(timeline.createClip).not.toHaveBeenCalled();
  });
  it('does not treat an unloaded timeline as an empty timeline', async () => {
    const timeline = { ...api([]), loaded: false };
    renderDirector(
      <PipelineShotTrim
        shotId="shot1"
        url="https://media.example.com/test.mp4"
        timeline={timeline}
        disabled={false}
        onClose={vi.fn()}
      />
    );
    expect(await screen.findByRole('status')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '确定裁剪' })).toBeNull();
    expect(timeline.createClip).not.toHaveBeenCalled();
  });
});
