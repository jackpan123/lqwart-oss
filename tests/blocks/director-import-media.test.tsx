// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { ImportMediaDialog } from '@/shared/blocks/director/import-media-dialog';

const { resources, items, storyHook } = vi.hoisted(() => ({
  resources: [] as any[],
  items: [] as any[],
  storyHook: vi.fn(),
}));
vi.mock('@/shared/blocks/director/use-director-resources', () => ({
  useDirectorStoryResources: (...args: any[]) => {
    storyHook(...args);
    return { resources, isLoading: false };
  },
}));
vi.mock('@/shared/hooks/use-asset-library', () => ({
  useAssetLibrary: () => ({
    items,
    skeleton: false,
    refreshing: false,
    canLoadMore: false,
  }),
}));
vi.mock('@/shared/blocks/image-suite/asset-card', () => ({
  VideoCoverImage: () => <span>Video thumbnail</span>,
}));
vi.mock('@/shared/blocks/image-suite/upload-duration', () => ({
  appendUploadFiles: vi.fn(async () => {}),
}));
vi.mock('next/image', () => ({
  default: (props: any) => <img src={props.src} alt={props.alt} />,
}));
afterEach(() => {
  cleanup();
  resources.length = 0;
  items.length = 0;
  vi.clearAllMocks();
});
const video = {
  id: 'asset:project-video',
  kind: 'video',
  status: 'completed',
  source: 'generated',
  url: 'https://media.test/project.mp4',
  thumbnailUrl: null,
  prompt: '林晚第一段',
  title: null,
};
it('reuses completed project video by URL, removes duplicates and excludes pending or other media', async () => {
  resources.push(
    video,
    { ...video, id: 'pending', status: 'processing', prompt: 'Pending' },
    { ...video, id: 'image', kind: 'image', prompt: 'Image' }
  );
  items.push({
    id: 'global-duplicate',
    kind: 'video',
    url: video.url,
    thumbUrl: null,
    prompt: 'Duplicate',
  });
  const select = vi.fn();
  const close = vi.fn();
  render(
    <ImportMediaDialog
      open
      shotReplacementStoryId="story"
      defaultMediaType="video"
      onSelect={select}
      onClose={close}
    />
  );
  expect(storyHook).toHaveBeenCalledWith('story', ['video'], true);
  expect(screen.getAllByTestId('director-import-media-item')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Use 林晚第一段' }));
  await waitFor(() => expect(close).toHaveBeenCalledOnce());
  expect(select).toHaveBeenCalledWith([
    { assetId: video.id, type: 'video', url: video.url, thumbnailUrl: null },
  ]);
});
it('keeps project uploads separate and does not present project media as favorites', () => {
  resources.push(video, {
    ...video,
    id: 'uploaded',
    source: 'uploaded',
    url: 'https://media.test/upload.mp4',
    prompt: 'Uploaded',
  });
  render(
    <ImportMediaDialog
      open
      shotReplacementStoryId="story"
      defaultMediaType="video"
      onSelect={vi.fn()}
      onClose={vi.fn()}
    />
  );
  fireEvent.click(screen.getByTestId('director-import-media-tab-uploads'));
  expect(screen.getAllByTestId('director-import-media-item')).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'Use Uploaded' })).toBeTruthy();
  fireEvent.click(screen.getByTestId('director-import-media-tab-favorites'));
  expect(screen.queryAllByTestId('director-import-media-item')).toHaveLength(0);
});
it('does not query project resources for ordinary import callers', () => {
  render(<ImportMediaDialog open onSelect={vi.fn()} onClose={vi.fn()} />);
  expect(storyHook).toHaveBeenCalledWith(null, ['image'], false);
});

it('aborts an unfinished upload when its dialog closes and never delivers it', async () => {
  let requestSignal: AbortSignal | undefined;
  const select = vi.fn();
  vi.stubGlobal(
    'fetch',
    vi.fn((_url, init) => {
      requestSignal = init.signal;
      return new Promise((_resolve, reject) => {
        requestSignal!.addEventListener('abort', () =>
          reject(new Error('aborted'))
        );
      });
    })
  );
  const view = render(
    <ImportMediaDialog
      open
      defaultMediaType="video"
      onSelect={select}
      onClose={vi.fn()}
    />
  );
  const input = view.container.querySelector('input[type="file"]')!;
  fireEvent.change(input, {
    target: {
      files: [new File(['video'], 'existing.mp4', { type: 'video/mp4' })],
    },
  });
  await waitFor(() => expect(requestSignal).toBeDefined());
  view.unmount();
  expect(requestSignal!.aborted).toBe(true);
  await Promise.resolve();
  expect(select).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});
