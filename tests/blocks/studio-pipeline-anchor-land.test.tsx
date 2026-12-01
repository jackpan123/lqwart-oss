// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  useRefreshEntitiesWhenAnchorsLand,
  type PipelineTask,
} from '@/shared/blocks/studio/studio-pipeline-canvas';

/** 锚点单结束 → 让编辑器壳重拉实体(画布卡片的数据源),5s 后再补一拍。 */
const task = (id: string, anchor: PipelineTask['anchor']): PipelineTask => ({
  id,
  mediaType: 'image',
  canonicalModelId: 'm',
  state: 'RUNNING',
  createdAt: 0,
  anchor,
});

afterEach(() => vi.useRealTimers());

describe('useRefreshEntitiesWhenAnchorsLand', () => {
  it('invalidates the board when an anchor task leaves the list, and again after the entity write lag', () => {
    vi.useFakeTimers();
    const seen = vi.fn();
    window.addEventListener('director:board-invalidated', seen);
    const anchor = task('j1', {
      kind: 'location',
      name: '便利店',
      view: 'multi_view',
    });
    const { rerender } = renderHook(
      ({ tasks }) => useRefreshEntitiesWhenAnchorsLand(tasks),
      { initialProps: { tasks: [anchor, task('j2', null)] } }
    );
    expect(seen).not.toHaveBeenCalled();

    /* 非锚点单结束:不打扰。 */
    rerender({ tasks: [anchor] });
    expect(seen).not.toHaveBeenCalled();

    rerender({ tasks: [] });
    expect(seen).toHaveBeenCalledTimes(1);
    /* 紧接着又一次重拉(新数组)不能吞掉那一拍延迟。 */
    rerender({ tasks: [] });
    vi.advanceTimersByTime(5_000);
    expect(seen).toHaveBeenCalledTimes(2);
    window.removeEventListener('director:board-invalidated', seen);
  });
});
