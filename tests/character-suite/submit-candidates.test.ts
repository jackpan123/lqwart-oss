import { afterEach, describe, expect, it, vi } from 'vitest';

import { submitCandidates } from '@/shared/blocks/character-suite/submit-candidates';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Character candidate submission parity', () => {
  it('uses 2:3 output and forwards the Build 2K vibe reference', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          data: { jobId: 'job-character-1', state: 'ACCEPTED' },
        }),
        { headers: { 'Content-Type': 'application/json' } }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      submitCandidates({
        canonicalId: 'gemini-3-pro-image',
        prompt: '[Character]: test',
        count: 4,
        resolutionTier: '2k',
        refs: ['https://media.example.com/vibe-dystopian.webp'],
      })
    ).resolves.toEqual({ jobId: 'job-character-1' });

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body.input).toMatchObject({
      tool: 'create-image',
      aspectRatio: '2:3',
      resolutionTier: '2k',
      imageCount: 4,
      autoEnhancePrompt: false,
      visualReferences: ['https://media.example.com/vibe-dystopian.webp'],
      imageUrls: ['https://media.example.com/vibe-dystopian.webp'],
    });
  });
});
