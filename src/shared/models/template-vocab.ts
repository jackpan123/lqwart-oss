/**
 * 模板(0050)词表 —— 与 DB 层/URL 投影分离,零 import。
 *
 * 后续的同步脚本(纯函数,离线跑)与它的单测只需要这份词表,拉不动
 * `@/shared/models/template` 的 db()/assetUrl 依赖;这份文件必须保持
 * 零 import 才能被那条纯净路径复用。`template.ts` 用 `export *` 把这些
 * 名字原样透出,消费方仍旧从 `@/shared/models/template` 一处导入。
 */

export const TEMPLATE_RESOURCE_TYPES = ['image', 'video', 'world', 'character'] as const;
export type TemplateResourceType = (typeof TEMPLATE_RESOURCE_TYPES)[number];

export const TEMPLATE_STATUSES = ['live', 'hidden'] as const;
export type TemplateStatus = (typeof TEMPLATE_STATUSES)[number];

export const TEMPLATE_TOOLS = [
  'text-to-image',
  'text-to-video',
  'image-to-video',
  'motion-sync',
  'video-inpaint',
  'relight-video',
  'replace-background',
  'create-pano',
  'create-character',
] as const;
export type TemplateTool = (typeof TEMPLATE_TOOLS)[number];
