/**
 * World 域 Templates 的服务端取数(spec §4.1:world 不走前端分页)。
 *
 * - `loadWorldTemplates`:域页 / create-world 页一次取出全量 world 模板
 *   (42 条,pageSize 100 封顶)+ create-pano 的 intro,随 SSR 传给
 *   WorldSuiteHome;委托给通用 `loadDomainTemplates('world')`(与 character
 *   域同一套实现,DB 瞬断时返回空列表 + null intro —— 模板是装饰性资源,
 *   不能把域页拖成 500)。
 * - `loadTemplateWorld`:`/suite/3d-world-cam?template={id}` 按 id 取单条,
 *   解成只读漫游所需的 `{ name, panoUrl, splatUrl, splatPreviewUrl }`;不存在 / 非 world / 已下架 /
 *   无全景 → null,页面据此 notFound()。DB 异常照抛(与 loadWorldSuiteModels
 *   同一待遇:深链页没有数据无从谈起)。
 */
import 'server-only';

import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import {
  EMPTY_DOMAIN_TEMPLATES,
  loadDomainTemplates,
  type DomainTemplatesData,
} from '@/shared/blocks/image-suite/load-domain-templates';
import { getTemplate, type TemplateContent } from '@/shared/models/template';

import type { TemplateWorld } from './world-cam';

export type WorldTemplatesData = DomainTemplatesData;
export const EMPTY_WORLD_TEMPLATES: WorldTemplatesData = EMPTY_DOMAIN_TEMPLATES;

/** 域页 / create-world 页:42 个官方世界 + create-pano intro(见 load-domain-templates)。 */
export const loadWorldTemplates = (): Promise<WorldTemplatesData> => loadDomainTemplates('world');

export async function loadTemplateWorld(id: string): Promise<TemplateWorld | null> {
  const row = await getTemplate(id);
  if (!row || row.resourceType !== 'world' || row.status !== 'live') return null;
  const content = (row.content ?? {}) as TemplateContent;
  const panoUrl = content.pano?.r2Key ? assetUrl(content.pano.r2Key) : null;
  if (!panoUrl) return null;
  // .spz 是漫游底座的首选(真 3D 泼溅);没有就退回 panoUrl 的贴图球,
  // 所以它缺席不算「解不出这条世界」。
  const splatUrl = content.splat?.r2Key ? assetUrl(content.splat.r2Key) : null;
  const splatPreviewUrl = content.splatPreview?.r2Key ? assetUrl(content.splatPreview.r2Key) : null;
  return { name: row.name, panoUrl, splatUrl, splatPreviewUrl };
}
