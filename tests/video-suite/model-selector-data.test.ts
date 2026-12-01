import { describe, expect, it } from 'vitest';

import {
  filterEntries,
  type SelectorEntry,
} from '@/shared/blocks/image-suite/model-selector-entries';
import { VIDEO_REFERENCE_SUPPORT } from '@/config/tools/video-references';
import { VIDEO_MODEL_DECOR } from '@/shared/blocks/image-suite/video-decor';
import {
  durationRangeLabel,
  resolutionRangeLabel,
  VIDEO_FEATURE_MENU,
  VIDEO_PROVIDER_ORDER,
  videoModelToSelectorEntry,
  videoProviderMenu,
  videoSelectorState,
} from '@/shared/blocks/video-suite/model-selector-data';
import { VIDEO_RECOMMENDED_MEDIA } from '@/shared/blocks/video-suite/recommended-media';

/*
 * 行 = 厂商标 + 名 + New/Fast 徽章 + 一句描述 + 一排芯片(功能 + 分辨率区间 +
 * 生成 —— 不摆一排我们发不出去的假档。
 */

const seedance25 = {
  slug: 'seedance-2.5',
  name: 'Seedance 2.5',
  tagline: 'Multi-shot video with sound',
  durations: [5, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30],
  resolutions: ['720p', '480p'],
  provider: 'Seedance',
  flags: ['New'] as const,
  features: ['Reference', 'Start/End', 'Audio'] as const,
  recommended: true,
};

const kling3Omni = {
  slug: 'kling-3-omni-video',
  name: 'Kling 3.0 Omni',
  tagline: 'Enhanced multimodal references',
  durations: [5, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  // kling 端点没有 resolution 字段 —— 不摆分辨率芯片。
  resolutions: [],
  provider: 'Kling',
  features: ['Reference', 'Multi-shots', 'Audio'] as const,
};

const veo31 = {
  slug: 'veo-3.1',
  name: 'Veo 3.1',
  tagline: 'High fidelity videos with audio & 4K',
  durations: [8, 4, 6],
  resolutions: ['720p', '1080p', '4k'],
  provider: 'Google',
  features: ['Reference', 'Start/End', 'Audio', '4K'] as const,
};

describe('resolutionRangeLabel', () => {
  it('renders min-max with the p unit once, sorted by pixel height', () => {
    expect(resolutionRangeLabel(['720p', '480p'])).toBe('480-720p');
    expect(resolutionRangeLabel(['720p', '480p', '1080p'])).toBe('480-1080p');
  });

  it('normalises the K / P spellings of fal enum values', () => {
    expect(resolutionRangeLabel(['2K', '768P'])).toBe('768p-2K');
    expect(resolutionRangeLabel(['720p', '480p', '1080p', '4k'])).toBe('480p-4K');
    expect(resolutionRangeLabel(['768P', '512P'])).toBe('512-768p');
  });

  it('collapses a single tier and hides the chip when the endpoint has no resolution field', () => {
    expect(resolutionRangeLabel(['720p'])).toBe('720p');
    expect(resolutionRangeLabel(['4k'])).toBe('4K');
    expect(resolutionRangeLabel([])).toBeNull();
  });
});

describe('durationRangeLabel', () => {
  it('renders min-max seconds regardless of the default-first ordering', () => {
    expect(durationRangeLabel(seedance25.durations)).toBe('4-30s');
    expect(durationRangeLabel([5, 10])).toBe('5-10s');
  });

  it('collapses a single duration and hides the chip when there is none', () => {
    expect(durationRangeLabel([8])).toBe('8s');
    expect(durationRangeLabel([])).toBeNull();
  });
});

describe('videoModelToSelectorEntry', () => {
  it('builds the reference-site chip row: features with icons, then resolution, then duration', () => {
    const entry = videoModelToSelectorEntry(seedance25);
    expect(entry.slug).toBe('seedance-2.5');
    expect(entry.name).toBe('Seedance 2.5');
    expect(entry.description).toBe('Multi-shot video with sound');
    expect(entry.vendor).toBe('Seedance');
    expect(entry.flags).toEqual(['New']);
    expect(entry.features).toEqual(['Reference', 'Start/End', 'Audio']);
    expect(entry.chips).toEqual([
      { label: 'Reference', icon: 'gallery' },
      { label: 'Start/End', icon: 'gallery' },
      { label: 'Audio', icon: 'voice' },
      { label: '480-720p' },
      { label: '4-30s' },
    ]);
  });

  it('omits the resolution chip for endpoints without a resolution field', () => {
    const entry = videoModelToSelectorEntry(kling3Omni);
    expect(entry.chips).toEqual([
      { label: 'Reference', icon: 'gallery' },
      { label: 'Multi-shots', icon: 'video' },
      { label: 'Audio', icon: 'voice' },
      { label: '3-15s' },
    ]);
    expect(entry.flags).toEqual([]);
  });

  it('gives the 4K feature its own icon and keeps Start Frame plain', () => {
    const entry = videoModelToSelectorEntry(veo31);
    expect(entry.chips).toContainEqual({ label: '4K', icon: 'aoto' });
    expect(entry.chips).toContainEqual({ label: '720p-4K' });

    const plain = videoModelToSelectorEntry({
      ...kling3Omni,
      features: ['Start Frame', 'Audio'],
    });
    expect(plain.chips[0]).toEqual({ label: 'Start Frame' });
  });

  it('seedance 2.x:画幅 Auto 打头、设计稿顺序、t2v 默认 16:9;分辨率升序、默认 720p(账本 create-video 5-3)', () => {
    const REFERENCE_ORDER = ['auto', '9:16', '3:4', '1:1', '4:3', '16:9', '21:9'];
    for (const slug of ['seedance-2.5', 'seedance-2.0', 'seedance-2.0-mini'] as const) {
      const decor = VIDEO_MODEL_DECOR[slug]!;
      expect(decor.t2vAspectRatios, slug).toEqual(REFERENCE_ORDER);
      expect(decor.t2vAspectDefault, slug).toBe('16:9');
    }
    expect(VIDEO_MODEL_DECOR['seedance-2.0']?.resolutions).toEqual(['480p', '720p', '1080p', '4k']);
    expect(VIDEO_MODEL_DECOR['seedance-2.0']?.resolutionDefault).toBe('720p');
    expect(VIDEO_MODEL_DECOR['seedance-2.0']?.proResolutions).toEqual(['480p', '720p']);
    // MiniMax H3 家族的端点没有 auto,不许跟着带上。
    expect(VIDEO_MODEL_DECOR['minimax-h3']?.t2vAspectRatios).not.toContain('auto');
    // 官方 2026-10-21:整数 4–15s、768P/2K、reference_image ≤9;默认 768P。
    expect(VIDEO_MODEL_DECOR['minimax-h3']?.durations).toEqual([
      4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
    ]);
    expect(VIDEO_MODEL_DECOR['minimax-h3']?.resolutionDefault).toBe('768P');
    expect(VIDEO_MODEL_DECOR['minimax-h3']?.refImagesMax).toBe(0);
    expect(VIDEO_MODEL_DECOR['minimax-h3']?.supportsReferences).toBe(false);
    const h3Entry = videoModelToSelectorEntry({
      slug: 'minimax-h3',
      name: 'MiniMax H3',
      ...VIDEO_MODEL_DECOR['minimax-h3']!,
    });
    expect(h3Entry.chips.map((chip) => chip.label)).toEqual([
      'Start/End',
      'Audio',
      '768p-2k',
      '4-15s',
    ]);
    // 参考图态(ref2v)四档全收:fal seedance-2.0 reference-to-video 枚举 480p..4k,0084 各档有价。
    expect(VIDEO_REFERENCE_SUPPORT['seedance-2.0']?.resolutions).toEqual(['480p', '720p', '1080p', '4k']);
    expect(VIDEO_REFERENCE_SUPPORT['seedance-2.0-fast']?.resolutions).toEqual(['480p', '720p']);
  });

  it('appends literal extraChips before the range chips (audio-to-video has no tier tables)', () => {
    const entry = videoModelToSelectorEntry({
      slug: 'ltx-2.5-a2v',
      name: 'LTX 2.5 Audio-to-Video',
      tagline: 'Generate video from audio with LTX 2.5',
      durations: [],
      resolutions: [],
      provider: 'LTX',
      flags: ['New'],
      features: ['Start/End', 'Audio'],
      extraChips: ['720p-4K', '2-20s'],
    });
    expect(entry.chips.map((chip) => chip.label)).toEqual([
      'Start/End',
      'Audio',
      '720p-4K',
      '2-20s',
    ]);
  });

  it('marks the recommended cards and leaves the rest unmarked', () => {
    expect(videoModelToSelectorEntry(seedance25).recommended).toBe(true);
    expect(videoModelToSelectorEntry(kling3Omni).recommended).toBe(false);
  });

  it('attaches the R2-mirrored card video to recommended models only', () => {
    expect(videoModelToSelectorEntry(seedance25).recommendedMedia).toEqual({
      src: VIDEO_RECOMMENDED_MEDIA['seedance-2.5'].src,
      poster: VIDEO_RECOMMENDED_MEDIA['seedance-2.5'].poster,
      mediaType: 'video',
    });
    expect(videoModelToSelectorEntry(kling3Omni).recommendedMedia).toBeUndefined();
  });
});

describe('videoProviderMenu', () => {
  it('lists All providers first, then only the vendors present, in the reference-site order', () => {
    const entries = [seedance25, kling3Omni, veo31].map(videoModelToSelectorEntry);
    expect(videoProviderMenu(entries)).toEqual([
      'All providers',
      'Kling',
      'Google',
      'Seedance',
    ]);
  });

  it('keeps the reference-site feature menu verbatim', () => {
    expect(VIDEO_FEATURE_MENU).toEqual([
      'All features',
      'Reference',
      'Start/End',
      'Multi-shots',
      'Audio',
      '4K',
    ]);
  });
});

describe('filterEntries', () => {
  const entries: SelectorEntry[] = [seedance25, kling3Omni, veo31].map(
    videoModelToSelectorEntry
  );

  it('narrows by vendor, by feature, and by a case-insensitive name/description query', () => {
    expect(
      filterEntries(entries, { query: '', vendor: 'Kling', feature: null }).map((e) => e.slug)
    ).toEqual(['kling-3-omni-video']);
    expect(
      filterEntries(entries, { query: '', vendor: null, feature: 'Multi-shots' }).map((e) => e.slug)
    ).toEqual(['kling-3-omni-video']);
    expect(
      filterEntries(entries, { query: 'fidelity', vendor: null, feature: null }).map((e) => e.slug)
    ).toEqual(['veo-3.1']);
    expect(
      filterEntries(entries, { query: '  VEO ', vendor: null, feature: null }).map((e) => e.slug)
    ).toEqual(['veo-3.1']);
  });

  it('returns everything when no filter is active', () => {
    expect(filterEntries(entries, { query: '', vendor: null, feature: null })).toHaveLength(3);
  });
});

describe('VIDEO_MODEL_DECOR selector fields', () => {
  const entries = Object.entries(VIDEO_MODEL_DECOR);

  it('gives every listed model a vendor from the reference-site provider menu and a feature list', () => {
    for (const [slug, decor] of entries) {
      expect(VIDEO_PROVIDER_ORDER, `${slug} provider`).toContain(decor.provider);
      expect(Array.isArray(decor.features), `${slug} features`).toBe(true);
      const allowed: string[] = [...VIDEO_FEATURE_MENU.slice(1), 'Start Frame'];
      for (const feature of decor.features ?? []) {
        expect(allowed, `${slug} ${feature}`).toContain(feature);
      }
    }
  });

  it('PixVerse C1 / V6 / 5 的芯片以 Start/End 打头(LQW-186,设计稿 chunk 2026-09-29)', () => {
    const chipLabels = (slug: string) =>
      videoModelToSelectorEntry({
        slug,
        name: slug,
        ...VIDEO_MODEL_DECOR[slug],
      }).chips.map((chip) => chip.label);
    expect(chipLabels('pixverse-c1').slice(0, 3)).toEqual([
      'Start/End',
      'Reference',
      'Audio',
    ]);
    expect(chipLabels('pixverse-v6').slice(0, 3)).toEqual([
      'Start/End',
      'Reference',
      'Audio',
    ]);
    expect(chipLabels('pixverse-5').slice(0, 3)).toEqual([
      'Start/End',
      'Multi-shots',
      'Audio',
    ]);
  });

  it('flags exactly the reference-site New / Fast rows', () => {
    const flagged = Object.fromEntries(
      entries
        .filter(([, decor]) => decor.flags?.length)
        .map(([slug, decor]) => [slug, decor.flags])
    );
    expect(flagged).toEqual({
      'seedance-2.5': ['New'],
      'minimax-h3-max': ['New'],
      'minimax-h3-max-turbo': ['New'],
      'minimax-h3': ['New'],
      'wan-3.0': ['New'],
      'gemini-omni-flash-1.1': ['New'],
      // 'gemini-omni-flash' 无 New(LQW-66:2026-09-25 chunk 逐款比过,只有它不同)。
      'flux-3-video': ['New'],
      'seedance-2.0-mini': ['New'],
      'grok-imagine-1.5': ['New', 'Fast'],
      'pixverse-c1': ['New'],
      'pixverse-v6': ['New'],
      'happyhorse-1.1': ['New'],
      'grok-imagine-video': ['Fast'],
      'ltx-2.5': ['New', 'Fast'],
      'ltx-2.5-a2v': ['New'],
      'pixverse-5': ['Fast'],
    });
  });

  it('overrides the Text to Video order for exactly the two reference-site divergences', () => {
    const overridden = Object.fromEntries(
      entries
        .filter(([, decor]) => decor.t2vOrder !== undefined)
        .map(([slug, decor]) => [slug, decor.t2vOrder])
    );
    expect(overridden).toEqual({
      'kling-3.0': 13.5,
      'grok-imagine-1.5': 14.5,
    });
  });

  it('wires the Mode-card shadow slugs, and keeps every shadow out of the pool', () => {
    /*
     * Mode 第二档的影子条:wan-3.0 的 Prime(0054,更贵)与 seedance-2.0 的
     * Fast(0064,更便宜 —— `proSlug` 这个名字只表示「第二档」,不含贵贱)。
     * 新增第三条前先按同格式把影子 canonical 的价/路由入库 —— 否则那一档是
     * 提交必 400 的假选项。
     */
    // flatMap 而不是 filter+map:filter 收不窄 `proSlug?: string`,
    // 后面拿它当索引 tsc 会判 `string | undefined`。
    const shadowPairs = entries.flatMap(([slug, decor]) =>
      decor.proSlug ? [[slug, decor.proSlug] as const] : []
    );
    expect(Object.fromEntries(shadowPairs)).toEqual({
      'wan-3.0': 'wan-3.0-prime',
      'seedance-2.0': 'seedance-2.0-fast',
      // LTX 2.5 的 Pro 档(0069,更贵且值域更窄 —— proResolutions /
      'ltx-2.5': 'ltx-2.5-pro',
      // 音频形的 Pro 档(0085):fal pro 端点,音频上限收到 10s(audioSeconds.proMax)。
      'ltx-2.5-a2v': 'ltx-2.5-a2v-pro',
    });
    // 影子条不进装饰表 = 不进选择器(0047 机制)。
    for (const [, shadow] of shadowPairs) {
      expect(VIDEO_MODEL_DECOR[shadow]).toBeUndefined();
    }
  });

  it('slots the t2v divergences into the reference-site Text to Video order', () => {
    const t2vSorted = entries
      .map(([slug, decor]) => ({ slug, at: decor.t2vOrder ?? decor.order }))
      .sort((a, b) => a.at - b.at)
      .map((entry) => entry.slug);
    // → Grok Imagine 1.5 → Grok Imagine …(i2v 面的同段见 order 本身)。
    const from = t2vSorted.indexOf('veo-3.1');
    expect(t2vSorted.slice(from, from + 5)).toEqual([
      'veo-3.1',
      'kling-3.0',
      'seedance-1.5-pro',
      'grok-imagine-1.5',
      'grok-imagine-video',
    ]);
  });

  it('recommends the three reference-site cards in list order', () => {
    const recommended = entries
      .filter(([, decor]) => decor.recommended)
      .sort(([, a], [, b]) => a.order - b.order)
      .map(([slug]) => slug);
    expect(recommended).toEqual(['seedance-2.5', 'seedance-2.0', 'minimax-h3-max']);
  });
});

describe('videoSelectorState (what the workbench feeds the panel)', () => {
  it('lists the whole pool in full mode when the decor carries selector fields', () => {
    const state = videoSelectorState([seedance25, kling3Omni, veo31], null);
    expect(state.mode).toBe('full');
    expect(state.entries.map((entry) => entry.slug)).toEqual([
      'seedance-2.5',
      'kling-3-omni-video',
      'veo-3.1',
    ]);
    expect(state.menus.providers).toEqual(['All providers', 'Kling', 'Google', 'Seedance']);
    expect(state.menus.features).toEqual([...VIDEO_FEATURE_MENU]);
  });

  it('drops to simple mode for small pools without provider / feature decor (Motion Sync, Lip-Sync)', () => {
    const motion = [
      { slug: 'kling-v3-motion', name: 'Kling 3.0', tagline: 'Kling 3.0 drives a character', durations: [], resolutions: [] },
      { slug: 'wan-motion', name: 'Lqwart Motion', tagline: 'White-labelled Wan', durations: [], resolutions: [] },
    ];
    const state = videoSelectorState(motion, null);
    expect(state.mode).toBe('simple');
    expect(state.entries.map((entry) => entry.slug)).toEqual(['kling-v3-motion', 'wan-motion']);
    expect(state.entries[0].chips).toEqual([]);
  });

  it('lists the single tool model in simple mode when the face has no pool', () => {
    const state = videoSelectorState([], { slug: 'topaz-video', name: 'Topaz Video' });
    expect(state.mode).toBe('simple');
    expect(state.entries).toHaveLength(1);
    expect(state.entries[0]).toMatchObject({ slug: 'topaz-video', name: 'Topaz Video', description: '' });
  });

  it('has nothing to list when there is neither a pool nor a tool model', () => {
    expect(videoSelectorState([], null).entries).toEqual([]);
  });
});
