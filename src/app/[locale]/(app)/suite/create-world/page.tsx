import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';

import { assetUrl } from '@/shared/blocks/image-suite/asset-url';
import type { CreateWorldSeed } from '@/shared/blocks/world-suite/create-world-dialog';
import { loadWorldSuiteModels } from '@/shared/blocks/world-suite/load-models';
import { loadWorldTemplates } from '@/shared/blocks/world-suite/load-templates';
import { WorldSuiteHome } from '@/shared/blocks/world-suite/world-suite-home';
import { getCreativeEntity } from '@/shared/models/creative-entity';
import { getSignUser } from '@/shared/models/user';

/*
 * Create World 工具卡的落点:World 域页 + 挂载即开 Create World 弹窗。
 * 不做静态生成 —— 理由与 suite/world/page.tsx 头注相同。
 *
 * 右栏 Templates(42 个官方世界 + create-pano intro)在这里服务端一次取全量
 * 随 SSR 传入(spec §4.1 world 不分页)。
 */

export const metadata: Metadata = {
  title: 'Create World | lqwart',
  description:
    'Turn a prompt or image into a 360° panorama, then build it into an explorable 3D world.',
};

/**
 * `?recreate={entityId}`(角色库页世界详情的 Recreate world):把该世界解成
 * Create World 弹窗的种子 —— 名字 / 描述(当年的 prompt)/ 全景原图。属主校验
 * 在模型层(别人的 id 与不存在同为 null → 当没传,弹窗照常空开)。
 */
async function recreateSeed(
  entityId: string | null
): Promise<CreateWorldSeed | null> {
  if (!entityId) return null;
  const user = await getSignUser();
  if (!user) return null;
  const entity = await getCreativeEntity(user.id, entityId);
  if (!entity || entity.kind !== 'world') return null;
  const panoKey = entity.world?.panoR2Key ?? null;
  const imageUrl =
    entity.thumbUrl ?? (panoKey ? assetUrl(panoKey) : null) ?? entity.refs[0];
  return {
    name: entity.name,
    description: entity.description ?? '',
    ...(imageUrl ? { imageUrl } : {}),
  };
}

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ recreate?: string | string[] }>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  const recreateId =
    typeof query.recreate === 'string' && query.recreate ? query.recreate : null;
  const [models, { templates, intro }, seed] = await Promise.all([
    loadWorldSuiteModels(),
    loadWorldTemplates(),
    recreateSeed(recreateId),
  ]);
  return (
    <WorldSuiteHome
      models={models}
      templates={templates}
      templatesIntro={intro}
      initialCreate
      initialSeed={seed}
    />
  );
}
