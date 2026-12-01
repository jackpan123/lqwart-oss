import { AsyncLocalStorage } from 'node:async_hooks';

// 请求级 Server-Timing 收集器(LQW-227:先量再改)。
// 只记段名和毫秒数;同名段只记第一次;负数 / 非有限数归零。
export interface TimingCollector {
  segments: Map<string, number>;
  requestReads?: Map<symbol, Promise<unknown>>;
}

// route 入口用 runWithTiming 包住整个处理过程;store 外的 mark/record 是空操作。
const als = new AsyncLocalStorage<TimingCollector>();

export function runWithTiming<T>(fn: () => Promise<T>): Promise<T> {
  return als.run({ segments: new Map() }, fn);
}

/** React cache does not memoize route handlers. This store lives for one request. */
export function memoizeRequestRead<T>(
  key: symbol,
  read: () => Promise<T>
): Promise<T> {
  const store = als.getStore();
  if (!store) return read();
  const reads = (store.requestReads ??= new Map());
  const existing = reads.get(key);
  if (existing) return existing as Promise<T>;
  const promise = read();
  reads.set(key, promise);
  return promise;
}

export function getTimingCollector(): TimingCollector {
  return als.getStore() ?? { segments: new Map() };
}

function cleanName(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, '_');
}

export function normalizeMs(ms: number): number {
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

export function record(name: string, ms: number, c = getTimingCollector()) {
  const key = cleanName(name);
  if (c.segments.has(key)) return;
  c.segments.set(key, normalizeMs(ms));
}

/** 包一个 async 调用并计时;出错也记,错误原样抛出。 */
export async function mark<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const start = performance.now();
  try {
    return await fn();
  } finally {
    record(name, performance.now() - start);
  }
}

export function formatServerTiming(segments: Map<string, number>): string {
  return [...segments]
    .map(([name, ms]) => `${name};dur=${normalizeMs(ms).toFixed(1)}`)
    .join(', ');
}

/** 把当前收集到的段写到 Response 头上。 */
export function withServerTiming(res: Response): Response {
  const value = formatServerTiming(getTimingCollector().segments);
  if (value) res.headers.set('Server-Timing', value);
  return res;
}
