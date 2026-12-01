/**
 * GET /api/templates —— 右侧资产库 Templates 胶囊的数据源(公共只读)。
 * 路由,前端零改动切换)。数据来自我们自己的 template 表,媒体全在 R2。
 * 公开可缓存:边缘 60s + 过期 5 分钟内先回旧值再刷新。
 */
import { z } from 'zod';

import { errorJson } from '@/shared/lib/bff-envelope';
import {
  decodeTemplateCursor,
  listTemplates,
  TEMPLATE_RESOURCE_TYPES,
  TEMPLATE_TOOLS,
  TEMPLATES_CACHE_CONTROL,
} from '@/shared/models/template';

const Query = z.object({
  resourceType: z.enum(TEMPLATE_RESOURCE_TYPES),
  tool: z
    .string()
    .optional()
    .transform((value) => (value ? value.split(',').map((s) => s.trim()).filter(Boolean) : undefined))
    .pipe(z.array(z.enum(TEMPLATE_TOOLS)).optional()),
  cursor: z.string().max(200).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export async function GET(request: Request) {
  try {
    const params = Object.fromEntries(new URL(request.url).searchParams.entries());
    const parsed = Query.safeParse(params);
    if (!parsed.success) return errorJson('validation', 'invalid templates query');
    const { cursor: token, ...rest } = parsed.data;
    const cursor = token ? decodeTemplateCursor(token) : undefined;
    if (token && !cursor) return errorJson('validation', 'invalid cursor token');
    const page = await listTemplates({
      resourceType: rest.resourceType,
      tools: rest.tool,
      cursor: cursor ?? undefined,
      pageSize: rest.pageSize,
    });
    return Response.json(page, { headers: { 'Cache-Control': TEMPLATES_CACHE_CONTROL } });
  } catch (err) {
    console.error('[api/templates] list failed', err);
    return errorJson('internal', 'templates list failed');
  }
}
