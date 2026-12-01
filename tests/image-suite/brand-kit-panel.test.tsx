// @vitest-environment jsdom
/**
 * 黄条 + 套件下拉 + 六枚药丸 + 五个分区(Colors / Brand Rules 总开关、Typography
 * 单选含「无」、Logo 单选 + Position 浮层、Brand Assets 多选、Style reference ≤3),
 * 以及 kit 空着时的插画 + Go Create。
 */
import type { ReactNode } from 'react';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BrandKitPanel } from '@/shared/blocks/image-suite/brand-kit-panel';
import type { BrandKitView } from '@/shared/contracts/asset-actions';
import {
  emptyBrandKitSelection,
  type BrandKitSelection,
} from '@/shared/models/brand-kit-selection';

vi.mock('@/core/i18n/navigation', () => ({
  Link: ({ children, ...rest }: { children: ReactNode; href?: string }) => (
    <a href={rest.href}>{children}</a>
  ),
}));

const KIT3: BrandKitView = {
  id: 'kit3',
  name: 'Brand kit 3',
  description: null,
  coverUrl: null,
  items: [
    {
      id: 'c1',
      slot: 'color',
      url: null,
      value: '#FF3BCD',
      label: null,
      assetId: null,
    },
    {
      id: 'c2',
      slot: 'color',
      url: null,
      value: '#4F46E5',
      label: null,
      assetId: null,
    },
    {
      id: 'f1',
      slot: 'font',
      url: null,
      value: 'Anton',
      label: null,
      assetId: null,
    },
    {
      id: 'l1',
      slot: 'logo',
      url: 'https://media.test/logo.png',
      value: null,
      label: null,
      assetId: 'a1',
    },
    {
      id: 'i1',
      slot: 'image',
      url: 'https://media.test/asset-1.png',
      value: null,
      label: null,
      assetId: 'a2',
    },
    {
      id: 'i2',
      slot: 'image',
      url: 'https://media.test/asset-2.png',
      value: null,
      label: null,
      assetId: 'a3',
    },
    {
      id: 's1',
      slot: 'style',
      url: 'https://media.test/style-1.png',
      value: null,
      label: null,
      assetId: 'a4',
    },
    {
      id: 's2',
      slot: 'style',
      url: 'https://media.test/style-2.png',
      value: null,
      label: null,
      assetId: 'a5',
    },
    {
      id: 's3',
      slot: 'style',
      url: 'https://media.test/style-3.png',
      value: null,
      label: null,
      assetId: 'a6',
    },
    {
      id: 's4',
      slot: 'style',
      url: 'https://media.test/style-4.png',
      value: null,
      label: null,
      assetId: 'a7',
    },
    {
      id: 'r1',
      slot: 'rule',
      url: null,
      value: 'premium, minimal, warm, cinematic',
      label: 'tone',
      assetId: null,
    },
  ],
};
const KIT1: BrandKitView = {
  id: 'kit1',
  name: 'Brand kit 1',
  description: null,
  coverUrl: null,
  items: [],
};

function mockKits(kits: BrandKitView[]) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      json: async () => ({ success: true, data: { kits } }),
    }))
  );
}

function renderPanel(selection: BrandKitSelection | null = null) {
  const onChange = vi.fn();
  const onClose = vi.fn();
  const view = render(
    <BrandKitPanel
      open
      onClose={onClose}
      modelLabel="Seedance 2.0"
      selection={selection}
      onChange={onChange}
    />
  );
  return { onChange, onClose, ...view };
}

beforeEach(() => mockKits([KIT3, KIT1]));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('BrandKitPanel', () => {
  it('壳:黄条带模型名、套件下拉、六枚药丸;有货态五个分区都在', async () => {
    renderPanel();
    const dialog = screen.getByRole('dialog', { name: 'Add brand kit' });
    expect(
      within(dialog).getByText(
        'Note: Brand Kit is only available with Seedance 2.0.'
      )
    ).toBeTruthy();
    await waitFor(() =>
      expect(
        within(dialog).getByRole('combobox', { name: 'Brand kit' }).textContent
      ).toBe('Brand kit 3')
    );
    expect(
      within(dialog)
        .getAllByRole('tab')
        .map((tab) => tab.textContent)
    ).toEqual([
      'All',
      'Colors and rules',
      'Typography',
      'Logo',
      'Brand Assets',
      'Style reference',
    ]);
    // 分区标题(前四个与药丸同字,所以是「药丸 + 标题」两处)。
    for (const title of [
      'Colors and rules',
      'Typography',
      'Logo',
      'Brand Assets',
    ]) {
      expect(within(dialog).getAllByText(title)).toHaveLength(2);
    }
    expect(within(dialog).getByText('Style reference (0/3)')).toBeTruthy();
    // Colors / Brand Rules 两行各带总开关,默认关着且折叠(色卡不渲染)。
    expect(
      within(dialog)
        .getByRole('switch', { name: 'Apply colors' })
        .getAttribute('aria-checked')
    ).toBe('false');
    expect(within(dialog).queryByTestId('brand-kit-color')).toBeNull();
    // Typography 首格是「无」,默认选中。
    const fonts = within(dialog).getAllByTestId('brand-kit-font');
    expect(fonts[0].getAttribute('aria-label')).toBe('No typography');
    expect(fonts[0].getAttribute('aria-pressed')).toBe('true');
    expect(fonts[1].textContent).toContain('Anton');
    // Position 钮在没选 logo 时禁用。
    expect(
      within(dialog)
        .getByTestId('brand-kit-logo-position')
        .hasAttribute('disabled')
    ).toBe(true);
  });

  it('每个控件都回报选择态:开关 / 字体 / logo + 位置 / 资产勾选 / 风格参考封顶 3', async () => {
    const { onChange } = renderPanel();
    const dialog = screen.getByRole('dialog', { name: 'Add brand kit' });
    await waitFor(() =>
      within(dialog).getByRole('switch', { name: 'Apply colors' })
    );
    const last = () =>
      onChange.mock.calls[onChange.mock.calls.length - 1] as [
        BrandKitSelection,
        BrandKitView,
      ];

    fireEvent.click(
      within(dialog).getByRole('switch', { name: 'Apply colors' })
    );
    expect(last()[0]).toMatchObject({ kitId: 'kit3', applyColors: true });
    expect(last()[1].id).toBe('kit3');
    // 展开后色卡露出来(开关与展开是两件事)。
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Colors', expanded: false })
    );
    expect(within(dialog).getAllByTestId('brand-kit-color')).toHaveLength(2);
    fireEvent.click(
      within(dialog).getByRole('button', {
        name: 'Brand Rules',
        expanded: false,
      })
    );
    expect(within(dialog).getByText('Tone words')).toBeTruthy();
    expect(
      within(dialog).getByText('premium, minimal, warm, cinematic')
    ).toBeTruthy();
  });

  it('宿主给的选择态回灌:字体 / logo / 资产按选中态画,Position 可开十格浮层', async () => {
    const selection: BrandKitSelection = {
      ...emptyBrandKitSelection('kit3'),
      typographyId: 'f1',
      logoId: 'l1',
      assetIds: ['i2'],
      styleRefIds: ['s1', 's2', 's3'],
    };
    const { onChange } = renderPanel(selection);
    const dialog = screen.getByRole('dialog', { name: 'Add brand kit' });
    await waitFor(() => within(dialog).getAllByTestId('brand-kit-font'));
    const fonts = within(dialog).getAllByTestId('brand-kit-font');
    expect(fonts[1].getAttribute('aria-pressed')).toBe('true');
    expect(
      within(dialog).getByTestId('brand-kit-logo').getAttribute('aria-pressed')
    ).toBe('true');
    const assets = within(dialog).getAllByTestId('brand-kit-asset');
    expect(assets.map((tile) => tile.getAttribute('aria-pressed'))).toEqual([
      'false',
      'true',
    ]);
    // 风格参考已满三张:第四张禁用,点了不回报。
    expect(within(dialog).getByText('Style reference (3/3)')).toBeTruthy();
    const styles = within(dialog).getAllByTestId('brand-kit-style');
    expect(styles[3].getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(styles[3]);
    expect(onChange).not.toHaveBeenCalled();
    // 撤一张再勾第四张就行。
    fireEvent.click(styles[0]);
    expect(
      (onChange.mock.calls[0] as [BrandKitSelection])[0].styleRefIds
    ).toEqual(['s2', 's3']);

    const position = within(dialog).getByTestId('brand-kit-logo-position');
    expect(position.hasAttribute('disabled')).toBe(false);
    expect(position.textContent).toContain('Auto');
    fireEvent.click(position);
    const picker = within(dialog).getByRole('dialog', {
      name: 'Set Logo position',
    });
    const options = within(picker).getAllByRole('button');
    expect(options.map((option) => option.textContent)).toEqual([
      'Auto',
      'Top - Left',
      'Top - Middle',
      'Top - Right',
      'Bottom - Left',
      'Bottom - Middle',
      'Bottom - Right',
      'Middle - Left',
      'Middle',
      'Middle - Right',
    ]);
    fireEvent.click(options[3]);
    expect(
      (onChange.mock.calls[1] as [BrandKitSelection])[0].logoPosition
    ).toBe('top-right');
    expect(
      within(dialog).queryByRole('dialog', { name: 'Set Logo position' })
    ).toBeNull();
  });

  it('换到空 kit:插画 + Nothing here yet + Go Create 直达品牌库', async () => {
    renderPanel();
    const dialog = screen.getByRole('dialog', { name: 'Add brand kit' });
    await waitFor(() =>
      within(dialog).getByRole('combobox', { name: 'Brand kit' })
    );
    fireEvent.click(
      within(dialog).getByRole('combobox', { name: 'Brand kit' })
    );
    const options = within(dialog).getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual([
      'Brand kit 3',
      'Brand kit 1',
    ]);
    fireEvent.click(options[1]);
    expect(
      within(dialog).getByRole('combobox', { name: 'Brand kit' }).textContent
    ).toBe('Brand kit 1');
    const empty = within(dialog).getByTestId('brand-kit-empty');
    expect(within(empty).getByText('Nothing here yet')).toBeTruthy();
    expect(
      within(empty)
        .getByRole('link', { name: /Go Create/ })
        .getAttribute('href')
    ).toBe('/suite/brand-kit');
    expect(empty.querySelector('img')?.getAttribute('src')).toMatch(
      /^\/imgs\/placeholders\//
    );
  });

  it('一个 kit 都没有:同样落空态', async () => {
    mockKits([]);
    renderPanel();
    const dialog = screen.getByRole('dialog', { name: 'Add brand kit' });
    await waitFor(() => within(dialog).getByTestId('brand-kit-empty'));
    expect(within(dialog).queryByRole('combobox')).toBeNull();
  });
});
