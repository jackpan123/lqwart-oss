import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { ModelBrandIcon } from '@/shared/blocks/image-suite/provider-icons';

const CASES = [
  ['seedream-4.5', 'bytedance', 'Seedream 4.5', 'seedream'],
  ['recraft-v4', 'recraft', 'Recraft V4', 'recraft'],
  ['reve', 'reve', 'Reve 2.1', 'reve'],
  ['kling-3-omni', 'kling', 'Kling 3.0 Omni', 'kling'],
  ['flux-2-pro', 'bfl', 'Flux 2 Pro', 'flux'],
  ['juggernaut-xl', 'stability', 'Juggernaut XL', 'sd'],
  ['minimax-h3', 'minimax', 'MiniMax H3', 'minimax'],
  ['hailuo-02', 'minimax', 'Hailuo 02', 'minimax'],
  ['pixverse-c1', 'pixverse', 'PixVerse C1', 'pixverse'],
  ['vidu-q3', 'vidu', 'Vidu Q3', 'vidu'],
  ['ltx-2.3', 'lightricks', 'LTX 2.3', 'ltx'],
  ['happyhorse-1.1', 'alibaba', 'HappyHorse 1.1', 'happyhorse'],
  // Motion Sync 的 DreamActor 是 BytePlus(字节)家族,与 Seedance / OmniHuman 同一颗标。
  // 选择器行只按 slug 认(motion 装饰表没有 provider 字段),所以这里 provider 给空。
  ['dreamactor-v2', '', 'DreamActor M2.0', 'seedream'],
] as const;

describe('ModelBrandIcon', () => {

  it('uses a neutral model symbol, never the model initial, for unknown vendors', () => {
    const markup = renderToStaticMarkup(
      <ModelBrandIcon slug="future-model" provider="future" name="Future" />
    );

    expect(markup).toContain('data-model-brand="generic"');
    expect(markup).not.toContain('<text');
    expect(markup).not.toContain('>F<');
  });
});
