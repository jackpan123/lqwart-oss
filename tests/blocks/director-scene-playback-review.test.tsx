// @vitest-environment happy-dom
import React from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DirectorScenePlaybackReview } from '@/shared/blocks/director/director-scene-playback-review';
import type { DirectorBoard } from '@/shared/contracts/director';

vi.mock('@/shared/components/ui/dialog', () => ({
  Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? <div>{children}</div> : null,
  DialogContent: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  DialogTitle: ({ children }: { children: React.ReactNode }) => (
    <h2>{children}</h2>
  ),
  DialogDescription: ({ children }: { children: React.ReactNode }) => (
    <p>{children}</p>
  ),
}));
const fingerprint = 'a'.repeat(64);
const board = {
  scenes: [
    {
      id: 'scene',
      description: '签字之前',
      shots: [],
      productionPlan: { sceneStartMs: 0, targetDurationMs: 30000 },
    },
  ],
} as unknown as DirectorBoard;
const exported = {
  id: 'completed',
  storyId: 'story',
  status: 'done',
  resolution: '720p',
  fps: 30,
  downloadReady: true,
  createdAt: 1000,
  updatedAt: 1000,
  error: null,
};
let status = 'unreviewed';
let rejectSave = false;
let requests: { url: string; body: Record<string, unknown> }[];
let detailStatus = 'done';
const checks = ['口型', '人物外貌', '站坐', '场景连续性'];
const envelope = (data: unknown) => Response.json({ success: true, data });

beforeEach(() => {
  status = 'unreviewed';
  rejectSave = false;
  requests = [];
  detailStatus = 'done';
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, options?: RequestInit) => {
      if (options?.method === 'POST') {
        const body = JSON.parse(String(options.body));
        requests.push({ url, body });
        if (rejectSave)
          return Response.json(
            {
              success: false,
              error: {
                code: 'conflict',
                message: 'The scene changed. Play the current cut.',
              },
            },
            { status: 409 }
          );
        return envelope({
          sceneId: 'scene',
          storyId: 'story',
          fingerprint,
          status: 'failed',
          review: null,
        });
      }
      if (url.includes('/scenes/'))
        return envelope({
          sceneId: 'scene',
          storyId: 'story',
          fingerprint,
          status,
          review: null,
        });
      if (url.includes('/stories/')) return envelope({ export: exported });
      if (url.includes('/exports/'))
        return envelope({
          export: { ...exported, status: detailStatus },
          shareUrl: 'https://media.example.com/finished.mp4',
        });
      throw new Error(`Unexpected fetch: ${url}`);
    })
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function show() {
  render(
    <DirectorScenePlaybackReview
      open
      onOpenChange={() => {}}
      storyId="story"
      board={board}
      initialSceneId="scene"
    />
  );
}
async function pickExport() {
  await waitFor(() =>
    expect(screen.getByRole('option', { name: /720p/ })).toBeTruthy()
  );
  fireEvent.change(screen.getByLabelText('已完成导出'), {
    target: { value: 'completed' },
  });
}
function observations() {
  checks.forEach((label, index) => {
    fireEvent.change(screen.getByLabelText(`${label}结论`), {
      target: { value: index === 0 ? 'fail' : 'pass' },
    });
    fireEvent.change(screen.getByLabelText(`${label}备注`), {
      target: { value: `${label}：实播第 3 秒观察。` },
    });
  });
}

describe('explicit playback acceptance', () => {
  it('does not preselect an export or approve; requires actual playing, confirmation and all observations', async () => {
    show();
    await waitFor(() =>
      expect(screen.getByRole('option', { name: /720p/ })).toBeTruthy()
    );
    expect(
      (screen.getByLabelText('已完成导出') as HTMLSelectElement).value
    ).toBe('');
    expect(requests).toHaveLength(0);
    await pickExport();
    checks.forEach((label) =>
      expect(
        (screen.getByLabelText(`${label}结论`) as HTMLSelectElement).value
      ).toBe('')
    );
    const confirm = screen.getByLabelText(
      '我已实际播放并检查本场画面与声音'
    ) as HTMLInputElement;
    const save = screen.getByRole('button', {
      name: '保存验收记录',
    }) as HTMLButtonElement;
    observations();
    expect(confirm.disabled).toBe(true);
    expect(save.disabled).toBe(true);
    fireEvent.playing(screen.getByTestId('scene-review-video'));
    expect(confirm.disabled).toBe(false);
    expect(confirm.checked).toBe(false);
    expect(save.disabled).toBe(true);
    fireEvent.click(confirm);
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toMatchObject({
      url: '/api/director/scenes/scene/review',
      body: {
        exportId: 'completed',
        expectedFingerprint: fingerprint,
        playbackConfirmed: true,
        checks: {
          lipSync: { result: 'fail', notes: '口型：实播第 3 秒观察。' },
        },
      },
    });
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain('有未通过项目')
    );
  });
  it('displays stale status and requires new playback after export selection changes', async () => {
    status = 'stale';
    show();
    await pickExport();
    expect(screen.getByRole('status').textContent).toContain('修改后待复验');
    observations();
    fireEvent.playing(screen.getByTestId('scene-review-video'));
    fireEvent.click(screen.getByLabelText('我已实际播放并检查本场画面与声音'));
    fireEvent.change(screen.getByLabelText('已完成导出'), {
      target: { value: '' },
    });
    await pickExport();
    expect(
      (
        screen.getByLabelText(
          '我已实际播放并检查本场画面与声音'
        ) as HTMLInputElement
      ).disabled
    ).toBe(true);
    expect((screen.getByLabelText('口型结论') as HTMLSelectElement).value).toBe(
      ''
    );
    expect(requests).toHaveLength(0);
  });
  it('excludes unfinished output and never turns a server conflict into approval', async () => {
    detailStatus = 'running';
    show();
    await waitFor(() => expect(screen.getByText(/暂无可播放/)).toBeTruthy());
    expect(screen.queryByTestId('scene-review-video')).toBeNull();
    cleanup();
    detailStatus = 'done';
    rejectSave = true;
    show();
    await pickExport();
    observations();
    fireEvent.playing(screen.getByTestId('scene-review-video'));
    fireEvent.click(screen.getByLabelText('我已实际播放并检查本场画面与声音'));
    fireEvent.click(screen.getByRole('button', { name: '保存验收记录' }));
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('剪辑已变化')
    );
    expect(
      (
        screen.getByRole('button', {
          name: '保存验收记录',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    expect(screen.getByRole('status').textContent).toContain('修改后待复验');
  });
});
