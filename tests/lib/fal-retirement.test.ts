import { isProductProvider } from '@/platform/registry/provider-policy';
import { afterEach, expect, it, vi } from 'vitest';

import {
  isToolAvailable,
  isToolHrefAvailable,
} from '@/config/tools/availability';
import {
  enhancePrompt,
  falLlmConfigured,
  promptFromImage,
} from '@/shared/lib/fal-llm';

vi.mock('server-only', () => ({}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
it('old keys cannot reactivate fal helpers or cause network IO', async () => {
  vi.stubEnv('FAL_API_KEY', 'old-key');
  const network = vi.fn();
  vi.stubGlobal('fetch', network);
  expect(falLlmConfigured()).toBe(false);
  await expect(enhancePrompt('a cat')).rejects.toThrow('retired');
  await expect(promptFromImage('https://media.example/a.png')).rejects.toThrow(
    'retired'
  );
  expect(network).not.toHaveBeenCalled();
});
it('BytePlus aliases remain valid; fal and unrelated providers are retired', () => {
  for (const slug of [
    'minimax',
    'kling',
    'byteplus',
    'seedream',
    'byteplus-speech',
  ])
    expect(isProductProvider(slug)).toBe(true);
  for (const slug of ['fal', 'openrouter', 'modal', 'google', 'stub'])
    expect(isProductProvider(slug)).toBe(false);
});
it('retired tools disappear across aliases while supported and local editing remain', () => {
  for (const slug of [
    'video-upscale',
    'create-music',
    'voice-clone',
    'smart-shot',
  ]) {
    expect(isToolAvailable(slug)).toBe(false);
    expect(isToolHrefAvailable(`/suite/${slug}/old-model`)).toBe(false);
    expect(isToolHrefAvailable(`/tools/${slug}`)).toBe(false);
  }
  for (const slug of [
    'create-image',
    'create-video',
    'animate-video',
    'lip-sync',
    'create-voice-over',
    'director',
    '3d-world-cam',
  ])
    expect(isToolAvailable(slug)).toBe(true);
  expect(isToolHrefAvailable('/suite/audio?create-voice=true')).toBe(false);
});

it('the supported default image URL resolves through its actual route alias', async () => {
  const { DEFAULT_CREATE_MODEL, AUTO_FALLBACK_MODEL } = await import(
    '@/shared/blocks/image-suite/data'
  );
  const { CREATE_MODEL_DECOR } = await import(
    '@/shared/blocks/image-suite/model-decor'
  );
  expect(DEFAULT_CREATE_MODEL).toBe(
    CREATE_MODEL_DECOR[AUTO_FALLBACK_MODEL].routeSlug
  );
});

it('inline image tabs do not reopen retired variations', async () => {
  const { toolBySlug } = await import('@/shared/blocks/image-suite/data');
  const field = toolBySlug('create-image')!.fields.find(
    (field) => field.kind === 'modeTabs'
  );
  expect(
    field?.kind === 'modeTabs' &&
      field.options.some((option) => option.href?.includes('image-variations'))
  ).toBe(false);
});

it('timeline menus cannot reopen retired media tools; local frame extraction remains', async () => {
  const { timelineToolsFor } = await import(
    '@/shared/blocks/director/timeline-tools'
  );
  const video = timelineToolsFor('video').filter(
    (item) => item.kind === 'entry'
  );
  expect(video.map((item) => item.key)).toEqual(['recreate', 'grab']);
  expect(timelineToolsFor('image').map((item) => item.key)).toEqual([
    'recreate',
    'image-to-video',
  ]);
  expect(timelineToolsFor('empty').some((item) => item.key === 'upload')).toBe(
    true
  );
});
