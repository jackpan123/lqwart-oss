// `next/headers` 只在 Next 的请求作用域里可用。服务进程里没有请求上下文,
// 任何调用都是编程错误 —— 抛出而不是返回空值,免得属主校验静默放行。
function unavailable(name) {
  throw new Error(`next/headers ${name}() is not available outside Next.js`);
}
export async function headers() {
  return unavailable('headers');
}
export async function cookies() {
  return unavailable('cookies');
}
export async function draftMode() {
  return unavailable('draftMode');
}
