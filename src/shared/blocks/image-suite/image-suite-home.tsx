'use client';

import { Link, useRouter } from '@/core/i18n/navigation';
import { OaBookOpen, OaImage } from '@/shared/blocks/icons/oa';

import { createImageHref } from './asset-flows';
import { AssetLibrary } from './asset-library';
import { IMAGE_TOOLS, SUITE_CARD_ORDER, toolBySlug } from './data';
import { stashHandoff } from './handoff';
import { toolHref } from './routes';
import { SuiteDock } from './suite-dock';
import { SuiteShell } from './suite-shell';
import { SuiteToolCard } from './suite-tool-card';
import { getTemplateFilters } from './template-filters';
import type { TemplatePreset } from './template-presets';

/**
 * Image 域汇总页(/suite/image)。
 *
 * 左面板 = 9 张工具卡(3×3)+ Tutorials 入口;右面板 = 资产库(含 Templates 胶囊)。
 * 卡本体(含封面 + hover 演示片 + 钉选)在 `SuiteToolCard`,与视频域同一份。
 */
export function ImageSuiteHome() {
  const router = useRouter();
  const templateFilters = getTemplateFilters('image');

  /**
   * 汇总页没有左面板,Recreate 走跨页流转:stash handoff 后跳 create-image
   * (带模型段;未知/下架模型由 createImageHref 回落默认段),工作台 mount
   * 时消费回填 —— 与资产卡 Use ⌄ 同一条管道。
   */
  const applyTemplate = (preset: TemplatePreset) => {
    stashHandoff({
      tool: 'create-image',
      prompt: preset.prompt,
      ...(preset.refs?.length ? { refs: preset.refs } : {}),
      ...(preset.aspectRatio ? { aspectRatio: preset.aspectRatio } : {}),
      ...(preset.resolutionTier
        ? { resolutionTier: preset.resolutionTier.toLowerCase() }
        : {}),
      ...(preset.imageCount ? { imageCount: preset.imageCount } : {}),
      ...(preset.canonicalModelId
        ? { canonicalModelId: preset.canonicalModelId }
        : {}),
      ...(typeof preset.autoPolish === 'boolean'
        ? { autoPolish: preset.autoPolish }
        : {}),
    });
    router.push(createImageHref(preset.canonicalModelId ?? null));
  };
  const cards = SUITE_CARD_ORDER.map((slug) => toolBySlug(slug)).filter(
    (tool): tool is (typeof IMAGE_TOOLS)[number] => Boolean(tool)
  );

  return (
    <SuiteShell
      domain="image"
      left={
        <>
          <div className="flex shrink-0 items-center justify-between px-4 pt-[8px]">
            <h1 className="flex items-center text-[16px] font-semibold text-white">
              <span className="shrink-0 p-[10px]">
                <OaImage size={20} />
              </span>
              Image
            </h1>
          </div>

          {/* min-h-0:flex 列里 flex-1 的 min-height 默认是 auto,不写这条就收缩
              不到内容以下,overflow-y-auto 形同虚设,左列会被卡片撑破视口。 */}
          <div className="mt-2 min-h-0 flex-1 overflow-y-auto px-2">
            {/* 实测:滚动区与网格各有一层 8px 内距,卡片内容从面板 +16 起。 */}
            <div className="grid grid-cols-3 gap-1.5 px-2 pb-2">
              {cards.map((tool) => (
                <SuiteToolCard
                  key={tool.slug}
                  href={toolHref(tool)}
                  slug={tool.slug}
                  label={tool.cardLabel ?? tool.label}
                />
              ))}
            </div>
          </div>

          <SuiteDock active="image" />
        </>
      }
      right={
        <AssetLibrary
          showTemplates
          templatesHero={null}
          templatesFilters={{
            resourceType: 'image',
            tools: templateFilters.tools,
          }}
          onApplyTemplate={applyTemplate}
        />
      }
    />
  );
}
