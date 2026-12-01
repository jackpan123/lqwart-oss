// @vitest-environment happy-dom
import React from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DirectorActionPanel,
  type DirectorGenerationCatalog,
} from '@/shared/blocks/director/director-action-panel';
import type { DirectorSubmitRequest } from '@/shared/blocks/director/use-director-generation';
import type { DirectorShot } from '@/shared/contracts/director';

afterEach(cleanup);
const shot: DirectorShot = {
  id: 's1',
  sceneId: 'sc1',
  order: 'a0',
  title: null,
  activeVersionId: null,
  versions: [],
};
const base = {
  credits: 1,
  unit: 'second',
  durations: [5],
  resolutions: ['720p'],
  resolutionDefault: '720p',
};
const catalog = {
  t2v: [
    { ...base, slug: 'wide', name: 'Wide', t2vAspectRatios: ['16:9'] },
    {
      ...base,
      slug: 'portrait',
      name: 'Portrait',
      t2vAspectRatios: ['16:9', '9:16'],
    },
  ],
  i2v: [],
  tools: {},
} as unknown as DirectorGenerationCatalog;

describe('episode ratio in shot creation', () => {
  it('quotes the native-audio tier that the submission actually enables', async () => {
    const submit = vi.fn(async (_request: DirectorSubmitRequest) => ({
      ok: false as const,
      message: 'captured',
    }));
    const audioCatalog = {
      ...catalog,
      t2v: catalog.t2v.map((model) => ({
        ...model,
        audio: true,
        creditsByVariant: { '720p': 1, '720p+audio': 3 },
      })),
    };
    render(
      <DirectorActionPanel
        action="recreate"
        shot={shot}
        shotLabel="1.1"
        sceneDescription="A phone call"
        catalog={audioCatalog}
        aspectRatioLock="9:16"
        onSubmit={submit}
        onClose={() => {}}
      />
    );
    expect(
      screen.getByRole('option', { name: 'Portrait — ✦3/s' })
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '✦ 15 · Recreate' }));
    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    expect(submit.mock.calls[0]![0]).toMatchObject({
      input: { resolution: '720p', generateAudio: true, duration: 5 },
    });
  });
  it('selects a compatible model and submits the locked vertical ratio', async () => {
    const submit = vi.fn(async (_request: DirectorSubmitRequest) => ({
      ok: false as const,
      message: 'captured',
    }));
    render(
      <DirectorActionPanel
        action="recreate"
        shot={shot}
        shotLabel="1.1"
        sceneDescription="A phone call"
        catalog={catalog}
        aspectRatioLock="9:16"
        onSubmit={submit}
        onClose={() => {}}
      />
    );
    expect(screen.queryByRole('option', { name: 'Wide — ✦1/s' })).toBeNull();
    const aspect = screen.getByRole('combobox', {
      name: 'Aspect',
    }) as HTMLSelectElement;
    expect(aspect.value).toBe('9:16');
    expect(aspect.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /Recreate$/ }));
    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    expect(submit.mock.calls[0]![0]).toMatchObject({
      modelSlug: 'portrait',
      input: { aspectRatio: '9:16', duration: 5 },
    });
  });
  it('keeps aspect selection editable for an unlocked story', () => {
    render(
      <DirectorActionPanel
        action="recreate"
        shot={shot}
        shotLabel="1.1"
        sceneDescription="A phone call"
        catalog={catalog}
        onSubmit={async () => ({ ok: false, message: 'captured' })}
        onClose={() => {}}
      />
    );
    expect(screen.getByRole('option', { name: 'Wide — ✦1/s' })).toBeTruthy();
    const aspect = screen.getByRole('combobox', {
      name: 'Aspect',
    }) as HTMLSelectElement;
    expect(aspect.value).toBe('16:9');
    expect(aspect.disabled).toBe(false);
  });
});
