// @vitest-environment happy-dom
import React from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CreativeEntityVersionEditor } from '@/shared/blocks/creative-entity/creative-entity-version-editor';
import { DirectorShotSpecEditor } from '@/shared/blocks/director/director-shot-spec-editor';
import type { CreativeEntity } from '@/shared/contracts/creative-entities';
import type { DirectorShot } from '@/shared/contracts/director';
import type {
  CreativeEntityVersion,
  DirectorShotSpecRevision,
} from '@/shared/contracts/director-shot-spec';

vi.mock('@/shared/components/ui/dialog', () => ({
  Dialog: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  DialogContent: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  DialogTitle: ({ children }: { children: React.ReactNode }) => (
    <h2>{children}</h2>
  ),
  DialogDescription: ({ children }: { children: React.ReactNode }) => (
    <p>{children}</p>
  ),
}));
vi.mock('@/shared/blocks/audio-suite/voice-select-dialog', () => ({
  VoiceSelectDialog: ({
    open,
    onSelect,
    onClose,
  }: {
    open: boolean;
    onSelect: (voice: unknown) => void;
    onClose: () => void;
  }) =>
    open ? (
      <button
        onClick={() => {
          onSelect({
            id: 'provider-voice',
            assetId: 'owned-voice',
            name: 'Alice custom',
          });
          onClose();
        }}
      >
        Select saved Alice voice
      </button>
    ) : null,
}));

const alice: CreativeEntity = {
  id: 'alice',
  kind: 'character',
  name: 'Alice',
  description: 'Detective with short black hair',
  thumbUrl: 'https://media.example.com/alice-front.png',
  refs: [
    'https://media.example.com/alice-front.png',
    'https://media.example.com/alice-side.png',
  ],
  backgroundStory: null,
  voiceId: null,
  voiceName: null,
  voiceAssetId: null,
  characterSource: null,
  world: null,
  createdAt: 1,
};
const original: CreativeEntityVersion = {
  id: 'alice-v1',
  entityId: alice.id,
  revision: 1,
  createdAt: 1,
  spec: {
    schemaVersion: 1,
    identity: {
      description: 'Original Alice',
      distinguishingFeatures: 'Scar above eyebrow',
    },
    appearances: [
      {
        id: 'coat',
        name: 'Blue coat',
        description: 'Navy wool coat',
        referenceViews: [
          { id: 'front', angle: 'front', url: alice.refs[0] },
          { id: 'side', angle: 'side', url: alice.refs[1] },
        ],
      },
    ],
    voices: [],
  },
};
const latest: CreativeEntityVersion = {
  ...original,
  id: 'alice-v2',
  revision: 2,
  createdAt: 2,
  spec: {
    ...original.spec,
    identity: { ...original.spec.identity, description: 'Current Alice' },
  },
};
const emptyShot: DirectorShot = {
  id: 'shot',
  sceneId: 'scene',
  order: 'a0',
  title: 'At the door',
  activeVersionId: null,
  versions: [],
};
let currentShot: DirectorShotSpecRevision | null;
let assetVersions: CreativeEntityVersion[];
let currentAssetId: string | null;
let saveFailure: 'conflict' | 'server' | null;
let writes: { url: string; body: any }[];
let reads: string[];
const envelope = (data: unknown) => Response.json({ success: true, data });

beforeEach(() => {
  currentShot = null;
  assetVersions = [latest, original];
  currentAssetId = latest.id;
  saveFailure = null;
  writes = [];
  reads = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH' || init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        writes.push({ url, body });
        if (saveFailure)
          return Response.json(
            {
              success: false,
              error: {
                code: saveFailure === 'conflict' ? 'conflict' : 'internal',
                message:
                  saveFailure === 'conflict'
                    ? 'Version changed'
                    : 'Could not save this version. Try again.',
              },
            },
            { status: saveFailure === 'conflict' ? 409 : 500 }
          );
        if (url.includes('/shots/')) {
          currentShot = {
            id: `shot-v${(currentShot?.revision ?? 0) + 1}`,
            shotId: emptyShot.id,
            revision: (currentShot?.revision ?? 0) + 1,
            spec: body.spec,
            createdAt: 10,
          };
          return envelope(currentShot);
        }
        const version = {
          id: 'alice-v3',
          entityId: alice.id,
          revision: 3,
          spec: body.spec,
          createdAt: 3,
        };
        assetVersions = [version, ...assetVersions];
        currentAssetId = version.id;
        return envelope(version);
      }
      reads.push(url);
      if (url.includes('/shots/'))
        return envelope({
          current: currentShot,
          versions: currentShot ? [currentShot] : [],
        });
      return envelope({
        currentRevisionId: currentAssetId,
        versions: assetVersions,
      });
    })
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function showShot() {
  return render(
    <DirectorShotSpecEditor
      shot={emptyShot}
      sceneShots={[emptyShot]}
      entities={[alice]}
      aspectRatio="9:16"
      onClose={() => {}}
    />
  );
}
async function loadedShot() {
  await waitFor(() =>
    expect(
      (screen.getByLabelText('Add character') as HTMLSelectElement).disabled
    ).toBe(false)
  );
  await waitFor(() =>
    expect(
      (
        screen.getByRole('button', {
          name: 'Save shot specification',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(false)
  );
}
function action(value: string) {
  fireEvent.change(screen.getByLabelText('Action'), { target: { value } });
}

describe('shot production specification', () => {
  it('saves a frozen cast version and chosen view before any frame exists, then restores it on reopen', async () => {
    const view = showShot();
    await loadedShot();
    fireEvent.change(screen.getByLabelText('Add character'), {
      target: { value: alice.id },
    });
    fireEvent.change(screen.getByLabelText('Alice version'), {
      target: { value: original.id },
    });
    fireEvent.click(screen.getByLabelText('Alice reference 1'));
    action('Alice opens the door and looks left.');
    fireEvent.change(screen.getByLabelText('Starting frame state'), {
      target: { value: 'Alice stands still beside the closed door.' },
    });
    fireEvent.change(screen.getByLabelText('Camera movement'), {
      target: { value: 'Slow push in' },
    });
    fireEvent.change(screen.getByLabelText('Duration (seconds)'), {
      target: { value: '7.5' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Save shot specification' })
    );
    await waitFor(() =>
      expect(screen.getByText('Version 1 saved.')).toBeTruthy()
    );
    expect(writes).toHaveLength(1);
    expect(writes[0].body).toMatchObject({
      baseRevisionId: null,
      spec: {
        cast: [
          {
            entityId: 'alice',
            entityVersionId: 'alice-v1',
            appearanceId: 'coat',
            referenceViewIds: ['side'],
          },
        ],
        action: 'Alice opens the door and looks left.',
        initialState: 'Alice stands still beside the closed door.',
        targetDurationMs: 7500,
        aspectRatio: '9:16',
        camera: { movement: 'Slow push in' },
        continuity: { mode: 'independent' },
      },
    });
    view.unmount();
    showShot();
    await waitFor(() =>
      expect(
        (screen.getByLabelText('Alice version') as HTMLSelectElement).value
      ).toBe(original.id)
    );
    expect(
      (screen.getByLabelText('Alice reference 1') as HTMLInputElement).checked
    ).toBe(false);
    expect((screen.getByLabelText('Action') as HTMLTextAreaElement).value).toBe(
      'Alice opens the door and looks left.'
    );
    expect(
      (screen.getByLabelText('Starting frame state') as HTMLTextAreaElement)
        .value
    ).toBe('Alice stands still beside the closed door.');
  });

  it('preserves a conflicting draft, blocks another save, and requires explicit discard to load the remote revision', async () => {
    showShot();
    await loadedShot();
    action('My unsaved action');
    saveFailure = 'conflict';
    fireEvent.click(
      screen.getByRole('button', { name: 'Save shot specification' })
    );
    await waitFor(() =>
      expect(screen.getByText(/Another edit was saved/)).toBeTruthy()
    );
    expect((screen.getByLabelText('Action') as HTMLTextAreaElement).value).toBe(
      'My unsaved action'
    );
    expect(
      (
        screen.getByRole('button', {
          name: 'Save shot specification',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
    currentShot = {
      id: 'remote-v4',
      shotId: emptyShot.id,
      revision: 4,
      createdAt: 4,
      spec: { ...writes[0].body.spec, action: 'The remote action' },
    };
    const readCount = reads.length;
    fireEvent.click(screen.getByRole('button', { name: 'Reload latest' }));
    expect(reads).toHaveLength(readCount);
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect((screen.getByLabelText('Action') as HTMLTextAreaElement).value).toBe(
      'My unsaved action'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Reload latest' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    await waitFor(() =>
      expect(
        (screen.getByLabelText('Action') as HTMLTextAreaElement).value
      ).toBe('The remote action')
    );
    saveFailure = null;
    action('A reviewed change');
    fireEvent.click(
      screen.getByRole('button', { name: 'Save shot specification' })
    );
    await waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1].body.baseRevisionId).toBe('remote-v4');
  });

  it('protects edits during refresh and browser unload, and preserves the draft after a server failure', async () => {
    showShot();
    await loadedShot();
    action('Keep this draft');
    const beforeUnload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(beforeUnload);
    expect(beforeUnload.defaultPrevented).toBe(true);
    const readCount = reads.length;
    fireEvent.click(screen.getByRole('button', { name: 'Reload latest' }));
    expect(reads).toHaveLength(readCount);
    expect((screen.getByLabelText('Action') as HTMLTextAreaElement).value).toBe(
      'Keep this draft'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    saveFailure = 'server';
    fireEvent.click(
      screen.getByRole('button', { name: 'Save shot specification' })
    );
    await waitFor(() =>
      expect(
        screen.getByText('Could not save this version. Try again.')
      ).toBeTruthy()
    );
    expect((screen.getByLabelText('Action') as HTMLTextAreaElement).value).toBe(
      'Keep this draft'
    );
    saveFailure = null;
    fireEvent.click(
      screen.getByRole('button', { name: 'Save shot specification' })
    );
    await waitFor(() =>
      expect(screen.getByText('Version 1 saved.')).toBeTruthy()
    );
    expect(writes[1].body).toEqual(writes[0].body);
    const savedUnload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(savedUnload);
    expect(savedUnload.defaultPrevented).toBe(false);
  });
});

describe('asset version editor', () => {
  it('saves labeled owned references and the saved voice asset identity, and prevents redundant saves', async () => {
    assetVersions = [];
    currentAssetId = null;
    render(<CreativeEntityVersionEditor entity={alice} onClose={() => {}} />);
    await waitFor(() =>
      expect(
        (
          screen.getByRole('button', {
            name: 'Save asset version',
          }) as HTMLButtonElement
        ).disabled
      ).toBe(false)
    );
    expect(
      (screen.getByLabelText('Appearance 1 image 1 angle') as HTMLSelectElement)
        .value
    ).toBe('other');
    fireEvent.change(screen.getByLabelText('Appearance 1 image 1 angle'), {
      target: { value: 'front' },
    });
    fireEvent.change(screen.getByLabelText('Appearance 1 image 2 angle'), {
      target: { value: 'side' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Add language voice' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Choose voice for language 1' })
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Select saved Alice voice' })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save asset version' }));
    await waitFor(() =>
      expect(screen.getByText('Version 3 saved.')).toBeTruthy()
    );
    expect(writes[0].body.baseRevisionId).toBeNull();
    expect(writes[0].body.spec.voices).toEqual([
      { locale: 'en', voiceAssetId: 'owned-voice' },
    ]);
    expect(writes[0].body.spec.appearances[0].referenceViews).toMatchObject([
      { url: alice.refs[0], angle: 'front' },
      { url: alice.refs[1], angle: 'side' },
    ]);
    expect(
      (
        screen.getByRole('button', {
          name: 'Save asset version',
        }) as HTMLButtonElement
      ).disabled
    ).toBe(true);
  });

  it('protects edits when loading history or closing and uses the current revision as the save baseline', async () => {
    const close = vi.fn();
    render(<CreativeEntityVersionEditor entity={alice} onClose={close} />);
    await waitFor(() =>
      expect(
        (screen.getByLabelText('Identity description') as HTMLTextAreaElement)
          .value
      ).toBe('Current Alice')
    );
    fireEvent.change(screen.getByLabelText('Identity description'), {
      target: { value: 'Unfinished identity' },
    });
    fireEvent.change(screen.getByLabelText('Asset version history'), {
      target: { value: original.id },
    });
    expect(
      (screen.getByLabelText('Identity description') as HTMLTextAreaElement)
        .value
    ).toBe('Unfinished identity');
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    fireEvent.change(screen.getByLabelText('Asset version history'), {
      target: { value: original.id },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(
      (screen.getByLabelText('Identity description') as HTMLTextAreaElement)
        .value
    ).toBe('Original Alice');
    fireEvent.click(screen.getByRole('button', { name: 'Save asset version' }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body.baseRevisionId).toBe(latest.id);
    expect(writes[0].body.spec.identity.description).toBe('Original Alice');
  });
});
