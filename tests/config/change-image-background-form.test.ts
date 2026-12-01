/**
 * 换背景面的提示词包装回归(LQW-117 批④修复,LQW-103 补用例):
 * resolve 把用户原句包进四段「只换背景」指令,两张图时第四句点名背景参考图,
 * 一张图时没有第四句。
 */
import { describe, expect, it } from 'vitest';

import { buildImageCreationForms } from '@/config/tools/image-forms';
import type { ImageModel } from '@/shared/blocks/image-suite/types';

const fixture: ImageModel[] = [
  {
    slug: 'fixture-banana-pro',
    routeSlug: 'fixture-banana-pro',
    name: 'Fixture Banana Pro',
    tagline: '',
    description: '',
    provider: 'house',
    vendorFilter: 'LQW Art',
    badges: [],
    featureTags: [],
    refImagesMax: 10,
    refImageMaxMb: 20,
    credits: 195,
    ratios: ['1:1'],
    i2i: true,
  },
];

const inputOf = (resolved: { input: unknown }) =>
  resolved.input as Record<string, unknown>;

const form = buildImageCreationForms(fixture, []).find(
  (item) => item.formId === 'change-image-background:fixture-banana-pro'
);

describe('change-image-background resolve 提示词包装', () => {
  it('两张图:四段包装,原句加引号,第四句点名第二张图', () => {
    expect(form).toBeDefined();
    const resolved = form!.resolve({
      tool: 'change-image-background',
      prompt: 'a calm lakeside at dawn',
      imageUrls: ['https://media.example/subject.png', 'https://media.example/bg.png'],
    });
    expect(resolved.canonicalModelId).toBe('fixture-banana-pro');
    expect(inputOf(resolved).prompt).toBe(
      'Replace only the background of the input image. Keep the main subject, identity, pose, clothing, and foreground details unchanged. The new background should be: "a calm lakeside at dawn". Use the second input image as the visual reference for the new background.'
    );
    expect(inputOf(resolved).imageUrls).toEqual([
      'https://media.example/subject.png',
      'https://media.example/bg.png',
    ]);
  });

  it('一张图:没有第四句', () => {
    const resolved = form!.resolve({
      tool: 'change-image-background',
      prompt: 'a calm lakeside at dawn',
      imageUrls: ['https://media.example/subject.png'],
    });
    expect(inputOf(resolved).prompt).toBe(
      'Replace only the background of the input image. Keep the main subject, identity, pose, clothing, and foreground details unchanged. The new background should be: "a calm lakeside at dawn".'
    );
  });

  it('其它面不包装', () => {
    const multiView = buildImageCreationForms(fixture, []).find(
      (item) => item.formId === 'create-image:fixture-banana-pro'
    );
    const resolved = multiView!.resolve({
      tool: 'create-image',
      prompt: 'a calm lakeside at dawn',
    });
    expect(inputOf(resolved).prompt).toBe('a calm lakeside at dawn');
  });
});
