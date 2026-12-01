// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { DirectorAssetDrawer } from '@/shared/blocks/director/director-asset-drawer';

import { renderDirector } from '../helpers/director-intl';

vi.mock('@/shared/blocks/director/use-director-resources', () => ({
  useDirectorStoryResources: () => ({
    resources: [],
    isLoading: false,
    reload: vi.fn(),
  }),
}));
vi.mock('@/shared/blocks/director/director-panel-media-library', () => ({
  DirectorPanelMediaLibrary: () => null,
}));
afterEach(() => {
  cleanup();
  window.localStorage?.clear();
  vi.unstubAllGlobals();
});

it('keeps manual captions and music import usable without exposing retired generation', () => {
  const network = vi.fn();
  vi.stubGlobal('fetch', network);
  const addCaption = vi.fn();
  renderDirector(
    <DirectorAssetDrawer
      board={{ story: { id: 'existing-story' }, scenes: [] } as never}
      clips={[]}
      musicModel={{ slug: 'lyria2', name: 'Stale cached model', credits: 1 }}
      createClip={vi.fn()}
      onUploadAudio={vi.fn()}
      onAddCaption={addCaption}
    />
  );
  fireEvent.click(screen.getByTitle('文字'));
  expect(screen.queryByRole('button', { name: '自动字幕' })).toBeNull();
  expect(
    screen.getByText('自动转写暂不可用，可继续手动添加字幕。')
  ).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '添加字幕' }));
  expect(addCaption).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByTitle('音乐'));
  expect(screen.getByRole('button', { name: '上传素材' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Generate|生成/ })).toBeNull();
  expect(network).not.toHaveBeenCalled();
});

it.each(['zh', 'en'] as const)(
  'translates inline track buttons once in %s and preserves their actions',
  async (locale) => {
    const { TimelineAddButton } = await import(
      '@/shared/blocks/director/timeline-add-button'
    );
    const click = vi.fn();
    renderDirector(
      <>
        {(['shot', 'music', 'voiceover'] as const).map((kind) => (
          <TimelineAddButton
            key={kind}
            kind={kind}
            height={24}
            onClick={() => click(kind)}
          />
        ))}
      </>,
      locale
    );
    const labels =
      locale === 'zh'
        ? ['添加镜头', '添加音乐', '添加配音']
        : ['Add shot', 'Add music', 'Add voiceover'];
    for (const label of labels)
      fireEvent.click(screen.getByRole('button', { name: label }));
    expect(click.mock.calls).toEqual([['shot'], ['music'], ['voiceover']]);
  }
);
