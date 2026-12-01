/**
 * 这种 2~4 个词的片名;模型偶尔会把 brief 复述回来、带引号、带句号、
 * 前面加 `Title:` —— 这些都要洗掉,洗不出来就退回 brief 头 60 字,
 * 创建永远不因起名失败而失败。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/shared/models/config', () => ({
  getAllConfigs: vi.fn(async () => ({
    openrouter_api_key: 'test-key',
    openrouter_base_url: '',
  })),
}));

const { deriveDirectorTitle, fallbackDirectorTitle } = await import(
  '@/shared/models/director-title'
);

function mockCompletion(content: string | null, ok = true) {
  const fetchMock = vi.fn(async () =>
    new Response(
      JSON.stringify({ choices: [{ message: { content } }] }),
      { status: ok ? 200 : 500, headers: { 'content-type': 'application/json' } }
    )
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const BRIEF =
  'Create a 15-second lifestyle ad for a women\'s skincare serum called Lumiere. A young woman wakes up in a sunlit Paris apartment.';

describe('deriveDirectorTitle', () => {
  it('模型给的短片名原样采用,并洗掉引号 / 句号 / Title: 前缀', async () => {
    mockCompletion('Title: "Lumiere Glow Quietly."');
    expect(await deriveDirectorTitle(BRIEF)).toBe('Lumiere Glow Quietly');
  });

  it('模型复述整段 brief(> 6 个词)→ 退回 brief 派生名', async () => {
    mockCompletion(BRIEF);
    expect(await deriveDirectorTitle(BRIEF)).toBe(fallbackDirectorTitle(BRIEF));
  });

  it('上游 5xx / 空回 / 抛错 → 退回 brief 派生名,不抛', async () => {
    mockCompletion('Anything', false);
    expect(await deriveDirectorTitle(BRIEF)).toBe(fallbackDirectorTitle(BRIEF));
    mockCompletion(null);
    expect(await deriveDirectorTitle(BRIEF)).toBe(fallbackDirectorTitle(BRIEF));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network');
      })
    );
    expect(await deriveDirectorTitle(BRIEF)).toBe(fallbackDirectorTitle(BRIEF));
  });

  it('空 brief 直接 Untitled,不打模型', async () => {
    const fetchMock = mockCompletion('Whatever');
    expect(await deriveDirectorTitle('   ')).toBe('Untitled');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('请求形状:小模型、极短 max_tokens、brief 进 user 消息', async () => {
    const fetchMock = mockCompletion('Shore Thing');
    await deriveDirectorTitle(BRIEF);
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as {
      model: string;
      max_tokens: number;
      messages: { role: string; content: string }[];
    };
    expect(body.model).toBe('anthropic/claude-haiku-4.5');
    expect(body.max_tokens).toBeLessThanOrEqual(32);
    expect(body.messages.at(-1)?.content).toContain('Lumiere');
  });
});
