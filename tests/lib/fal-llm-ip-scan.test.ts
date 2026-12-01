/**
 * IP 扫描的输出归一化。
 *
 * 2026-08-15 生产实测:同一张图连调三次,模型给了三种形态 —— 围栏包着的
 * 数组、以及两次**裸对象**。规律是「只命中一条时它倾向于直接把那个对象扔
 * 回来」,于是严格要求数组的第一版有一个最坏的失败模式:干净的图扫得成,
 * 而真发现问题的图必然失败,恰好在这个功能唯一有价值的场景上失灵。
 *
 * 这份测把那三种形态钉住,同时钉住**不该被宽容的那一类** —— 自然语言。
 * 它必须继续走 failed + 退款,绝不能被伪装成「扫过了、干净」。
 */
import { describe, expect, it } from 'vitest';

import { coerceFindings } from '@/shared/lib/fal-llm';

const FINDING = {
  title: "Levi's",
  kind: 'brand',
  confidence: 'high',
  note: 'red tab on jeans',
};

describe('coerceFindings —— 模型输出形态归一', () => {
  it('数组原样透传(契约形态)', () => {
    expect(coerceFindings([FINDING])).toEqual([FINDING]);
  });

  it('空数组是「扫过了、干净」,不是「认不出来」', () => {
    expect(coerceFindings([])).toEqual([]);
  });

  it('裸对象当成一条 —— 生产上最常见的越界形态', () => {
    expect(coerceFindings(FINDING)).toEqual([FINDING]);
  });

  it('包装对象取里面那个数组', () => {
    expect(coerceFindings({ findings: [FINDING] })).toEqual([FINDING]);
    expect(coerceFindings({ results: [FINDING] })).toEqual([FINDING]);
    expect(coerceFindings({ matches: [] })).toEqual([]);
  });

  it('认不出来的形态回 null —— 调用方据此走 failed + 退款', () => {
    // 自然语言:模型没照契约作答,不能当作「干净」。
    expect(coerceFindings('I could not find any recognizable IP.')).toBeNull();
    expect(coerceFindings(null)).toBeNull();
    expect(coerceFindings(42)).toBeNull();
    // 对象但既没有列表字段、也不像一条 finding。
    expect(coerceFindings({ status: 'ok' })).toBeNull();
  });
});
