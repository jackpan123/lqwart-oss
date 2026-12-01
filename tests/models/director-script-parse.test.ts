import { beforeEach, describe, expect, it, vi } from 'vitest';

import { parseDirectorScript } from '@/shared/models/director-script-parse';

vi.mock('@/shared/models/config', () => ({
  getAllConfigs: vi.fn(async () => ({ openrouter_api_key: 'test-key' })),
}));

const episode = {
  index: 1,
  title: 'EP',
  synopsis: 'A note arrives.',
  sceneBeats: ['Door opens'],
};
const input = { text: 'script '.repeat(30), targetEpisodes: 2 };

function reply(episodes: unknown[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({ title: 'Series', episodes }),
            },
          },
        ],
      })
    )
  );
}

beforeEach(() => vi.unstubAllGlobals());

describe('script parse production constraints', () => {
  it('passes the requested five-minute runtime and causal scene guidance to the model', async () => {
    reply([episode, episode]);
    expect(
      await parseDirectorScript('u1', { ...input, episodeSeconds: 300 })
    ).not.toBeNull();
    expect((fetch as any).mock.calls[0][0]).toBe(
      'https://openrouter.ai/api/v1/chat/completions'
    );
    const request = JSON.parse((fetch as any).mock.calls[0][1].body);
    expect(request.model).toBe('google/gemini-2.5-flash');
    expect(request.messages[1].content).toContain('300 seconds each');
    expect(request.messages[0].content).toContain('preserving its scene order');
    expect(request.messages[0].content).toContain('causal turns');
  });
  it('rejects a superficially valid plan with the wrong number of episodes', async () => {
    reply([episode]);
    expect(await parseDirectorScript('u1', input)).toBeNull();
  });
  it('normalizes zero-based model indices before validating the persisted plan', async () => {
    reply([{ ...episode, index: 0 }, episode]);
    expect(
      (await parseDirectorScript('u1', input))?.episodes.map(
        (item) => item.index
      )
    ).toEqual([1, 2]);
  });
  it('does not normalize malformed model indices into a valid plan', async () => {
    reply([{ ...episode, index: 'bad' }, episode]);
    expect(await parseDirectorScript('u1', input)).toBeNull();
  });
});
