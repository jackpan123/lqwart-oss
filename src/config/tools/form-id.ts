/**
 * formId 纯函数(client-safe)。
 *
 * 单独成文件的原因:注册表装配(./index.ts)吃 registry 投影,import 链
 * 挂着 drizzle 与 @/core/db——客户端组件(workbench 等)只需要拼键,
 * 从这里拿,不把数据库客户端拖进浏览器 bundle。
 */

/** 前端拼 formId 的唯一入口(别在组件里手拼模板串)。 */
export function creationFormId(tool: string, model: string): string {
  return `${tool}:${model}`;
}
