// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PipelineTaskList } from '@/shared/blocks/studio/studio-pipeline-canvas';

import { renderDirector } from '../helpers/director-intl';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubTasks(tasks: unknown[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      json: async () => ({ success: true, data: { tasks } }),
    }))
  );
}

describe('PipelineTaskList', () => {
  it('shows 当前无任务 when nothing is running', async () => {
    stubTasks([]);
    renderDirector(<PipelineTaskList storyId="st1" />);
    expect(await screen.findByText('当前无任务')).toBeTruthy();
    expect(screen.getByText('任务列表')).toBeTruthy();
  });

  it('counts running tasks and lists them by type when opened', async () => {
    stubTasks([
      {
        id: 'j1',
        mediaType: 'video',
        canonicalModelId: 'm',
        state: 'RUNNING',
        createdAt: Date.now() - 65_000,
      },
      {
        id: 'j2',
        mediaType: 'image',
        canonicalModelId: 'm',
        state: 'ACCEPTED',
        createdAt: Date.now(),
      },
    ]);
    renderDirector(<PipelineTaskList storyId="st1" />);
    expect(await screen.findByText('还有 2 个任务')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /任务列表/ }));
    expect(screen.getByText('视频生成')).toBeTruthy();
    expect(screen.getByText('图片生成')).toBeTruthy();
  });
});
