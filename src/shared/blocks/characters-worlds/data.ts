/**
 * `/suite/characters-and-worlds` 的五个分区(词表、图标、Create 卡素材)。
 *
 * Objects / Backgrounds / Styles;Create 卡文案 Create Character / Create World /
 * 这么写,不替它统一)。
 *
 * 方针转存到我们 R2 的 `suite/presets/characters-and-worlds/v1/` 下(2026-08-22
 * wrangler put,五张全部 200/image/webp),禁止热链外站。
 */
import {
  OaBackgroundsFill,
  OaCharacterFill,
  OaObjectsFill,
  OaStylesFill,
  OaWorldFill,
} from '@/shared/blocks/icons/oa';
import type { OaIconProps } from '@/shared/blocks/icons/oa';
import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import type { CreativeEntityKind } from '@/shared/contracts/creative-entities';

export type CwSectionKey =
  | 'characters'
  | 'worlds'
  | 'objects'
  | 'backgrounds'
  | 'styles';

export type CwFilter = 'all' | CwSectionKey;

export interface CwSection {
  key: CwSectionKey;
  /** 库里的 kind 枚举(单数);展示词表用复数,两者不能混。 */
  kind: CreativeEntityKind;
  label: string;
  createLabel: string;
  icon: (props: OaIconProps) => React.ReactElement;
  /** Create 卡 3D 小图在 R2 上的文件名(不含目录与扩展名)。 */
  createIcon: string;
}

export const CW_SECTIONS: CwSection[] = [
  {
    key: 'characters',
    kind: 'character',
    label: 'Characters',
    createLabel: 'Create Character',
    icon: OaCharacterFill,
    createIcon: 'create-character',
  },
  {
    key: 'worlds',
    kind: 'world',
    label: 'Worlds',
    createLabel: 'Create World',
    icon: OaWorldFill,
    createIcon: 'create-world',
  },
  {
    key: 'objects',
    kind: 'object',
    label: 'Objects',
    createLabel: 'Create Objects',
    icon: OaObjectsFill,
    createIcon: 'create-objects',
  },
  {
    key: 'backgrounds',
    kind: 'background',
    label: 'Backgrounds',
    createLabel: 'Create Backgrounds',
    icon: OaBackgroundsFill,
    createIcon: 'create-backgrounds',
  },
  {
    key: 'styles',
    kind: 'style',
    label: 'Styles',
    createLabel: 'Create Styles',
    icon: OaStylesFill,
    createIcon: 'create-styles',
  },
];

export const CW_CREATE_ICON_PREFIX = 'suite/presets/characters-and-worlds/v1';

/** Create 卡小图的公开 URL;媒体基址没配时为 null(卡片退回不出图)。 */
export function createIconUrl(section: CwSection): string | null {
  return assetUrl(`${CW_CREATE_ICON_PREFIX}/${section.createIcon}.webp`);
}

export function sectionByKey(key: CwSectionKey): CwSection {
  const hit = CW_SECTIONS.find((section) => section.key === key);
  if (!hit) throw new Error(`unknown section: ${key}`);
  return hit;
}

/**
 * `Create Object`、上传区 `Add Object Image`、输入框 `Enter object name`;
 */
export const CW_CREATE_DIALOG_COPY: Record<
  Exclude<CreativeEntityKind, 'character' | 'world'>,
  { title: string; upload: string; placeholder: string }
> = {
  object: {
    title: 'Create Object',
    upload: 'Add Object Image',
    placeholder: 'Enter object name',
  },
  background: {
    title: 'Create Background',
    upload: 'Add Background Image',
    placeholder: 'Enter background name',
  },
  style: {
    title: 'Create Style',
    upload: 'Add Style Image',
    placeholder: 'Enter style name',
  },
};
