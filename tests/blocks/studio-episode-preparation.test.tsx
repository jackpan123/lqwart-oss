// @vitest-environment happy-dom
import React from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { IntlWrapper } from '../helpers/intl';

import { StudioEpisodePreparation } from '@/shared/blocks/studio/studio-episode-preparation';
import { PRODUCTION_CREDITS_REQUIRED } from '@/shared/contracts/director-credit-resume';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('rejects an invalid plan without submitting or generating', async () => {
  const fetcher = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({ data: null })
  );
  vi.stubGlobal('fetch', fetcher);
  render(<StudioEpisodePreparation storyId="story" />, { wrapper: IntlWrapper });
  const file = new File(['{}'], 'plan.json', { type: 'application/json' });
  fireEvent.change(screen.getByLabelText('Episode production plan'), {
    target: { files: [file] },
  });
  await screen.findByRole('alert');
  expect(screen.queryByText('Save and produce complete episode')).toBeNull();
  expect(fetcher.mock.calls.every((call) => call.length === 1)).toBe(true);
});
it('fails closed when saved data is malformed', async () => {
  const fetcher = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({ data: { state: 'running', manifest: {} } })
  );
  vi.stubGlobal('fetch', fetcher);
  render(<StudioEpisodePreparation storyId="story" />, { wrapper: IntlWrapper });
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toContain(
      'saved episode plan'
    )
  );
  expect(
    fetcher.mock.calls.filter(([url]) =>
      String(url).includes('/episode-preparation')
    )
  ).toHaveLength(1);
  expect(screen.queryByText('Save and produce complete episode')).toBeNull();
});

it('lets a normal user upload references and recast without editing JSON', async () => {
  const saved = {
    id: 'dep_1',
    inputHash: 'a'.repeat(64),
    state: 'failed',
    error: 'Preview rejected by the owner',
    runId: null,
    manifest: {
      schemaVersion: 1,
      requestKey: 'episode-1',
      entities: [
        {
          key: 'lead',
          entityId: 'actor',
          name: 'Lead',
          kind: 'character',
          description: 'Adult lead',
          locale: 'zh-CN',
          appearances: [
            { key: 'look', description: 'Formal coat', prompt: 'adult lead' },
          ],
        },
        {
          key: 'rival',
          entityId: 'rival-actor',
          name: 'Rival',
          kind: 'character',
          description: 'Adult rival',
          locale: 'zh-CN',
          appearances: [
            { key: 'look', description: 'Dark suit', prompt: 'adult rival' },
          ],
        },
      ],
      scenes: [{ key: 'scene', sceneId: 'scene', description: 'scene' }],
      shots: [
        {
          key: 'one',
          shotId: 'shot',
          scene: 'scene',
          title: 'Shot',
          cast: [
            { entity: 'lead', appearance: 'look' },
            { entity: 'rival', appearance: 'look' },
          ],
          location: null,
          props: [],
          camera: {
            framing: 'close-up',
            angle: 'eye level',
            movement: 'static',
          },
          action: 'A quiet reaction',
          sourceDurationMs: 5000,
          editDurationMs: 2000,
        },
      ],
      dialogue: [],
      production: {
        imageModelSlug: 'seedream-4.0',
        videoModelSlug: 'minimax-h3-max',
        resolution: '720p',
        budgetLimit: 44000,
        autoReview: { budgetUsd: 10, maxReworksPerStage: 2 },
        lipsyncModelSlug: 'kling-lipsync-v1',
        subtitles: true,
      },
    },
    progress: {},
  };
  const fetcher = vi.fn(
    async (url: string, init?: RequestInit): Promise<Response> => {
      if (url === '/api/storage/upload-image')
        return Response.json({
          code: 0,
          data: { urls: ['https://media.test/ref.png'] },
        });
      if (url.startsWith('/api/assets/uploads')) {
        return Response.json({
          data: {
            items: [
              {
                id: 'hist-1',
                url: 'https://media.test/history.png',
                contentType: 'image/png',
                createdAt: 1,
              },
            ],
            nextCursor: null,
          },
        });
      }
      if (init?.method === 'PATCH')
        return Response.json({ data: { ...saved, state: 'preparing' } });
      return Response.json({ data: saved });
    }
  );
  vi.stubGlobal('fetch', fetcher);
  render(<StudioEpisodePreparation storyId="story" />, { wrapper: IntlWrapper });
  await screen.findByText('Recast a character from your own visual reference');
  fireEvent.change(screen.getByLabelText('Character to recast'), {
    target: { value: 'lead' },
  });
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files: [new File(['x'], 'ref.png', { type: 'image/png' })] },
  });
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      '/api/storage/upload-image',
      expect.objectContaining({ method: 'POST' })
    )
  );
  const uploadCall = fetcher.mock.calls.find(
    ([url]) => url === '/api/storage/upload-image'
  );
  // Ownership is proven from the upload history row, so the uploader must
  // opt in explicitly (the default route does not record history).
  expect(
    ((uploadCall![1] as RequestInit).body as FormData).get('history')
  ).toBe('1');
  const pick = await screen.findByLabelText('Use upload hist-1');
  fireEvent.click(pick);
  await waitFor(() => expect(pick.getAttribute('aria-pressed')).toBe('true'));
  fireEvent.change(screen.getByLabelText('Recast visual direction'), {
    target: { value: 'Cinematic adult lead matching the reference' },
  });
  await waitFor(() =>
    expect(
      document.querySelector('img[src="https://media.test/ref.png"]')
    ).toBeTruthy()
  );
  fireEvent.click(screen.getByText('Add character to this recast'));
  await screen.findByText('Characters in this revision (1)');

  // The second main character carries its own reference and direction but
  // joins the same atomic recast revision.
  fireEvent.change(screen.getByLabelText('Character to recast'), {
    target: { value: 'rival' },
  });
  fireEvent.change(document.querySelector('input[type="file"]')!, {
    target: { files: [new File(['y'], 'rival.png', { type: 'image/png' })] },
  });
  await waitFor(() =>
    expect(
      fetcher.mock.calls.filter(([url]) => url === '/api/storage/upload-image')
    ).toHaveLength(2)
  );
  fireEvent.change(screen.getByLabelText('Recast visual direction'), {
    target: { value: 'Cinematic adult rival matching the reference' },
  });
  fireEvent.click(screen.getByText('Add character to this recast'));
  await screen.findByText('Characters in this revision (2)');

  fireEvent.click(
    screen.getByText('Recast 2 characters within the saved episode budget')
  );
  await waitFor(() => {
    const patch = fetcher.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === 'PATCH'
    );
    expect(patch).toBeTruthy();
    const body = JSON.parse((patch![1] as RequestInit).body as string);
    expect(body.action).toBe('recast_character');
    expect(body.requestId).toMatch(/^[a-zA-Z0-9_-]{8,100}$/);
    expect(body.characters).toHaveLength(2);
    expect(body.characters[0]).toMatchObject({
      entityKey: 'lead',
      referenceUrls: [
        'https://media.test/ref.png',
        'https://media.test/history.png',
      ],
    });
    expect(body.characters[1]).toMatchObject({
      entityKey: 'rival',
      referenceUrls: ['https://media.test/ref.png'],
    });
  });
});

it('resumes a paused visual review with the current recast revision and plain product copy', async () => {
  const manifest = {
    schemaVersion: 1,
    requestKey: 'episode-1',
    entities: [
      {
        key: 'lead',
        entityId: 'actor',
        name: 'Lead',
        kind: 'character',
        description: 'Adult lead',
        locale: 'zh-CN',
        appearances: [
          { key: 'look', description: 'Formal coat', prompt: 'adult lead' },
        ],
      },
    ],
    scenes: [{ key: 'scene', sceneId: 'scene', description: 'scene' }],
    shots: [
      {
        key: 'one',
        shotId: 'shot',
        scene: 'scene',
        title: 'Shot',
        cast: [{ entity: 'lead', appearance: 'look' }],
        location: null,
        props: [],
        camera: {
          framing: 'close-up',
          angle: 'eye level',
          movement: 'static',
        },
        action: 'A quiet reaction',
        sourceDurationMs: 5000,
        editDurationMs: 2000,
      },
    ],
    dialogue: [],
    production: {
      imageModelSlug: 'seedream-4.0',
      videoModelSlug: 'minimax-h3-max',
      resolution: '720p',
      budgetLimit: 44000,
      autoReview: { budgetUsd: 10, maxReworksPerStage: 2 },
      lipsyncModelSlug: 'kling-lipsync-v1',
      subtitles: true,
    },
  };
  const saved = {
    id: 'dep_1',
    inputHash: 'a'.repeat(64),
    state: 'failed',
    error: 'The visual review did not return usable results.',
    runId: null,
    manifest,
    progress: {
      recast: {
        revision: 2,
        requestId: 'recast-2',
        hash: 'recast-hash',
        requestedAt: '2026-10-20T13:00:00.000Z',
        characters: {
          lead: {
            appearanceKey: 'look',
            referenceUrls: ['https://media.test/face.png'],
            styleBrief: 'cinematic adult lead',
            candidateCount: 1,
            candidates: [
              {
                index: 0,
                jobId: 'candidate-job',
                url: 'https://media.test/candidate-0.png',
              },
            ],
            reviews: {
              '0:primary': {
                phase: 'primary',
                model: 'qwen/qwen3.8-omni-flash',
                status: 'unknown',
                reservedUsd: 0.2,
                startedAt: 1,
                request: {
                  phase: 'primary',
                  model: 'qwen/qwen3.8-omni-flash',
                  sourceHash: 'source',
                  candidateUrl: 'https://media.test/candidate-0.png',
                  referenceUrls: ['https://media.test/face.png'],
                  prompt: 'prompt',
                  maxTokens: 2400,
                  reservedUsd: 0.2,
                  providerTag: 'alibaba',
                  responseFormat: { type: 'json_schema' },
                  provider: { only: ['alibaba'], order: ['alibaba'] },
                },
                receipt: {
                  httpStatus: 200,
                  body: { id: 'gen-review-1' },
                  at: '2026-10-20T13:15:07.678Z',
                },
              },
            },
          },
        },
      },
    },
  };
  const fetcher = vi.fn(
    async (_url: string, init?: RequestInit): Promise<Response> => {
      if (init?.method === 'PATCH')
        return Response.json({
          data: {
            ...saved,
            state: 'preparing',
            error: null,
            recovery: {
              status: 'retry_authorized',
              recovered: [],
              authorized: ['lead:0:primary'],
              blocked: [],
              message:
                'Keeping the current candidates. The visual review will run once more within the saved limit.',
            },
          },
        });
      return Response.json({ data: saved });
    }
  );
  vi.stubGlobal('fetch', fetcher);
  render(<StudioEpisodePreparation storyId="story" />, { wrapper: IntlWrapper });
  const explanation = await screen.findByText(
    'A review did not return usable results. Keep these candidates and retry the review once within the saved limit.'
  );
  expect(explanation).toBeTruthy();
  expect(
    screen.queryByText(
      /HTTP-success|schema echo|JSON-object|transport-unknown/i
    )
  ).toBeNull();
  expect(
    screen.queryByText('Recover unusable visual review (one corrected attempt)')
  ).toBeNull();

  fireEvent.click(screen.getByText('Resume visual review'));
  await waitFor(() => {
    const patch = fetcher.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === 'PATCH'
    );
    expect(patch).toBeTruthy();
    const body = JSON.parse((patch![1] as RequestInit).body as string);
    expect(body).toEqual({
      action: 'recover_reviews',
      expectedHash: 'a'.repeat(64),
      expectedRevision: 2,
    });
  });
  expect((await screen.findByRole('status')).textContent).toContain(
    'Keeping the current candidates.'
  );
});

const costumeManifest = () => ({
  schemaVersion: 1,
  requestKey: 'episode-1',
  entities: [
    {
      key: 'gu',
      entityId: 'actor',
      name: 'Gu',
      kind: 'character',
      description: 'Adult lead',
      locale: 'zh-CN',
      appearances: [
        { key: 'look', description: 'Formal coat', prompt: 'adult lead' },
        {
          key: 'dress',
          description: 'The exact blue dress from the script',
          prompt: 'adult lead in the exact blue dress',
        },
      ],
    },
  ],
  scenes: [{ key: 'scene', sceneId: 'scene', description: 'scene' }],
  shots: [
    {
      key: 'one',
      shotId: 'shot',
      scene: 'scene',
      title: 'Shot',
      cast: [{ entity: 'gu', appearance: 'look' }],
      location: null,
      props: [],
      camera: { framing: 'close-up', angle: 'eye level', movement: 'static' },
      action: 'A quiet reaction',
      sourceDurationMs: 5000,
      editDurationMs: 2000,
    },
  ],
  dialogue: [],
  production: {
    imageModelSlug: 'seedream-4.0',
    videoModelSlug: 'minimax-h3-max',
    resolution: '720p',
    budgetLimit: 44000,
    autoReview: { budgetUsd: 10, maxReworksPerStage: 2 },
    lipsyncModelSlug: 'kling-lipsync-v1',
    subtitles: true,
  },
});

const costumeReview = (fail = false) => ({
  phase: fail ? 'secondary' : 'primary',
  model: fail ? 'google/gemini-4-argon' : 'qwen/qwen3.8-omni-flash',
  status: 'complete',
  reservedUsd: 0.2,
  costUsd: 0.05,
  startedAt: 1,
  report: {
    accessedMedia: true,
    score: fail ? 5 : 9,
    summary: fail ? 'tearful cheeks' : 'matches',
    checks: Object.fromEntries(
      [
        'age',
        'referenceStyle',
        'presence',
        'identity',
        'multiView',
        'physique',
        'wardrobe',
      ].map((key) => [
        key,
        fail && key === 'referenceStyle'
          ? { result: 'fail', notes: 'visible tear streaks on the cheek' }
          : { result: 'pass', notes: 'visible evidence' },
      ])
    ),
  },
});

function costumeSaved(overrides: Record<string, unknown> = {}) {
  return {
    id: 'dep_1',
    inputHash: 'a'.repeat(64),
    state: 'failed',
    error:
      'Costume “dress” for Gu did not pass every visual check (identity, wardrobe or media access). No version was saved.',
    runId: null,
    manifest: costumeManifest(),
    progress: {
      recast: {
        revision: 2,
        requestId: 'recast-2',
        hash: 'recast-hash',
        requestedAt: '2026-10-20T13:00:00.000Z',
        characters: {
          gu: {
            appearanceKey: 'look',
            referenceUrls: ['https://media.test/face.png'],
            styleBrief: 'cinematic adult lead',
            candidateCount: 1,
            candidates: [
              {
                index: 1,
                jobId: 'selected-job',
                url: 'https://media.test/selected-face.png',
              },
            ],
            reviews: {
              '1:primary': costumeReview(),
              '1:secondary': costumeReview(),
            },
            selection: {
              candidateIndex: 1,
              score: 9,
              reason: 'Both independent reviews passed every visual check.',
              selectedAt: 1,
            },
            failedReason:
              'Costume “dress” for Gu did not pass every visual check (identity, wardrobe or media access). No version was saved.',
            appearances: {
              dress: {
                key: 'dress',
                jobId: 'dress-old-job',
                url: 'https://media.test/dress-old.png',
                reviews: {
                  primary: costumeReview(),
                  secondary: costumeReview(true),
                },
                failedReason:
                  'Costume “dress” for Gu did not pass every visual check (identity, wardrobe or media access). No version was saved.',
                ...overrides,
              },
            },
          },
        },
      },
    },
  };
}

it('shows a failed look and repairs it without a JSON editor', async () => {
  const saved = costumeSaved();
  const fetcher = vi.fn(
    async (_url: string, init?: RequestInit): Promise<Response> => {
      if (init?.method === 'PATCH')
        return Response.json({
          data: {
            ...saved,
            state: 'preparing',
            error: null,
            costumeRework: {
              status: 'authorized',
              message:
                'Repairing this look with a new image (attempt 1 of 2). The selected face, other looks and all earlier costs are kept.',
              entityKey: 'gu',
              appearanceKey: 'dress',
              attempt: 1,
              maxAttempts: 2,
            },
          },
        });
      return Response.json({ data: saved });
    }
  );
  vi.stubGlobal('fetch', fetcher);
  render(<StudioEpisodePreparation storyId="story" />, { wrapper: IntlWrapper });
  await screen.findByText(/Look “dress”/);
  expect(screen.getByText('Repair stopped · 0 of 2 repairs used')).toBeTruthy();
  expect(screen.getByText('Failed: referenceStyle')).toBeTruthy();
  expect(screen.queryByAltText('dress earlier look 1')).toBeNull();
  expect(
    screen.queryByText(
      /HTTP-success|schema echo|JSON-object|transport-unknown/i
    )
  ).toBeNull();

  fireEvent.click(screen.getByText('Repair this look'));
  await waitFor(() => {
    const patch = fetcher.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === 'PATCH'
    );
    expect(patch).toBeTruthy();
    expect(JSON.parse((patch![1] as RequestInit).body as string)).toEqual({
      action: 'repair_costume',
      expectedHash: 'a'.repeat(64),
      expectedRevision: 2,
      entityKey: 'gu',
      appearanceKey: 'dress',
    });
  });
  expect((await screen.findByRole('status')).textContent).toContain(
    'attempt 1 of 2'
  );
});

it('shows the truthful repair limit without offering another paid attempt', async () => {
  const saved = costumeSaved({
    imageReworks: 2,
    history: [
      {
        index: 0,
        jobId: 'dress-first',
        url: 'https://media.test/dress-first.png',
        reviews: {
          primary: costumeReview(),
          secondary: costumeReview(true),
        },
        archivedAt: 1,
      },
      {
        index: 1,
        jobId: 'dress-second',
        url: 'https://media.test/dress-second.png',
        reviews: {
          primary: costumeReview(),
          secondary: costumeReview(true),
        },
        archivedAt: 2,
      },
    ],
  });
  const fetcher = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({ data: saved })
  );
  vi.stubGlobal('fetch', fetcher);
  render(<StudioEpisodePreparation storyId="story" />, { wrapper: IntlWrapper });
  await screen.findByText(/Look “dress”/);
  expect(screen.getByText('Repair stopped · 2 of 2 repairs used')).toBeTruthy();
  expect(
    screen.getByText(
      'Repair limit reached. The selected face, earlier looks and all costs are saved.'
    )
  ).toBeTruthy();
  expect(screen.queryByText('Repair this look')).toBeNull();
  expect(screen.getByAltText('dress earlier look 1')).toBeTruthy();
  expect(screen.getByAltText('dress earlier look 2')).toBeTruthy();
});

it('shows a credit-paused pending look as paused, never as repairing', async () => {
  const saved = costumeSaved({
    reworkAuthorizedAt: 1,
    imageReworks: 1,
    reviews: {},
    failedReason: undefined,
  });
  saved.error = PRODUCTION_CREDITS_REQUIRED;
  const fetcher = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({ data: saved })
  );
  vi.stubGlobal('fetch', fetcher);
  render(<StudioEpisodePreparation storyId="story" />, { wrapper: IntlWrapper });
  await screen.findByText(/Look “dress”/);
  expect(screen.queryByText(/Repairing look/)).toBeNull();
  expect(screen.queryByText('Generating look')).toBeNull();
  expect(screen.getByText('Repair paused')).toBeTruthy();
  expect(
    screen.getByText(
      /Look repair paused for credits\. The selected face, earlier looks and all costs are saved\./
    )
  ).toBeTruthy();
  expect(screen.queryByText('Repair this look')).toBeNull();
});

it('saves a face-preserving look version as a draft, then starts it explicitly without a JSON editor', async () => {
  const brief =
    'Opaque cream knee-length dress with a plain round neckline and no coat.';
  const initial = costumeSaved({
    imageReworks: 2,
    qualityFailure: true,
    history: [
      {
        index: 0,
        jobId: 'dress-first',
        url: 'https://media.test/dress-first.png',
        reviews: {
          primary: costumeReview(),
          secondary: costumeReview(true),
        },
        archivedAt: 1,
      },
      {
        index: 1,
        jobId: 'dress-second',
        url: 'https://media.test/dress-second.png',
        reviews: {
          primary: costumeReview(),
          secondary: costumeReview(true),
        },
        archivedAt: 2,
      },
    ],
  });
  const withDraft = JSON.parse(JSON.stringify(initial));
  withDraft.progress.recast.characters.gu.appearances.dress.draft = {
    version: 2,
    requestId: 'save-version-2',
    brief,
    savedAt: 3,
    allowance: 2,
    identity: {
      candidateIndex: 1,
      jobId: 'selected-job',
      url: 'https://media.test/selected-face.png',
    },
  };
  const started = JSON.parse(JSON.stringify(withDraft));
  started.state = 'preparing';
  started.error = null;
  const startedDress = started.progress.recast.characters.gu.appearances.dress;
  const oldDress = JSON.parse(
    JSON.stringify(initial.progress.recast.characters.gu.appearances.dress)
  );
  delete startedDress.draft;
  startedDress.version = 2;
  startedDress.brief = brief;
  startedDress.startRequestId = 'start-version-2';
  startedDress.startDraftRequestId = 'save-version-2';
  startedDress.url = undefined;
  startedDress.reviews = {};
  startedDress.versionHistory = [
    {
      version: 1,
      status: 'failed',
      savedAt: 1,
      requestId: 'original',
      startRequestId: 'original-start',
      allowance: 2,
      identity: {
        candidateIndex: 1,
        jobId: 'selected-job',
        url: 'https://media.test/selected-face.png',
        revision: 2,
        reviewKeys: ['1:primary', '1:secondary'],
      },
      state: oldDress,
    },
  ];

  let current = initial;
  const fetcher = vi.fn(
    async (_url: string, init?: RequestInit): Promise<Response> => {
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body));
        if (body.action === 'save_costume_version') {
          expect(body).toMatchObject({
            expectedHash: 'a'.repeat(64),
            expectedRevision: 2,
            expectedVersion: 1,
            entityKey: 'gu',
            appearanceKey: 'dress',
            brief,
            identity: {
              candidateIndex: 1,
              jobId: 'selected-job',
              url: 'https://media.test/selected-face.png',
            },
          });
          expect(body.requestId).toMatch(/^[a-zA-Z0-9_-]{8,100}$/);
          current = {
            ...withDraft,
            costumeVersion: {
              status: 'draft_saved',
              version: 2,
              allowance: 2,
              used: 0,
              message:
                'Costume version 2 saved as a draft. Saving did not generate, submit or charge.',
            },
          };
          return Response.json({ data: current });
        }
        if (body.action === 'start_costume_version') {
          expect(body).toMatchObject({
            expectedHash: 'a'.repeat(64),
            expectedRevision: 2,
            entityKey: 'gu',
            appearanceKey: 'dress',
            version: 2,
            draftRequestId: 'save-version-2',
            identity: {
              candidateIndex: 1,
              jobId: 'selected-job',
              url: 'https://media.test/selected-face.png',
            },
          });
          expect(body.requestId).toMatch(/^[a-zA-Z0-9_-]{8,100}$/);
          current = {
            ...started,
            costumeVersion: {
              status: 'started',
              version: 2,
              allowance: 2,
              used: 0,
              message:
                'Costume version 2 started. Only this look will be generated.',
            },
          };
          return Response.json({ data: current });
        }
        if (body.action === 'resume')
          throw new Error('The panel must not resume as a side effect.');
        throw new Error(`Unexpected action ${body.action}`);
      }
      return Response.json({ data: current });
    }
  );
  vi.stubGlobal('fetch', fetcher);
  render(<StudioEpisodePreparation storyId="story" />, { wrapper: IntlWrapper });
  await screen.findByText(/Look “dress”/);
  expect(screen.getByText(/Look version 1 · 2 of 2 repairs used/)).toBeTruthy();
  expect(screen.queryByText('Start costume version')).toBeNull();

  const editor = screen.getByLabelText(
    'New costume brief for dress'
  ) as HTMLTextAreaElement;
  fireEvent.change(editor, { target: { value: brief } });
  expect(screen.getByText('Cancel local draft')).toBeTruthy();
  fireEvent.click(screen.getByText('Cancel local draft'));
  expect(editor.value).toBe('');
  expect(
    fetcher.mock.calls.filter(([, init]) => init?.method === 'PATCH')
  ).toHaveLength(0);

  fireEvent.change(editor, { target: { value: brief } });
  fireEvent.click(screen.getByText('Save new look version'));
  await waitFor(() => {
    const patches = fetcher.mock.calls.filter(
      ([, init]) => init?.method === 'PATCH'
    );
    expect(patches).toHaveLength(1);
    expect(JSON.parse(String(patches[0][1]!.body)).action).toBe(
      'save_costume_version'
    );
  });
  expect(await screen.findByText('Version 2 saved · not started')).toBeTruthy();
  expect((await screen.findByRole('status')).textContent).toContain(
    'saved as a draft'
  );
  expect(screen.getByText('Start costume version')).toBeTruthy();
  expect(screen.queryByText('Repair this look')).toBeNull();

  // Reloading the page (a fresh render + GET) keeps the server-saved draft.
  cleanup();
  render(<StudioEpisodePreparation storyId="story" />, { wrapper: IntlWrapper });
  await screen.findByText(/Look “dress”/);
  expect(screen.getByText('Version 2 saved · not started')).toBeTruthy();
  expect(screen.getByText(brief)).toBeTruthy();
  expect(screen.getByText('Start costume version')).toBeTruthy();

  fireEvent.click(screen.getByText('Start costume version'));
  await waitFor(() => {
    const patches = fetcher.mock.calls.filter(
      ([, init]) => init?.method === 'PATCH'
    );
    expect(patches).toHaveLength(2);
    expect(JSON.parse(String(patches[1][1]!.body))).toMatchObject({
      action: 'start_costume_version',
      version: 2,
      draftRequestId: 'save-version-2',
    });
  });
  expect((await screen.findByRole('status')).textContent).toContain(
    'Only this look will be generated'
  );
  expect(
    screen.getByText(/Version 1 · failed · 2 of 2 repairs used/)
  ).toBeTruthy();
  expect(screen.getByAltText('dress version 1 look')).toBeTruthy();
  expect(
    fetcher.mock.calls.some(([url]) => String(url).includes('resume'))
  ).toBe(false);
});

it('keeps version editor text, validity and payload scoped to the exact character and look', async () => {
  const dressBrief =
    'Opaque cream knee-length dress with a plain round neckline.';
  const coatBrief =
    'Structured charcoal wool coat over the approved cream dress, no tears.';
  const saved = costumeSaved({ imageReworks: 2, qualityFailure: true });
  saved.manifest.entities[0].appearances.push({
    key: 'coat',
    description: 'Grey coat',
    prompt: 'adult lead in a grey coat',
  });
  (saved.progress.recast.characters.gu.appearances as any).coat = {
    key: 'coat',
    jobId: 'coat-job',
    url: 'https://media.test/coat.png',
    reviews: {
      primary: costumeReview(),
      secondary: costumeReview(true),
    },
    imageReworks: 2,
    candidateIndex: 2,
    qualityFailure: true,
    failedReason:
      'Costume “coat” for Gu still failed the visual checks after 2 repairs.',
  };
  const patches: any[] = [];
  const fetcher = vi.fn(
    async (_url: string, init?: RequestInit): Promise<Response> => {
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body));
        patches.push(body);
        return Response.json({
          data: {
            ...saved,
            costumeVersion: {
              status: 'draft_saved',
              version: 2,
              allowance: 2,
              used: 0,
              message: 'Costume version 2 saved as a draft.',
            },
          },
        });
      }
      return Response.json({ data: saved });
    }
  );
  vi.stubGlobal('fetch', fetcher);
  render(<StudioEpisodePreparation storyId="story" />, { wrapper: IntlWrapper });
  await screen.findByText(/Look “dress”/);
  await screen.findByText(/Look “coat”/);

  const dressEditor = screen.getByLabelText(
    'New costume brief for dress'
  ) as HTMLTextAreaElement;
  const coatEditor = screen.getByLabelText(
    'New costume brief for coat'
  ) as HTMLTextAreaElement;
  fireEvent.change(dressEditor, { target: { value: dressBrief } });

  // Blank coat editor must not inherit dress's text, validity or payload.
  expect(coatEditor.value).toBe('');
  const coatSave = screen
    .getAllByText('Save new look version')[1]
    .closest('button') as HTMLButtonElement;
  expect(coatSave.disabled).toBe(true);
  fireEvent.click(coatSave);
  expect(patches).toHaveLength(0);

  // Switching to coat and typing keeps dress text scoped independently.
  fireEvent.change(coatEditor, { target: { value: coatBrief } });
  expect(dressEditor.value).toBe(dressBrief);
  const coatSaveReady = screen
    .getAllByText('Save new look version')[1]
    .closest('button') as HTMLButtonElement;
  expect(coatSaveReady.disabled).toBe(false);
  fireEvent.click(coatSaveReady);
  await waitFor(() => expect(patches).toHaveLength(1));
  expect(patches[0]).toMatchObject({
    action: 'save_costume_version',
    entityKey: 'gu',
    appearanceKey: 'coat',
    expectedVersion: 1,
    brief: coatBrief,
    identity: {
      candidateIndex: 1,
      jobId: 'selected-job',
      url: 'https://media.test/selected-face.png',
    },
  });
});

it('shows the saved non-2 repair allowance instead of a hardcoded 2-of-2', async () => {
  const saved = costumeSaved({
    imageReworks: 1,
    qualityFailure: true,
    history: [
      {
        index: 0,
        jobId: 'dress-first',
        url: 'https://media.test/dress-first.png',
        reviews: {
          primary: costumeReview(),
          secondary: costumeReview(true),
        },
        archivedAt: 1,
      },
    ],
  });
  saved.manifest.production.autoReview.maxReworksPerStage = 1;
  const fetcher = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json({ data: saved })
  );
  vi.stubGlobal('fetch', fetcher);
  render(<StudioEpisodePreparation storyId="story" />, { wrapper: IntlWrapper });
  await screen.findByText(/Look “dress”/);
  expect(screen.getByText(/Look version 1 · 1 of 1 repairs used/)).toBeTruthy();
  expect(screen.getByText(/all 1-of-1 repair records/)).toBeTruthy();
  expect(screen.getByText('Save new look version')).toBeTruthy();
});

vi.mock('@/shared/blocks/studio/studio-copy', () => ({ useStudioCopy: () => (text: string) => text }));
