// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AssetCard } from '@/shared/blocks/image-suite/asset-card';
import { modelBrandOf } from '@/shared/blocks/image-suite/provider-icons';
import type { AssetLibraryItem } from '@/shared/contracts/asset-library';

vi.mock('@/core/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

/**
 * 2026-08-24 从生产 `/api/assets/facets` 取的**全量** model_slug —— 资产库里
 * 真实存在过的每一个模型,一条不删。
 *
 * 这张表存在的唯一理由:落到中性标 `generic` 是**静默**的 —— 不报错、不告警、
 * 不缺元素,只是那张卡看起来没有品牌。要靠肉眼在一屏图片墙里发现「这颗灰块
 * 本该是 ElevenLabs」几乎不可能,所以把每一条的归属钉死在这里。
 *
 * 资产库读面**没有 provider 字段**(只有 model_slug),所以这里一律单参数调用
 * —— 与卡片真实的调用形态一致。曾经因此漏掉 `gpt-image-2`:那条规则只认
 * provider,而资产库永远给不出 provider。
 */
const PRODUCTION_SLUGS = [
  // Google 家族(gemini / nano-banana / veo / imagen / lyria)
  ['gemini-3.1-flash-image', 'google'],
  ['gemini-3-pro-image', 'google'],
  ['gemini-3.1-flash-lite-image', 'google'],
  ['nano-banana', 'google'],
  ['nano-banana-edit', 'google'],
  ['nano-banana-pro-edit', 'google'],
  ['veo-3.1-lite', 'google'],
  // Lyria 是 Google DeepMind 的音乐模型,slug 里既没有 google 也没有 gemini。
  ['lyria2', 'google'],
  ['lyria-3-clip-preview', 'google'],
  // OpenAI
  ['gpt-image-2', 'gpt'],
  // 字节家族(seedream / seedance / dreamactor / world-shot)
  ['seedream-4.0', 'seedream'],
  ['seedream-4.5', 'seedream'],
  ['seedream-5.0-pro', 'seedream'],
  ['seedance-1.5-pro', 'seedream'],
  ['seedance-2.0', 'seedream'],
  ['dreamactor-v2', 'seedream'],
  // registry 里它的 family 就是 'seedream'(0044),但 slug 不以之开头。
  ['world-shot-seedream', 'seedream'],
  // 阿里家族(wan / qwen / z-image)
  ['wan-2.2', 'wan-qwen'],
  ['wan-2.7', 'wan-qwen'],
  ['wan-2.7-image', 'wan-qwen'],
  ['wan-ref2v', 'wan-qwen'],
  ['wan-vace', 'wan-qwen'],
  ['qwen-image', 'wan-qwen'],
  ['z-image-turbo', 'wan-qwen'],
  // xAI
  ['grok-imagine', 'grok'],
  ['grok-imagine-video', 'grok'],
  ['grok-extend-video', 'grok'],
  // Kling
  ['kling-o1-edit', 'kling'],
  ['kling-o1-flf', 'kling'],
  ['kling-2-6-motion', 'kling'],
  ['kling-3-omni-video', 'kling'],
  // MiniMax(hailuo 是同一家的视频线)
  ['minimax-speech-2-8-hd', 'minimax'],
  ['minimax-voice-clone', 'minimax'],
  ['minimax-voice-design', 'minimax'],
  ['hailuo-02', 'minimax'],
  ['eleven-tts-multilingual-v2', 'elevenlabs'],
  ['eleven-v3', 'elevenlabs'],
  ['eleven-sound-effects', 'elevenlabs'],
  ['eleven-voice-changer', 'elevenlabs'],
  // 其余单家
  ['flux-2-pro', 'flux'],
  ['pixverse-v6', 'pixverse'],
  ['vidu-q2', 'vidu'],
  ['topaz-upscale', 'topaz'],
  // 白牌成自家引擎的三条(站点双环标)
  ['house-upscale', 'house'],
  ['wan-motion', 'house'],
  ['sync-lipsync-v3', 'house'],
  // Tencent-Hunyuan 的 GitHub 组织头像,Decart / Mirelo 取自各自官网 favicon)。
  ['hunyuan-world-pano', 'hunyuan'],
  ['hunyuan-world-3d', 'hunyuan'],
  // Lucy 是 Decart 的模型(fal 端点 decart/lucy-restyle)。
  ['lucy-restyle', 'decart'],
  ['mirelo-sfx', 'mirelo'],
  // —— 以下四条**故意**是中性标,每条的理由都不同 ——
  // CassetteAI 的 favicon 是一张写实卡带插画(渐变 + 阴影 + 卷轴细节),
  // 不是可缩放的标识,缩到 14px 只剩一块青色。
  ['cassette-music-full', 'generic'],
  // FlashVSR 是学术开源项目(OpenImagingLab 的论文),没有品牌标。
  ['flashvsr-upscale', 'generic'],
  // LightX 挂在 fal-ai/ 命名空间下,查不到确切归属,宁可不认。
  ['lightx-relight', 'generic'],
  // VOID 是 Netflix 开源的模型(github.com/netflix/void-model)。模型本身
  // 没有标,而挂 Netflix 的标会让人以为这是 Netflix 的产品 —— 那是冒充。
  ['void-inpaint', 'generic'],
] as const;

const BASE_ITEM: AssetLibraryItem = {
  id: 'asset-1',
  createdAt: 1_754_000_000_000,
  groupKey: '2026-08',
  kind: 'image',
  contentType: 'image/png',
  url: 'https://media.example.com/a.png',
  thumbUrl: 'https://media.example.com/a-thumb.png',
  width: 1024,
  height: 1024,
  durationMs: null,
  resolutionLabel: '1K',
  prompt: 'A lighthouse at dawn',
  title: null,
  modelSlug: 'seedream-4.0',
  toolSlug: null,
  favorite: false,
  labelIds: [],
  folderId: null,
  jobId: null,
  source: 'kernel',
};

const NOOP = () => undefined;

let container: HTMLDivElement;
let root: Root;

function renderCard(item: AssetLibraryItem): void {
  act(() =>
    root.render(
      <AssetCard
        item={item}
        width={200}
        height={200}
        selected={false}
        useMenuOpen={false}
        cardMenuOpen={false}
        onToggleSelect={NOOP}
        onToggleFavorite={NOOP}
        onUseMenuOpenChange={NOOP}
        onCardMenuOpenChange={NOOP}
      />
    )
  );
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('资产库卡片的模型品牌', () => {
  it.each(PRODUCTION_SLUGS)('%s 认成 %s', (slug, brand) => {
    expect(modelBrandOf(slug)).toBe(brand);
  });

  it('左下角画的是品牌图形,不再印 canonical slug', () => {
    renderCard(BASE_ITEM);

    const badge = container.querySelector<HTMLElement>(
      '[data-testid="asset-card-model-brand"]'
    );
    expect(badge?.dataset.modelBrand).toBe('seedream');
    expect(badge?.querySelector('svg')).not.toBeNull();
    expect(container.textContent).not.toContain('seedream-4.0');
    // 分辨率档照旧显示,它和 logo 是两枚独立胶囊。
    expect(container.textContent).toContain('1K');
  });

  it('视频的时长和 logo 排在同一行(时长不再留在右下角)', () => {
    renderCard({
      ...BASE_ITEM,
      kind: 'video',
      contentType: 'video/mp4',
      url: 'https://media.example.com/a.mp4',
      thumbUrl: null,
      durationMs: 5_000,
      // 视频不报分辨率档 —— 360p 套 K 档会被标成 1K,那是撒谎。
      resolutionLabel: null,
      modelSlug: 'kling-o1-flf',
    });

    const badge = container.querySelector<HTMLElement>(
      '[data-testid="asset-card-model-brand"]'
    );
    expect(badge?.dataset.modelBrand).toBe('kling');
    expect(badge?.parentElement?.textContent).toContain('0:05');
  });

  it('格式徽章不许折行 —— 窄卡上会溢出到卡面', () => {
    renderCard({ ...BASE_ITEM, kind: '3d', modelSlug: 'hunyuan-world-3d' });

    const badge = container.querySelector<HTMLElement>(
      '[data-testid="asset-card-model-brand"]'
    )?.parentElement?.children[0] as HTMLElement;
    expect(badge.textContent).toContain('3D World');
    /*
     * flex 把胶囊压到放不下单行,文字折成两行,而 `h-5` 钉死了高度 —— 第二行
     * 直接溢出到卡面。happy-dom 不跑真实布局(量不到 scrollHeight),所以这里
     * 只能钉住这两个类不被顺手删掉。
     */
    expect(badge.className).toContain('whitespace-nowrap');
    expect(badge.className).toContain('overflow-hidden');
  });

  it('模型未知的资产不画 logo,而不是画一颗空徽章', () => {
    renderCard({ ...BASE_ITEM, modelSlug: null });

    expect(
      container.querySelector('[data-testid="asset-card-model-brand"]')
    ).toBeNull();
    expect(container.textContent).toContain('1K');
  });
});
