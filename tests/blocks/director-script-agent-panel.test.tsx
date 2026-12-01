// @vitest-environment happy-dom
import type { ComponentProps } from 'react';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  countScriptEpisodes,
  DirectorScriptAgentPanel,
} from '@/shared/blocks/director/director-script-agent-panel';

import { renderDirector } from '../helpers/director-intl';

/** 入口「短剧 Agent」面板(D1):上传/粘贴剧本 → 一键成片建整部剧并进编辑器。 */
const push = vi.fn();
vi.mock('@/core/i18n/navigation', () => ({
  Link: ({
    prefetch: _,
    ...props
  }: ComponentProps<'a'> & { prefetch?: boolean }) => <a {...props} />,
  useRouter: () => ({ push }),
}));
vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({ user: { id: 'u1' }, openSignModal: vi.fn() }),
}));

const fetchMock = vi.fn();
beforeEach(() => {
  push.mockReset();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => ({
    ok: true,
    json: async () =>
      init?.method === 'POST'
        ? {
            success: true,
            data: { project: { id: 'p1' }, story: { id: 's1' } },
          }
        : { success: true },
  }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('countScriptEpisodes', () => {
  it('counts distinct episode headings, defaulting to 1', () => {
    expect(countScriptEpisodes('第一集\n...\n第二集\n...\n第二集')).toBe(2);
    expect(countScriptEpisodes('Episode 1 ... Episode 2 ... Episode 3')).toBe(
      3
    );
    expect(countScriptEpisodes('一只橘猫在雨夜等主人。')).toBe(1);
  });
});

describe('DirectorScriptAgentPanel', () => {
  it('shows the studio-style tabs and keeps 一键成片 off until a script is in', () => {
    renderDirector(<DirectorScriptAgentPanel />);
    for (const name of ['上传剧本', '一句话创作', '自由画布']) {
      expect(
        screen.getAllByRole('button', { name: new RegExp(name) }).length
      ).toBeGreaterThan(0);
    }
    expect(screen.getByRole('button', { name: '一键成片' })).toHaveProperty(
      'disabled',
      true
    );
  });

  it('typing keeps the script box editable (no flip to a file card after one keystroke)', () => {
    renderDirector(<DirectorScriptAgentPanel />);
    const box = screen.getByLabelText('也可以直接把剧本粘贴到这里…');
    fireEvent.change(box, { target: { value: '《' } });
    fireEvent.change(screen.getByLabelText('也可以直接把剧本粘贴到这里…'), {
      target: { value: '《伞》' },
    });
    expect(
      (
        screen.getByLabelText(
          '也可以直接把剧本粘贴到这里…'
        ) as HTMLTextAreaElement
      ).value
    ).toBe('《伞》');
    expect(screen.queryByRole('button', { name: '移除剧本' })).toBeNull();
    expect(screen.getByRole('button', { name: '一键成片' })).toHaveProperty(
      'disabled',
      false
    );
  });

  it('pasting a script and 一键成片 creates a series (guided, step by step), locks the ratio and opens the editor', async () => {
    renderDirector(<DirectorScriptAgentPanel />);
    const script =
      '《雨夜》\n第一集\n林晓在便利店值夜班。\n第二集\n老周留下一把伞。';
    fireEvent.change(screen.getByLabelText('也可以直接把剧本粘贴到这里…'), {
      target: { value: script },
    });
    fireEvent.click(screen.getByRole('button', { name: '一键成片' }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(init.body as string);
    expect(body.autoMode).toBeUndefined();
    expect(body).toMatchObject({
      series: {
        name: '《雨夜》',
        episodeCount: 2,
        scriptText: script,
      },
    });
    expect(body.brief).toContain('9:16');
    expect(fetchMock.mock.calls[1][0]).toBe('/api/director/stories/s1');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body as string)).toEqual({
      aspectRatio: '9:16',
    });
    expect(push).toHaveBeenCalledWith(
      '/suite/director/s1?mode=chat&projectId=p1&kickoff=1'
    );
  });

  it('改编出海 builds the series with the adaptation in the bible and English dialogue', async () => {
    renderDirector(<DirectorScriptAgentPanel />);
    fireEvent.change(screen.getByLabelText('也可以直接把剧本粘贴到这里…'), {
      target: { value: '《雨夜》\n第一集\n林晓在便利店值夜班。' },
    });
    fireEvent.click(screen.getByRole('button', { name: '改编出海' }));
    expect(screen.getByText('美国')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('视频受众分类'), {
      target: { value: 'male' },
    });
    fireEvent.change(screen.getByLabelText('改编强度'), {
      target: { value: 'medium' },
    });
    fireEvent.click(screen.getByRole('button', { name: '创建改编任务' }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.autoMode).toBeUndefined();
    expect(body.brief).toContain('男频');
    expect(body.brief).toContain('中度改编');
    expect(body.series.bible).toContain('United States');
    expect(body.series.bible).toContain('Medium adaptation');
    expect(body.series.bible).toContain('male-oriented');
    expect(JSON.parse(fetchMock.mock.calls[1][1].body as string)).toEqual({
      aspectRatio: '9:16',
      dialogueLanguage: 'en',
    });
  });

  it('视频转绘 uploads the source video and 一键出海 briefs the director to break it down and remake it', async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => ({
      ok: true,
      json: async () =>
        url === '/api/storage/upload-media'
          ? { code: 0, data: { url: 'https://media.test/media/abc.mp4' } }
          : init?.method === 'POST'
            ? {
                success: true,
                data: { project: { id: 'p1' }, story: { id: 's1' } },
              }
            : { success: true },
    }));
    renderDirector(<DirectorScriptAgentPanel />);
    fireEvent.click(screen.getByRole('button', { name: /视频转绘/ }));
    const go = screen.getByRole('button', { name: '一键出海' });
    expect(go).toHaveProperty('disabled', true);
    fireEvent.change(screen.getByLabelText('上传视频'), {
      target: {
        files: [new File(['x'], 'rain.mp4', { type: 'video/mp4' })],
      },
    });
    await waitFor(() => expect(screen.getByText('rain.mp4')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '一键出海' }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    const create = fetchMock.mock.calls.find(
      ([url]) => url === '/api/director/stories'
    )!;
    const body = JSON.parse(create[1].body as string);
    expect(body.brief).toContain('https://media.test/media/abc.mp4');
    expect(body.brief).toContain('analyze_source_video');
    expect(body.autoMode).toBeUndefined();
    const patch = fetchMock.mock.calls.find(
      ([url]) => url === '/api/director/stories/s1'
    )!;
    expect(JSON.parse(patch[1].body as string)).toEqual({
      aspectRatio: '9:16',
      dialogueLanguage: 'en',
    });
  });
});
