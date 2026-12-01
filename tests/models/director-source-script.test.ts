import { beforeEach, describe, expect, it, vi } from 'vitest';

import { sourceScriptScenes } from '@/shared/lib/director-source-scenes';
import type { DirectorToolContext } from '@/shared/models/agent-tools/common';

const mocks = vi.hoisted(() => ({
  doc: vi.fn(),
  board: vi.fn(),
  create: vi.fn(),
  patch: vi.fn(),
}));
vi.mock('@/shared/models/director', () => ({
  getDirectorSeriesDoc: mocks.doc,
}));
vi.mock('@/shared/models/director-board', () => ({
  getDirectorBoard: mocks.board,
  createDirectorScene: mocks.create,
  patchDirectorScene: mocks.patch,
}));
const { createImportSourceScriptTool } = await import(
  '@/shared/models/agent-tools/source-script'
);
const original =
  '《雨夜》\n【第一场·便利店】\n林晚：车还会来吗？\n她擦了擦柜台。\n【第二场·车站】\n老陈没有回答。\n远处传来车声。';
const ctx = {
  userId: 'owner',
  storyId: 'film',
  state0: { story: { projectId: 'project' } },
} as DirectorToolContext;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.doc.mockResolvedValue({ fullText: original, episodeCount: 1 });
  mocks.board.mockResolvedValue({ scenes: [] });
  mocks.create.mockImplementation(async () => ({
    sceneId: `scene-${mocks.create.mock.calls.length}`,
  }));
});
describe('verbatim script import', () => {
  it('preserves scene text, dialogue, ordering and ending', async () => {
    const result = await createImportSourceScriptTool(ctx).execute();
    expect(result.ok).toBe(true);
    expect(
      mocks.create.mock.calls.map((call) => call[2].description).join('\n')
    ).toBe(original);
    expect(
      mocks.create.mock.calls.every((call) => call[2].withShot === false)
    ).toBe(true);
  });
  it('resumes a partial import without duplicating or rewriting existing scenes', async () => {
    mocks.board.mockResolvedValue({
      scenes: [
        { id: 'existing', description: sourceScriptScenes(original)[0] },
      ],
    });
    await createImportSourceScriptTool(ctx).execute();
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.patch).not.toHaveBeenCalled();
  });
  it('does not overwrite human edits or import a whole series as one episode', async () => {
    mocks.board.mockResolvedValue({
      scenes: [{ id: 'existing', description: '人工修改内容' }],
    });
    expect((await createImportSourceScriptTool(ctx).execute()).ok).toBe(false);
    mocks.doc.mockResolvedValue({ fullText: original, episodeCount: 3 });
    expect((await createImportSourceScriptTool(ctx).execute()).ok).toBe(false);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.patch).not.toHaveBeenCalled();
  });
  it('keeps scripts without headings intact and recognizes English slug lines', () => {
    expect(sourceScriptScenes('原话\n原动作\n原结尾')).toEqual([
      '原话\n原动作\n原结尾',
    ]);
    expect(
      sourceScriptScenes(
        'TITLE\nINT. SHOP - NIGHT\nHello.\nEXT. STREET - NIGHT\nThe end.'
      )
    ).toHaveLength(2);
  });
});
