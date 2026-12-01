// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  captureInlineFrame,
  PipelineShotFrame,
} from '@/shared/blocks/studio/studio-pipeline-frame';
import { uploadStudioFile } from '@/shared/blocks/studio/studio-upload';

import { renderDirector } from '../helpers/director-intl';

vi.mock('@/shared/blocks/director/timeline-video-frames', () => ({
  useVideoTileFrames: () => new Map(),
}));
vi.mock('@/shared/blocks/studio/studio-upload', () => ({
  uploadStudioFile: vi.fn(async () => 'https://media.example.com/frame.png'),
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.useRealTimers();
});
function ready(video: HTMLVideoElement) {
  Object.defineProperties(video, {
    videoWidth: { value: 640 },
    videoHeight: { value: 360 },
    readyState: { value: 2 },
    duration: { value: 4 },
    seeking: { value: false, configurable: true },
  });
}
describe('inline local frame capture', () => {
  it('does not encode a wrong frame when seeking times out', async () => {
    vi.useFakeTimers();
    const video = document.createElement('video');
    ready(video);
    const promise = captureInlineFrame(video, 1);
    const assertion = expect(promise).rejects.toThrow('frame seek failed');
    await vi.advanceTimersByTimeAsync(10001);
    await assertion;
  });
  it('captures locally, preserves the source and uploads only after explicit save', async () => {
    const draw = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      drawImage: draw,
    } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) =>
      cb(new Blob(['png'], { type: 'image/png' }))
    );
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test-frame');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const close = vi.fn();
    const { container } = renderDirector(
      <PipelineShotFrame
        url="https://media.example.com/video.mp4"
        storyId="story"
        shotId="shot"
        disabled={false}
        onClose={close}
      />
    );
    const video = container.querySelector('video')!;
    ready(video);
    fireEvent.loadedData(video);
    fireEvent.click(screen.getByRole('button', { name: '截取' }));
    await screen.findByRole('img', { name: '第 0.00 秒截帧' });
    expect(draw).toHaveBeenCalledWith(video, 0, 0);
    expect(uploadStudioFile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '保存到资产' }));
    await waitFor(() =>
      expect(screen.getByText('已保存到资产')).toBeTruthy()
    );
    expect(uploadStudioFile).toHaveBeenCalledOnce();
    expect(uploadStudioFile).toHaveBeenCalledWith('story', expect.any(File));
    fireEvent.click(screen.getByRole('button', { name: '保存到资产' }));
    expect(uploadStudioFile).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
    expect(video.getAttribute('src')).toContain('video.mp4');
  });
});
