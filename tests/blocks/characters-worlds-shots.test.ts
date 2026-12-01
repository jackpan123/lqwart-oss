/**
 * 世界 shots 的两段纯逻辑:job.input → worldId 的解析(服务端归属判定),
 * 以及前端按 worldId 归组 / 脚注文案。
 */
import { describe, expect, it } from 'vitest';

import {
  groupShotsByWorld,
  shotCountLabel,
} from '@/shared/blocks/characters-worlds/world-shots';
import type { WorldShot } from '@/shared/contracts/creative-entities';
import { worldIdOfJobInput } from '@/shared/lib/world-shot-input';

function shot(id: string, worldId: string): WorldShot {
  return {
    worldId,
    asset: {
      id,
      createdAt: 1,
      groupKey: '2026-08',
      kind: 'image',
      contentType: 'image/png',
      url: `https://media.test/gen/${id}.png`,
      thumbUrl: null,
      width: 1024,
      height: 576,
      durationMs: null,
      resolutionLabel: '1K',
      prompt: null,
      title: null,
      modelSlug: null,
      toolSlug: 'take-photo',
      favorite: false,
      labelIds: [],
      folderId: null,
      jobId: `job-${id}`,
      source: 'kernel',
    },
  };
}

describe('worldIdOfJobInput', () => {
  it('take-photo 且 toolParams.worldId 是非空字符串 → 取出', () => {
    expect(
      worldIdOfJobInput(
        JSON.stringify({
          tool: 'take-photo',
          prompt: 'x',
          toolParams: { worldId: 'w_1', lensMm: 35 },
        })
      )
    ).toBe('w_1');
  });

  it('别的工具 / 缺 toolParams / worldId 不是字符串 / 坏 JSON → 一律 null,不抛', () => {
    expect(
      worldIdOfJobInput(
        JSON.stringify({ tool: 'create-pano', toolParams: { worldId: 'w_1' } })
      )
    ).toBeNull();
    expect(
      worldIdOfJobInput(JSON.stringify({ tool: 'take-photo' }))
    ).toBeNull();
    expect(
      worldIdOfJobInput(
        JSON.stringify({ tool: 'take-photo', toolParams: { worldId: 7 } })
      )
    ).toBeNull();
    expect(
      worldIdOfJobInput(
        JSON.stringify({ tool: 'take-photo', toolParams: { worldId: '' } })
      )
    ).toBeNull();
    expect(
      worldIdOfJobInput(
        JSON.stringify({
          tool: 'take-photo',
          toolParams: { worldId: 'x'.repeat(101) },
        })
      )
    ).toBeNull();
    expect(worldIdOfJobInput('{not json')).toBeNull();
    expect(worldIdOfJobInput('null')).toBeNull();
    expect(worldIdOfJobInput('"str"')).toBeNull();
  });
});

describe('groupShotsByWorld / shotCountLabel', () => {
  it('按 worldId 归组,组内保持入参顺序(新→旧)', () => {
    const grouped = groupShotsByWorld([
      shot('a', 'w1'),
      shot('b', 'w2'),
      shot('c', 'w1'),
    ]);
    expect([...grouped.keys()]).toEqual(['w1', 'w2']);
    expect(grouped.get('w1')?.map((entry) => entry.asset.id)).toEqual([
      'a',
      'c',
    ]);
    expect(grouped.get('w2')?.map((entry) => entry.asset.id)).toEqual(['b']);
    expect(grouped.get('w3')).toBeUndefined();
  });

  it('脚注:1 shot / N shots / 0 shots', () => {
    expect(shotCountLabel(1)).toBe('1 shot');
    expect(shotCountLabel(2)).toBe('2 shots');
    expect(shotCountLabel(0)).toBe('0 shots');
  });
});
