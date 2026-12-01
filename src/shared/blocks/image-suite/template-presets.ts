/**
 * Templates 视图的前端数据形状。数据来源是我们自己的 `/api/templates`
 */
import type { AspectRatio, ResolutionTier } from './types';

export type TemplatePreset = {
  id: string;
  name: string;
  poster: string;
  posterWidth: number;
  posterHeight: number;
  videoUrl?: string;
  tag?: string;
  prompt: string;
  refs?: string[];
  canonicalModelId?: string;
  aspectRatio?: AspectRatio;
  resolutionTier?: ResolutionTier;
  imageCount?: number;
  autoPolish?: boolean;
  resourceType: 'image' | 'video' | 'world' | 'character';
  tool: string;
  formId?: string;
  originInput?: Record<string, unknown>;
  videoDuration?: number;
  /** world 模板:等距柱状全景(R2 公开 URL);没有 .spz 时的漫游回退底座。 */
  panoUrl?: string;
  /** world 模板:高斯泼溅 full_res 档(.spz,R2 公开 URL),Enter 漫游的首选底座(真 3D)。 */
  splatUrl?: string;
  /** world 模板:高斯泼溅 100k 预览档 —— 先秒开粒子预览再换 full_res;可缺席。 */
  splatPreviewUrl?: string;
  inputImageUrl?: string;
  /** character 模板:风格 label(CHARACTER_STYLES 词表),Recreate 把它带进 Describe。 */
  style?: string;
};

export type TemplatePage = {
  items: TemplatePreset[];
  nextCursor: string | null;
  hasMore: boolean;
};

/** Templates hero 条的数据(`getToolIntro` 投影去掉 tool;world / character 域页 SSR 传入)。 */
export type TemplatesIntro = {
  title: string;
  description: string;
  previewVideoUrl: string | null;
};

export const ASPECT_RATIOS = new Set<AspectRatio>([
  '21:9',
  '16:9',
  '3:2',
  '4:3',
  '5:4',
  '1:1',
  '4:5',
  '3:4',
  '2:3',
  '9:16',
  '9:21',
  'Original',
]);
export const RESOLUTION_TIERS = new Set<ResolutionTier>(['1K', '2K', '3K', '4K']);

export const MODEL_BY_FORM_ID: Record<string, string> = {
  'byte-plus-seedream-5-lite': 'seedream-5.0-lite',
  'gpt-image-2': 'gpt-image-2',
  'nano-banana-2': 'gemini-3.1-flash-image',
  'nano-banana-pro': 'gemini-3-pro-image',
};

