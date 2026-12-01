import { describe, expect, it, vi } from 'vitest';

import { evaluateDurationGuard } from '../../services/platform-executor/src/duration-guard';

const probe = vi.hoisted(() => vi.fn());
vi.mock('@/shared/lib/media-duration-probe', () => ({
  checkMediaUrl: (url: string) => ({ ok: true, url: new URL(url) }),
  probeMediaDuration: probe,
}));

describe('transcription dispatch duration verification', () => {
  const job = {
    capability: 'audio.transcribe',
    canonicalModelId: 'whisper-1',
    input: JSON.stringify({
      audioUrl: 'https://media.example.com/long.mp3',
      duration: 600,
    }),
  };
  const options = { loadPriceUnit: async () => 'second' };
  it('a request billed at the cap still cannot dispatch a much longer source', async () => {
    probe.mockResolvedValue({ ok: true, seconds: 900, format: 'mp3' });
    expect(await evaluateDurationGuard(job, options)).toMatchObject({
      action: 'reject',
      errorCode: 'INPUT_DURATION_EXCEEDS_BILLED',
    });
  });
  it('a genuine 600-second source is verified and dispatched', async () => {
    probe.mockResolvedValue({ ok: true, seconds: 600, format: 'mp3' });
    expect(await evaluateDurationGuard(job, options)).toMatchObject({
      action: 'dispatch',
      billedSeconds: 600,
    });
  });
});
