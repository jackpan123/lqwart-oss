/**
 * 世界漫游的相机控制器 —— 全景球(pano-viewer)与高斯泼溅(splat-viewer)两种
 * 底座共用这一份键位/拖拽/取景逻辑,场景内容各自建。
 *
 * WASD/箭头平移、E 或 Space 升、Q 降、Shift 加速、Shift+Alt 减速、[ 拉近 ] 拉远、
 * 0 归位。视线方向由指针拖拽的 lon/lat 决定(lat 夹在 ±85° 防翻转)。
 *
 * 两种底座的差别只在**尺度**,由 `speed` / `clampRadius` 参数吃掉:全景球是
 * 半径 50 的贴图球(速度 10/s、活动半径 30),泼溅是米制真实场景(房间尺度个位数,
 * 所以是自由飞)。
 */
import * as THREE from 'three';

export const FOV_MIN = 30;
export const FOV_MAX = 120;
/**
 * 所以是「按住持续变」;`[` 拉近(fov 变小)、`]` 拉远 —— 方向也照它。
 */
const FOV_STEP = 0.5;

export interface RoamSpeeds {
  /** 常速(单位/秒)。 */
  normal: number;
  /** 按住 Shift。 */
  fast: number;
  /** 按住 Shift+Alt。 */
  slow: number;
}

export interface RoamControls {
  /** 每帧调用:按当前按键推进相机位置,并把视线对准 lon/lat。 */
  update(dt: number): void;
  /** 焦距滑杆 → 垂直 FOV(度)。 */
  setFov(deg: number): void;
  /** 回到初始位姿(键位表的 `0`,以及外部 resetView)。 */
  reset(): void;
  dispose(): void;
}

export function attachRoamControls({
  camera,
  dom,
  enableKeys,
  speeds,
  clampRadius,
  origin,
}: {
  camera: THREE.PerspectiveCamera;
  dom: HTMLElement;
  enableKeys: boolean;
  speeds: RoamSpeeds;
  /** 距 `origin` 的最大距离;省略 = 不限制。 */
  clampRadius?: number;
  /** 归位点与 clamp 的中心。 */
  origin: THREE.Vector3;
}): RoamControls {
  let lon = 0;
  let lat = 0;
  const keys = new Set<string>();

  const setFov = (deg: number) => {
    camera.fov = Math.min(FOV_MAX, Math.max(FOV_MIN, deg));
    camera.updateProjectionMatrix();
  };
  const reset = () => {
    lon = 0;
    lat = 0;
    camera.position.copy(origin);
  };

  // —— 指针拖拽视线 ——
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  const onPointerDown = (e: PointerEvent) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    dom.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent) => {
    if (!dragging) return;
    lon -= (e.clientX - lastX) * 0.12;
    lat += (e.clientY - lastY) * 0.12;
    lat = Math.max(-85, Math.min(85, lat));
    lastX = e.clientX;
    lastY = e.clientY;
  };
  const onPointerUp = () => {
    dragging = false;
  };

  // —— 键盘 ——
  const onKeyDown = (e: KeyboardEvent) => {
    if (!enableKeys) return;
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    keys.add(e.key.toLowerCase());
    if (e.key === '0') reset();
    if (e.key === ' ') e.preventDefault();
  };
  const onKeyUp = (e: KeyboardEvent) => {
    keys.delete(e.key.toLowerCase());
  };

  dom.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);

  const forward = new THREE.Vector3();
  const right = new THREE.Vector3();
  const target = new THREE.Vector3();
  const offset = new THREE.Vector3();

  return {
    update(dt: number) {
      if (enableKeys && keys.size > 0) {
        if (keys.has('[')) setFov(camera.fov - FOV_STEP);
        if (keys.has(']')) setFov(camera.fov + FOV_STEP);
        const fast = keys.has('shift') && !keys.has('alt');
        const slow = keys.has('shift') && keys.has('alt');
        const step = (fast ? speeds.fast : slow ? speeds.slow : speeds.normal) * dt;
        const yaw = THREE.MathUtils.degToRad(lon);
        forward.set(Math.sin(yaw), 0, -Math.cos(yaw));
        right.set(Math.cos(yaw), 0, Math.sin(yaw));
        const pos = camera.position;
        if (keys.has('w') || keys.has('arrowup')) pos.addScaledVector(forward, step);
        if (keys.has('s') || keys.has('arrowdown')) pos.addScaledVector(forward, -step);
        if (keys.has('a') || keys.has('arrowleft')) pos.addScaledVector(right, -step);
        if (keys.has('d') || keys.has('arrowright')) pos.addScaledVector(right, step);
        if (keys.has('e') || keys.has(' ')) pos.y += step;
        if (keys.has('q')) pos.y -= step;
        if (clampRadius !== undefined) {
          offset.subVectors(pos, origin);
          if (offset.length() > clampRadius) {
            pos.copy(origin).add(offset.setLength(clampRadius));
          }
        }
      }

      const phi = THREE.MathUtils.degToRad(90 - lat);
      const theta = THREE.MathUtils.degToRad(lon);
      target.set(
        camera.position.x + Math.sin(phi) * Math.sin(theta),
        camera.position.y + Math.cos(phi),
        camera.position.z - Math.sin(phi) * Math.cos(theta)
      );
      camera.lookAt(target);
    },
    setFov,
    reset,
    dispose() {
      dom.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    },
  };
}
