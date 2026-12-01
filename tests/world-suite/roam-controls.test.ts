// @vitest-environment happy-dom
/**
 * 漫游控制器 —— 泼溅与全景球两种底座共用这一份键位/夹取/FOV 逻辑,所以它错一次
 * 是错两处。这里钉的是「按键 → 相机怎么动」的契约,不碰渲染。
 */
import * as THREE from 'three';
import { afterEach, describe, expect, it } from 'vitest';

import { attachRoamControls, FOV_MAX, FOV_MIN } from '@/shared/blocks/world-suite/roam-controls';

const SPEEDS = { normal: 10, fast: 22, slow: 4 };

function setup(opts: { enableKeys?: boolean; clampRadius?: number } = {}) {
  const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 200);
  const dom = document.createElement('div');
  document.body.appendChild(dom);
  const controls = attachRoamControls({
    camera,
    dom,
    enableKeys: opts.enableKeys ?? true,
    speeds: SPEEDS,
    ...(opts.clampRadius !== undefined ? { clampRadius: opts.clampRadius } : {}),
    origin: new THREE.Vector3(0, 0, 0),
  });
  return { camera, dom, controls };
}

const press = (key: string) =>
  window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
const release = (key: string) =>
  window.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true }));

afterEach(() => {
  document.body.innerHTML = '';
});

describe('attachRoamControls', () => {
  it('W 前进 / S 后退 / A 左 / D 右,位移 = 速度 × dt', () => {
    const { camera, controls } = setup();
    press('w');
    controls.update(0.1);
    // lon=0 时前向是 -Z:10/s × 0.1s = 1 个单位。
    expect(camera.position.z).toBeCloseTo(-1, 5);
    release('w');

    press('d');
    controls.update(0.1);
    expect(camera.position.x).toBeCloseTo(1, 5);
    controls.dispose();
  });

  it('E/Space 升、Q 降,走的是世界 Y 轴(与视线俯仰无关)', () => {
    const { camera, controls } = setup();
    press('e');
    controls.update(0.1);
    expect(camera.position.y).toBeCloseTo(1, 5);
    release('e');
    press('q');
    controls.update(0.2);
    expect(camera.position.y).toBeCloseTo(-1, 5);
    controls.dispose();
  });

  it('Shift 加速、Shift+Alt 减速(减速优先,不是两者叠加)', () => {
    const fast = setup();
    press('shift');
    press('w');
    fast.controls.update(0.1);
    expect(fast.camera.position.z).toBeCloseTo(-2.2, 5);
    release('shift');
    release('w');
    fast.controls.dispose();

    const slow = setup();
    press('shift');
    press('alt');
    press('w');
    slow.controls.update(0.1);
    expect(slow.camera.position.z).toBeCloseTo(-0.4, 5);
    release('shift');
    release('alt');
    release('w');
    slow.controls.dispose();
  });

  it('[ 拉近(FOV 变小)、] 拉远,按住每帧走 0.5°,夹在 [FOV_MIN, FOV_MAX] 内', () => {
    // 改 FOV 挂在渲染循环上,所以是「按住持续变」,不是每次 keydown 跳一格。
    const { camera, controls } = setup();
    camera.fov = 75;
    press('[');
    controls.update(1 / 60);
    expect(camera.fov).toBe(74.5);
    controls.update(1 / 60);
    expect(camera.fov).toBe(74);
    release('[');
    press(']');
    controls.update(1 / 60);
    controls.update(1 / 60);
    controls.update(1 / 60);
    expect(camera.fov).toBe(75.5);
    release(']');

    // 按住不放直到边界:不越界、也不翻转。
    press(']');
    for (let i = 0; i < 200; i += 1) controls.update(1 / 60);
    expect(camera.fov).toBe(FOV_MAX);
    release(']');
    press('[');
    for (let i = 0; i < 400; i += 1) controls.update(1 / 60);
    expect(camera.fov).toBe(FOV_MIN);
    release('[');
    expect(FOV_MIN).toBe(30);
    expect(FOV_MAX).toBe(120);
    controls.dispose();
  });

  it('0 归位:位置回 origin,视线回正前方', () => {
    const { camera, controls } = setup();
    press('w');
    controls.update(0.5);
    release('w');
    expect(camera.position.length()).toBeGreaterThan(0);
    press('0');
    controls.update(0);
    expect(camera.position.toArray()).toEqual([0, 0, 0]);
    controls.dispose();
  });

  it('clampRadius 把相机夹在球内;不给就是自由飞(泼溅世界没有碰撞网格)', () => {
    const clamped = setup({ clampRadius: 3 });
    press('w');
    clamped.controls.update(1); // 想走 10 个单位
    expect(clamped.camera.position.length()).toBeCloseTo(3, 5);
    release('w');
    clamped.controls.dispose();

    const free = setup();
    press('w');
    free.controls.update(1);
    expect(free.camera.position.length()).toBeCloseTo(10, 5);
    release('w');
    free.controls.dispose();
  });

  it('enableKeys=false:键盘完全不动相机(Create World 的 pano 预览态)', () => {
    const { camera, controls } = setup({ enableKeys: false });
    press('w');
    press('[');
    controls.update(1);
    expect(camera.position.toArray()).toEqual([0, 0, 0]);
    expect(camera.fov).toBe(50);
    release('[');
    release('w');
    controls.dispose();
  });

  it('焦点在输入框里时不抢键盘(否则打字就会把人推走)', () => {
    const { camera, controls } = setup();
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true }));
    controls.update(1);
    expect(camera.position.toArray()).toEqual([0, 0, 0]);
    controls.dispose();
  });

  it('dispose 之后按键不再有效(视口重建时不能留下幽灵监听)', () => {
    const { camera, controls } = setup();
    controls.dispose();
    press('w');
    controls.update(1);
    expect(camera.position.toArray()).toEqual([0, 0, 0]);
  });
});
