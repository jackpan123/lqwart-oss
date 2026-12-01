// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DirectorStylePicker } from '@/shared/blocks/director/director-style-picker';
import { DIRECTOR_STYLES } from '@/shared/contracts/director-styles';

import { renderDirector } from '../helpers/director-intl';

/** 风格库弹层(D2):分类 chip、搜索、选中回传。 */
afterEach(cleanup);

describe('DirectorStylePicker', () => {
  it('lists the library, filters by category and search, and returns the pick', () => {
    const onChange = vi.fn();
    const onOpenChange = vi.fn();
    renderDirector(
      <DirectorStylePicker
        open
        value={null}
        onOpenChange={onOpenChange}
        onChange={onChange}
      />
    );
    expect(screen.getByRole('button', { name: '全部风格' })).toBeTruthy();
    const first = DIRECTOR_STYLES[0];
    expect(screen.getAllByText(first.name).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: '韩流' }));
    const kpop = DIRECTOR_STYLES.filter((s) => s.categories.includes('kpop'));
    const other = DIRECTOR_STYLES.find((s) => !s.categories.includes('kpop'))!;
    expect(screen.getAllByText(kpop[0].name).length).toBeGreaterThan(0);
    expect(screen.queryByText(other.name)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '韩流' }));
    fireEvent.change(screen.getByLabelText('搜索风格'), {
      target: { value: first.name },
    });
    fireEvent.click(
      screen.getByRole('button', { name: new RegExp(first.name) })
    );
    expect(onChange).toHaveBeenCalledWith(first.id);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
