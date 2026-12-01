/**
 * 先拉 100k 档(~1.4MB)秒开一个粒子预览,再拉 full_res(~31MB)带进度,到了
 * 整个换掉。full_res 单条 30MB 对着黑屏等太久,预览就是把这段等待藏起来的办法;
 *
 * 这里不碰 three/WebGL:load/attach/detach 由 splat-viewer 注入,所以能真测
 * (tests/world-suite/splat-stages.test.ts)。
 */
export type SplatStage =
  | { kind: 'loading-preview' }
  | { kind: 'preview' }
  | { kind: 'loading-full'; progress: number | null }
  | { kind: 'ready' }
  | { kind: 'error'; previewShown: boolean };

export function runSplatStages<M>({
  previewSrc,
  src,
  load,
  attach,
  detach,
  onHandoff,
  onStage,
}: {
  /** 100k 预览档;null = 没镜像到(旧行),直接拉 full_res。 */
  previewSrc: string | null;
  /** full_res 档。 */
  src: string;
  load: (
    url: string,
    onProgress: (loaded: number, total: number) => void,
    kind: 'preview' | 'full'
  ) => Promise<M>;
  /** 挂进场景。 */
  attach: (mesh: M) => void;
  /** 从场景摘掉并释放。取消后才到的网格也走这里,不能留幽灵。 */
  detach: (mesh: M) => void;
  /**
   * 全质量到位、预览还在场时的交接钩子。给了它就**不再**直接 detach 预览 ——
   * 不给就是老行为:立刻摘掉预览。
   */
  onHandoff?: (preview: M, full: M) => void;
  onStage: (stage: SplatStage) => void;
}): { cancel(): void; done: Promise<void> } {
  let cancelled = false;
  const stage = (s: SplatStage) => {
    if (!cancelled) onStage(s);
  };

  const done = (async () => {
    let preview: M | null = null;
    if (previewSrc) {
      stage({ kind: 'loading-preview' });
      try {
        const mesh = await load(previewSrc, () => undefined, 'preview');
        if (cancelled) {
          detach(mesh);
          return;
        }
        attach(mesh);
        preview = mesh;
        stage({ kind: 'preview' });
      } catch {
        // 预览拉不到不算失败 —— 少看几秒粒子而已,full_res 照拉。
        if (cancelled) return;
      }
    }

    stage({ kind: 'loading-full', progress: null });
    try {
      const mesh = await load(
        src,
        (loaded, total) => {
          if (total > 0) stage({ kind: 'loading-full', progress: Math.min(1, loaded / total) });
        },
        'full'
      );
      if (cancelled) {
        detach(mesh);
        return;
      }
      attach(mesh);
      if (preview) {
        if (onHandoff) onHandoff(preview, mesh);
        else detach(preview);
      }
      stage({ kind: 'ready' });
    } catch {
      // 已挂的预览留在场上:有得看总比黑屏强。
      stage({ kind: 'error', previewShown: preview !== null });
    }
  })();

  return {
    cancel: () => {
      cancelled = true;
    },
    done,
  };
}
