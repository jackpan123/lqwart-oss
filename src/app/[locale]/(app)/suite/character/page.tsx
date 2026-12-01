import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';

import { CharacterSuiteHome } from '@/shared/blocks/character-suite/character-suite-home';
import {
  DESCRIBE_MODELS,
  type CharacterModelOption,
} from '@/shared/blocks/character-suite/data';
import { loadDomainTemplates } from '@/shared/blocks/image-suite/load-domain-templates';
import { fetchImageModelCatalog } from '@/shared/models/model-catalog';

export const metadata: Metadata = {
  title: 'Character | lqwart',
  description:
    'Create reusable characters and bring them into images, videos, talking clips and motion — all in one place.',
};

/**
 * Character 域汇总页。Describe/Build 两条生成路径的价签在这里从 registry
 * 投影取(与内核实扣同源,不在前端写死);目录里缺的模型直接不出现在
 * 下拉里 —— 出现即可用。
 *
 * 右栏 Templates(官方角色模板 + create-character intro)在这里服务端一次
 * 取全量随 SSR 传入。
 */
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ create?: string | string[] }>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  setRequestLocale(locale);
  // `?create=1`:角色库页的 Create Character 卡跳过来,挂载即开三路径弹窗。
  const initialCreate = query.create === '1';

  const [catalog, { templates, intro }] = await Promise.all([
    fetchImageModelCatalog(),
    loadDomainTemplates('character'),
  ]);
  const models = DESCRIBE_MODELS.map((entry): CharacterModelOption | null => {
    const hit = catalog.createModels.find(
      (model) => model.slug === entry.canonicalId
    );
    return hit
      ? {
          canonicalId: entry.canonicalId,
          label: entry.label,
          credits: hit.credits,
          provider: hit.provider,
        }
      : null;
  }).filter((entry): entry is CharacterModelOption => entry !== null);

  return (
    <CharacterSuiteHome
      models={models}
      templates={templates}
      templatesIntro={intro}
      initialCreate={initialCreate}
    />
  );
}
