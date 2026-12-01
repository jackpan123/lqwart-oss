import { describe, expect, it } from 'vitest';

import type { BrandKitView } from '@/shared/contracts/asset-actions';
import {
  applyBrandKitToPrompt,
  brandKitFromSubmission,
  brandKitImageRefs,
  brandKitPromptSuffix,
  brandKitSelectionActive,
  BrandKitSubmission,
  emptyBrandKitSelection,
  resolveBrandKitSubmission,
} from '@/shared/models/brand-kit-selection';

/**
 * 提交体 = resolved + selection 两半;图片类按 logo → assets → style 落成参考图,
 * 色值 / 字体 / 规则折进提示词。
 */
const kit: BrandKitView = {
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
      id: 'r1',
      slot: 'rule',
      url: null,
      value: 'premium, minimal, warm, cinematic',
      label: 'tone',
      assetId: null,
    },
    {
      id: 'r2',
      slot: 'rule',
      url: null,
      value: 'no clutter',
      label: 'must_avoid',
      assetId: null,
    },
  ],
};

describe('brandKitSelectionActive', () => {
  it('空白选择态 = 没选;任一开关 / id 即算选了', () => {
    const empty = emptyBrandKitSelection('kit3');
    expect(brandKitSelectionActive(null)).toBe(false);
    expect(brandKitSelectionActive(empty)).toBe(false);
    expect(brandKitSelectionActive({ ...empty, applyColors: true })).toBe(true);
    expect(brandKitSelectionActive({ ...empty, styleRefIds: ['s1'] })).toBe(
      true
    );
  });
});

describe('brandKitImageRefs', () => {
  it('logo 先、再 assets、再 style;同 URL 去重;kit 对不上返回空', () => {
    const selection = {
      ...emptyBrandKitSelection('kit3'),
      logoId: 'l1',
      assetIds: ['i2', 'i1'],
      styleRefIds: ['s1'],
    };
    expect(brandKitImageRefs(selection, kit)).toEqual([
      { url: 'https://media.test/logo.png', label: 'logo', itemId: 'l1' },
      { url: 'https://media.test/asset-2.png', label: 'image', itemId: 'i2' },
      { url: 'https://media.test/asset-1.png', label: 'image', itemId: 'i1' },
      { url: 'https://media.test/style-1.png', label: 'image', itemId: 's1' },
    ]);
    expect(brandKitImageRefs(selection, { ...kit, id: 'other' })).toEqual([]);
    expect(brandKitImageRefs(null, kit)).toEqual([]);
  });
});

describe('resolveBrandKitSubmission / brandKitPromptSuffix', () => {
  const selection = {
    ...emptyBrandKitSelection('kit3'),
    applyColors: true,
    applyRules: true,
    typographyId: 'f1',
    logoId: 'l1',
    logoPosition: 'top-left' as const,
    assetIds: ['i1'],
    styleRefIds: ['s1'],
  };

  it('展开成设计稿同形的 resolved + selection,且过得了提交体 schema', () => {
    const submission = resolveBrandKitSubmission(selection, kit);
    expect(submission).toEqual({
      kitId: 'kit3',
      name: 'Brand kit 3',
      resolved: {
        colors: ['#FF3BCD', '#4F46E5'],
        font: 'Anton',
        logoUrl: 'https://media.test/logo.png',
        logoPlacement: 'integrated',
        brandAssetUrls: ['https://media.test/asset-1.png'],
        styleRefUrls: ['https://media.test/style-1.png'],
        rules: [
          'Tone words: premium, minimal, warm, cinematic',
          'Must avoid: no clutter',
        ],
      },
      selection,
    });
    expect(BrandKitSubmission.safeParse(submission).success).toBe(true);
  });

  it('开关关着的部分不进 resolved(色值 / 规则空数组,字体 null)', () => {
    const off = resolveBrandKitSubmission(
      {
        ...selection,
        applyColors: false,
        applyRules: false,
        typographyId: null,
      },
      kit
    );
    expect(off.resolved.colors).toEqual([]);
    expect(off.resolved.rules).toEqual([]);
    expect(off.resolved.font).toBeNull();
  });

  it('提示词附言:色值 / 字体 / logo 位置 / 规则各一句;全空时提示词逐字节不变', () => {
    const submission = resolveBrandKitSubmission(selection, kit);
    expect(brandKitPromptSuffix(submission)).toBe(
      'Brand kit: Brand color palette: #FF3BCD, #4F46E5. Brand typography: Anton. ' +
        'Integrate the brand logo (@logo) at the top left of the frame. ' +
        'Tone words: premium, minimal, warm, cinematic. Must avoid: no clutter.'
    );
    expect(applyBrandKitToPrompt('A teaser.', submission)).toBe(
      `A teaser.\n\n${brandKitPromptSuffix(submission)}`
    );
    const bare = resolveBrandKitSubmission(
      { ...emptyBrandKitSelection('kit3'), assetIds: ['i1'] },
      kit
    );
    expect(brandKitPromptSuffix(bare)).toBe('');
    expect(applyBrandKitToPrompt('A teaser.', bare)).toBe('A teaser.');
    expect(applyBrandKitToPrompt('A teaser.', null)).toBe('A teaser.');
  });

  it('brandKitFromSubmission 能把提交体反推回选择态 + 最小 kit(图与字体都在)', () => {
    const submission = resolveBrandKitSubmission(selection, kit);
    const back = brandKitFromSubmission(submission);
    expect(back.selection).toEqual(selection);
    expect(back.kit.id).toBe('kit3');
    expect(brandKitImageRefs(back.selection, back.kit)).toEqual(
      brandKitImageRefs(selection, kit)
    );
    expect(
      resolveBrandKitSubmission(back.selection, back.kit).resolved.font
    ).toBe('Anton');
  });
});
