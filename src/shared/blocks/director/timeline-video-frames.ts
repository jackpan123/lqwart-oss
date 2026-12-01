'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { corsSafeUrl } from '@/shared/blocks/image-suite/asset-url';

const LRU_MAX = 512;
/** 单帧等 `seeked` 的上限。 */
const SEEK_TIMEOUT_MS = 10_000;
const RETRIES = 2;
export const MAX_TILES = 128;

/** `${url}#${height}@${sec}` → dataURL。模块级共享,跨 clip / 跨挂载复用。 */
const cache = new Map<string, string>();
/** toDataURL 抛过污染错的源:不再重试。 */
const tainted = new Set<string>();

type Job = {
  url: string;
  height: number;
  sec: number;
  /** 调用方还要不要这一格(缩放一变、clip 滚出视口就不要了)。 */
  alive: () => boolean;
  resolve: (frame: string | null) => void;
};

const queue: Job[] = [];
let running = false;
let held = 0;

function cacheKey(url: string, height: number, sec: number): string {
  return `${url}#${height}@${sec}`;
}

function remember(key: string, frame: string) {
  cache.set(key, frame);
  while (cache.size > LRU_MAX) {
    const oldest = cache.keys().next();
    if (oldest.done) break;
    cache.delete(oldest.value);
  }
}

/**
 * 手势期间暂停抽帧。调用方拿到的是"放开"函数,必须成对调用。
 * (拖一条 clip 的时候还在后台解码视频,拖动会一顿一顿的。)
 */
export function holdFrameExtraction(): () => void {
  held += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    held = Math.max(0, held - 1);
    void pump();
  };
}

const videos = new Map<string, HTMLVideoElement>();

function videoFor(url: string): HTMLVideoElement {
  const existing = videos.get(url);
  if (existing) return existing;
  const el = document.createElement('video');
  el.crossOrigin = 'anonymous';
  /*     查询参数,那是**另一个边缘缓存键**,预览播放器那份下载不能共用 ——
     `auto` 等于把整段片子再拉一遍。seek 走 range 请求,`metadata` 够用。 */
  el.preload = 'metadata';
  el.muted = true;
  el.playsInline = true;
  el.src = corsSafeUrl(url);
  videos.set(url, el);
  // 源不会无限膨胀(一条 story 的镜头数是个位数),但空闲太久就放掉解码器。
  if (videos.size > 8) {
    const oldest = videos.keys().next();
    if (!oldest.done && oldest.value !== url) {
      videos.get(oldest.value)?.removeAttribute('src');
      videos.delete(oldest.value);
    }
  }
  return el;
}

function waitFor(el: HTMLVideoElement, event: string): Promise<boolean> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      el.removeEventListener(event, hit);
      el.removeEventListener('error', miss);
      clearTimeout(timer);
      resolve(ok);
    };
    const hit = () => finish(true);
    const miss = () => finish(false);
    const timer = setTimeout(() => finish(false), SEEK_TIMEOUT_MS);
    el.addEventListener(event, hit);
    el.addEventListener('error', miss);
  });
}

function paint(el: HTMLVideoElement, height: number): string | null {
  const dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
  const tileW = Math.round((4 / 3) * height);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(tileW * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  const ctx = canvas.getContext('2d');
  if (!ctx || !el.videoWidth || !el.videoHeight) return null;

  const target = tileW / height;
  const source = el.videoWidth / el.videoHeight;
  let sw = el.videoWidth;
  let sh = el.videoHeight;
  if (source > target) sw = el.videoHeight * target;
  else sh = el.videoWidth / target;
  ctx.drawImage(
    el,
    (el.videoWidth - sw) / 2,
    (el.videoHeight - sh) / 2,
    sw,
    sh,
    0,
    0,
    canvas.width,
    canvas.height
  );
  return canvas.toDataURL('image/jpeg', 0.78);
}

async function extract(job: Job): Promise<string | null> {
  const el = videoFor(job.url);
  if (el.readyState < 1) {
    const ok = await waitFor(el, 'loadedmetadata');
    if (!ok) return null;
  }
  const duration = Number.isFinite(el.duration) ? el.duration : 0;
  // 片尾之后 seek 不会触发 seeked;贴到最后一帧之前一点。
  const at = duration > 0 ? Math.min(job.sec, Math.max(0, duration - 0.05)) : job.sec;
  if (Math.abs(el.currentTime - at) > 0.001) {
    el.currentTime = at;
    const ok = await waitFor(el, 'seeked');
    if (!ok) return null;
  }
  try {
    return paint(el, job.height);
  } catch {
    // canvas 被无 CORS 头的副本污染:这条源永远抽不出来,拉黑。
    tainted.add(job.url);
    return null;
  }
}

async function pump(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (queue.length > 0 && held === 0) {
      const job = queue.shift()!;
      /* 已经作废的格子直接扔:缩放滑杆一路拖过去会瞬间排上几百格,
         不剪掉的话解码器会替一个早就没人看的缩放级别干半分钟活。 */
      if (!job.alive()) {
        job.resolve(null);
        continue;
      }
      const key = cacheKey(job.url, job.height, job.sec);
      const cached = cache.get(key);
      if (cached) {
        job.resolve(cached);
        continue;
      }
      if (tainted.has(job.url)) {
        job.resolve(null);
        continue;
      }
      let frame: string | null = null;
      for (let attempt = 0; attempt <= RETRIES && frame === null; attempt++) {
        if (tainted.has(job.url)) break;
        frame = await extract(job);
      }
      if (frame) remember(key, frame);
      job.resolve(frame);
    }
  } finally {
    running = false;
  }
}

function request(
  url: string,
  height: number,
  sec: number,
  alive: () => boolean
): Promise<string | null> {
  return new Promise((resolve) => {
    queue.push({ url, height, sec, alive, resolve });
    void pump();
  });
}

/**
 * 逐秒帧。`seconds` 已经按整秒对齐(调用方按 `frameGridSecond` 量化),
 * 返回的 Map 只含**已经抽出来**的那些 —— 没抽到的格子由调用方用封面兜底。
 */
export function useVideoTileFrames(
  url: string | null,
  height: number,
  seconds: readonly number[]
): ReadonlyMap<number, string> {
  const signature = seconds.join(',');
  const wanted = useMemo(
    () => (signature ? signature.split(',').map(Number) : []),
    [signature]
  );
  const [, bump] = useState(0);
  const frames = useRef<ReadonlyMap<number, string>>(new Map());

  useEffect(() => {
    // 换源/换轨高/换格子 = 先按模块级 LRU 里已有的重铺一遍。
    const seeded = new Map<number, string>();
    if (url) {
      for (const sec of wanted) {
        const hit = cache.get(cacheKey(url, height, sec));
        if (hit) seeded.set(sec, hit);
      }
    }
    const changed =
      seeded.size !== frames.current.size ||
      [...seeded.keys()].some((sec) => frames.current.get(sec) !== seeded.get(sec));
    frames.current = seeded;
    if (changed) bump((n) => n + 1);
    if (!url || wanted.length === 0) return;

    let alive = true;
    /* 抽一格重画一次 = 128 次重渲染。攒起来,最多 ~100ms 刷一次。 */
    const pending = new Map<number, string>();
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      flushTimer = null;
      if (!alive || pending.size === 0) return;
      const next = new Map(frames.current);
      for (const [sec, frame] of pending) next.set(sec, frame);
      pending.clear();
      frames.current = next;
      bump((n) => n + 1);
    };

    const stillWanted = () => alive;
    void (async () => {
      for (const sec of wanted) {
        if (!alive) return;
        if (frames.current.has(sec) || pending.has(sec)) continue;
        const frame = await request(url, height, sec, stillWanted);
        if (!alive) return;
        if (!frame) continue;
        pending.set(sec, frame);
        if (flushTimer === null) flushTimer = setTimeout(flush, 100);
      }
    })();

    return () => {
      alive = false;
      if (flushTimer !== null) clearTimeout(flushTimer);
    };
  }, [url, height, wanted]);

  return frames.current;
}

export function frameGridSecond(ms: number): number {
  return Math.max(0, Math.round(ms / 1000));
}
