/**
 * 泼溅两阶段加载的序列器 —— 不碰 three/WebGL,用假 load/attach/detach 钉契约:
 * 先 100k 预览秒开,再拉 full_res 换掉;中途卸载不能留下幽灵网格。
 *
 * ("Particle preview") → loading-full("NN%") → 完成。
 */
import { describe, expect, it } from 'vitest';

import { runSplatStages, type SplatStage } from '@/shared/blocks/world-suite/splat-stages';

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function harness() {
  const loads = new Map<string, Deferred<string>>();
  const progress = new Map<string, (loaded: number, total: number) => void>();
  const attached: string[] = [];
  const detached: string[] = [];
  const stages: SplatStage[] = [];
  const load = (url: string, onProgress: (loaded: number, total: number) => void) => {
    const d = deferred<string>();
    loads.set(url, d);
    progress.set(url, onProgress);
    return d.promise;
  };
  return {
    loads,
    progress,
    attached,
    detached,
    stages,
    opts: {
      load,
      attach: (m: string) => attached.push(m),
      detach: (m: string) => detached.push(m),
      onStage: (s: SplatStage) => stages.push(s),
    },
  };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('runSplatStages', () => {
  it('有预览:先挂 100k 报 preview,再拉 full_res 带进度,换上后摘掉预览', async () => {
    const h = harness();
    const run = runSplatStages({ previewSrc: 'p.spz', src: 'f.spz', ...h.opts });
    expect(h.stages).toEqual([{ kind: 'loading-preview' }]);
    h.loads.get('p.spz')!.resolve('PREVIEW');
    await tick();
    expect(h.attached).toEqual(['PREVIEW']);
    // 预览一上屏就转入拉 full_res(0%),预览这时还在场;进度按 loaded/total 报。
    expect(h.stages.slice(-2)).toEqual([{ kind: 'preview' }, { kind: 'loading-full', progress: null }]);
    h.progress.get('f.spz')!(31, 100);
    expect(h.stages.at(-1)).toEqual({ kind: 'loading-full', progress: 0.31 });
    h.loads.get('f.spz')!.resolve('FULL');
    await run.done;
    expect(h.attached).toEqual(['PREVIEW', 'FULL']);
    expect(h.detached).toEqual(['PREVIEW']);
    expect(h.stages.at(-1)).toEqual({ kind: 'ready' });
  });

  it('没有预览(旧行 / 只镜像到一档):直接拉 full_res,阶段从 loading-full 起', async () => {
    const h = harness();
    const run = runSplatStages({ previewSrc: null, src: 'f.spz', ...h.opts });
    expect(h.stages).toEqual([{ kind: 'loading-full', progress: null }]);
    h.loads.get('f.spz')!.resolve('FULL');
    await run.done;
    expect(h.attached).toEqual(['FULL']);
    expect(h.detached).toEqual([]);
    expect(h.stages.at(-1)).toEqual({ kind: 'ready' });
  });

  it('预览拉失败不算失败:跳过预览直接拉 full_res', async () => {
    const h = harness();
    const run = runSplatStages({ previewSrc: 'p.spz', src: 'f.spz', ...h.opts });
    h.loads.get('p.spz')!.reject(new Error('404'));
    await tick();
    expect(h.stages.at(-1)).toEqual({ kind: 'loading-full', progress: null });
    h.loads.get('f.spz')!.resolve('FULL');
    await run.done;
    expect(h.attached).toEqual(['FULL']);
    expect(h.stages.at(-1)).toEqual({ kind: 'ready' });
  });

  it('full_res 拉失败:报 error;已挂的预览留在场上(有得看总比黑屏强)', async () => {
    const h = harness();
    const run = runSplatStages({ previewSrc: 'p.spz', src: 'f.spz', ...h.opts });
    h.loads.get('p.spz')!.resolve('PREVIEW');
    await tick();
    h.loads.get('f.spz')!.reject(new Error('boom'));
    await run.done;
    expect(h.detached).toEqual([]);
    expect(h.stages.at(-1)).toEqual({ kind: 'error', previewShown: true });
  });

  it('给了 onHandoff:不直接摘预览,交给调用方跑转场(设计稿的径向揭示)', async () => {
    const h = harness();
    const handoffs: [string, string][] = [];
    const run = runSplatStages({
      previewSrc: 'p.spz',
      src: 'f.spz',
      ...h.opts,
      onHandoff: (a: string, b: string) => handoffs.push([a, b]),
    });
    h.loads.get('p.spz')!.resolve('PREVIEW');
    await tick();
    h.loads.get('f.spz')!.resolve('FULL');
    await run.done;
    expect(handoffs).toEqual([['PREVIEW', 'FULL']]);
    expect(h.detached).toEqual([]);
    expect(h.stages.at(-1)).toEqual({ kind: 'ready' });
  });

  it('load 收到 kind 参数,分得清在拉预览还是全质量', async () => {
    const kinds: string[] = [];
    const h = harness();
    const run = runSplatStages({
      previewSrc: 'p.spz',
      src: 'f.spz',
      ...h.opts,
      load: (url: string, onProgress: (l: number, t: number) => void, kind: string) => {
        kinds.push(kind);
        return h.opts.load(url, onProgress);
      },
    });
    h.loads.get('p.spz')!.resolve('PREVIEW');
    await tick();
    h.loads.get('f.spz')!.resolve('FULL');
    await run.done;
    expect(kinds).toEqual(['preview', 'full']);
  });

  it('中途 cancel:之后才到的网格立刻 detach,不挂、不再报阶段', async () => {
    const h = harness();
    const run = runSplatStages({ previewSrc: 'p.spz', src: 'f.spz', ...h.opts });
    h.loads.get('p.spz')!.resolve('PREVIEW');
    await tick();
    expect(h.attached).toEqual(['PREVIEW']);
    const before = h.stages.length;
    run.cancel();
    // 取消时已挂的预览由调用方的场景清理负责,序列器只管「取消后才到的」。
    h.loads.get('f.spz')!.resolve('FULL');
    await run.done;
    expect(h.attached).toEqual(['PREVIEW']);
    expect(h.detached).toEqual(['FULL']);
    expect(h.stages.length).toBe(before);
  });
});
