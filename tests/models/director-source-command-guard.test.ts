import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { DirectorToolContext } from '@/shared/models/agent-tools/common';

const mocks = vi.hoisted(() => ({ source: vi.fn(), run: vi.fn() }));
vi.mock('@/shared/models/director', () => ({
  getDirectorSeriesDoc: mocks.source,
}));
vi.mock('@/shared/models/director-story-commands', async (original) => ({
  ...(await original<object>()),
  runDirectorStoryCommands: mocks.run,
}));
const { createStoryCommandsTool } = await import(
  '@/shared/models/agent-tools/project'
);
const script =
  '【第一场·便利店】\n林晚：“欢迎光临”。\n她擦柜台。\n【第二场·门外】\n老陈离开。';
const context = {
  userId: 'u1',
  storyId: 's1',
  state0: { story: { projectId: 'p1' } },
  userRequest: '按原剧本拍摄',
} as DirectorToolContext;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.source.mockResolvedValue({ fullText: script });
  mocks.run.mockResolvedValue({ results: [], state: {} });
});
describe('source script command guard', () => {
  it.each([
    { op: 'update_scene', sceneId: 'scene1', description: '' },
    {
      op: 'update_scene',
      sceneId: 'scene1',
      description: '林晚：“欢迎光临”。',
    },
    { op: 'create_scene', description: '老陈离开。然后汽车爆炸。' },
    { op: 'delete_scene', sceneId: 'scene1' },
  ])(
    'prevents truncation, invented events and deletion: %j',
    async (command) => {
      const result = await createStoryCommandsTool(context).execute(
        { commands: JSON.stringify([command]), progress: { title: '保存剧本' } },
        { toolCallId: 'test' }
      );
      expect(result).toMatchObject({ ok: false });
      expect(mocks.run).not.toHaveBeenCalled();
    }
  );
  it('accepts complete source scenes', async () => {
    await createStoryCommandsTool(context).execute(
      {
        commands: JSON.stringify([
          { op: 'create_scene', description: script.split('\n【第二场')[0] },
        ]),
        progress: { title: '保存剧本' },
      },
      { toolCallId: 'test' }
    );
    expect(mocks.run).toHaveBeenCalledTimes(1);
  });
  it('accepts explicit adaptation but not negated adaptation', async () => {
    const commands = JSON.stringify([
      {
        op: 'update_scene',
        sceneId: 'scene1',
        description: '用户要求的新结尾',
      },
    ]);
    await createStoryCommandsTool({
      ...context,
      userRequest: '不要改写剧本',
    }).execute({ commands, progress: { title: '保存剧本' } }, { toolCallId: 'test' });
    expect(mocks.run).not.toHaveBeenCalled();
    await createStoryCommandsTool({
      ...context,
      userRequest: '改写剧本结尾，让老陈留下',
    }).execute({ commands, progress: { title: '保存剧本' } }, { toolCallId: 'test' });
    expect(mocks.run).toHaveBeenCalledTimes(1);
  });
});
