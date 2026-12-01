// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { StudioAssets } from '@/shared/blocks/studio/studio-assets';
import {
  studioNodeContent,
  type StudioProjection,
} from '@/shared/blocks/studio/studio-types';
import {
  DirectorBoard,
  DirectorStoryResource,
} from '@/shared/contracts/director';
import { CanvasNode } from '@/shared/contracts/director-canvas';

const source = (): StudioProjection => ({
  board: DirectorBoard.parse({
    story: {
      id: 'story',
      projectId: 'project',
      title: 'Envelope',
      brief: '',
      createdAt: 1,
      updatedAt: 1,
    },
    scenes: ['Lobby', 'Study'].map((description, index) => ({
      id: `scene-${index}`,
      order: String(index),
      description,
      shots: [
        {
          id: `shot-${index}`,
          sceneId: `scene-${index}`,
          order: '0',
          title: null,
          activeVersionId: null,
          versions: [],
        },
      ],
    })),
  }),
  entities: [],
  resources: [],
});
const nodes = (): CanvasNode[] => [
  ...[0, 1].map((index) =>
    CanvasNode.parse({
      id: `node-shot-${index}`,
      type: 'shot',
      ref: { shotId: `shot-${index}` },
      position: { x: 0, y: 0 },
    })
  ),
  CanvasNode.parse({
    id: 'timeline',
    type: 'timeline',
    ref: { storyId: 'story' },
    position: { x: 0, y: 0 },
  }),
  CanvasNode.parse({
    id: 'draft-image',
    type: 'asset',
    ref: null,
    data: { mediaKind: 'image', title: 'Poster' },
    position: { x: 0, y: 0 },
  }),
  CanvasNode.parse({
    id: 'draft-video',
    type: 'asset',
    ref: null,
    data: { mediaKind: 'video', title: 'Trailer' },
    position: { x: 0, y: 0 },
  }),
];
afterEach(cleanup);

it('keeps unfinished shots in distinct navigation and never counts Timeline as video media', () => {
  const select = vi.fn();
  render(
    <StudioAssets
      nodes={nodes()}
      source={source()}
      selectedId={null}
      onSelect={select}
      compact={false}
    />
  );
  const media = within(screen.getByRole('region', { name: 'Video & audio' }));
  expect(media.getAllByRole('button')).toHaveLength(1);
  expect(
    media.getByRole('button', { name: /Trailer Draft · No media/ })
  ).toBeTruthy();
  expect(screen.queryByText('Timeline')).toBeNull();
  const shots = within(screen.getByRole('navigation', { name: 'Shots' }));
  expect(shots.getAllByText('Not generated')).toHaveLength(2);
  fireEvent.click(
    shots.getByRole('button', { name: 'Shot 2.1 Not generated' })
  );
  expect(select).toHaveBeenCalledWith('node-shot-1');
  expect(
    within(screen.getByRole('region', { name: 'Images' })).getByText(
      'Draft · No media'
    )
  ).toBeTruthy();
});

it('projects scene/shot identity consistently while preserving custom names and selected media', () => {
  const projection = source();
  const shot = projection.board!.scenes[1].shots[0];
  shot.title = 'The reveal';
  shot.activeVersionId = 'version';
  shot.versions = [
    {
      id: 'version',
      shotId: shot.id,
      type: 'image',
      source: 'generated',
      resourceUrl: 'https://media.test/frame.png',
      resourceThumbnailUrl: null,
      resourceMetadata: null,
      createdAt: 1,
    },
  ];
  const content = studioNodeContent(nodes()[1], projection);
  expect(content).toMatchObject({
    title: 'Shot 2.1 — The reveal',
    availability: 'Starting frame',
    url: 'https://media.test/frame.png',
  });
  const select = vi.fn();
  render(
    <StudioAssets
      nodes={nodes()}
      source={projection}
      selectedId="node-shot-1"
      onSelect={select}
      compact
    />
  );
  fireEvent.change(screen.getByLabelText('Search project assets'), {
    target: { value: '2.1' },
  });
  fireEvent.click(
    screen.getByRole('button', { name: 'Shot 2.1 — The reveal Starting frame' })
  );
  expect(select).toHaveBeenCalledWith('node-shot-1');
  expect(
    screen.queryByRole('button', { name: 'Shot 1.1 Not generated' })
  ).toBeNull();
});

it('removes draft status only after a selected resource is available on the same node', () => {
  const projection = source();
  const draft = nodes()[3];
  if (draft.type !== 'asset') throw new Error('fixture');
  draft.ref = { resourceId: 'image-resource' };
  expect(studioNodeContent(draft, projection).availability).toBe(
    'Draft · No media'
  );
  projection.resources.push(
    DirectorStoryResource.parse({
      id: 'image-resource',
      storyId: 'story',
      kind: 'image',
      source: 'uploaded',
      status: 'completed',
      thumbnailUrl: null,
      durationMs: null,
      width: null,
      height: null,
      prompt: null,
      title: null,
      tool: null,
      modelName: null,
      audioCategory: null,
      jobId: null,
      failure: null,
      usedIn: [],
      url: 'https://media.test/poster.png',
      createdAt: 1,
    })
  );
  expect(studioNodeContent(draft, projection)).toMatchObject({
    title: 'Poster',
    url: 'https://media.test/poster.png',
    availability: null,
  });
  expect(draft.id).toBe('draft-image');
});

vi.mock('@/shared/blocks/studio/studio-copy', () => ({ useStudioCopy: () => (text: string) => text }));
