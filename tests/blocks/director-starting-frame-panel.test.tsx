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

import type { DirectorBoardApi } from '@/shared/blocks/director/use-director-board';
import type { ImageModel } from '@/shared/blocks/image-suite/types';
import type { DirectorStartingFrameForm } from '@/shared/contracts/director-starting-frame';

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

const { DirectorStartingFramePanel } = await import(
  '@/shared/blocks/director/director-starting-frame-panel'
);
const { useDirectorGeneration } = await import(
  '@/shared/blocks/director/use-director-generation'
);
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
const form: DirectorStartingFrameForm = {
  models: [model],
  revision: {
    id: 'spec-1',
    shotId: 'shot',
    revision: 1,
    createdAt: 1,
    spec: {
      schemaVersion: 1,
      cast: [],
      location: null,
      props: [],
      camera: { framing: 'Medium', angle: 'Eye level', movement: 'Static' },
      action: 'Maya opens the door',
      targetDurationMs: 5000,
      aspectRatio: '16:9',
      continuity: { mode: 'independent' },
    },
  },
  references: [{ role: 'character', url: 'https://media.test/maya.png' }],
};
const shot = {
  id: 'shot',
  sceneId: 'scene',
  order: 'a0',
  title: 'Shot 1.1',
  activeVersionId: null,
  versions: [],
};
const close = vi.fn();
const reloadBoard = vi.fn(async () => undefined);
const paidRequests: { url: string; body: any }[] = [];
let rejected = false;
let options: DirectorStartingFrameForm;
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (url.endsWith('/frame-form'))
    return Response.json({ success: true, data: options });
  if (url.endsWith('/reconcile'))
    return Response.json({
      success: true,
      data: { landed: 1, active: [], failed: [] },
    });
  if (url.startsWith('/api/forms/creations/')) {
    paidRequests.push({ url, body: JSON.parse(String(init?.body)) });
    return rejected
      ? Response.json(
          {
            success: false,
            error: {
              code: 'conflict',
              message:
                'The shot specification changed. Reopen the starting frame form before generating.',
            },
          },
          { status: 409 }
        )
      : Response.json({
          success: true,
          data: { jobId: 'frame-job', state: 'ACCEPTED' },
        });
  }
  throw new Error(`Unexpected request: ${url}`);
});
function Harness() {
  const generation = useDirectorGeneration(
    'story',
    { reload: reloadBoard } as unknown as DirectorBoardApi,
    false
  );
  return (
    <>
      <DirectorStartingFramePanel
        shot={shot}
        sceneDescription="Scene"
        onSubmit={generation.submit}
        onClose={close}
      />
      <output aria-label="Tracked jobs">
        {generation.tracked
          .map((job) => `${job.shotId}:${job.jobId}`)
          .join(',')}
      </output>
      <button
        onClick={() =>
          generation.handleSettled('frame-job', {
            status: 'completed',
          } as never)
        }
      >
        Settle frame
      </button>
    </>
  );
}
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
  close.mockClear();
  reloadBoard.mockClear();
  paidRequests.length = 0;
  rejected = false;
  options = structuredClone(form);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('uses the real image form quote and submits one frozen starting frame through the Director form bus and tracking', async () => {
  render(<Harness />);
  const button = await screen.findByRole('button', {
    name: /Generate starting frame/,
  });
  await waitFor(() =>
    expect(
      (screen.getByRole('textbox', { name: 'Prompt' }) as HTMLTextAreaElement)
        .value
    ).toBe('Maya opens the door')
  );
  expect(button.textContent).toContain('10');
  expect(
    screen.getByRole('img', { name: 'Shot reference 1' }).getAttribute('src')
  ).toBe(form.references[0].url);
  expect(screen.queryByTestId('suite-dock')).toBeNull();
  expect(
    screen.queryByRole('button', { name: /Add visual references/ })
  ).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Output/ }));
  expect(screen.getByText('16:9 · Shot specification')).toBeTruthy();
  fireEvent.click(screen.getByRole('radio', { name: '2K' }));
  await waitFor(() => expect(button.textContent).toContain('20'));
  fireEvent.click(button);
  await waitFor(() => expect(paidRequests).toHaveLength(1));
  expect(paidRequests[0]).toMatchObject({
    url: '/api/forms/creations/create-image%3Agemini-3.1-flash-image',
    body: {
      input: {
        imageUrls: [form.references[0].url],
        imageCount: 1,
        aspectRatio: '16:9',
        resolutionTier: '2k',
        tool: 'create-image',
        toolParams: {
          directorStoryId: 'story',
          directorShotId: 'shot',
          directorExpectedShotSpecRevisionId: 'spec-1',
        },
      },
    },
  });
  await waitFor(() =>
    expect(screen.getByLabelText('Tracked jobs').textContent).toBe(
      'shot:frame-job'
    )
  );
  expect(close).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: 'Settle frame' }));
  await waitFor(() => expect(reloadBoard).toHaveBeenCalled());
});

it('keeps the form open and displays a stale specification conflict', async () => {
  rejected = true;
  render(<Harness />);
  fireEvent.click(
    await screen.findByRole('button', { name: /Generate starting frame/ })
  );
  await screen.findByRole('alert');
  expect(screen.getByRole('alert').textContent).toContain(
    'Reopen the starting frame form'
  );
  expect(close).not.toHaveBeenCalled();
  expect(screen.getByLabelText('Tracked jobs').textContent).toBe('');
});

it('offers a retry and never submits when no model can carry the full specification', async () => {
  options.models = [];
  render(<Harness />);
  expect((await screen.findByRole('alert')).textContent).toContain(
    'all references'
  );
  expect(
    screen.queryByRole('button', { name: /Generate starting frame/ })
  ).toBeNull();
  expect(paidRequests).toHaveLength(0);
});
