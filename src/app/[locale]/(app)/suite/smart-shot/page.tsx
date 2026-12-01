import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { setRequestLocale } from 'next-intl/server';

import { videoToolBySlug } from '@/shared/blocks/video-suite/data';
import { VideoWorkbench } from '@/shared/blocks/video-suite/workbench';
import { fetchImageModelCatalog } from '@/shared/models/model-catalog';
import { fetchVideoModelCatalog } from '@/shared/models/video-catalog';

export const metadata: Metadata = {
  title: 'Smart Shot | lqwart',
  description:
    'Turn one scene description into a planned sequence of shots, then render the whole thing.',
};

/**
 * sheet 预览图首选这条(✦2 档,16:9 版式图对它是常规负载);不在池里时
 * 回落池首 —— 回落的是**真实可提交**的模型,价签跟着它走,不是假数字。
 */
const SHEET_MODEL_SLUG = 'gemini-3.1-flash-image';

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const tool = videoToolBySlug('smart-shot');
  if (!tool) {
    notFound();
  }

  /*
   * 两段式供给(2026-08-18 开闸;2026-08-31 改成 Video Mode 两条):
   * - 视频:注入 `modePair` 的两条(Standard / Pro)。这一面没有 Model 卡,
   *   模型是靠 Video Output 浮层里的 Video Mode 那一节选的 —— 注入整池只会
   *   让「首条」这个隐式默认说了算。两条里哪条查不到(下架/缺价/不在 t2v
   *   池)就少哪条,工作台按既有纪律把 Video Mode 整节收起来。
   * - sheet 预览图:固定一条图像模型(见 SHEET_MODEL_SLUG 注)。
   * 两者都查不到时,工作台按既有纪律把对应按钮闸死。
   */
  const [videoModels, imageCatalog] = await Promise.all([
    // Smart Shot 是文生多镜头 —— 取 t2v 池(0046 起与 i2v 池分叉)。
    fetchVideoModelCatalog('video.t2v'),
    fetchImageModelCatalog(),
  ]);
  const pair = tool.modePair;
  const wanted = pair ? [pair.pro.slug, pair.standard.slug] : [];
  const models = pair
    ?
      wanted
        .map((slug) => videoModels.find((model) => model.slug === slug))
        .filter((model): model is (typeof videoModels)[number] => Boolean(model))
    : videoModels.filter((model) => model.durations.includes(15));
  const sheetCandidate =
    imageCatalog.createModels.find(
      (model) => model.slug === SHEET_MODEL_SLUG
    ) ?? imageCatalog.createModels[0];
  const sheetModel = sheetCandidate
    ? {
        slug: sheetCandidate.slug,
        name: sheetCandidate.name,
        credits: sheetCandidate.credits,
      }
    : null;

  return (
    <VideoWorkbench
      tool={tool}
      models={models}
      activeSlug={pair?.pro.slug}
      sheetModel={sheetModel}
    />
  );
}
