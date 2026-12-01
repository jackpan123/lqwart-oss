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

import { DirectorEpisodeProduction } from '@/shared/blocks/director/director-episode-production';

const error = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast: { error } }));
const settings = {
  videoModelSlug: 'seedance-1.5-pro',
  resolution: '480p',
  dialogue: true,
  subtitles: true,
  lipSync: true,
  music: false,
  creditLimit: 3000,
  budgetStartedAt: '2026-10-13T00:00:00.000Z',
};
const session = {
  id: 's1',
  storyId: 'ep1',
  status: 'active',
  agentModel: 'test',
  autoMode: {
    enabled: true,
    level: 'full',
    gatePolicy: { soft: 'auto_approve', credit: 'auto_approve' },
  },
  lastSeq: 0,
  createdAt: 0,
  updatedAt: 0,
  productionSettings: settings,
};
const board = {
  story: {
    id: 'ep1',
    projectId: 'p1',
    title: '来自明天的电话',
    episodeNo: 1,
    brief: '故事内容',
  },
  scenes: [{ shots: [] }],
};
const catalog = {
  i2v: [
    {
      slug: 'seedance-1.5-pro',
      name: 'Seedance 1.5 Pro',
      credits: 18,
      unit: 'second',
      durations: [5, 10],
      resolutions: ['480p', '720p'],
    },
  ],
};
let agent: any;
const mount = () => (
  <DirectorEpisodeProduction
    board={board as never}
    clips={[]}
    catalog={catalog as never}
    agent={agent}
  />
);
beforeEach(() => {
  vi.clearAllMocks();
  agent = {
    session,
    events: [],
    configured: true,
    sending: false,
    updateSession: vi.fn(async () => true),
    send: vi.fn(async () => true),
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        success: true,
        data: { items: [], plan: { episodeSeconds: 30 } },
      })
    )
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('guided episode production', () => {
  it('loads late session preferences, saves them before starting, and sends a simple request without technical or spending instructions', async () => {
    agent.session = null;
    const view = render(mount());
    agent = { ...agent, session };
    view.rerender(mount());
    fireEvent.click(screen.getByRole('button', { name: '制作设置' }));
    expect(
      screen.queryByRole('spinbutton', { name: '新增支出上限' })
    ).toBeNull();
    await waitFor(() => expect(screen.getByText(/30秒/)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: '开始制作本集' }));
    await waitFor(() => expect(agent.send).toHaveBeenCalledTimes(1));
    const sent = agent.send.mock.calls[0][0];
    expect(sent).toContain('完整30秒');
    expect(sent).not.toMatch(/3000|积分|seedance|generate_video|timeline/);
    const saved = agent.updateSession.mock.calls[0][0];
    expect(saved.autoMode.enabled).toBe(true);
    expect(saved.productionSettings.creditLimit).toBe(3000);
    expect(saved.productionSettings).not.toHaveProperty('budgetStartedAt');
    expect(agent.updateSession.mock.invocationCallOrder[0]).toBeLessThan(
      agent.send.mock.invocationCallOrder[0]
    );
  });
  it('does not submit generation if preferences fail to save', async () => {
    agent.updateSession.mockResolvedValue(false);
    render(mount());
    fireEvent.click(screen.getByRole('button', { name: '开始制作本集' }));
    await waitFor(() => expect(error).toHaveBeenCalled());
    expect(agent.send).not.toHaveBeenCalled();
  });
});
