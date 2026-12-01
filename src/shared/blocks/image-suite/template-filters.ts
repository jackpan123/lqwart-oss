/**
 * - image / video 汇总页:显示,取该 resourceType 全量,不渲染 hero;
 * - video 工具面:只有 create-video / animate-video(t2v+i2v **合并**)、
 *   motion-sync、vfx(video-inpaint)、relight-video、replace-background 显示;
 * - world / character:恒显示(各自的自定义视图,不走模板 API);
 * - audio 及其他:不显示。
 *
 * (how-it-works)就是按它分发的。
 *
 * 这张表之前被两处各自写死(图像域工作台常量 `showTemplates`、视频域干脆
 * tests/blocks/template-filters.test.ts 全表钉死。
 */

export type TemplateCategory =
  | 'image'
  | 'video'
  | 'world'
  | 'character'
  | 'audio';

export type TemplateResourceType = 'image' | 'video';

export interface TemplateFilters {
  show: boolean;
  resourceType?: TemplateResourceType;
  tools?: string[];
  /** hero 条取哪个工具的 intro;undefined = 不渲染 hero。 */
  introTool?: string;
}

const IMAGE_TOOL_BY_SLUG: Record<string, string> = {
  'create-image': 'text-to-image',
};

const VIDEO_TOOL_BY_SLUG: Record<string, string> = {
  'create-video': 'text-to-video',
  'animate-video': 'image-to-video',
  'motion-sync': 'motion-sync',
  'relight-video': 'relight-video',
  'replace-background': 'replace-background',
};

const MERGED_VIDEO_TOOLS = ['image-to-video', 'text-to-video'];

const HIDDEN: TemplateFilters = { show: false };

export function getTemplateFilters(
  category: TemplateCategory,
  toolSlug?: string
): TemplateFilters {
  if (category === 'world') return { show: true, introTool: 'create-pano' };
  if (category === 'character') {
    return { show: true, introTool: 'create-character' };
  }
  if (category !== 'image' && category !== 'video') return HIDDEN;

  if (!toolSlug) {
    return {
      show: true,
      resourceType: category,
      tools: undefined,
      introTool: undefined,
    };
  }

  const table = category === 'image' ? IMAGE_TOOL_BY_SLUG : VIDEO_TOOL_BY_SLUG;
  const tool = table[toolSlug];
  if (!tool) return HIDDEN;

  const tools =
    category === 'video' && MERGED_VIDEO_TOOLS.includes(tool)
      ? [...MERGED_VIDEO_TOOLS]
      : [tool];

  return { show: true, resourceType: category, tools, introTool: tool };
}
