/**
 * /api/prompt/enhance 与 /api/prompt/from-image 的 BFF 职责链测试
 * (同 jobs-route.test.ts 的隔离面:session 门 → zod → 限流 → fal helper →
 * 信封;fal 真实调用 2026-08-12 已在开发环境直测过 200,不在此重复)。
 */
import { POST as postDirectorPrompt } from '@/app/api/director/prompt/route';
import { POST as postEnhance } from '@/app/api/prompt/enhance/route';
import { POST as postFromImage } from '@/app/api/prompt/from-image/route';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ErrorEnvelope, itemEnvelope } from '@/shared/contracts/http-envelope';
import { PromptTextResult } from '@/shared/contracts/prompt-tools';
import {
  enhancePrompt,
  falLlmConfigured,
  promptFromImage,
  transformDirectorPrompt,
} from '@/shared/lib/fal-llm';
import { enforceMinIntervalRateLimit } from '@/shared/lib/rate-limit';
import { getSignUser } from '@/shared/models/user';

vi.mock('@/shared/models/user', () => ({
  getSignUser: vi.fn(async () => undefined),
}));
vi.mock('@/shared/lib/rate-limit', () => ({
  enforceMinIntervalRateLimit: vi.fn(async () => null),
}));
vi.mock('@/shared/lib/fal-llm', () => ({
  falLlmConfigured: vi.fn(() => true),
  enhancePrompt: vi.fn(),
  promptFromImage: vi.fn(),
  transformDirectorPrompt: vi.fn(),
}));

type SignUser = NonNullable<Awaited<ReturnType<typeof getSignUser>>>;
const USER = { id: 'user-1' } as unknown as SignUser;

const mockGetSignUser = vi.mocked(getSignUser);
const mockConfigured = vi.mocked(falLlmConfigured);
const mockEnhance = vi.mocked(enhancePrompt);
const mockFromImage = vi.mocked(promptFromImage);
const mockRateLimit = vi.mocked(enforceMinIntervalRateLimit);

const TextEnvelope = itemEnvelope(PromptTextResult);

function jsonRequest(url: string, body: unknown) {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockGetSignUser.mockResolvedValue(USER as never);
  mockConfigured.mockReturnValue(true);
  mockRateLimit.mockResolvedValue(null as never);
});

describe('POST /api/prompt/enhance', () => {
  it('rejects unauthenticated callers', async () => {
    mockGetSignUser.mockResolvedValue(undefined as never);
    const res = await postEnhance(
      jsonRequest('http://x/api/prompt/enhance', { prompt: 'a cat' })
    );
    expect(res.status).toBe(401);
    const body = ErrorEnvelope.parse(await res.json());
    expect(body.error.code).toBe('unauthenticated');
    expect(mockEnhance).not.toHaveBeenCalled();
  });

  it('reports unconfigured backends as provider_failed + reason', async () => {
    mockConfigured.mockReturnValue(false);
    const res = await postEnhance(
      jsonRequest('http://x/api/prompt/enhance', { prompt: 'a cat' })
    );
    expect(res.status).toBe(502);
    const body = ErrorEnvelope.parse(await res.json());
    expect(body.error.code).toBe('provider_failed');
    expect(body.error.details).toEqual({ reason: 'unconfigured' });
  });

  it('rejects an empty prompt as validation error', async () => {
    const res = await postEnhance(
      jsonRequest('http://x/api/prompt/enhance', { prompt: '   ' })
    );
    expect(res.status).toBe(400);
    const body = ErrorEnvelope.parse(await res.json());
    expect(body.error.code).toBe('validation');
  });

  it('propagates rate limiting', async () => {
    mockRateLimit.mockResolvedValue(
      new Response(null, { status: 429, headers: { 'retry-after': '2' } })
    );
    const res = await postEnhance(
      jsonRequest('http://x/api/prompt/enhance', { prompt: 'a cat' })
    );
    expect(res.status).toBe(429);
  });

  it('returns the enhanced text and forwards reference images', async () => {
    mockEnhance.mockResolvedValue('[Subject]: Cat.');
    const res = await postEnhance(
      jsonRequest('http://x/api/prompt/enhance', {
        prompt: 'a cat',
        imageUrls: ['https://media.example/cat.png'],
      })
    );
    expect(res.status).toBe(200);
    const body = TextEnvelope.parse(await res.json());
    expect(body.data.text).toBe('[Subject]: Cat.');
    expect(mockEnhance).toHaveBeenCalledWith('a cat', [
      'https://media.example/cat.png',
    ]);
  });

  it('maps fal failures to internal', async () => {
    mockEnhance.mockRejectedValue(new Error('fal llm 500'));
    const res = await postEnhance(
      jsonRequest('http://x/api/prompt/enhance', { prompt: 'a cat' })
    );
    expect(res.status).toBe(500);
    const body = ErrorEnvelope.parse(await res.json());
    expect(body.error.code).toBe('internal');
  });
});

describe('POST /api/prompt/from-image', () => {
  it('rejects unauthenticated callers', async () => {
    mockGetSignUser.mockResolvedValue(undefined as never);
    const res = await postFromImage(
      jsonRequest('http://x/api/prompt/from-image', {
        imageUrl: 'https://media.example/a.png',
      })
    );
    expect(res.status).toBe(401);
  });

  it('rejects a non-URL imageUrl', async () => {
    const res = await postFromImage(
      jsonRequest('http://x/api/prompt/from-image', { imageUrl: 'not-a-url' })
    );
    expect(res.status).toBe(400);
  });

  it('returns the generated prompt text', async () => {
    mockFromImage.mockResolvedValue('An origami crane on a desk.');
    const res = await postFromImage(
      jsonRequest('http://x/api/prompt/from-image', {
        imageUrl: 'https://media.example/a.png',
      })
    );
    expect(res.status).toBe(200);
    const body = TextEnvelope.parse(await res.json());
    expect(body.data.text).toBe('An origami crane on a desk.');
    expect(mockFromImage).toHaveBeenCalledWith('https://media.example/a.png');
  });
});

describe('POST /api/director/prompt', () => {
  const request = (body: unknown) =>
    jsonRequest('http://x/api/director/prompt', body);
  it('requires a signed-in user before calling the provider', async () => {
    mockGetSignUser.mockResolvedValue(undefined as never);
    expect(
      (
        await postDirectorPrompt(
          request({ prompt: '镜头1', operation: 'polish' })
        )
      ).status
    ).toBe(401);
    expect(transformDirectorPrompt).not.toHaveBeenCalled();
  });
  it('rejects unknown operations and empty prompts', async () => {
    for (const body of [
      { prompt: '镜头1', operation: 'generate' },
      { prompt: ' ', operation: 'polish' },
    ]) {
      expect((await postDirectorPrompt(request(body))).status).toBe(400);
    }
    expect(transformDirectorPrompt).not.toHaveBeenCalled();
  });
  it('forwards the original text and explicit target language', async () => {
    vi.mocked(transformDirectorPrompt).mockResolvedValue(
      'Shot 1: @图2 林晚 says “欢迎光临”。'
    );
    const res = await postDirectorPrompt(
      request({
        prompt: '镜头1：@图2 林晚说“欢迎光临”。',
        operation: 'translate',
        language: 'English',
      })
    );
    expect(res.status).toBe(200);
    expect((await res.json()).data.text).toContain('“欢迎光临”');
    expect(transformDirectorPrompt).toHaveBeenCalledWith(
      '镜头1：@图2 林晚说“欢迎光临”。',
      'translate',
      'English',
      []
    );
    expect(mockRateLimit).toHaveBeenCalledWith(
      expect.any(Request),
      expect.objectContaining({ extraKey: USER.id })
    );
  });
  it('does not call the provider when rate limited', async () => {
    mockRateLimit.mockResolvedValue(new Response(null, { status: 429 }));
    expect(
      (
        await postDirectorPrompt(
          request({ prompt: '镜头1', operation: 'polish' })
        )
      ).status
    ).toBe(429);
    expect(transformDirectorPrompt).not.toHaveBeenCalled();
  });
  it('reports provider failures without returning a replacement prompt', async () => {
    vi.mocked(transformDirectorPrompt).mockRejectedValue(
      new Error('unavailable')
    );
    const res = await postDirectorPrompt(
      request({ prompt: '原文', operation: 'polish' })
    );
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({
      success: false,
      error: { code: 'provider_failed' },
    });
  });
});
