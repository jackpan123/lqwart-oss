// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DirectorRewindButton } from '@/shared/blocks/director/director-stage-cards';

import { renderDirector } from '../helpers/director-intl';

/** Rewind: confirm first; on failure stay in the confirm state with a hint. */
afterEach(cleanup);

describe('DirectorRewindButton', () => {
  it('asks before rewinding and closes once it succeeds', async () => {
    const onRewind = vi.fn(async () => true);
    renderDirector(<DirectorRewindButton onRewind={onRewind} />);
    fireEvent.click(screen.getByRole('button', { name: /回到这里/ }));
    expect(onRewind).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '从这里重新开始' }));
    await vi.waitFor(() => expect(onRewind).toHaveBeenCalledTimes(1));
    await vi.waitFor(() =>
      expect(screen.getByRole('button', { name: /回到这里/ })).toBeTruthy()
    );
  });

  it('keeps the confirm open with a hint when the director is busy', async () => {
    renderDirector(<DirectorRewindButton onRewind={async () => false} />);
    fireEvent.click(screen.getByRole('button', { name: /回到这里/ }));
    fireEvent.click(screen.getByRole('button', { name: '从这里重新开始' }));
    expect(await screen.findByText('导演正在忙，请稍后再试')).toBeTruthy();
  });
});
