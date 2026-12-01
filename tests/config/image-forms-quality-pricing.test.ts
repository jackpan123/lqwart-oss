/**
 * 图像表单估价按 Quality 分档(LQW-220):estimateCredits 与内核实扣走同一只
 * billingVariantOf → creditsForVariant,键取自 resolve 后的提交体。
 */
import { describe, expect, it } from 'vitest';

import { buildImageCreationForms } from '@/config/tools/image-forms';
import type { ImageModel } from '@/shared/blocks/image-suite/types';
import { billingVariantOf } from '@/shared/models/price-variant';

const base: Omit<ImageModel, 'slug' | 'routeSlug' | 'name' | 'credits'> = {
  tagline: '',
  description: '',
  provider: 'openai',
  vendorFilter: 'OpenAI',
  badges: [],
  featureTags: [],
  refImagesMax: 16,
  refImageMaxMb: 50,
  ratios: ['1:1', '16:9'],
  i2i: true,
};

const GPT2: ImageModel = {
  ...base,
  slug: 'gpt-image-2',
  routeSlug: 'gpt-image-2',
  name: 'GPT Image 2',
  credits: 319,
  creditsByVariant: { '~low': 89, '~medium': 89, '~high': 319 },
  extras: { quality: true, outputFormat: true },
};
const FLAT: ImageModel = {
  ...base,
  slug: 'gpt-image-1.5',
  routeSlug: 'gpt-image-1-5',
  name: 'GPT Image 1.5',
  credits: 124,
  extras: { quality: { tiers: ['low', 'medium', 'high'], default: 'medium' } },
};
const WITH_SHADOW: ImageModel = {
  ...base,
  slug: 'recraft-v4',
  routeSlug: 'recraft-v4',
  name: 'Recraft V4',
  credits: 71,
  creditsByVariant: { '~high': 500 },
  shadows: [{ slug: 'recraft-v4-vector', credits: 124 }],
};

const forms = buildImageCreationForms([GPT2, FLAT, WITH_SHADOW], []);
const formOf = (formId: string) => {
  const form = forms.find((item) => item.formId === formId);
  if (!form) throw new Error(`missing form ${formId}`);
  return form;
};
const submit = (input: Record<string, unknown>) => ({
  tool: 'create-image',
  prompt: 'portrait of a beautiful woman',
  aspectRatio: '1:1',
  ...input,
});

describe('create-image:gpt-image-2 估价随 Quality', () => {
  const form = formOf('create-image:gpt-image-2');
  it.each([
    ['low', 1, 89],
    ['medium', 1, 89],
    ['high', 1, 319],
    ['high', 3, 957],
    ['medium', 2, 178],
  ])('%s × %i 张 = %i', (quality, imageCount, credits) => {
    const input = submit({ resolutionTier: '1k', quality, imageCount });
    expect(form.estimateCredits(input)).toBe(credits);
  });

  it('不带 quality / auto → 最贵档(与内核 fail-closed 同答)', () => {
    expect(form.estimateCredits(submit({}))).toBe(319);
    expect(form.estimateCredits(submit({ quality: 'auto' }))).toBe(319);
  });

  it('估价键 = resolve 后提交体的键(内核读的就是那一份)', () => {
    const input = submit({ resolutionTier: '1k', quality: 'medium' });
    const resolved = form.resolve(input);
    expect(billingVariantOf(resolved.input)).toBe('1k~medium');
  });
});

describe('没有分档价的模型:估价与此前逐字相同', () => {
  it('gpt-image-1.5 任何 quality 都是 credits × 张数', () => {
    const form = formOf('create-image:gpt-image-1.5');
    for (const quality of ['low', 'medium', 'high', undefined]) {
      expect(form.estimateCredits(submit({ quality, imageCount: 2 }))).toBe(
        248
      );
    }
  });

  it('影子条用自己的价,不继承父条的分档表', () => {
    const form = formOf('create-image:recraft-v4-vector');
    expect(form.estimateCredits(submit({ quality: 'high' }))).toBe(124);
  });
});

describe('Auto 选中 gpt-image-2:按同一张分档表报价', () => {
  it('Auto 池只有 gpt-image-2 时,quality 随体按档、缺省按最贵档', () => {
    const auto = buildImageCreationForms([GPT2], []).find(
      (item) => item.formId === 'create-image:auto'
    )!;
    expect(auto.estimateCredits(submit({ quality: 'low' }))).toBe(89);
    expect(auto.estimateCredits(submit({}))).toBe(319);
  });
});
