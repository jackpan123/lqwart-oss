import type { AsyncDispatchRequest } from '@/platform/kernel/provider';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { byteplusSpeechAsync } from '@/extensions/ai/byteplus-speech/audio';
import {
  prepareSeedAudioRequest,
  SEED_AUDIO_ENDPOINT,
} from '@/extensions/ai/byteplus-speech/request';
import { apiKeyFor, providerRegistryDrift } from '@/extensions/ai/registry';
import {
  auditByteplusPublicVoices,
  byteplusSpeakerEvidence,
} from '@/shared/contracts/byteplus-speech-voices';

const speaker = 'zh_male_m191_uranus_bigtts';
const request: AsyncDispatchRequest = {
  providerModelId: 'seed-audio-1.0',
  mediaType: 'audio',
  prompt: '  原剧本：别回头。\n下一句保持原文。  ',
  toolParams: { voice: speaker },
};
const opts = { apiKey: 'test-speech-key' };
let network: ReturnType<typeof vi.fn>;
beforeEach(() => {
  // Always intercepted: this suite must never synthesize paid audio.
  network = vi.fn().mockRejectedValue(new Error('unexpected network call'));
  vi.stubGlobal('fetch', network);
});
afterEach(() => vi.unstubAllGlobals());

it('uses a separate Speech credential and keeps registry declarations consistent', () => {
  expect(
    apiKeyFor('byteplus-speech', {
      BYTEPLUS_API_KEY: 'ark',
      ARK_API_KEY: 'ark',
      NODE_ENV: 'test',
    })
  ).toBeUndefined();
  expect(
    apiKeyFor('byteplus-speech', {
      BYTEPLUS_SEED_SPEECH_API_KEY: 'speech',
      NODE_ENV: 'test',
    })
  ).toBe('speech');
  expect(providerRegistryDrift()).toEqual([]);
});
it('preserves script and speaker exactly, translates rate units and declares output format', () => {
  const body = prepareSeedAudioRequest({
    ...request,
    toolParams: { voice: speaker, speed: 0.5, volume: 2, pitch: -12 },
  });
  expect(body.text_prompt).toBe(request.prompt);
  expect(body.references).toEqual([{ speaker }]);
  expect(body.audio_config).toEqual({
    format: 'mp3',
    sample_rate: 44100,
    speech_rate: -50,
    loudness_rate: 100,
    pitch_rate: -12,
    enable_subtitle: false,
  });
  expect(network).not.toHaveBeenCalled();
});
it.each<Partial<AsyncDispatchRequest>>([
  { providerModelId: 'seed-tts-2.0' },
  { mediaType: 'video' },
  { prompt: '' },
  { prompt: 'x'.repeat(3001) },
  { n: 2 },
  { durationSeconds: 5 },
  { audioUrl: 'https://media.example.com/a.mp3' },
  { imageUrls: ['https://media.example.com/a.png'] },
  { toolParams: {} },
  { toolParams: { voice: 'unknown' } },
  { toolParams: { voice: 'ICL_uranus_zh_male_bingjiaobailian_tob' } },
  { toolParams: { voice: speaker, speed: NaN } },
  { toolParams: { voice: speaker, speed: 2.1 } },
  { toolParams: { voice: speaker, volume: 0 } },
  { toolParams: { voice: speaker, pitch: 0.5 } },
  { toolParams: { voice: speaker, emotion: 'happy' } },
])('rejects unsupported input before any paid request: %j', async (patch) => {
  await expect(
    byteplusSpeechAsync.create({ ...request, ...patch }, opts)
  ).rejects.toMatchObject({ kind: 'invalid' });
  expect(network).not.toHaveBeenCalled();
});
it('rejects missing credentials and base override without network', async () => {
  await expect(
    byteplusSpeechAsync.create(request, { apiKey: '' })
  ).rejects.toMatchObject({ kind: 'auth' });
  await expect(
    byteplusSpeechAsync.create(request, {
      ...opts,
      baseUrl: 'https://ark.example.com',
    })
  ).rejects.toMatchObject({ kind: 'invalid' });
  expect(network).not.toHaveBeenCalled();
});
it('persists original billing duration and resumes without regenerating; downloads without API key', async () => {
  network.mockResolvedValueOnce(
    Response.json({
      url: 'https://audio.example.com/output.mp3',
      duration: 6,
      original_duration: 12,
      audio: 'unused-base64',
    })
  );
  const result = await byteplusSpeechAsync.create(request, opts);
  const [url, init] = network.mock.calls[0];
  expect(url).toBe(SEED_AUDIO_ENDPOINT);
  expect(init.headers['X-Api-Key']).toBe(opts.apiKey);
  expect(init.headers.Authorization).toBeUndefined();
  expect(init.redirect).toBe('error');
  expect(JSON.parse(init.body).references[0].speaker).toBe(speaker);
  expect(result.responseMeta).toMatchObject({
    durationSeconds: 6,
    originalDurationSeconds: 12,
  });
  expect(result.costUsd).toBeNull();
  expect(result.providerTaskId.length).toBeLessThan(2000);
  expect(await byteplusSpeechAsync.get(result.providerTaskId, opts)).toEqual(
    result
  );
  expect(network).toHaveBeenCalledTimes(1);
  network.mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3])));
  await byteplusSpeechAsync.downloadContent(result, opts);
  expect(network.mock.calls[1][1].headers).toBeUndefined();
});
it.each([401, 403, 429, 500])(
  'never retries POST after HTTP %i',
  async (status) => {
    network.mockResolvedValueOnce(new Response('{}', { status }));
    await expect(
      byteplusSpeechAsync.create(request, opts)
    ).rejects.toMatchObject({ kind: status < 429 ? 'auth' : 'transient' });
    expect(network).toHaveBeenCalledTimes(1);
  }
);
it.each([
  {},
  { url: 'https://audio.example.com/a.mp3', duration: 1 },
  {
    url: 'https://audio.example.com/a.mp3',
    duration: 1,
    original_duration: 121,
  },
])(
  'parks an ambiguous response instead of reporting success/refund or retrying',
  async (body) => {
    network.mockResolvedValueOnce(Response.json(body));
    await expect(
      byteplusSpeechAsync.create(request, opts)
    ).rejects.toMatchObject({ kind: 'transient' });
    expect(network).toHaveBeenCalledTimes(1);
  }
);
it('rejects invalid receipts without generation or download', async () => {
  await expect(byteplusSpeechAsync.get('garbage', opts)).rejects.toMatchObject({
    kind: 'invalid',
  });
  expect(network).not.toHaveBeenCalled();
});

it('does not accept a business error with a stale URL as a completed synthesis', async () => {
  network.mockResolvedValueOnce(
    Response.json({
      code: 55000000,
      url: 'https://audio.example.com/stale.mp3',
      duration: 1,
      original_duration: 1,
    })
  );
  await expect(byteplusSpeechAsync.create(request, opts)).rejects.toMatchObject(
    { kind: 'transient' }
  );
  expect(network).toHaveBeenCalledTimes(1);
});
