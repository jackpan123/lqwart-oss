import {
  OaKitColorPalette,
  OaKitGallery,
  OaKitLogo,
  OaKitRules,
  OaKitStyle,
  OaKitTypography,
} from '@/shared/blocks/icons/oa';

import type { BrandRuleKind } from '@/shared/contracts/asset-actions';

import type { BrandKitSlot } from './types';


export const BRAND_KIT_SLOTS: BrandKitSlot[] = [
  {
    key: 'logo',
    label: 'Add logo',
    icon: OaKitLogo,
    slot: 'logo',
    kind: 'upload',
    dialogTitle: 'Add logo',
    limitHint: 'Up to 10 brand logos',
    uploadHint: 'Upload your brand logos',
    max: 10,
  },
  {
    key: 'palette',
    label: 'Add color palette',
    icon: OaKitColorPalette,
    slot: 'color',
    kind: 'value',
    dialogTitle: 'Add Color palette',
    limitHint: 'Up to 30 colors',
    max: 30,
  },
  {
    key: 'typography',
    label: 'Add typography',
    icon: OaKitTypography,
    slot: 'font',
    kind: 'value',
    dialogTitle: 'Add Typography',
    limitHint: 'Up to 50 fonts',
    max: 50,
  },
  {
    key: 'assets',
    label: 'Add brand assets',
    icon: OaKitGallery,
    slot: 'image',
    kind: 'upload',
    dialogTitle: 'Add brand assets',
    limitHint: 'Up to 50 brand assets',
    uploadHint: 'Upload your brand assets',
    max: 50,
  },
  {
    key: 'styles',
    label: 'Add style references',
    icon: OaKitStyle,
    slot: 'style',
    kind: 'upload',
    dialogTitle: 'Add style references',
    limitHint: 'Up to 50 style references',
    uploadHint: 'Upload your style references',
    max: 50,
  },
  {
    key: 'rules',
    label: 'Add brand rules',
    icon: OaKitRules,
    slot: 'rule',
    kind: 'rules',
    dialogTitle: 'Add brand rules',
  },
];

export const BRAND_RULE_KINDS: { value: BrandRuleKind; label: string }[] = [
  { value: 'custom', label: 'Add custom rule' },
  { value: 'tone', label: 'Tone words' },
  { value: 'style_prompt', label: 'Style prompt' },
  { value: 'must_follow', label: 'Must follow' },
  { value: 'must_avoid', label: 'Must avoid' },
];

/**
 * 品牌场景真用得上的一组无衬线 / 衬线 / 展示体 —— 全部是 Google Fonts 上的
 * 开源字体,名字即 family,前端拿它按需注入 `<link>` 预览。
 */
export const BRAND_FONT_OPTIONS: string[] = [
  'ABeeZee', 'Abel', 'Abril Fatface', 'Albert Sans', 'Alfa Slab One', 'Anton',
  'Archivo', 'Archivo Black', 'Barlow', 'Bebas Neue', 'Bitter',
  'Bricolage Grotesque', 'Cabin', 'Cormorant Garamond', 'DM Sans', 'DM Serif Display',
  'Fira Sans', 'Fraunces', 'Geist', 'Hanken Grotesk', 'IBM Plex Sans',
  'Inter', 'Josefin Sans', 'Karla', 'Lato', 'Libre Baskerville', 'Lora',
  'Manrope', 'Merriweather', 'Montserrat', 'Mulish', 'Nunito', 'Open Sans',
  'Oswald', 'Outfit', 'Playfair Display', 'Plus Jakarta Sans', 'Poppins',
  'Quicksand', 'Raleway', 'Roboto', 'Roboto Mono', 'Rubik', 'Sora',
  'Source Serif 4', 'Space Grotesk', 'Syne', 'Urbanist', 'Work Sans',
];
