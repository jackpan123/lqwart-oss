/**
 * Director style library: a short built-in list of visual styles. When a style
 * is chosen, generation uses its name and, if present, its first sample image
 * as a style reference. No sample images are bundled; a deployment can add its
 * own (keys resolved with assetUrl).
 */
export type DirectorStyleCategory =
  | 'manju'
  | 'live'
  | '3d'
  | 'guofeng'
  | '2d'
  | 'chibi'
  | 'game'
  | 'anime'
  | 'western'
  | 'kpop';

export interface DirectorStyle {
  id: string;
  name: string;
  author: string;
  uses: number;
  badge?: 'hot' | 'new';
  categories: DirectorStyleCategory[];
  /** Sample image keys (resolved with assetUrl). The first one is the style reference. */
  images: string[];
}

export const DIRECTOR_STYLE_CATEGORIES: DirectorStyleCategory[] = [
  'manju',
  'live',
  '3d',
  'guofeng',
  '2d',
  'chibi',
  'game',
  'anime',
  'western',
  'kpop',
];

export const DIRECTOR_STYLES: DirectorStyle[] = [
  { id: 'st_cinematic_real', name: '写实电影感', author: 'LQW Art', uses: 0, categories: ['live'], images: [] },
  { id: 'st_bw_film', name: '黑白胶片', author: 'LQW Art', uses: 0, categories: ['live', 'western'], images: [] },
  { id: 'st_fresh_anime', name: '清新日系动画', author: 'LQW Art', uses: 0, categories: ['anime', '2d'], images: [] },
  { id: 'st_ink_guofeng', name: '水墨国风', author: 'LQW Art', uses: 0, categories: ['guofeng', '2d'], images: [] },
  { id: 'st_3d_cartoon', name: '三维卡通', author: 'LQW Art', uses: 0, categories: ['3d'], images: [] },
  { id: 'st_claymation', name: '黏土定格动画', author: 'LQW Art', uses: 0, categories: ['3d'], images: [] },
  { id: 'st_chibi', name: 'Q 版萌系', author: 'LQW Art', uses: 0, categories: ['chibi', '2d'], images: [] },
  { id: 'st_painted_manju', name: '厚涂漫剧', author: 'LQW Art', uses: 0, categories: ['manju'], images: [] },
  { id: 'st_pixel_game', name: '像素游戏风', author: 'LQW Art', uses: 0, categories: ['game'], images: [] },
  { id: 'st_american_comic', name: '美式漫画', author: 'LQW Art', uses: 0, categories: ['western', '2d'], images: [] },
  { id: 'st_kpop_mv', name: '韩系 MV', author: 'LQW Art', uses: 0, categories: ['kpop', 'live'], images: [] },
];

export function directorStyleById(
  id: string | null | undefined
): DirectorStyle | null {
  return DIRECTOR_STYLES.find((style) => style.id === id) ?? null;
}

/** Public URL of the style's reference image (its first sample), or null. */
export function directorStyleReferenceUrl(style: DirectorStyle): string | null {
  const base = (process.env.NEXT_PUBLIC_MEDIA_BASE_URL ?? '').replace(/\/$/, '');
  const key = style.images[0];
  return base && key ? `${base}/${key}` : null;
}
