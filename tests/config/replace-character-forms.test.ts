/**
 * Replace Character 池表单(0088 / 0089)的三条不变量:
 *   - 逐模型一张表,formId `replace-character:{canonical}`;
 *   - 按秒计价:估价 = 每秒积分 × duration,缺 duration 按 30 s 上限(镜像内核 fail-closed);
 *   - deadline 放宽到 30 分钟 —— 2026-09-10 生产实跑 wan animate/replace 一单 13.7 分钟,
 *     10 分钟缺省会把单子停成 RECONCILING,靠 reconciler 下一轮才收成片。
 */
import { describe, expect, it } from 'vitest';

import { buildReplaceCharacterForms } from '@/config/tools/video-forms';

const POOL = [
  { slug: 'kling-o1-replace', credits: 248, unit: 'second' },
  { slug: 'wan-animate-replace', credits: 124, unit: 'second' },
];

describe('buildReplaceCharacterForms', () => {
  it('逐模型一张表,formId 带 canonical 段', () => {
    const forms = buildReplaceCharacterForms(POOL);
    expect(forms.map((f) => f.formId)).toEqual([
      'replace-character:kling-o1-replace',
      'replace-character:wan-animate-replace',
    ]);
    expect(forms.every((f) => f.tool === 'replace-character')).toBe(true);
  });

  it('按秒估价:duration 8 → 每秒价 × 8;缺 duration 按 30 s 上限', () => {
    const [kling, wan] = buildReplaceCharacterForms(POOL);
    const base = {
      tool: 'replace-character',
      prompt: '',
      videoUrl: 'https://media.example.com/uploads/media/a.mp4',
      imageUrl: 'https://media.example.com/uploads/b.png',
    };
    expect(kling.estimateCredits({ ...base, duration: 8 })).toBe(1984);
    expect(wan.estimateCredits({ ...base, duration: 8 })).toBe(992);
    expect(wan.estimateCredits(base)).toBe(124 * 30);
  });

  it('deadline 30 分钟(供应商分钟级出片,10 分钟缺省会被停成 RECONCILING)', () => {
    for (const form of buildReplaceCharacterForms(POOL)) {
      expect(form.deadlineMs).toBe(30 * 60_000);
    }
  });

  it('缺 video / image 服务端闸拦下(直打 API 的请求不能带钱进供应商 422)', () => {
    const [kling] = buildReplaceCharacterForms(POOL);
    const parsed = kling.inputSchema.safeParse({
      tool: 'replace-character',
      prompt: '',
      videoUrl: 'https://media.example.com/uploads/media/a.mp4',
    });
    expect(parsed.success).toBe(false);
  });
});
