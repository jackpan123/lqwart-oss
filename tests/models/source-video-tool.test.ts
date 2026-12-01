import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';

const { createAnalyzeSourceVideoTool, SOURCE_VIDEO_MODEL } = await import(
  '@/shared/models/agent-tools/source-video'
);

/** 视频转绘拆片工具:只收我方媒体域、把视频交给原生吃视频的模型、token 记进回合。 */
const fetchMock = vi.fn();
const meterUsage = vi.fn();

const ctx = () =>
  ({
    signal: new AbortController().signal,
    budgetMs: (ms: number) => ms,
    meterUsage,
  }) as never;

beforeEach(() => {
  process.env.OPENROUTER_API_KEY = 'test-key';
  fetchMock.mockReset();
  meterUsage.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('analyze_source_video', () => {
  it('refuses videos that are not on our media host', async () => {
    const tool = createAnalyzeSourceVideoTool(ctx());
    const result = await tool.execute(
      { url: 'https://evil.example/clip.mp4', progress: { title: '拆片' } },
      {} as never
    );
    expect(result).toMatchObject({ ok: false, error: 'invalid_input' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the video natively, meters tokens and parses a fenced breakdown', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [
          {
            message: {
              content:
                '```json\n{"durationSeconds":12,"logline":"A cat waits","characters":[{"name":"阿福","appearance":"orange cat"}],"shots":[{"index":1,"startSeconds":0,"endSeconds":4,"framing":"wide","action":"cat under awning","dialogue":[{"speaker":"小林","line":"别等了"}]}]}\n```',
            },
          },
        ],
        usage: { prompt_tokens: 9000, completion_tokens: 800 },
      }),
    });
    const tool = createAnalyzeSourceVideoTool(ctx());
    const result = (await tool.execute(
      { url: 'https://media.test/media/abc.mp4', progress: { title: '拆片' } },
      {} as never
    )) as { ok: true; breakdown: { shots: { dialogue: unknown[] }[] } };
    expect(result.ok).toBe(true);
    expect(result.breakdown.shots[0].dialogue).toEqual([
      { speaker: '小林', line: '别等了' },
    ]);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(body.model).toBe(SOURCE_VIDEO_MODEL);
    expect(body.messages[0].content[1]).toEqual({
      type: 'video_url',
      video_url: { url: 'https://media.test/media/abc.mp4' },
    });
    expect(meterUsage).toHaveBeenCalledWith({
      inputTokens: 9000,
      outputTokens: 800,
    });
  });

  it('reports provider failures without throwing', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ error: { message: 'video too long' } }),
    });
    const tool = createAnalyzeSourceVideoTool(ctx());
    const result = await tool.execute(
      { url: 'https://media.test/media/abc.mp4', progress: { title: '拆片' } },
      {} as never
    );
    expect(result).toMatchObject({ ok: false, error: 'provider_error' });
  });
});
