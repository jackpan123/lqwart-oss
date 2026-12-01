/** GET /api/templates/intro?tool= —— Templates 视图 hero 条(标题/副题/预览视频)。 */
import { errorJson } from '@/shared/lib/bff-envelope';
import { getToolIntro, TEMPLATES_CACHE_CONTROL } from '@/shared/models/template';

export async function GET(request: Request) {
  try {
    const tool = new URL(request.url).searchParams.get('tool')?.trim();
    if (!tool || tool.length > 64) return errorJson('validation', 'tool required');
    const intro = await getToolIntro(tool);
    return Response.json({ intro }, { headers: { 'Cache-Control': TEMPLATES_CACHE_CONTROL } });
  } catch (err) {
    console.error('[api/templates/intro] failed', err);
    return errorJson('internal', 'templates intro failed');
  }
}
