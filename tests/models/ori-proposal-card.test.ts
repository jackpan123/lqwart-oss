/**
 * 确认卡零件(批⑦)—— 出卡与 PATCH 重发共用的纯函数。
 *
 * 守的是「同一份表单值,两处出的卡长得一样」与「URL 只认自家域,fail-closed」。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  cardParameters,
  cardReferenceUrls,
  foreignUrlAmong,
  foreignUrlIn,
  interactionNote,
  outputCountOf,
  resumeTextFor,
} from '@/shared/models/ori-proposal-card';

const OWN = 'https://media.example.test/a.png';
const OWN_2 = 'https://media.example.test/b.png';
const FOREIGN = 'https://cdn.elsewhere.test/x.png';

describe('自家媒体域校验', () => {
  let saved: Record<string, string | undefined>;
  beforeEach(() => {
    saved = {
      NEXT_PUBLIC_MEDIA_BASE_URL: process.env.NEXT_PUBLIC_MEDIA_BASE_URL,
      R2_DOMAIN: process.env.R2_DOMAIN,
      S3_DOMAIN: process.env.S3_DOMAIN,
    };
    process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.example.test';
    delete process.env.R2_DOMAIN;
    delete process.env.S3_DOMAIN;
  });
  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('URL 键里第一个外站地址被点名;提示词里的链接不算', () => {
    expect(
      foreignUrlIn({ prompt: `see ${FOREIGN}`, imageUrls: [OWN, OWN_2] })
    ).toBeNull();
    expect(foreignUrlIn({ imageUrls: [OWN, FOREIGN] })).toBe(FOREIGN);
    expect(foreignUrlIn({ toolParams: { maskUrl: FOREIGN } })).toBe(FOREIGN);
    /* http(非 https)也不放行。 */
    expect(foreignUrlIn({ imageUrl: 'http://media.example.test/a.png' })).toBe(
      'http://media.example.test/a.png'
    );
  });

  it('一个域都没配 → 任何 URL 都算外站(fail-closed)', () => {
    delete process.env.NEXT_PUBLIC_MEDIA_BASE_URL;
    expect(foreignUrlIn({ imageUrls: [OWN] })).toBe(OWN);
    expect(foreignUrlAmong([OWN])).toBe(OWN);
  });

  it('交接卡的参考图同一道闸', () => {
    expect(foreignUrlAmong([OWN, OWN_2])).toBeNull();
    expect(foreignUrlAmong([OWN, FOREIGN])).toBe(FOREIGN);
    expect(foreignUrlAmong([])).toBeNull();
  });

  it('缩略图行只画自家域的图、去重并保留视频参考图', () => {
    expect(
      cardReferenceUrls({
        imageUrls: [OWN, FOREIGN, OWN],
        imageUrl: OWN_2,
        visualReferences: ['https://media.example.test/v.png'],
      })
    ).toEqual([OWN, OWN_2]);
    const many = Array.from(
      { length: 10 },
      (_, i) => `https://media.example.test/${i}.png`
    );
    expect(
      cardReferenceUrls({ toolParams: { referenceImageUrls: many } })
    ).toEqual(many);
  });
});

describe('参数芯片与张数', () => {
  it('按固定顺序取 resolve 后的值;单张不占芯片;空值跳过', () => {
    expect(
      cardParameters({
        imageCount: 1,
        aspectRatio: '3:4',
        resolutionTier: '1k',
        quality: 'low',
        outputFormat: '',
        duration: null,
      })
    ).toEqual([
      { label: 'Aspect', value: '3:4' },
      { label: 'Resolution', value: '1K' },
      { label: 'Quality', value: 'low' },
    ]);
    expect(cardParameters({ imageCount: 4, generateAudio: true })).toEqual([
      { label: 'Audio', value: 'On' },
      { label: 'Images', value: '4' },
    ]);
  });

  it('张数取 route.input,夹到 1..8;缺失用 fallback 再兜 1', () => {
    expect(outputCountOf({ imageCount: 4 })).toBe(4);
    expect(outputCountOf({ imageCount: 99 })).toBe(8);
    expect(outputCountOf({ imageCount: 0 }, 3)).toBe(3);
    expect(outputCountOf({}, undefined)).toBe(1);
    expect(outputCountOf(null)).toBe(1);
  });
});

describe('确认后的回执', () => {
  it('气泡文本与设计稿逐字:Create image / Create 4 images / Create video', () => {
    expect(resumeTextFor('image', 1)).toBe('Create image');
    expect(resumeTextFor('image', 4)).toBe('Create 4 images');
    expect(resumeTextFor('video', 1)).toBe('Create video');
    expect(resumeTextFor('audio', 1)).toBe('Create audio track');
    expect(resumeTextFor('world', 1)).toBe('Create world');
    expect(resumeTextFor('image', Number.NaN)).toBe('Create image');
  });

  it('上下文附注带动作、jobId 与标题;缺 jobId 不编一个', () => {
    const note = interactionNote({
      action: 'create',
      jobId: 'job_1',
      title: 'Lisbon rooftop portrait',
    });
    expect(note).toContain('pressed the card: create');
    expect(note).toContain('Job job_1 for "Lisbon rooftop portrait"');
    expect(note).toContain('Do not propose again');
    expect(
      interactionNote({ action: 'edit_submitted', jobId: null, title: 'X' })
    ).toContain('The order for "X" is already running');
  });
});
