/**
 * /suite/create-image 裸进时的默认落地模型:买得起默认段就落默认段;买不起
 * 就落目录顺序里第一个买得起的模型;余额未知(未登录 / 读余额失败)或一个都
 * 买不起时回默认段(2026-09-15:见面礼 40 分 vs 默认 nano-banana-2 89 分)。
 */
import { describe, expect, it } from 'vitest';

import { DEFAULT_CREATE_MODEL } from '@/shared/blocks/image-suite/data';
import {
  pickCreateImageLandingModel,
  pickRememberedLandingModel,
} from '@/shared/blocks/image-suite/landing-model';
import type { ImageModel } from '@/shared/blocks/image-suite/types';

function model(
  slug: string,
  routeSlug: string,
  credits: number,
  extra: Partial<ImageModel> = {}
): ImageModel {
  return {
    slug,
    routeSlug,
    name: slug,
    tagline: '',
    description: '',
    provider: 'test',
    vendorFilter: 'Test',
    badges: [],
    featureTags: [],
    refImagesMax: 0,
    refImageMaxMb: 20,
    credits,
    ratios: ['1:1'],
    ...extra,
  };
}

const models: ImageModel[] = [
  model('gpt-image-2', 'gpt-image-2', 89),
  model('gemini-3.1-flash-image', DEFAULT_CREATE_MODEL, 89),
  model('qwen-image', 'qwen-image', 54),
  model('z-image-turbo', 'z-image', 18),
];

describe('pickCreateImageLandingModel', () => {
  it('余额未知(未登录 / 读余额失败)→ 默认段', () => {
    expect(pickCreateImageLandingModel(models, undefined)).toBe(
      DEFAULT_CREATE_MODEL
    );
  });

  it('买得起默认模型 → 默认段', () => {
    expect(pickCreateImageLandingModel(models, 89)).toBe(DEFAULT_CREATE_MODEL);
    expect(pickCreateImageLandingModel(models, 5_000)).toBe(
      DEFAULT_CREATE_MODEL
    );
  });

  it('买不起默认 → 目录顺序里第一个买得起的(见面礼 40 → z-image)', () => {
    expect(pickCreateImageLandingModel(models, 40)).toBe('z-image');
    // 60 分:gpt(89)不行,qwen(54)是顺序里第一个买得起的,不取最便宜的 z-image。
    expect(pickCreateImageLandingModel(models, 60)).toBe('qwen-image');
  });

  it('一个都买不起 → 默认段(工作台照常渲染,提交时内核回 insufficient_credits)', () => {
    expect(pickCreateImageLandingModel(models, 5)).toBe(DEFAULT_CREATE_MODEL);
    expect(pickCreateImageLandingModel(models, 0)).toBe(DEFAULT_CREATE_MODEL);
  });

  it('默认段不在目录里(下架)→ 仍回默认段,由工具页 404 兜底', () => {
    const noDefault = models.filter(
      (entry) => entry.routeSlug !== DEFAULT_CREATE_MODEL
    );
    expect(pickCreateImageLandingModel(noDefault, 5_000)).toBe(
      DEFAULT_CREATE_MODEL
    );
  });

  it('available=false 的挂牌模型不参与回落(它们没有表单,落上去提交必 400)', () => {
    const withHidden: ImageModel[] = [
      model('hidden-cheap', 'hidden-cheap', 1, { available: false }),
      ...models,
    ];
    expect(pickCreateImageLandingModel(withHidden, 40)).toBe('z-image');
  });

  it('非法余额(NaN / 负数)视同未知', () => {
    expect(pickCreateImageLandingModel(models, Number.NaN)).toBe(
      DEFAULT_CREATE_MODEL
    );
    expect(pickCreateImageLandingModel(models, -1)).toBe(DEFAULT_CREATE_MODEL);
  });
});

/**
 * 记忆模型 cookie(lqwart_cim_model,值 = routeSlug)的落点校验(LQW-257):
 * 合法就一跳落到记忆段;下架 / 买不起 / 乱值返回 null,由原规则接手。
 */
describe('pickRememberedLandingModel', () => {
  const withHidden: ImageModel[] = [
    ...models,
    model('hidden-model', 'hidden-model', 1, { available: false }),
  ];

  it('合法:在目录里、没下架、买得起 → 落记忆段', () => {
    expect(
      pickRememberedLandingModel(models, 'z-image', {
        signedIn: true,
        availableCredits: 5_000,
      })
    ).toBe('z-image');
    // 未登录不校验余额。
    expect(
      pickRememberedLandingModel(models, 'gpt-image-2', { signedIn: false })
    ).toBe('gpt-image-2');
  });

  it('已下架:不在目录里,或挂牌 available=false → null', () => {
    expect(
      pickRememberedLandingModel(models, 'retired-model', { signedIn: false })
    ).toBeNull();
    expect(
      pickRememberedLandingModel(withHidden, 'hidden-model', {
        signedIn: true,
        availableCredits: 5_000,
      })
    ).toBeNull();
  });

  it('已登录买不起,或余额读不到 / 非法 → null(不落一个必撞积分不足的模型)', () => {
    expect(
      pickRememberedLandingModel(models, 'gpt-image-2', {
        signedIn: true,
        availableCredits: 40,
      })
    ).toBeNull();
    // 刚好买得起算买得起。
    expect(
      pickRememberedLandingModel(models, 'gpt-image-2', {
        signedIn: true,
        availableCredits: 89,
      })
    ).toBe('gpt-image-2');
    expect(
      pickRememberedLandingModel(models, 'z-image', { signedIn: true })
    ).toBeNull();
    expect(
      pickRememberedLandingModel(models, 'z-image', {
        signedIn: true,
        availableCredits: Number.NaN,
      })
    ).toBeNull();
  });

  it('乱值:空 / 非字符串 / 大写 / 带路径或脚本字符 / 超长 → null', () => {
    const viewer = { signedIn: false } as const;
    for (const value of [
      undefined,
      null,
      '',
      'Z-IMAGE',
      '../z-image',
      'z-image/extra',
      '<script>',
      'z image',
      'a'.repeat(80),
    ]) {
      expect(pickRememberedLandingModel(models, value, viewer)).toBeNull();
    }
  });
});
