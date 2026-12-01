/**
 * 1. **尘埃预览**(makeDustModifier):100k 档不裸渲 —— 挂一个 spark dyno 世界
 *    修改器,把 ~40% 的泼溅点(sparsity 0.6)变成会呼吸(pulse 2.2Hz±0.4)、
 *    会飘(smoothJitter 0.01)、微微发光(glow ×1.2)的小圆点(pointSize 0.005),
 *    time uniform 每帧走 —— 这就是「Particle preview」那团浮尘。
 * 2. **径向揭示转场**(makeRevealModifier):full_res 到了不硬切 —— 一个从原点
 *    往外扫的球面:半径内显示全质量、半径外还是尘埃,边界处混一圈淡紫光环
 *    (#A0AEF5,宽 2)。半径按 easeInOutCubic 从 0 扫到场景半径,速度 133 单位/秒
 *    (场景半径 = 抽样 ≤1000 个泼溅点离原点的最远距离)。
 * 3. 右下角胶囊(splat-viewer 里):Spinner 图标 + 文案/百分比,ready 即隐。
 *
 * spark 是 5MB 的动态 import(CF Worker 10MB 天花板,见 splat-viewer 头注),
 * 这里只允许 type-only import。纯逻辑(easeInOutCubic / revealDurationMs /
 * sceneRadius)拆成可测导出,见 tests/world-suite/splat-entrance.test.ts。
 */
import * as THREE from 'three';

type SparkModule = typeof import('@sparkjsdev/spark');
export type DynoNamespace = SparkModule['dyno'];

export const REVEAL_SPEED = 133;

/** 场景半径 → 转场时长(ms)。 */
export const revealDurationMs = (radius: number): number => (radius / REVEAL_SPEED) * 1000;

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

/** sceneRadius 只需要的最小采样面(SplatMesh.packedSplats 的子集)。 */
export interface SplatSampler {
  numSplats: number;
  getSplat(index: number): { center: { lengthSq(): number } };
}

/**
 * 兜底 1)。full_res 有 2~4M 点,全量遍历会在换装那一刻卡一下,抽样就够。
 */
export function sceneRadius(splats: SplatSampler): number {
  // spark 的 loadAsync 也可能给回 ExtSplats(没有 getSplat)。抽不了样就退回 1:
  // 转场会快一点,但绝不能在这里抛 —— 抛了整个世界就是黑屏。
  if (typeof splats?.getSplat !== 'function') return 1;
  const total = splats.numSplats;
  if (!Number.isFinite(total) || total <= 0) return 1;
  const samples = Math.min(total, 1000);
  const stride = Math.max(1, Math.floor(total / samples));
  let maxSq = 0;
  for (let i = 0; i < total; i += stride) {
    const sq = splats.getSplat(i).center.lengthSq();
    if (sq > maxSq) maxSq = sq;
  }
  return Math.sqrt(maxSq) || 1;
}

export interface DustModifier {
  /** 喂给 SplatMesh.worldModifier。 */
  modifier: unknown;
  /** 每帧写 performance.now()/1000,浮尘才会动。 */
  timeUniform: { value: number };
}

export interface RevealModifier {
  modifier: unknown;
  /** 转场里每帧写当前揭示半径。 */
  radiusUniform: { value: number };
}

export function makeDustModifier(d: DynoNamespace): DustModifier {
  const time = d.dynoFloat(0);
  const pointSize = d.dynoFloat(0.005);
  const pointSizeVariation = d.dynoFloat(0.01);
  const pulseSpeed = d.dynoFloat(2.2);
  const pulseAmount = d.dynoFloat(0.4);
  const pulsePhaseVariation = d.dynoFloat(0.8);
  const sparsity = d.dynoFloat(0.6);
  const jitterAmount = d.dynoFloat(0.01);
  const jitterSpeed = d.dynoFloat(1.1);
  const colorShift = d.dynoFloat(0);
  const monochromeAmount = d.dynoFloat(0);
  const glowIntensity = d.dynoFloat(1.2);
  const opacity = d.dynoFloat(1);
  const enabled = d.dynoFloat(1);
  const modifier = d.dynoBlock({ gsplat: d.Gsplat }, { gsplat: d.Gsplat }, ({ gsplat }) => ({
    gsplat: new d.Dyno({
      inTypes: {
        gsplat: d.Gsplat,
        time: 'float',
        pointSize: 'float',
        pointSizeVariation: 'float',
        pulseSpeed: 'float',
        pulseAmount: 'float',
        pulsePhaseVariation: 'float',
        sparsity: 'float',
        jitterAmount: 'float',
        jitterSpeed: 'float',
        colorShift: 'float',
        monochromeAmount: 'float',
        glowIntensity: 'float',
        opacity: 'float',
        enabled: 'float',
      },
      outTypes: { gsplat: d.Gsplat },
      globals: () => [
        d.unindent(`
          float hash(float n) { return fract(sin(n) * 43758.5453123); }
          vec3 hash3v(float n) { return fract(sin(vec3(n, n+1.0, n+2.0)) * vec3(43758.5453123, 22578.1459123, 19642.3490423)); }
          vec3 smoothJitter(vec3 pos, float time, float amount, float speed, float seed) {
            float t = time * speed;
            vec3 o = vec3(sin(pos.y*2.0+t+seed*6.28), sin(pos.z*2.0+t*0.8+seed*3.14), sin(pos.x*2.0+t*1.1+seed*1.57));
            o += vec3(sin(pos.z*3.0+t*1.3)*0.5, sin(pos.x*3.0+t*1.5)*0.5, sin(pos.y*3.0+t*1.7)*0.5);
            return o * amount;
          }
        `),
      ],
      statements: ({ inputs, outputs }) =>
        d.unindentLines(`
          ${outputs.gsplat} = ${inputs.gsplat};
          float indexF = float(${inputs.gsplat}.index);
          float h1 = hash(indexF); float h2 = hash(indexF*2.0); float h3 = hash(indexF*3.0);
          vec3 hv = hash3v(indexF);
          float sparse = h1 > ${inputs.sparsity} ? 1.0 : 0.0;
          float fx = ${inputs.enabled} * sparse;
          vec3 jit = smoothJitter(${inputs.gsplat}.center, ${inputs.time}, ${inputs.jitterAmount}, ${inputs.jitterSpeed}, h1);
          ${outputs.gsplat}.center = mix(${inputs.gsplat}.center, ${inputs.gsplat}.center + jit, fx);
          float phase = h2 * 6.28318 * ${inputs.pulsePhaseVariation};
          float pulse = 1.0 + sin(${inputs.time} * ${inputs.pulseSpeed} + phase) * ${inputs.pulseAmount};
          vec3 ps = vec3(${inputs.pointSize} * (1.0 + h3 * ${inputs.pointSizeVariation}) * pulse);
          ${outputs.gsplat}.scales = mix(${inputs.gsplat}.scales, ps, fx);
          float luma = dot(${inputs.gsplat}.rgba.rgb, vec3(0.299, 0.587, 0.114));
          vec3 tinted = vec3(luma) + vec3(${inputs.colorShift}*hv.x*0.1, ${inputs.colorShift}*hv.x*0.05, ${inputs.colorShift}*hv.x*0.15);
          vec3 nc = mix(${inputs.gsplat}.rgba.rgb, tinted, ${inputs.monochromeAmount}) * ${inputs.glowIntensity};
          ${outputs.gsplat}.rgba.rgb = mix(${inputs.gsplat}.rgba.rgb, nc, fx);
          float tgt = ${inputs.gsplat}.rgba.a * ${inputs.opacity} * sparse;
          ${outputs.gsplat}.rgba.a = mix(${inputs.gsplat}.rgba.a, tgt, ${inputs.enabled});
        `),
    }).apply({
      gsplat,
      time,
      pointSize,
      pointSizeVariation,
      pulseSpeed,
      pulseAmount,
      pulsePhaseVariation,
      sparsity,
      jitterAmount,
      jitterSpeed,
      colorShift,
      monochromeAmount,
      glowIntensity,
      opacity,
      enabled,
    }).gsplat,
  }));
  return { modifier, timeUniform: time };
}

/**
 * 径向揭示修改器。isHighRes=true 给全质量网格(半径内可见),false 给尘埃预览
 * (半径外可见);两个的 radiusUniform 每帧写同一个值。光环色 #A0AEF5、宽 2、
 */
export function makeRevealModifier(d: DynoNamespace, isHighRes: boolean): RevealModifier {
  const transitionRadius = d.dynoFloat(0);
  const ringColor = d.dynoVec3(new THREE.Vector3(0.627, 0.682, 0.961));
  const ringWidth = d.dynoFloat(2);
  const highRes = d.dynoBool(isHighRes);
  const modifier = d.dynoBlock({ gsplat: d.Gsplat }, { gsplat: d.Gsplat }, ({ gsplat }) => ({
    gsplat: new d.Dyno({
      inTypes: {
        gsplat: d.Gsplat,
        transitionRadius: 'float',
        ringColor: 'vec3',
        ringWidth: 'float',
        isHighRes: 'bool',
      },
      outTypes: { gsplat: d.Gsplat },
      statements: ({ inputs, outputs }) =>
        d.unindentLines(`
          ${outputs.gsplat} = ${inputs.gsplat};
          float dist = length(${outputs.gsplat}.center);
          float revealOpacity;
          if (${inputs.isHighRes}) { revealOpacity = dist <= ${inputs.transitionRadius} ? 1.0 : 0.0; }
          else { revealOpacity = dist > ${inputs.transitionRadius} ? 1.0 : 0.0; }
          float ringDist = abs(dist - ${inputs.transitionRadius});
          float safeRW = max(${inputs.ringWidth}, 0.001);
          float ringFactor = 1.0 - smoothstep(0.0, safeRW, ringDist);
          ${outputs.gsplat}.rgba.rgb = mix(${outputs.gsplat}.rgba.rgb, ${inputs.ringColor}, ringFactor * 0.8);
          ${outputs.gsplat}.rgba.a *= revealOpacity;
        `),
    }).apply({ gsplat, transitionRadius, ringColor, ringWidth, isHighRes: highRes }).gsplat,
  }));
  return { modifier, radiusUniform: transitionRadius };
}

export function composeModifiers(d: DynoNamespace, inner: unknown, outer: unknown): unknown {
  type Block = { apply(io: { gsplat: unknown }): { gsplat: unknown } };
  return d.dynoBlock({ gsplat: d.Gsplat }, { gsplat: d.Gsplat }, ({ gsplat }) => ({
    // dyno 的链式类型在 .d.ts 里收得很紧,串联两个 block 只能在这里断一次言。
    gsplat: (outer as Block).apply({ gsplat: (inner as Block).apply({ gsplat }).gsplat })
      .gsplat as never,
  }));
}
