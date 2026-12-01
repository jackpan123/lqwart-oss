import { describe, expect, it } from 'vitest';

process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';

const { planningContextBlock } = await import('@/platform/planning/playbook');
const { DIRECTOR_STYLES } = await import('@/shared/contracts/director-styles');

/** 选定风格进入全员上下文(D2):名称 + 我方 R2 上的风格参考图。 */
const state = (styleId: string | null) =>
  ({
    story: {
      id: 'ep1',
      projectId: 'p1',
      title: 'EP1',
      brief: 'brief',
      aspectRatio: '9:16',
      renderTier: null,
      dialogueLanguage: 'zh',
      styleId,
    },
    series: null,
    credits: { available: 1000 },
    scenes: [],
    timeline: { totalMs: 0, clips: [] },
    catalog: { image: [], ttsModels: [], lipsync: [], music: null },
  }) as never;

describe('planningContextBlock style', () => {

  it('omits the style block when no style is chosen', () => {
    const block = planningContextBlock({
      state0: state(null),
      pools: { t2v: [], i2v: [] },
      production: null,
      autoMode: null,
      canRelay: true,
    });
    expect(block).not.toContain('CHOSEN VISUAL STYLE');
  });
});

/** 界面语言进全员上下文:画布上给用户看的描述按产品语言写(owner 2026-10-29)。 */
describe('planningContextBlock product language', () => {
  const blockFor = (locale?: string) =>
    planningContextBlock({
      state0: state(null),
      pools: { t2v: [], i2v: [] },
      production: null,
      autoMode: null,
      canRelay: true,
      locale,
    });

  it('names the interface language for board text', () => {
    expect(blockFor('zh')).toContain('PRODUCT LANGUAGE: Chinese (zh)');
    expect(blockFor('en')).toContain('PRODUCT LANGUAGE: English (en)');
  });

  it('omits the block when the client sent no supported locale', () => {
    expect(blockFor()).not.toContain('PRODUCT LANGUAGE:');
    expect(blockFor('fr')).not.toContain('PRODUCT LANGUAGE:');
  });
});
