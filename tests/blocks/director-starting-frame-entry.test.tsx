// @vitest-environment happy-dom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EmptyShotToolBar } from '@/shared/blocks/director/shot-tool-tiles';
import { timelineToolsFor } from '@/shared/blocks/director/timeline-tools';

afterEach(cleanup);

describe('manual starting-frame entry points', () => {
  it('dispatches the empty-shot frame action without invoking video generation', () => {
    const onCreateFrame = vi.fn();
    const onCreateVideo = vi.fn();
    const onUpload = vi.fn();
    const onDelete = vi.fn();
    render(
      <EmptyShotToolBar
        onCreateFrame={onCreateFrame}
        onCreateVideo={onCreateVideo}
        onUpload={onUpload}
        onDelete={onDelete}
      />
    );

    fireEvent.click(
      screen.getByRole('button', { name: 'Create starting frame' })
    );

    expect(onCreateFrame).toHaveBeenCalledOnce();
    expect(onCreateVideo).not.toHaveBeenCalled();
    expect(onUpload).not.toHaveBeenCalled();
    expect(onDelete).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Create Video' }));
    expect(onCreateVideo).toHaveBeenCalledOnce();
    expect(onCreateFrame).toHaveBeenCalledOnce();
  });

  it('makes the empty-shot timeline image entry executable as a starting frame', () => {
    const entry = timelineToolsFor('empty').find(
      (item) => item.kind === 'entry' && item.key === 'create-image'
    );
    expect(entry).toEqual({
      kind: 'entry',
      key: 'create-image',
      label: 'Create starting frame',
      action: 'starting-frame',
    });
  });
});
