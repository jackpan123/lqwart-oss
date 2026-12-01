/**
 * world / character 域 Templates 的服务端取数(spec §4.1:这两个域不走前端分页,
 * 域页一次取全量 + hero intro 随 SSR 传给自定义视图)。
 *
 * DB 瞬断时返回空列表 + null intro —— 模板是装饰性资源,不能把域页拖成 500。
 * hero 取哪个工具的 intro 只认 template-filters 的真值表(create-pano /
 * create-character),不在这里写死第二份。
 */
import 'server-only';

import { getToolIntro, listTemplates } from '@/shared/models/template';

import { getTemplateFilters } from './template-filters';
import type { TemplatePreset, TemplatesIntro } from './template-presets';

export type StaticTemplateDomain = 'world' | 'character';

export interface DomainTemplatesData {
  templates: TemplatePreset[];
  intro: TemplatesIntro | null;
}

export const EMPTY_DOMAIN_TEMPLATES: DomainTemplatesData = Object.freeze({
  templates: [] as TemplatePreset[],
  intro: null,
});

export async function loadDomainTemplates(domain: StaticTemplateDomain): Promise<DomainTemplatesData> {
  const introTool = getTemplateFilters(domain).introTool;
  try {
    const [page, intro] = await Promise.all([
      listTemplates({ resourceType: domain, pageSize: 100 }),
      introTool ? getToolIntro(introTool) : Promise.resolve(null),
    ]);
    return {
      templates: page.items,
      intro: intro
        ? { title: intro.title, description: intro.description, previewVideoUrl: intro.previewVideoUrl }
        : null,
    };
  } catch (err) {
    console.error(`[templates] load ${domain} templates failed`, err);
    return { templates: [], intro: null };
  }
}
