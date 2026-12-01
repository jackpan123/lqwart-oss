/**
 * `Characters & Worlds` 分段里 `lqwart Library` 来源页签的 23 张公共角色模板(LQW-148)。
 *
 * 三域共用的「Add visual references」面板在 flowVariant = general 时,
 * Characters & Worlds 顶部是 My Library 加一个公共库,两个来源页签(我们的页签
 *
 * 图按展示性资源方针(docs/development.md 2026-08-19)转存到我们的 R2,键为
 * `scripts/library-assets/character-library-mirror.ts` 读的就是本表的 `imageKey`,
 * 数据与 R2 对象只能同步改;代码里不出现外站 URL。
 */
import type { CreativeEntity } from '@/shared/contracts/creative-entities';
import { showcaseMediaUrl } from '@/shared/lib/demo-media';
import { mediaTransformUrl } from '@/shared/lib/media-transform';

/** R2 前缀;换图就升 v2,不覆盖已上线的键。 */
export const CHARACTER_LIBRARY_PREFIX = 'suite/presets/character-library/v1';


export interface CharacterLibraryTemplate {
  id: string;
  name: string;
  /** R2 对象键。 */
  imageKey: string;
}

function template(id: string, name: string): CharacterLibraryTemplate {
  return { id, name, imageKey: `${CHARACTER_LIBRARY_PREFIX}/${id}.webp` };
}

export const CHARACTER_LIBRARY_TEMPLATES: readonly CharacterLibraryTemplate[] = [];

export function characterLibraryImageUrl(
  entry: CharacterLibraryTemplate
): string {
  return showcaseMediaUrl(entry.imageKey) ?? '';
}

/** 网格缩略:走媒体边缘变换;变换开关没开(本地 / 测试)时回原图。 */
export function characterLibraryThumbUrl(
  entry: CharacterLibraryTemplate
): string {
  const url = characterLibraryImageUrl(entry);
  return mediaTransformUrl(url) ?? url;
}

/**
 * 模板 → 宿主 `onPickEntity` 认的实体形状:一个角色、一张参考图、模板名作实体名。
 * 于是宿主照常挂 `@名字` 胶囊、按剩余槽位截断,与 My Library 选实体同一条路。
 */
export function characterLibraryEntity(
  entry: CharacterLibraryTemplate
): CreativeEntity {
  return {
    id: `character-library:${entry.id}`,
    kind: 'character',
    name: entry.name,
    description: null,
    thumbUrl: characterLibraryThumbUrl(entry),
    refs: [characterLibraryImageUrl(entry)],
    backgroundStory: null,
    voiceId: null,
    voiceName: null,
    characterSource: null,
    world: null,
    createdAt: 0,
  };
}
