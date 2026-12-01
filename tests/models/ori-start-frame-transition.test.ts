import { beforeEach, describe, expect, it, vi } from 'vitest';

import { buildVideoCreationForms } from '@/config/tools/video-forms';

const state = vi.hoisted(() => ({
  row: {} as Record<string, unknown>,
  update: vi.fn(),
  returning: vi.fn(async () => [{ id: 'proposal-row' }]),
  resolve: vi.fn(),
  submit: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/config/tools', () => ({ resolveCreationForm: state.resolve }));
vi.mock('@/shared/lib/platform-client', () => ({ submitJob: state.submit }));
vi.mock('@/shared/models/credit', () => ({ getCreditSummary: vi.fn() }));
vi.mock('@/core/db', () => ({
  db: () => ({
    select: (columns: Record<string, unknown>) => {
      const chain = {
        from: () => chain, innerJoin: () => chain, where: () => chain,
        orderBy: () => chain,
        limit: async () => 'payload' in columns ? [] : [state.row],
      };
      return chain;
    },
    update: () => ({ set: (values: unknown) => {
      state.update(values);
      return { where: () => ({ returning: state.returning }) };
    } }),
  }),
}));

import { patchOriProposal } from '@/shared/models/ori-generation';

const model = {
  slug: 'seedance-2.5', name: 'Seedance 2.5', credits: 13, unit: 'second',
  routeSlug: 'byte-plus-seedance-2-5', tagline: '', durations: [5],
  resolutions: ['720p'], t2vAspectRatios: ['16:9'], i2vAspectRatios: ['auto'],
  audio: true, order: 0,
};
const form = buildVideoCreationForms([model] as never, [model] as never)[0];
const input = {
  tool: 'animate-video', prompt: 'animate this frame', duration: 5, resolution: '720p',
  imageUrls: ['https://media.example.com/test/start.png'],
};
const request = { userId: 'u', sessionId: 's', proposalId: 'p', formId: form.formId, input };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.example.com';
  state.row = {
    id: 'proposal-row', sessionId: 's', proposalId: 'p', messageId: 'm',
    jobId: null, formId: 'create-video:seedance-2.5', tool: 'create-video',
    model: 'seedance-2.5', mediaType: 'video', quotedCredits: 50,
    state: 'proposed', formValues: {}, createdAt: new Date(),
  };
  state.resolve.mockResolvedValue(form);
  state.returning.mockResolvedValue([{ id: 'proposal-row' }]);
});

describe('Ori inline start-frame proposal transition', () => {
  it('validates the executable i2v form, reprices it, and updates both tool and form without charging', async () => {
    const result = await patchOriProposal(request);
    expect(result).toMatchObject({ ok: true, block: { tool: 'animate-video', mediaType: 'video', credits: 65 } });
    expect(state.update).toHaveBeenCalledWith(expect.objectContaining({ formId: form.formId, toolSlug: 'animate-video', quotedCredits: 65 }));
    expect(state.submit).not.toHaveBeenCalled();
  });

  it('requires a start frame and refuses foreign input assets before updating', async () => {
    expect(await patchOriProposal({ ...request, input: { ...input, imageUrls: [] } })).toMatchObject({ ok: false, reason: 'invalid_input' });
    expect(await patchOriProposal({ ...request, input: { ...input, imageUrls: ['https://foreign.test/start.png'] } })).toMatchObject({ ok: false, reason: 'invalid_input' });
    expect(state.update).not.toHaveBeenCalled();
  });

  it('does not allow another domain or an image card to cross the tool boundary', async () => {
    expect(await patchOriProposal({ ...request, formId: 'create-image:model' })).toMatchObject({ ok: false, reason: 'invalid_input' });
    state.row.mediaType = 'image';
    expect(await patchOriProposal(request)).toMatchObject({ ok: false, reason: 'invalid_input' });
    expect(state.resolve).not.toHaveBeenCalled();
  });

  it('rejects a misregistered route and a concurrently confirmed proposal', async () => {
    state.resolve.mockResolvedValue({ ...form, resolve: () => ({ capability: 'video.t2v', input: {} }) });
    expect(await patchOriProposal(request)).toMatchObject({ ok: false, reason: 'invalid_input' });
    expect(state.update).not.toHaveBeenCalled();
    state.resolve.mockResolvedValue(form);
    state.returning.mockResolvedValue([]);
    expect(await patchOriProposal(request)).toMatchObject({ ok: false, reason: 'already_submitted' });
    expect(state.submit).not.toHaveBeenCalled();
  });
});
