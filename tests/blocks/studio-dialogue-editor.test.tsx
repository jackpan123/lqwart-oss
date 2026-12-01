// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  dialogueChangeKind,
  StudioDialogueEditor,
} from '@/shared/blocks/studio/studio-dialogue-editor';
import type { DialogueSnapshot } from '@/shared/contracts/director-dialogue';

vi.mock(
  '@/shared/blocks/creative-entity/creative-entity-version-editor',
  () => ({ CreativeEntityVersionEditor: () => null })
);
const onSaved = vi.fn();
const board = {
  story: { id: 'story' },
  scenes: [{ shots: [{ id: 'shot', title: 'The envelope' }] }],
} as any;
const entities = [{ id: 'maya', kind: 'character', name: 'Maya' }] as any;
const initial = (): DialogueSnapshot => ({
  revision: 3,
  lines: [
    {
      id: 'line',
      shotId: 'shot',
      entityId: 'maya',
      entityVersionId: 'maya-v1',
      locale: 'en',
      text: 'Read the letter.',
      captionText: 'Read the letter.',
      speed: 1,
      offsetMs: 0,
      lipsync: true,
      revisionId: 'line-v1',
      audioRevisionId: 'audio-v1',
      revision: 1,
      voice: {
        provider: 'eleven',
        modelSlug: 'eleven-multilingual-v2',
        providerVoiceId: 'voice-maya',
        entityVersionId: 'maya-v1',
        locale: 'en',
      },
    },
  ],
});
let server: DialogueSnapshot;
let writes: any[];
let reject = false;
beforeEach(() => {
  server = initial();
  writes = [];
  reject = false;
  onSaved.mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('creative-entities'))
        return Response.json({
          success: true,
          data: {
            versions: [1, 2].map((revision) => ({
              id: `maya-v${revision}`,
              entityId: 'maya',
              revision,
              spec: {
                voices: [
                  {
                    locale: 'en',
                    voiceId: `voice-${revision}`,
                    resolved: {
                      provider: 'eleven',
                      modelSlug: 'eleven-multilingual-v2',
                      providerVoiceId: `voice-maya-${revision}`,
                    },
                  },
                ],
              },
            })),
          },
        });
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body));
        writes.push(body);
        if (reject)
          return Response.json(
            {
              success: false,
              error: { message: 'Dialogue changed in another window.' },
            },
            { status: 409 }
          );
        server = {
          revision: 4,
          lines: body.lines.map((line: any) => ({
            ...initial().lines[0],
            ...line,
            revisionId: 'line-v2',
          })),
        };
      }
      return Response.json({ success: true, data: server });
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const mount = async () => {
  render(
    <StudioDialogueEditor board={board} entities={entities} onSaved={onSaved} />
  );
  await waitFor(() =>
    expect(
      (screen.getByLabelText('Line 1 voice version') as HTMLSelectElement).value
    ).toBe('maya-v1')
  );
  await screen.findByText(/voice-maya-1/);
};

it('keeps the frozen character version when a newer version exists and sends only editable fields after explicit confirmation', async () => {
  await mount();
  expect(
    (screen.getByLabelText('Line 1 voice version') as HTMLSelectElement).value
  ).toBe('maya-v1');
  fireEvent.change(screen.getByLabelText('Line 1 text'), {
    target: { value: 'Open the envelope.' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save dialogue' }));
  expect(writes).toHaveLength(0);
  fireEvent.click(
    screen.getByRole('button', { name: 'Confirm dialogue changes' })
  );
  await waitFor(() => expect(writes).toHaveLength(1));
  expect(writes[0]).toMatchObject({
    expectedRevision: 3,
    lines: [{ entityVersionId: 'maya-v1', text: 'Open the envelope.' }],
  });
  expect(writes[0].lines[0]).not.toHaveProperty('voice');
  expect(writes[0].lines[0]).not.toHaveProperty('audioRevisionId');
});

it('labels a subtitle-only edit without claiming it regenerates the voice and keeps the returned audio identity', async () => {
  await mount();
  fireEvent.change(screen.getByLabelText('Line 1 subtitle'), {
    target: { value: 'Please read the letter.' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save dialogue' }));
  expect(screen.getByRole('alertdialog').textContent).toContain(
    'Update placement/subtitles'
  );
  fireEvent.click(
    screen.getByRole('button', { name: 'Confirm dialogue changes' })
  );
  await waitFor(() =>
    expect(onSaved).toHaveBeenLastCalledWith(
      expect.objectContaining({
        revision: 4,
        lines: [expect.objectContaining({ audioRevisionId: 'audio-v1' })],
      })
    )
  );
});

it('preserves a stale draft, blocks another save, and requires an explicit discard to reload', async () => {
  await mount();
  reject = true;
  fireEvent.change(screen.getByLabelText('Line 1 text'), {
    target: { value: 'My unsaved line.' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save dialogue' }));
  fireEvent.click(
    screen.getByRole('button', { name: 'Confirm dialogue changes' })
  );
  await screen.findByRole('alert');
  expect(
    (screen.getByLabelText('Line 1 text') as HTMLTextAreaElement).value
  ).toBe('My unsaved line.');
  fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
  expect(
    (screen.getByRole('button', { name: 'Save dialogue' }) as HTMLButtonElement)
      .disabled
  ).toBe(true);
  fireEvent.click(
    screen.getByRole('button', { name: 'Reload saved dialogue' })
  );
  expect(
    (screen.getByLabelText('Line 1 text') as HTMLTextAreaElement).value
  ).toBe('My unsaved line.');
  fireEvent.click(screen.getByRole('button', { name: 'Discard and reload' }));
  await waitFor(() =>
    expect(
      (screen.getByLabelText('Line 1 text') as HTMLTextAreaElement).value
    ).toBe('Read the letter.')
  );
  expect(writes).toHaveLength(1);
});

it('separates spoken voice changes from caption and offset changes', () => {
  const line = initial().lines[0];
  expect(
    dialogueChangeKind(line, { ...line, captionText: 'Changed subtitle' })
  ).toBe('captions');
  expect(dialogueChangeKind(line, { ...line, offsetMs: 500 })).toBe(
    'placement'
  );
  expect(dialogueChangeKind(line, { ...line, lipsync: false })).toBe(
    'placement'
  );
  expect(
    dialogueChangeKind(line, { ...line, entityVersionId: 'maya-v2' })
  ).toBe('audio');
});

vi.mock('@/shared/blocks/studio/studio-copy', () => ({ useStudioCopy: () => (text: string) => text }));
