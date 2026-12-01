import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;
vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));
const {
  listDirectorPersonalPresets,
  getDirectorPersonalPreset,
  saveDirectorPersonalPreset,
  deleteDirectorPersonalPreset,
} = await import('@/shared/models/director-personal-presets');
let owner: string, other: string;
beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  owner = await seedUser(testDb);
  other = await seedUser(testDb);
});
describe('private Director presets', () => {
  it('persists full instructions and isolates reads and writes by owner', async () => {
    const input = {
      kind: 'skill' as const,
      title: '连续镜头',
      description: '保持人物',
      content: '# Workflow\n先读原剧本，再规划分镜。\n不自行追加人物。',
    };
    const saved = await saveDirectorPersonalPreset(owner, input);
    expect(saved?.id).toMatch(/^dps_/);
    expect((await getDirectorPersonalPreset(owner, saved!.id))?.content).toBe(
      input.content
    );
    expect(await listDirectorPersonalPresets(other)).toEqual([]);
    expect(await getDirectorPersonalPreset(other, saved!.id)).toBeNull();
    expect(
      await saveDirectorPersonalPreset(
        other,
        { ...input, content: 'hijacked' },
        saved!.id
      )
    ).toBeNull();
    expect(await deleteDirectorPersonalPreset(other, saved!.id)).toBe(false);
    expect((await getDirectorPersonalPreset(owner, saved!.id))?.content).toBe(
      input.content
    );
  });
  it('updates and hides deleted presets without creating duplicates', async () => {
    const input = {
      kind: 'template' as const,
      title: '雨夜',
      description: '',
      content: '{{人物}} 在 {{场景}} 等车。',
    };
    const saved = await saveDirectorPersonalPreset(owner, input);
    await saveDirectorPersonalPreset(
      owner,
      { ...input, title: '雨夜模板' },
      saved!.id
    );
    expect(await listDirectorPersonalPresets(owner)).toMatchObject([
      { id: saved!.id, title: '雨夜模板', content: input.content },
    ]);
    expect(await deleteDirectorPersonalPreset(owner, saved!.id)).toBe(true);
    expect(await listDirectorPersonalPresets(owner)).toEqual([]);
    expect(await getDirectorPersonalPreset(owner, saved!.id)).toBeNull();
  });
});
