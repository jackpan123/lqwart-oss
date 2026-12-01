import type { OaIconProps } from '@/shared/blocks/icons/oa';

/**
 * - `upload` 传图(logo / brand assets / style references),弹层里是上传区
 *   加一条「Scratch from image history」;
 * - `value` 攒值(color palette / typography),弹层里是一格 `Add new` 加已选
 *   的格子,点 `Add new` 再开取色器 / 字体表;
 * - `rules` 是五个药丸,点一个写一条。
 */
export type BrandKitSlotKind = 'upload' | 'value' | 'rules';

export type BrandKitSlot = {
  key: string;
  label: string;
  icon: (props: OaIconProps) => React.ReactElement;
  /** 落库的槽位名(contracts 的 BrandKitSlot,与本类型同名但不是一回事)。 */
  slot: 'logo' | 'color' | 'font' | 'image' | 'style' | 'rule';
  kind: BrandKitSlotKind;
  dialogTitle: string;
  /** 弹层左下那句上限;规则弹层没有这一行。 */
  limitHint?: string;
  /** 上传型弹层的两行提示。 */
  uploadHint?: string;
  max?: number;
};
