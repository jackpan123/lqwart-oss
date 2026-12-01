'use client';

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { Loader2 } from 'lucide-react';
import * as THREE from 'three';

import { corsSafeUrl } from '@/shared/blocks/image-suite/asset-url';

import { captureFraming, type WorldViewerHandle } from './pano-viewer';
import { attachRoamControls, type RoamControls } from './roam-controls';
import {
  composeModifiers,
  easeInOutCubic,
  makeDustModifier,
  makeRevealModifier,
  revealDurationMs,
  sceneRadius,
  type DustModifier,
  type RevealModifier,
} from './splat-entrance';
import { runSplatStages, type SplatStage } from './splat-stages';

/**
 * 泼溅世界的漫游尺度 —— Marble 的 .spz 是米制真实场景(室内房间个位数单位),
 */
const SPEEDS = { normal: 1.6, fast: 4, slow: 0.5 };
/**
 * .glb,所以是自由飞 —— 与其用一个拍脑袋的球把人卡在半空,不如让人飞出去再按 0 归位。
 */
const CLAMP_RADIUS = undefined;

export const SplatViewer = forwardRef<
  WorldViewerHandle,
  {
    /** full_res 档 .spz 的公开 URL(我们 R2)。 */
    src: string;
    /** 100k 预览档;没镜像到就 null,直接拉 full_res。 */
    previewSrc?: string | null;
    className?: string;
    enableKeys?: boolean;
    initialFov?: number;
    onReady?: () => void;
    onError?: () => void;
  }
>(function SplatViewer(
  { src, previewSrc = null, className, enableKeys = false, initialFov = 50, onReady, onError },
  ref
) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef<{
    renderer: THREE.WebGLRenderer;
    camera: THREE.PerspectiveCamera;
    scene: THREE.Scene;
    controls: RoamControls;
    /** SparkRenderer;截帧前 await 它的 update,保证拍到的是排好序的那一帧。 */
    spark: { update(opts: { scene: THREE.Scene; camera: THREE.Camera }): Promise<void> } | null;
  } | null>(null);
  const [stage, setStage] = useState<SplatStage>({ kind: 'loading-preview' });

  useImperativeHandle(ref, () => ({
    capture: async (aspect: number) => {
      const st = stateRef.current;
      if (!st) return null;
      // 泼溅是按视距排序后才画得对的,而排序是异步的 —— 官方文档:await update()
      // 才能保证「排序完成后再渲染」。截帧是一次性动作,不能赌动画循环刚好排完。
      await st.spark?.update({ scene: st.scene, camera: st.camera });
      st.renderer.render(st.scene, st.camera);
      return captureFraming(st.renderer.domElement, aspect);
    },
    setFov: (deg: number) => stateRef.current?.controls.setFov(deg),
    resetView: () => stateRef.current?.controls.reset(),
  }));

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    let cleanupScene: (() => void) | null = null;

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      // Take Shot 的截帧要 drawImage 这块画布;不开这个开关读到的是空帧。
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(host.clientWidth, Math.max(1, host.clientHeight));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      initialFov,
      host.clientWidth / Math.max(1, host.clientHeight),
      // 户外世界(山景/湖景)比室内大一两个量级,far 收得太紧会把远景整片裁掉;
      // near 给 0.02 —— 贴脸看物件时还能保住,又不至于把深度精度耗光。
      0.02,
      1000
    );
    const origin = new THREE.Vector3(0, 0, 0);
    camera.position.copy(origin);

    const controls = attachRoamControls({
      camera,
      dom: renderer.domElement,
      enableKeys,
      speeds: SPEEDS,
      clampRadius: CLAMP_RADIUS,
      origin,
    });
    stateRef.current = { renderer, camera, scene, controls, spark: null };

    const resize = () => {
      if (disposed) return;
      const w = host.clientWidth;
      const h = Math.max(1, host.clientHeight);
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);

    /**
     * 入场动画的活动状态。dust 一直在(预览在场就得让它动),transition 只在
     * 「全质量已挂、预览还没摘」这段时间里 active。
     */
    const entrance: {
      dust: DustModifier | null;
      preview: { dispose(): void } | null;
      transition: {
        active: boolean;
        startTime: number;
        radius: number;
        durationMs: number;
        revealPreview: RevealModifier;
        revealFull: RevealModifier;
        /** 摘掉预览、把全质量的修改器卸干净。 */
        finish: () => void;
      } | null;
    } = { dust: null, preview: null, transition: null };
    /** full_res 的场景半径(load 阶段抽样得出,转场按它定时长)。 */
    let fullRadius = 1;

    let lastT = performance.now();
    // 用 three 的 setAnimationLoop 而不是手写 rAF:spark 的全部官方例子都走这条,
    // SparkRenderer 的自动更新(泼溅生成 + 视距排序)挂在这个循环上。
    const animate = (t: number) => {
      if (disposed) return;
      const dt = Math.min(0.05, (t - lastT) / 1000);
      lastT = t;
      controls.update(dt);
      if (entrance.dust) entrance.dust.timeUniform.value = t / 1000;
      const tr = entrance.transition;
      if (tr?.active) {
        const p = Math.min(1, (t - tr.startTime) / tr.durationMs);
        const radius = easeInOutCubic(p) * tr.radius;
        tr.revealPreview.radiusUniform.value = radius;
        tr.revealFull.radiusUniform.value = radius;
        if (p >= 1) {
          tr.active = false;
          tr.finish();
        }
      }
      renderer.render(scene, camera);
    };

    // spark 有内联 WASM,整包 5MB —— 动态 import 让它单独成 chunk,只有进世界才拉。
    let stages: { cancel(): void } | null = null;
    void (async () => {
      try {
        const { dyno, SparkRenderer, SplatLoader, SplatMesh } = await import('@sparkjsdev/spark');
        if (disposed) return;
        const spark = new SparkRenderer({ renderer });
        scene.add(spark);
        if (stateRef.current) stateRef.current.spark = spark;
        type Mesh = InstanceType<typeof SplatMesh>;
        const live = new Set<Mesh>();
        let readyFired = false;
        stages = runSplatStages<Mesh>({
          previewSrc,
          src,
          // 走 SplatLoader 而不是 `new SplatMesh({url})`:预览要在建网格那一刻就带上
          load: async (url, onProgress, kind) => {
            const packed = await new SplatLoader().loadAsync(corsSafeUrl(url), (event) => {
              if (event.lengthComputable) onProgress(event.loaded, event.total);
            });
            if (kind === 'preview') {
              const dust = makeDustModifier(dyno);
              entrance.dust = dust;
              const mesh = new SplatMesh({
                packedSplats: packed as never,
                worldModifier: dust.modifier as never,
              });
              await mesh.initialized;
              mesh.updateGenerator();
              return mesh;
            }
            const mesh = new SplatMesh({ packedSplats: packed as never });
            await mesh.initialized;
            // 转场要按场景尺度定时长 —— 抽样这份 PackedSplats,别等挂到场景里再算。
            fullRadius = sceneRadius(packed as never);
            return mesh;
          },
          attach: (mesh) => {
            // 泼溅的 Y 轴朝下(SPZ/Marble 惯例),绕 X 轴翻 180° 才是站着的世界。
            mesh.quaternion.set(1, 0, 0, 0);
            scene.add(mesh);
            live.add(mesh);
          },
          detach: (mesh) => {
            scene.remove(mesh);
            live.delete(mesh);
            mesh.dispose();
          },
          onHandoff: (preview, full) => {
            entrance.preview = preview;
            const revealPreview = makeRevealModifier(dyno, false);
            const revealFull = makeRevealModifier(dyno, true);
            // 预览这一层要「尘埃 ∘ 揭示」串联:它在转场里既得继续飘,又要被逐圈擦掉。
            const previewChain = entrance.dust
              ? composeModifiers(dyno, entrance.dust.modifier, revealPreview.modifier)
              : revealPreview.modifier;
            // worldModifier 只有 setter(读恒为 undefined),那句等于每帧重设。
            // 我们在这里设一次就够。
            preview.worldModifier = previewChain as never;
            preview.updateGenerator();
            full.worldModifier = revealFull.modifier as never;
            full.updateGenerator();
            const radius = fullRadius;
            entrance.transition = {
              active: true,
              startTime: performance.now(),
              radius,
              durationMs: revealDurationMs(radius),
              revealPreview,
              revealFull,
              finish: () => {
                scene.remove(preview);
                live.delete(preview);
                preview.dispose();
                entrance.preview = null;
                entrance.dust = null;
                entrance.transition = null;
                // 转场结束把修改器卸掉:全质量从此按原样渲染,少一层着色开销。
                full.worldModifier = undefined;
                full.updateGenerator();
              },
            };
          },
          onStage: (next) => {
            setStage(next);
            // 第一个网格上屏就算 ready(预览也算)—— 覆盖层据此撤掉转圈。
            if ((next.kind === 'preview' || next.kind === 'ready') && !readyFired) {
              readyFired = true;
              onReady?.();
            }
            if (next.kind === 'error' && !next.previewShown) onError?.();
          },
        });
        cleanupScene = () => {
          for (const mesh of live) {
            scene.remove(mesh);
            mesh.dispose();
          }
          live.clear();
          scene.remove(spark);
          spark.dispose();
        };
        renderer.setAnimationLoop(animate);
      } catch {
        if (!disposed) onError?.();
      }
    })();

    return () => {
      disposed = true;
      stages?.cancel();
      renderer.setAnimationLoop(null);
      observer.disconnect();
      controls.dispose();
      cleanupScene?.();
      renderer.dispose();
      host.removeChild(renderer.domElement);
      stateRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 整个视口按 src 重建
  }, [src, previewSrc, enableKeys]);

  const label = stageLabel(stage);
  return (
    <div ref={hostRef} className={className}>
      {label ? (
        <div className="pointer-events-none absolute bottom-3 right-3 z-10 flex items-center gap-1.5 rounded-full border border-white/10 bg-black/60 px-3 py-1.5 backdrop-blur-[20px]">
          <Loader2 size={12} className="animate-spin text-white/60" />
          <span className="text-[11px] font-medium text-white/70">{label}</span>
        </div>
      ) : null}
    </div>
  );
});

export function stageLabel(stage: SplatStage): string | null {
  switch (stage.kind) {
    case 'loading-preview':
      return 'Loading preview...';
    case 'preview':
      return 'Particle preview';
    case 'loading-full':
      return stage.progress === null
        ? 'Loading full quality...'
        : `${Math.round(stage.progress * 100)}%`;
    case 'error':
      return stage.previewShown ? null : 'Failed to load world';
    default:
      return null;
  }
}
