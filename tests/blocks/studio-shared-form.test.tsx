// @vitest-environment happy-dom
import React from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { ImageModel } from '@/shared/blocks/image-suite/types';

vi.mock('@/core/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  Link: ({ children }: { children: React.ReactNode }) => (
    <span>{children}</span>
  ),
}));
vi.mock('@/shared/contexts/app', () => ({
  useAppContext: () => ({
    user: { id: 'user' },
    credits: null,
    setIsShowSignModal: vi.fn(),
    refreshCredits: vi.fn(),
  }),
}));
vi.mock('next/image', () => ({
  default: ({ src }: { src: string }) => <img src={src} alt="" />,
}));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { info: vi.fn(), error: vi.fn() }),
}));
vi.mock('@/shared/blocks/image-suite/prompt-editor', () => ({
  PromptEditor: ({
    value,
    onChange,
    ariaLabel,
  }: {
    value: string;
    onChange: (v: string) => void;
    ariaLabel: string;
  }) => (
    <textarea
      aria-label={ariaLabel}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));
vi.mock('@/shared/blocks/image-suite/model-selector', () => ({
  ModelSelector: ({
    open,
    entries,
    onSelect,
  }: {
    open: boolean;
    entries: ImageModel[];
    onSelect: (slug: string) => void;
  }) =>
    open ? (
      <div>
        {entries.map((model) => (
          <button key={model.slug} onClick={() => onSelect(model.slug)}>
            Choose {model.name}
          </button>
        ))}
      </div>
    ) : null,
}));
vi.mock('@/shared/blocks/image-suite/reference-picker-panel', () => ({
  ReferencePickerPanel: () => null,
}));
vi.mock('@/shared/blocks/image-suite/brand-kit-panel', () => ({
  BrandKitPanel: () => null,
}));
vi.mock('@/shared/blocks/image-suite/image-history-dialog', () => ({
  ImageHistoryDialog: () => null,
}));
vi.mock('@/shared/blocks/image-suite/asset-confirm-dialog', () => ({
  AssetConfirmDialog: () => null,
}));
vi.mock('@/shared/blocks/image-suite/prompt-tools-dialogs', () => ({
  ImageToPromptDialog: () => null,
  PromptExpandDialog: () => null,
}));
vi.mock('@/shared/blocks/image-suite/reference-preview-lightbox', () => ({
  ReferencePreviewLightbox: () => null,
}));
vi.mock('@/shared/blocks/image-suite/asset-anchored-popover', () => ({
  AssetAnchoredPopover: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));
vi.mock('@/shared/blocks/image-suite/provider-icons', () => ({
  ModelBrandIcon: () => <span />,
}));
vi.mock('@/shared/blocks/image-suite/suite-dock', () => ({
  SuiteDock: () => <nav data-testid="suite-dock" />,
}));

const model: ImageModel = {
  slug: 'gemini-3.1-flash-image',
  routeSlug: 'nano-banana-2',
  name: 'Nano Banana 2',
  tagline: '',
  description: '',
  provider: 'test',
  vendorFilter: 'Test',
  badges: ['Reference', '2K'],
  featureTags: [],
  refImagesMax: 8,
  refImageMaxMb: 20,
  i2i: true,
  ratios: ['1:1', '16:9'],
  resolutionTiers: ['1K', '2K'],
  credits: 20,
  creditsByVariant: { '1k': 10, '2k': 20 },
  countMax: 8,
  autoPolishDefault: false,
};

const { CreationFormPanel } = await import(
  '@/shared/blocks/image-suite/creation-form-panel'
);
const { toolBySlug } = await import('@/shared/blocks/image-suite/data');
const { studioInputUrls, uploadStudioFile } = await import(
  '@/shared/blocks/studio/studio-upload'
);
const { StudioAssets } = await import('@/shared/blocks/studio/studio-assets');
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('publishes the same image form input for durable drafts, quotation and execution', async () => {
  const draft = vi.fn();
  const submit = vi.fn(
    async (_input: Record<string, unknown>, _meta: { formId: string }) => true
  );
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  render(
    <CreationFormPanel
      mode="chat"
      tool={toolBySlug('create-image')!}
      models={[model]}
      initialInput={{
        prompt: 'Maya opens an envelope',
        aspectRatio: '16:9',
        resolutionTier: '1k',
        imageCount: 1,
      }}
      onDraftChange={draft}
      onSubmit={submit}
      onClose={() => undefined}
    />
  );
  const button = await screen.findByRole('button', { name: /Generate/ });
  await waitFor(() =>
    expect(
      (screen.getByRole('textbox', { name: 'Prompt' }) as HTMLTextAreaElement)
        .value
    ).toBe('Maya opens an envelope')
  );
  expect(button.textContent).toContain('10');
  fireEvent.change(screen.getByRole('textbox', { name: 'Prompt' }), {
    target: { value: 'Maya holds the envelope in silence' },
  });
  await waitFor(() =>
    expect(draft.mock.lastCall?.[0].values.prompt).toBe(
      'Maya holds the envelope in silence'
    )
  );
  fireEvent.click(button);
  await waitFor(() => expect(submit).toHaveBeenCalledOnce());
  expect(draft.mock.lastCall?.[0]).toEqual({
    formId: submit.mock.lastCall?.[1].formId,
    values: submit.mock.lastCall?.[0],
  });
  expect(fetch).not.toHaveBeenCalled();
});

it('registers local files in the owned library before importing them to the story', async () => {
  const calls: { url: string; body: unknown }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body });
      return Response.json({
        success: true,
        data:
          url === '/api/assets/upload'
            ? {
                items: [
                  { id: 'owned-asset', url: 'https://media.test/owned.png' },
                ],
                skipped: [],
              }
            : { imported: ['owned-asset'], skipped: [] },
      });
    })
  );
  expect(
    await uploadStudioFile(
      'story',
      new File(['image'], 'ref.png', { type: 'image/png' })
    )
  ).toBe('https://media.test/owned.png');
  expect(calls.map((call) => call.url)).toEqual([
    '/api/assets/upload',
    '/api/director/stories/story/resources',
  ]);
  expect((calls[0].body as FormData).get('files')).toBeInstanceOf(File);
  expect(JSON.parse(String(calls[1].body))).toEqual({
    action: 'import',
    assetIds: ['owned-asset'],
  });
});

it('extracts media inputs without interpreting URLs in prompt prose as references', () => {
  expect(
    studioInputUrls({
      prompt: 'https://example.test/story',
      imageUrls: ['https://media.test/a.png'],
      visualReferences: ['https://media.test/a.png'],
      toolParams: {
        referenceVideoUrls: ['https://media.test/b.mp4'],
        voice: 'provider-id',
      },
    })
  ).toEqual(['https://media.test/a.png', 'https://media.test/b.mp4']);
});

it('keeps the exact node identity selected through expanded and compact asset views', () => {
  const source = { board: null, entities: [], resources: [] };
  const nodes = [
    {
      id: 'same-node',
      type: 'text' as const,
      inputRevision: 1,
      position: { x: 0, y: 0 },
      data: {
        title: 'Act one',
        text: 'Maya enters.',
        format: 'script' as const,
      },
    },
  ];
  const select = vi.fn();
  const { rerender } = render(
    <StudioAssets
      nodes={nodes}
      source={source}
      selectedId="same-node"
      onSelect={select}
      compact={false}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: /Act one/ }));
  expect(select).toHaveBeenLastCalledWith('same-node');
  rerender(
    <StudioAssets
      nodes={nodes}
      source={source}
      selectedId="same-node"
      onSelect={select}
      compact
    />
  );
  expect(
    screen.getByRole('button', { name: /Act one/ }).getAttribute('data-node-id')
  ).toBe('same-node');
  expect(screen.getByRole('button', { name: /Act one/ }).className).toContain(
    'border-[#c9ff67]'
  );
});

vi.mock('@/shared/blocks/studio/studio-copy', () => ({ useStudioCopy: () => (text: string) => text }));
