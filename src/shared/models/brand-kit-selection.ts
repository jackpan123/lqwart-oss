/**
 * 「From Brand Kit」的选择态 —— 客户端与表单层共用的小模块(不 import 任何服务端东西)。
 *
 * 品牌套件**不是一堆可勾的图**,而是一份配置 —— Colors / Brand Rules 两个总开关、
 * Typography 单选、Logo 单选 + 位置、Brand Assets 多选、Style reference 多选(≤3)。
 * `selection`(用户勾了什么,回灌弹框用);图片类同时进 visualReferences
 * (`source: 'brand-kit'`,标 `logo` / `imageN`)。这里照那个形状建模。
 *
 * 色值 / 字体 / 规则怎么喂给模型:seedance 这类端点没有「品牌色」参数,唯一的
 * 通道是提示词 —— `brandKitPromptSuffix` 把它们写成一段英文附在用户提示词后。
 */
import { z } from 'zod';

import type {
  BrandKitItem,
  BrandKitView,
} from '@/shared/contracts/asset-actions';

export const BRAND_LOGO_POSITIONS = [
  'auto',
  'top-left',
  'top-middle',
  'top-right',
  'bottom-left',
  'bottom-middle',
  'bottom-right',
  'middle-left',
  'middle',
  'middle-right',
] as const;
export type BrandLogoPosition = (typeof BRAND_LOGO_POSITIONS)[number];

export const BRAND_LOGO_POSITION_LABELS: Record<BrandLogoPosition, string> = {
  auto: 'Auto',
  'top-left': 'Top - Left',
  'top-middle': 'Top - Middle',
  'top-right': 'Top - Right',
  'bottom-left': 'Bottom - Left',
  'bottom-middle': 'Bottom - Middle',
  'bottom-right': 'Bottom - Right',
  'middle-left': 'Middle - Left',
  middle: 'Middle',
  'middle-right': 'Middle - Right',
};

export const BRAND_STYLE_REF_MAX = 3;

export const BrandKitSelection = z.object({
  kitId: z.string().min(1),
  applyColors: z.boolean(),
  applyRules: z.boolean(),
  typographyId: z.string().nullable(),
  logoId: z.string().nullable(),
  logoPosition: z.enum(BRAND_LOGO_POSITIONS),
  assetIds: z.array(z.string()),
  styleRefIds: z.array(z.string()).max(BRAND_STYLE_REF_MAX),
});
export type BrandKitSelection = z.infer<typeof BrandKitSelection>;

export function emptyBrandKitSelection(kitId: string): BrandKitSelection {
  return {
    kitId,
    applyColors: false,
    applyRules: false,
    typographyId: null,
    logoId: null,
    logoPosition: 'auto',
    assetIds: [],
    styleRefIds: [],
  };
}

/** 什么都没勾的选择态等于没选品牌套件(面板上那一行不出、提交体不带)。 */
export function brandKitSelectionActive(
  selection: BrandKitSelection | null | undefined
): selection is BrandKitSelection {
  if (!selection) return false;
  return (
    selection.applyColors ||
    selection.applyRules ||
    selection.typographyId !== null ||
    selection.logoId !== null ||
    selection.assetIds.length > 0 ||
    selection.styleRefIds.length > 0
  );
}

/** 品牌规则的分类词(brand_kit_item.label 存的是分类,正文在 value)。 */
const RULE_KIND_LABELS: Record<string, string> = {
  custom: 'Custom rule',
  tone: 'Tone words',
  style_prompt: 'Style prompt',
  must_follow: 'Must follow',
  must_avoid: 'Must avoid',
};

export function brandRuleKindLabel(kind: string | null | undefined): string {
  return (kind && RULE_KIND_LABELS[kind]) || 'Custom rule';
}

const HEX_RE = /^#[0-9a-f]{3,8}$/i;

export const BrandKitSubmission = z.object({
  kitId: z.string().min(1),
  name: z.string().max(100),
  resolved: z.object({
    colors: z.array(z.string().regex(HEX_RE)).max(30),
    font: z.string().max(120).nullable(),
    logoUrl: z.string().url().nullable(),
    logoPlacement: z.string().max(32),
    brandAssetUrls: z.array(z.string().url()).max(50),
    styleRefUrls: z.array(z.string().url()).max(BRAND_STYLE_REF_MAX),
    rules: z.array(z.string().max(2200)).max(50),
  }),
  selection: BrandKitSelection,
});
export type BrandKitSubmission = z.infer<typeof BrandKitSubmission>;

/**
 * 标签就这两种(`@logo`、`@imageN`;N 与散图共用一条计数)。
 */
export function brandKitImageRefs(
  selection: BrandKitSelection | null | undefined,
  kit: BrandKitView | null | undefined
): { url: string; label: 'logo' | 'image'; itemId: string }[] {
  if (!selection || !kit || selection.kitId !== kit.id) return [];
  const byId = new Map(kit.items.map((item) => [item.id, item]));
  const out: { url: string; label: 'logo' | 'image'; itemId: string }[] = [];
  const push = (id: string, label: 'logo' | 'image') => {
    const item = byId.get(id);
    if (item?.url && !out.some((entry) => entry.url === item.url)) {
      out.push({ url: item.url, label, itemId: item.id });
    }
  };
  if (selection.logoId) push(selection.logoId, 'logo');
  for (const id of selection.assetIds) push(id, 'image');
  for (const id of selection.styleRefIds) push(id, 'image');
  return out;
}

export function resolveBrandKitSubmission(
  selection: BrandKitSelection,
  kit: BrandKitView
): BrandKitSubmission {
  const byId = new Map(kit.items.map((item) => [item.id, item]));
  const urlOf = (id: string | null): string | null =>
    (id && byId.get(id)?.url) || null;
  const rules = selection.applyRules
    ? kit.items
        .filter((item) => item.slot === 'rule' && item.value)
        .map((item) => `${brandRuleKindLabel(item.label)}: ${item.value}`)
    : [];
  const font = selection.typographyId
    ? (byId.get(selection.typographyId)?.value ?? null)
    : null;
  return {
    kitId: kit.id,
    name: kit.name,
    resolved: {
      colors: selection.applyColors
        ? kit.items
            .filter((item) => item.slot === 'color' && item.value)
            .map((item) => item.value as string)
            .filter((value) => HEX_RE.test(value))
        : [],
      font,
      logoUrl: urlOf(selection.logoId),
      // 视频里没有「贴一张 logo 上去」的合成步骤,只能让模型把它画进画面。
      logoPlacement: 'integrated',
      brandAssetUrls: selection.assetIds
        .map((id) => urlOf(id))
        .filter((url): url is string => Boolean(url)),
      styleRefUrls: selection.styleRefIds
        .map((id) => urlOf(id))
        .filter((url): url is string => Boolean(url)),
      rules,
    },
    selection: { ...selection, kitId: kit.id },
  };
}

/**
 * 从提交体 / 草稿里的 `brandKit` 反推选择态与一份最小 kit 视图 —— 刷新后
 * 面板行、瓦片角标都要还原,而弹框自己会重新拉 kits 列表。
 */
export function brandKitFromSubmission(submission: BrandKitSubmission): {
  selection: BrandKitSelection;
  kit: BrandKitView;
} {
  const items: BrandKitItem[] = [];
  const { selection, resolved } = submission;
  const pushImage = (
    id: string,
    url: string,
    slot: 'logo' | 'image' | 'style'
  ) => items.push({ id, slot, url, value: null, label: null, assetId: null });
  if (selection.logoId && resolved.logoUrl)
    pushImage(selection.logoId, resolved.logoUrl, 'logo');
  selection.assetIds.forEach((id, index) => {
    const url = resolved.brandAssetUrls[index];
    if (url) pushImage(id, url, 'image');
  });
  selection.styleRefIds.forEach((id, index) => {
    const url = resolved.styleRefUrls[index];
    if (url) pushImage(id, url, 'style');
  });
  if (selection.typographyId && resolved.font)
    items.push({
      id: selection.typographyId,
      slot: 'font',
      url: null,
      value: resolved.font,
      label: null,
      assetId: null,
    });
  return {
    selection,
    kit: {
      id: submission.kitId,
      name: submission.name,
      description: null,
      coverUrl: null,
      items,
    },
  };
}

/**
 * 色值 / 字体 / 规则折进提示词的那一段(用户原句在前,这段附在后)。
 */
export function brandKitPromptSuffix(
  brandKit: BrandKitSubmission | null | undefined
): string {
  if (!brandKit) return '';
  const { resolved } = brandKit;
  const lines: string[] = [];
  if (resolved.colors.length > 0)
    lines.push(`Brand color palette: ${resolved.colors.join(', ')}.`);
  if (resolved.font) lines.push(`Brand typography: ${resolved.font}.`);
  if (resolved.logoUrl) {
    const where =
      brandKit.selection.logoPosition === 'auto'
        ? 'where it fits naturally'
        : `at the ${brandKit.selection.logoPosition.replace(/-/g, ' ')} of the frame`;
    lines.push(`Integrate the brand logo (@logo) ${where}.`);
  }
  for (const rule of resolved.rules) {
    lines.push(rule.endsWith('.') ? rule : `${rule}.`);
  }
  return lines.length > 0 ? `Brand kit: ${lines.join(' ')}` : '';
}

/** 把附言接到用户提示词后面(两者都非空时空一行分隔)。 */
export function applyBrandKitToPrompt(
  prompt: string,
  brandKit: BrandKitSubmission | null | undefined
): string {
  const suffix = brandKitPromptSuffix(brandKit);
  if (!suffix) return prompt;
  const base = prompt.trim();
  return base ? `${base}\n\n${suffix}` : suffix;
}
