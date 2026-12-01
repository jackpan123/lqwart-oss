/**
 * Tools 底座(src/config/tools)的结构断言 —— fixture 注入版。
 *
 * 表单生成是纯函数(buildImageCreationForms:名录进、表单出),这里喂
 * 手造名录验证生成/装配/resolve 语义;真实名录来自 registry 投影,其
 * DB 半边在 tests/models/model-catalog.test.ts(PGlite 真迁移链)。
 */
import { AutoModelUnavailableError } from '@/platform/kernel/auto-image-model';
import { describe, expect, it } from 'vitest';

import { assembleCreationForms, creationFormId } from '@/config/tools';
import { TOOL_CATALOG } from '@/config/tools/catalog';
import { buildImageCreationForms } from '@/config/tools/image-forms';
import { suiteToolMedia, toolCardMedia } from '@/shared/blocks/ai-tools/assets';
import {
  PINNED_TOOL_CATALOG,
  toolKeyFromHref,
} from '@/shared/blocks/home/pinned-tools';
import {
  IMAGE_TOOLS,
  SUITE_CARD_ORDER,
} from '@/shared/blocks/image-suite/data';
import type {
  EditImageModel,
  ImageModel,
} from '@/shared/blocks/image-suite/types';
import { VIDEO_SUITE_CARD_ORDER } from '@/shared/blocks/video-suite/data';

const createFixture: ImageModel[] = [
  {
    slug: 'fixture-t2i',
    routeSlug: 'fixture-t2i',
    name: 'Fixture T2I',
    tagline: '',
    description: '',
    provider: 'house',
    vendorFilter: 'LQW Art',
    badges: [],
    featureTags: [],
    refImagesMax: 10,
    refImageMaxMb: 20,
    credits: 3,
    ratios: ['1:1'],
  },
  {
    slug: 'fixture-t2i-2',
    routeSlug: 'fixture-t2i-2',
    name: 'Fixture T2I 2',
    tagline: '',
    description: '',
    provider: 'house',
    vendorFilter: 'LQW Art',
    badges: [],
    featureTags: [],
    refImagesMax: 10,
    refImageMaxMb: 20,
    credits: 1,
    ratios: ['1:1'],
    // Auto 的 i2i 候选池测试用:池里唯一有 i2i 能力的模型。
    i2i: true,
  },
];
const editFixture: EditImageModel[] = [
  {
    slug: 'fixture-edit',
    name: 'Fixture Edit',
    tagline: '',
    provider: 'house',
    credits: 5,
    disabledModes: [],
  },
];
const variationFixture: ImageModel[] = [
  {
    ...createFixture[1],
    slug: 'fixture-variation',
    routeSlug: 'fixture-variation',
    name: 'Fixture Variation',
    i2i: true,
  },
];

const forms = assembleCreationForms([
  buildImageCreationForms(createFixture, editFixture),
]);
/**
 * 判据必须与 image-forms.ts 一致:**有 field schema 的才是 workbench 工具**。
 * 写成 `slug !== 'edit-image'` 会在下一个自有面板工具上架时静默失配 ——
 * animate-video(视频面)就是那一个。
 */
const workbenchToolCount = IMAGE_TOOLS.filter(
  (tool) => tool.fields.length > 0
).length;

describe('creation forms registry (fixture 注入)', () => {
  it('全量生成:8 工具 × 生图池 + edit-image × 编辑池 + create-image:auto,formId 可查', () => {
    expect(forms.size).toBe(
      workbenchToolCount * createFixture.length + editFixture.length + 1
    );
    expect(
      forms.get(creationFormId('create-image', 'fixture-t2i'))
    ).toBeDefined();
    expect(
      forms.get(creationFormId('edit-image', 'fixture-edit'))
    ).toBeDefined();
    expect(forms.get('create-image:auto')).toBeDefined();
    // auto 只属于 create-image:其余 7 个 workbench 工具没有 auto 表单。
    expect(forms.get('image-variations:auto')).toBeUndefined();
    expect(forms.get('nope:nope')).toBeUndefined();
    /*
     * 自有面板的工具(edit-image 画布式、animate-video 视频面)绝不能被
     * 配上「图像 workbench × 每个生图模型」的表单:那种表单的 capability 是
     * image.t2i,而这两个面根本不生图,提交上去要么拿错端点要么被内核拒。
     */
    expect(
      forms.get(creationFormId('animate-video', 'fixture-t2i'))
    ).toBeUndefined();
  });

  it('resolve 语义:带图 = i2i,纯文本 = 工具基准 capability', () => {
    const form = forms.get('create-image:fixture-t2i')!;
    const base = { tool: 'create-image', prompt: 'a boat' };
    expect(form.resolve(base).capability).toBe('image.t2i');
    expect(
      form.resolve({ ...base, imageUrls: ['https://x/1.png'] }).capability
    ).toBe('image.i2i');
    expect(form.resolve(base).canonicalModelId).toBe('fixture-t2i');
  });

  it('Image Variations registers its independent model catalog', () => {
    const separated = assembleCreationForms([
      buildImageCreationForms(createFixture, editFixture, variationFixture),
    ]);

    expect(separated.get('image-variations:fixture-variation')).toBeDefined();
    expect(separated.get('image-variations:fixture-t2i')).toBeUndefined();
    expect(separated.get('create-image:fixture-variation')).toBeUndefined();
    expect(separated.get('create-image:fixture-t2i')).toBeDefined();
  });

  it('estimateCredits 与注入名录同源:credits × imageCount', () => {
    const form = forms.get('create-image:fixture-t2i')!;
    expect(form.estimateCredits({ imageCount: 3 })).toBe(9);
    expect(form.estimateCredits({})).toBe(3);
    expect(forms.get('edit-image:fixture-edit')!.estimateCredits({})).toBe(5);
  });

  it('Mode / Format 影子条(LQW-56):表单只注册在 create-image 下,estimateCredits 用影子价', () => {
    const parent: ImageModel = {
      ...createFixture[1],
      slug: 'fixture-parent',
      routeSlug: 'fixture-parent',
      name: 'Fixture Parent',
      credits: 71,
      resolutionTiers: ['2K'],
      shadows: [
        { slug: 'fixture-parent-pro', credits: 372 },
        { slug: 'fixture-parent-vector', credits: 124 },
      ],
    };
    const withShadows = assembleCreationForms([
      buildImageCreationForms([parent], editFixture, [parent]),
    ]);

    const pro = withShadows.get('create-image:fixture-parent-pro')!;
    expect(pro).toBeDefined();
    expect(withShadows.get('create-image:fixture-parent-vector')).toBeDefined();
    expect(pro.estimateCredits({ imageCount: 2 })).toBe(744);
    expect(
      withShadows
        .get('create-image:fixture-parent-vector')!
        .estimateCredits({})
    ).toBe(124);
    // 父条自己的表单与价不变。
    expect(
      withShadows.get('create-image:fixture-parent')!.estimateCredits({})
    ).toBe(71);
    // resolve 打影子 id;档位继承父条(缺 tier 时补父条首档)。
    const resolved = pro.resolve({ tool: 'create-image', prompt: 'x' });
    expect(resolved.canonicalModelId).toBe('fixture-parent-pro');
    expect(
      (resolved.input as Record<string, unknown>).resolutionTier
    ).toBe('2k');

    // 其它工具面只提交父条:影子表单一张都没有。
    for (const [formId] of withShadows) {
      if (formId.includes('fixture-parent-')) {
        expect(formId.startsWith('create-image:')).toBe(true);
      }
    }
    expect(
      withShadows.get('image-variations:fixture-parent-pro')
    ).toBeUndefined();
  });

  it('inputSchema loose:未知键透传而非剥除(executor 白名单是唯一闸)', () => {
    const form = forms.get('create-image:fixture-t2i')!;
    const parsed = form.inputSchema.parse({
      tool: 'create-image',
      prompt: 'x',
      someFutureField: 'kept',
    }) as Record<string, unknown>;
    expect(parsed.someFutureField).toBe('kept');
  });

  it('create-image:auto:纯文本按规则词表选模,报价 = 所选模型价 × 张数', () => {
    const auto = forms.get('create-image:auto')!;
    const resolved = auto.resolve({ tool: 'create-image', prompt: 'a boat' });
    // 规则词表(gemini/gpt/qwen 三 id)都不在 fixture 池 → 落到候选池首位。
    expect(resolved.canonicalModelId).toBe('fixture-t2i');
    expect(resolved.capability).toBe('image.t2i');
    expect(
      (resolved.input as { _auto?: { selectedCanonicalModelId?: string } })
        ._auto?.selectedCanonicalModelId
    ).toBe('fixture-t2i');
    expect(auto.estimateCredits({ prompt: 'a boat', imageCount: 2 })).toBe(6);
  });

  it('create-image:auto 预算回落:余额不够所选模型时换成买得起的,报价同步;ctx 不进提交体', () => {
    const auto = forms.get('create-image:auto')!;
    const input = { tool: 'create-image', prompt: 'a boat' };
    // fixture-t2i 3 分买不起(余额 2)→ 回落到 1 分的 fixture-t2i-2。
    const fallback = auto.resolve(input, { availableCredits: 2 });
    expect(fallback.canonicalModelId).toBe('fixture-t2i-2');
    expect(
      (fallback.input as { _auto?: { selectedCanonicalModelId?: string } })
        ._auto?.selectedCanonicalModelId
    ).toBe('fixture-t2i-2');
    expect(fallback.input).not.toHaveProperty('availableCredits');
    expect(auto.estimateCredits(input, { availableCredits: 2 })).toBe(1);
    // 每张预算 = 余额 ÷ 张数:余额 3、2 张 → 每张 1 → 仍回落;单张则买得起。
    expect(
      auto.resolve({ ...input, imageCount: 2 }, { availableCredits: 3 })
        .canonicalModelId
    ).toBe('fixture-t2i-2');
    expect(auto.resolve(input, { availableCredits: 3 }).canonicalModelId).toBe(
      'fixture-t2i'
    );
    // 一个都买不起:保留原选择(内核回 insufficient_credits)。
    expect(auto.resolve(input, { availableCredits: 0 }).canonicalModelId).toBe(
      'fixture-t2i'
    );
    // 不给 ctx:与引入前一致。
    expect(auto.resolve(input).canonicalModelId).toBe('fixture-t2i');
  });

  it('create-image:auto 带图 = i2i:候选池收窄到 i2i 模型,t2i-only 不会被选中', () => {
    const auto = forms.get('create-image:auto')!;
    const resolved = auto.resolve({
      tool: 'create-image',
      prompt: 'a boat',
      imageUrls: ['https://x/1.png'],
    });
    expect(resolved.capability).toBe('image.i2i');
    // 池里唯一 i2i 模型;若不过滤会选中 fixture-t2i,内核 S9 必拒
    // CAPABILITY_UNSUPPORTED(先扣费再退款的形态)。
    expect(resolved.canonicalModelId).toBe('fixture-t2i-2');
  });

  it('create-image:auto i2i 池空时抛 AutoModelUnavailableError(总线映射 model_unavailable)', () => {
    const noI2i = assembleCreationForms([
      buildImageCreationForms([createFixture[0]], editFixture),
    ]);
    expect(() =>
      noI2i.get('create-image:auto')!.resolve({
        tool: 'create-image',
        prompt: 'a boat',
        imageUrls: ['https://x/1.png'],
      })
    ).toThrow(AutoModelUnavailableError);
  });

  it('装配不变量:撞键 / 非法 formId 当场 throw', () => {
    const dup = buildImageCreationForms(createFixture, editFixture);
    expect(() => assembleCreationForms([dup, dup])).toThrow(/duplicate/);
    expect(() =>
      assembleCreationForms([
        [
          {
            ...dup[0],
            formId: 'Bad_Form!',
          },
        ],
      ])
    ).toThrow(/illegal/);
  });
});

describe('tool catalog (ai-tools 目录页)', () => {
  const cards = TOOL_CATALOG.flatMap((section) => section.cards);

  it('卡 key 全局唯一', () => {
    const keys = cards.map((card) => card.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('每张卡的 pin key(href 尾段)都在钉选目录里 —— 三处角标同一 key 空间', () => {
    for (const card of cards) {
      const key = toolKeyFromHref(card.href);
      expect(PINNED_TOOL_CATALOG.has(key), `${card.key} → ${key}`).toBe(true);
    }
  });

  it('每张卡的素材键在媒体映射里可解析(缺素材=显式改映射,不静默坏图)', () => {
    for (const card of cards) {
      expect(toolCardMedia(card.mediaKey ?? card.key), card.key).not.toBeNull();
    }
  });
});

describe('suite 域页卡片素材(/suite/image + /suite/video)', () => {
  it('两个域页的每个 slug 都解析得到 poster + 演示片', () => {
    for (const slug of [...SUITE_CARD_ORDER, ...VIDEO_SUITE_CARD_ORDER]) {
      const media = suiteToolMedia(slug);
      expect(media, slug).not.toBeNull();
      expect(media?.poster, slug).toMatch(/\.(webp|jpg)$/);
      expect(media?.video, slug).toMatch(/\.mp4$/);
    }
  });

  /*
   * character 段有三张派生卡的 href 指回这两段的工具面(character-image →
   * /suite/create-image、character-video → /suite/animate-video)。反查表若
   * 全扫 catalog,后写的派生卡会把域页卡的素材覆盖掉 —— 卡片照样有图,只是
   * 贴错,肉眼极难发现。这两条钉住那两格。
   */
  it('派生卡不夺舍域页卡的素材', () => {
    expect(suiteToolMedia('create-image')?.video).toBe(
      toolCardMedia('create-image')?.video
    );
    expect(suiteToolMedia('animate-video')?.video).toBe(
      toolCardMedia('frame-to-video')?.video
    );
  });
});
