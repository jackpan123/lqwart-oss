// @vitest-environment happy-dom
import { act, type ImgHTMLAttributes } from 'react';
import { fireEvent } from '@testing-library/react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const candidateUrl = 'https://media.test/character/candidate.webp';

vi.mock('next/image', () => ({
  default: (
    props: ImgHTMLAttributes<HTMLImageElement> & {
      fill?: boolean;
      unoptimized?: boolean;
    }
  ) => {
    const { alt, fill, unoptimized, ...imageProps } = props;
    return (
      // eslint-disable-next-line @next/next/no-img-element -- deterministic Next Image test stub
      <img
        {...imageProps}
        alt={alt ?? ''}
        data-fill={fill ? 'true' : undefined}
        data-unoptimized={unoptimized ? 'true' : undefined}
      />
    );
  },
}));

vi.mock('@/shared/blocks/audio-suite/voice-select-dialog', () => ({
  VoiceSelectDialog: () => null,
}));

vi.mock('@/shared/blocks/image-suite/asset-url', () => ({
  assetUrl: () => candidateUrl,
}));

vi.mock('@/shared/hooks/use-generation-job', () => ({
  useGenerationJob: () => ({
    status: 'completed',
    assetRefs: [{ r2Key: 'character/candidate.webp' }],
  }),
}));

vi.mock('@/shared/blocks/character-suite/spotlight-celebration', () => ({
  SpotlightCelebration: ({ entity }: { entity: { name: string } }) => (
    <div data-testid="spotlight">@{entity.name}</div>
  ),
}));

vi.mock('@/shared/blocks/character-suite/submit-candidates', () => ({
  submitCandidates: vi.fn(),
  submitErrorMessage: vi.fn(),
}));

const { CandidateGallery } = await import(
  '@/shared/blocks/character-suite/candidate-gallery'
);

let host: HTMLDivElement;
let root: Root;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  fetchMock = vi.fn(
    async () =>
      new Response(
        JSON.stringify({
          success: true,
          data: {
            id: 'character-description-1',
            kind: 'character',
            name: 'Railway Detective',
            description: null,
            thumbUrl: candidateUrl,
            refs: [candidateUrl],
            backgroundStory: null,
            voiceId: null,
            voiceName: null,
            characterSource: {
              flowType: 'description',
              shortDescription: 'A weathered railway detective',
              generatedVisuals: [candidateUrl],
              selectedVisual: candidateUrl,
            },
            world: null,
            createdAt: 1,
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
  );
  vi.stubGlobal('fetch', fetchMock);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      <CandidateGallery
        jobId="job-description-1"
        count={1}
        seed={{
          canonicalId: 'seedream-4',
          prompt: 'A weathered railway detective. Photorealistic.',
          count: 1,
          credits: 15,
          source: {
            flowType: 'description',
            shortDescription: 'A weathered railway detective',
          },
        }}
        onBack={() => undefined}
      />
    );
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('CandidateGallery description finalization', () => {
  it('persists generated and selected visuals before showing Spotlight', async () => {
    await act(async () => {
      document.body
        .querySelector<HTMLButtonElement>(
          '[data-testid="character-candidate-set"]'
        )!
        .click();
    });

    const name = document.body.querySelector<HTMLInputElement>(
      '[data-testid="character-finalize-name"]'
    )!;
    await act(async () =>
      fireEvent.change(name, { target: { value: 'Railway Detective' } })
    );
    await act(async () => {
      document.body
        .querySelector<HTMLButtonElement>(
          '[data-testid="character-finalize-create"]'
        )!
        .click();
    });

    const request = fetchMock.mock.calls.find(
      ([url]) => url === '/api/creative-entities'
    );
    expect(request).toBeDefined();
    expect(JSON.parse(String(request![1]?.body))).toMatchObject({
      name: 'Railway Detective',
      refs: [candidateUrl],
      thumbUrl: candidateUrl,
      characterSource: {
        flowType: 'description',
        shortDescription: 'A weathered railway detective',
        generatedVisuals: [candidateUrl],
        selectedVisual: candidateUrl,
      },
    });
    expect(
      document.body.querySelector('[data-testid="spotlight"]')?.textContent
    ).toContain('Railway Detective');
  });
});
