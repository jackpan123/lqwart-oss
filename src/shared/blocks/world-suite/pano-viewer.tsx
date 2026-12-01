'use client';

/**
 * 360° 等距柱状全景查看器(three.js 贴图球)—— Create World 的 pano 预览,
 * 以及**没有 .spz 的世界**(用户自建世界走 HunyuanWorld,只出全景图)的漫游回退。
 *
 * 有硬上限:全景图放大到视口后是 6 倍上采样,细节救不回来 —— 所以它只是回退,
 * 不是首选。Take Shot 的成片质量两条路都由 AI 重绘保证(take-photo 以视口截帧
 *
 * ⚠️ 贴图加载必须走 corsSafeUrl:媒体域 的 CF 边缘缓存不按
 * `Vary: Origin` 分键,普通 <img> 摸过的 URL 再被 crossOrigin 请求命中
 * 就没有 ACAO 头(#108 实锤)。canvas 一旦被污染,Take Shot 的截帧会直接
 * SecurityError。
 */
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react';
import * as THREE from 'three';

import { corsSafeUrl } from '@/shared/blocks/image-suite/asset-url';

import { attachRoamControls, type RoamControls } from './roam-controls';

/** 两种漫游底座(泼溅 / 全景球)对 world-cam 暴露的同一套能力。 */
export interface WorldViewerHandle {
  /** 截取当前取景框(与 framingRect 同一几何)为 PNG blob。 */
  capture(aspect: number): Promise<Blob | null>;
  setFov(deg: number): void;
  resetView(): void;
}
export type PanoViewerHandle = WorldViewerHandle;

/**
 * 宽 = 视宽 × 956/1512(≈63.2%),高按画幅换算;高超过「视高 − 80 − 275」
 * (顶部钉 80px、给底部拍摄栏留 275px)时按高反推宽;top 恒 80、水平居中。
 * 此前是「高 56% 垂直居中、超 78% 视宽按宽收」—— 框位一高一中、拍摄栏展开
 *
 * 叠加层(世界镜头页)与截帧走同一个函数 —— 框里看到的就是拍到的。
 * ⚠️ 本算法带**绝对像素**(80/275),入参必须是 CSS 像素的视口尺寸;
 * 截帧一侧的 canvas 是 devicePixelRatio 放大过的,captureFraming 里先按
 * CSS 尺寸算框再乘比例落到画布坐标(直接拿 canvas.width 进来会把 80px
 * 顶距算成 40 CSS px,框与拍到的错位)。
 */
export function framingRect(
  viewW: number,
  viewH: number,
  aspect: number
): { x: number; y: number; w: number; h: number } {
  let w = viewW * (956 / 1512);
  let h = w / aspect;
  const maxH = Math.max(0, viewH - 80 - 275);
  if (h > maxH) {
    h = maxH;
    w = h * aspect;
  }
  return { x: (viewW - w) / 2, y: 80, w, h };
}

/**
 * 把画布上取景框内的那一块裁成 PNG blob —— 泼溅与全景球共用。
 *
 * 输出上限 1280 宽:截帧只是 take-photo 的重绘参考,不需要原生分辨率。
 * canvas 被跨域污染(CORS 缓存键坑复发)时返回 null,由调用方给人话。
 */
export async function captureFraming(
  canvas: HTMLCanvasElement,
  aspect: number
): Promise<Blob | null> {
  // 框按 CSS 视口算(与叠加层同一入参),再换算进 dpr 放大过的画布坐标。
  const cssW = canvas.clientWidth || canvas.width;
  const cssH = canvas.clientHeight || canvas.height;
  const cssRect = framingRect(cssW, cssH, aspect);
  const sx = canvas.width / Math.max(1, cssW);
  const sy = canvas.height / Math.max(1, cssH);
  const rect = {
    x: cssRect.x * sx,
    y: cssRect.y * sy,
    w: cssRect.w * sx,
    h: cssRect.h * sy,
  };
  if (rect.w < 1 || rect.h < 1) return null;
  const out = document.createElement('canvas');
  const scale = Math.min(1, 1280 / rect.w);
  out.width = Math.round(rect.w * scale);
  out.height = Math.round(rect.h * scale);
  const ctx = out.getContext('2d');
  if (!ctx) return null;
  try {
    ctx.drawImage(canvas, rect.x, rect.y, rect.w, rect.h, 0, 0, out.width, out.height);
    return await new Promise<Blob | null>((resolve) =>
      out.toBlob((blob) => resolve(blob), 'image/png')
    );
  } catch {
    return null;
  }
}

const SPHERE_RADIUS = 50;
/** 平移活动半径(球径的 6 成;贴脸穿模前就被夹住)。 */
const MOVE_CLAMP = SPHERE_RADIUS * 0.6;

export const PanoViewer = forwardRef<
  WorldViewerHandle,
  {
    /** pano 图 URL(等距柱状 2:1)。 */
    src: string;
    className?: string;
    /** 键盘漫游(WASD/E/Q/Space/Shift/[ ]/0)。预览态不开。 */
    enableKeys?: boolean;
    /** 初始垂直 FOV(度)。 */
    initialFov?: number;
    onReady?: () => void;
    onError?: () => void;
  }
>(function PanoViewer(
  { src, className, enableKeys = false, initialFov = 50, onReady, onError },
  ref
) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef<{
    renderer: THREE.WebGLRenderer;
    camera: THREE.PerspectiveCamera;
    scene: THREE.Scene;
    controls: RoamControls;
  } | null>(null);

  useImperativeHandle(ref, () => ({
    capture: async (aspect: number) => {
      const st = stateRef.current;
      if (!st) return null;
      // 先渲染一帧,保证像素是最新的(preserveDrawingBuffer 已开)。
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

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      // Take Shot 的截帧要 drawImage 这块画布;不开这个开关读到的是空帧。
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(host.clientWidth, host.clientHeight);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      initialFov,
      host.clientWidth / Math.max(1, host.clientHeight),
      0.1,
      SPHERE_RADIUS * 4
    );
    const origin = new THREE.Vector3(0, 0, 0);
    camera.position.copy(origin);

    const controls = attachRoamControls({
      camera,
      dom: renderer.domElement,
      enableKeys,
      speeds: { normal: 10, fast: 22, slow: 4 },
      clampRadius: MOVE_CLAMP,
      origin,
    });
    stateRef.current = { renderer, camera, scene, controls };

    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    loader.load(
      corsSafeUrl(src),
      (texture) => {
        if (disposed) return;
        texture.colorSpace = THREE.SRGBColorSpace;
        const geometry = new THREE.SphereGeometry(SPHERE_RADIUS, 96, 64);
        // 从球内看:x 轴取负把贴图翻回正字向。
        geometry.scale(-1, 1, 1);
        const material = new THREE.MeshBasicMaterial({ map: texture });
        scene.add(new THREE.Mesh(geometry, material));
        onReady?.();
      },
      undefined,
      () => onError?.()
    );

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

    let raf = 0;
    let lastT = performance.now();
    const animate = (t: number) => {
      if (disposed) return;
      raf = requestAnimationFrame(animate);
      const dt = Math.min(0.05, (t - lastT) / 1000);
      lastT = t;
      controls.update(dt);
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(animate);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      observer.disconnect();
      controls.dispose();
      renderer.dispose();
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          const mat = obj.material as THREE.MeshBasicMaterial;
          mat.map?.dispose();
          mat.dispose();
        }
      });
      host.removeChild(renderer.domElement);
      stateRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 整个查看器按 src 重建
  }, [src, enableKeys]);

  return <div ref={hostRef} className={className} />;
});
