/**
 * 入场动画的可测部分 —— 纯逻辑(缓动 / 时长 / 场景半径)与两个 dyno 修改器工厂
 * 「工厂把 time / radius uniform 交回调用方」,免得改坏了只有肉眼能发现。
 */
import { describe, expect, it, vi } from 'vitest';

import {
  composeModifiers,
  easeInOutCubic,
  makeDustModifier,
  makeRevealModifier,
  revealDurationMs,
  REVEAL_SPEED,
  sceneRadius,
  type DynoNamespace,
} from '@/shared/blocks/world-suite/splat-entrance';

/** 假的 dyno 命名空间:只记录被造了哪些 uniform、GLSL 里出现了什么。 */
function fakeDyno() {
  const floats: { value: number }[] = [];
  const glsl: string[] = [];
  const d = {
    dynoFloat: (value = 0) => {
      const u = { value, __kind: 'float' as const };
      floats.push(u);
      return u;
    },
    dynoVec3: (value: unknown) => ({ value, __kind: 'vec3' as const }),
    dynoBool: (value: boolean) => ({ value, __kind: 'bool' as const }),
    Gsplat: { __gsplat: true },
    unindent: (s: string) => s,
    unindentLines: (s: string) => {
      glsl.push(s);
      return s.split('\n');
    },
    Dyno: class {
      inputs: Record<string, unknown>;
      constructor(public spec: { statements: (io: { inputs: Record<string, string>; outputs: Record<string, string> }) => unknown; globals?: () => string[] }) {
        this.inputs = {};
        spec.globals?.().forEach((g) => glsl.push(g));
        // 用占位符号跑一遍 statements,把 GLSL 收进 glsl。
        const proxy = new Proxy({}, { get: (_t, key) => `<${String(key)}>` }) as Record<string, string>;
        spec.statements({ inputs: proxy, outputs: proxy });
      }
      apply(io: Record<string, unknown>) {
        this.inputs = io;
        return { gsplat: { applied: io } };
      }
    },
    dynoBlock: (_in: unknown, _out: unknown, construct: (io: { gsplat: unknown }) => { gsplat: unknown }) => ({
      __block: true,
      built: construct({ gsplat: { __src: true } }),
      apply: (io: { gsplat: unknown }) => ({ gsplat: { __chained: io.gsplat } }),
    }),
  };
  return { d: d as unknown as DynoNamespace, floats, glsl };
}

describe('easeInOutCubic / revealDurationMs', () => {
  it('缓动过 (0,0)、(0.5,0.5)、(1,1),中段最快', () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5, 10);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(0.25)).toBeCloseTo(0.0625, 10);
    expect(easeInOutCubic(0.75)).toBeCloseTo(0.9375, 10);
  });

  it('时长 = 半径 / 133(单位每秒),设计稿逐字', () => {
    expect(REVEAL_SPEED).toBe(133);
    expect(revealDurationMs(133)).toBe(1000);
    expect(revealDurationMs(266)).toBe(2000);
  });
});

describe('sceneRadius', () => {
  const sampler = (dists: number[]) => ({
    numSplats: dists.length,
    getSplat: (i: number) => ({ center: { lengthSq: () => dists[i] ** 2 } }),
  });

  it('取最远点的距离', () => {
    expect(sceneRadius(sampler([1, 5, 3]))).toBeCloseTo(5, 10);
  });

  it('空场景兜底 1(不能让时长变 0 / NaN)', () => {
    expect(sceneRadius(sampler([]))).toBe(1);
    expect(sceneRadius(sampler([0, 0]))).toBe(1);
  });

  it('拿到没有 getSplat 的东西(ExtSplats)不抛,退回 1', () => {
    expect(sceneRadius({ numSplats: 100 } as never)).toBe(1);
    expect(sceneRadius(undefined as never)).toBe(1);
  });

  it('超过 1000 点时抽样,不全量遍历(full_res 有几百万点)', () => {
    const dists = Array.from({ length: 100_000 }, () => 2);
    let reads = 0;
    const radius = sceneRadius({
      numSplats: dists.length,
      getSplat: () => {
        reads += 1;
        return { center: { lengthSq: () => 4 } };
      },
    });
    expect(radius).toBeCloseTo(2, 10);
    expect(reads).toBeLessThanOrEqual(1000);
  });
});

describe('makeDustModifier', () => {
  it('参数逐字对上设计稿,并把 time uniform 交回调用方', () => {
    const { d, floats } = fakeDyno();
    const dust = makeDustModifier(d);
    // jitter .01/1.1、colorShift 0、mono 0、glow 1.2、opacity 1、enabled 1。
    expect(floats.map((f) => f.value)).toEqual([
      0, 0.005, 0.01, 2.2, 0.4, 0.8, 0.6, 0.01, 1.1, 0, 0, 1.2, 1, 1,
    ]);
    expect(dust.timeUniform).toBe(floats[0]);
    dust.timeUniform.value = 12.5;
    expect(floats[0].value).toBe(12.5);
  });

  it('GLSL 带上呼吸/抖动/稀疏三段(改坏了只有肉眼能发现,这里钉住)', () => {
    const { d, glsl } = fakeDyno();
    makeDustModifier(d);
    const all = glsl.join('\n');
    expect(all).toContain('float hash(float n)');
    expect(all).toContain('vec3 smoothJitter(');
    expect(all).toContain('float sparse = h1 > <sparsity> ? 1.0 : 0.0;');
    expect(all).toContain('float pulse = 1.0 + sin(<time> * <pulseSpeed> + phase) * <pulseAmount>;');
  });
});

describe('makeRevealModifier', () => {
  it('高清与尘埃两支的可见性判据相反(半径内 / 半径外)', () => {
    const hi = fakeDyno();
    makeRevealModifier(hi.d, true);
    const lo = fakeDyno();
    makeRevealModifier(lo.d, false);
    // 同一段 GLSL,靠 isHighRes 分支切;两支都要有环形光带的 smoothstep。
    for (const h of [hi, lo]) {
      const all = h.glsl.join('\n');
      expect(all).toContain('revealOpacity');
      expect(all).toContain('smoothstep(0.0, safeRW, ringDist)');
    }
  });

  it('radiusUniform 是第一个 float(初值 0),ringWidth 为 2', () => {
    const { d, floats } = fakeDyno();
    const reveal = makeRevealModifier(d, true);
    expect(floats.map((f) => f.value)).toEqual([0, 2]);
    expect(reveal.radiusUniform).toBe(floats[0]);
  });
});

describe('composeModifiers', () => {
  it('把内层结果喂给外层(尘埃 ∘ 揭示)', () => {
    const { d } = fakeDyno();
    const inner = { apply: vi.fn(() => ({ gsplat: 'INNER' })) };
    const outer = { apply: vi.fn(() => ({ gsplat: 'OUTER' })) };
    const composed = composeModifiers(d, inner, outer) as { built: { gsplat: string } };
    expect(inner.apply).toHaveBeenCalled();
    expect(outer.apply).toHaveBeenCalledWith({ gsplat: 'INNER' });
    expect(composed.built.gsplat).toBe('OUTER');
  });
});
