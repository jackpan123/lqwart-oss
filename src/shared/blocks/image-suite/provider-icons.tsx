/**
 * Provider badges for model pickers and asset cards.
 *
 * Each provider is shown as a neutral monogram (no third-party logo artwork),
 * so the open-source build carries no brand graphics. `modelBrandOf` maps a model
 * slug/provider to its brand key; hosts put it on `data-model-brand`.
 */

import { CubeIcon } from '@/shared/blocks/video-suite/icons';

import type { ModelPanelIcon } from './model-selector-entries';

type GlyphProps = { className?: string };

type Brand =
  | 'google'
  | 'gpt'
  | 'seedream'
  | 'recraft'
  | 'reve'
  | 'wan-qwen'
  | 'grok'
  | 'kling'
  | 'flux'
  | 'sd'
  | 'topaz'
  | 'house'
  | 'creatify'
  | 'minimax'
  | 'pixverse'
  | 'vidu'
  | 'ltx'
  | 'happyhorse'
  | 'elevenlabs'
  | 'hunyuan'
  | 'decart'
  | 'mirelo'
  | 'claude'
  | 'deepseek'
  | 'kimi'
  | 'zai'
  | 'generic';

/** Monogram text and background colour per brand. */
const MONOGRAMS: Record<Brand, { text: string; color: string }> = {
  google: { text: 'G', color: '#3b6fd8' },
  gpt: { text: 'AI', color: '#3f4448' },
  seedream: { text: 'BD', color: '#2b7de0' },
  recraft: { text: 'Rc', color: '#d0432f' },
  reve: { text: 'Rv', color: '#7a4ad8' },
  'wan-qwen': { text: 'Q', color: '#6b4ee6' },
  grok: { text: 'X', color: '#2f3336' },
  kling: { text: 'K', color: '#1f9d74' },
  flux: { text: 'F', color: '#444a52' },
  sd: { text: 'SD', color: '#8b3fd9' },
  topaz: { text: 'Tz', color: '#2a6fdb' },
  house: { text: 'LQ', color: '#16a85a' },
  creatify: { text: 'Cr', color: '#e0457b' },
  minimax: { text: 'M', color: '#e8504a' },
  pixverse: { text: 'Px', color: '#5b5bd6' },
  vidu: { text: 'Vd', color: '#2c9ad6' },
  ltx: { text: 'LT', color: '#3c4148' },
  happyhorse: { text: 'HH', color: '#d68a1f' },
  elevenlabs: { text: '11', color: '#30353a' },
  hunyuan: { text: 'HY', color: '#2477e0' },
  decart: { text: 'D', color: '#4b4f55' },
  mirelo: { text: 'Mi', color: '#b5489a' },
  claude: { text: 'C', color: '#c46a45' },
  deepseek: { text: 'DS', color: '#3d64e0' },
  kimi: { text: 'Ki', color: '#30353a' },
  zai: { text: 'Z', color: '#2d6be0' },
  generic: { text: '', color: '#3a3f44' },
};

function MonogramGlyph({ brand, className }: GlyphProps & { brand: Brand }) {
  const { text, color } = MONOGRAMS[brand];
  if (!text) return <CubeIcon className={className} />;
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <rect width="24" height="24" rx="6" fill={color} />
      <text
        x="12"
        y="12"
        dominantBaseline="central"
        textAnchor="middle"
        fill="#fff"
        fontSize={text.length > 1 ? 10 : 13}
        fontWeight={700}
        fontFamily="system-ui, sans-serif"
      >
        {text}
      </text>
    </svg>
  );
}

function resolveBrand(slug: string, provider: string): Brand {
  if (provider === 'topaz' || slug === 'topaz-upscale') return 'topaz';
  if (slug === 'house-upscale') return 'house';
  if (slug === 'wan-motion') return 'house';
  if (slug === 'wan-animate-replace') return 'house';
  if (slug === 'sync-lipsync-v3') return 'house';
  if (/^(omnihuman|dreamactor|byteplus-vcube)/.test(slug)) return 'seedream';
  if (provider === 'creatify' || slug.startsWith('creatify')) return 'creatify';
  if (
    provider === 'google' ||
    /^(nano-banana|gemini|imagen|veo|lyria)/.test(slug)
  )
    return 'google';
  if (provider === 'openai' || /^gpt-/.test(slug)) return 'gpt';
  if (
    provider === 'bytedance' ||
    /^(seedream|seedance)/.test(slug) ||
    slug === 'world-shot-seedream'
  )
    return 'seedream';
  if (provider === 'recraft' || slug.startsWith('recraft')) return 'recraft';
  if (provider === 'reve' || slug.startsWith('reve')) return 'reve';
  if (provider === 'xai' || slug.startsWith('grok')) return 'grok';
  if (provider === 'kling' || slug.startsWith('kling')) return 'kling';
  if (
    provider === 'bfl' ||
    slug.startsWith('flux') ||
    slug.startsWith('juggernaut-flux')
  )
    return 'flux';
  if (
    provider === 'stability' ||
    ['juggernaut-xl', 'dynavision-xl', 'wai-ani-ponyxl'].includes(slug)
  )
    return 'sd';
  if (provider === 'elevenlabs' || /^eleven-/.test(slug)) return 'elevenlabs';
  if (/^hunyuan/.test(slug)) return 'hunyuan';
  if (provider === 'decart' || /^lucy-/.test(slug)) return 'decart';
  if (provider === 'mirelo' || /^mirelo-/.test(slug)) return 'mirelo';
  if (provider === 'anthropic' || /^claude-/.test(slug)) return 'claude';
  if (provider === 'deepseek' || /^deepseek-/.test(slug)) return 'deepseek';
  if (provider === 'moonshotai' || /^kimi-/.test(slug)) return 'kimi';
  if (provider === 'z-ai' || /^glm-/.test(slug)) return 'zai';
  if (provider === 'minimax' || /^(minimax|hailuo)/.test(slug))
    return 'minimax';
  if (provider === 'pixverse' || /^(pixverse|pixelverse)/.test(slug))
    return 'pixverse';
  if (provider === 'vidu' || slug.startsWith('vidu')) return 'vidu';
  if (provider === 'lightricks' || slug.startsWith('ltx')) return 'ltx';
  if (slug.startsWith('happyhorse')) return 'happyhorse';
  if (provider === 'alibaba' || /^(wan|qwen|z-image)/.test(slug))
    return 'wan-qwen';
  return 'generic';
}


export function modelBrandOf(slug: string, provider = ''): string {
  return resolveBrand(slug, provider);
}

/** Bare badge without a container; the host decides size and background. */
export function ModelBrandGlyph({
  slug,
  provider = '',
  className,
}: {
  slug: string;
  provider?: string;
  className?: string;
}) {
  return <MonogramGlyph brand={resolveBrand(slug, provider)} className={className} />;
}

function CubePanelGlyph({ className }: GlyphProps) {
  return <CubeIcon className={className} />;
}

/** Panel-row icon overrides (see ModelPanelIcon in model-selector-entries). */
const PANEL_ICON_GLYPHS: Record<ModelPanelIcon, (props: GlyphProps) => React.ReactNode> = {
  cube: CubePanelGlyph,
};

export function ModelBrandIcon({
  slug,
  provider,
  name: _name,
  icon,
  className,
}: {
  slug: string;
  provider: string;
  name: string;
  /** Panel-row icon override; the brand is still exposed on `data-model-brand`. */
  icon?: ModelPanelIcon;
  className?: string;
}) {
  const Override = icon ? PANEL_ICON_GLYPHS[icon] : null;
  return (
    <span
      className={`inline-flex items-center justify-center overflow-hidden rounded-[12px] bg-[#d6e1ff]/[0.04] p-2 text-white ${className ?? ''}`}
      data-model-brand={modelBrandOf(slug, provider)}
      data-model-icon={icon}
      aria-hidden="true"
    >
      {Override ? (
        <Override className="h-full w-full" />
      ) : (
        <ModelBrandGlyph slug={slug} provider={provider} className="h-full w-full" />
      )}
    </span>
  );
}
