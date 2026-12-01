// `next/cache` 在 Next 请求上下文之外没有意义:unstable_cache 退化为直接调用
// (config 表读取每次真打库,量级几十毫秒),revalidate* 是空操作。
export function unstable_cache(fn) {
  return (...args) => fn(...args);
}
export function revalidateTag() {}
export function revalidatePath() {}
export function cacheTag() {}
export function cacheLife() {}
