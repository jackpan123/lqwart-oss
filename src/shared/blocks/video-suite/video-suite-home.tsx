'use client';

import { Link, useRouter } from '@/core/i18n/navigation';
import { OaBookOpen, OaDockVideo } from '@/shared/blocks/icons/oa';
import { AssetLibrary } from '@/shared/blocks/image-suite/asset-library';
import { stashHandoff } from '@/shared/blocks/image-suite/handoff';
import { SuiteDock } from '@/shared/blocks/image-suite/suite-dock';
import { SuiteShell } from '@/shared/blocks/image-suite/suite-shell';
import { SuiteToolCard } from '@/shared/blocks/image-suite/suite-tool-card';
import { getTemplateFilters } from '@/shared/blocks/image-suite/template-filters';
import type { TemplatePreset } from '@/shared/blocks/image-suite/template-presets';

import { VIDEO_SUITE_CARD_ORDER, videoToolBySlug } from './data';
import {
  resolveVideoTemplateTarget,
  videoHandoffFromPreset,
} from './template-recreate';
import type { VideoToolConfig } from './types';

/**
 * Video 域汇总页(/suite/video)。
 *
 * 形态、同一个钉选 hook、同一个资产库。差异只有两处,都是域本身的事实:
 *
 * 2. 右面板的 Templates 胶囊(2026-08-21,spec §5.4)读视频域全量模板(无 hero,
 *    **裸路由**(text-to-video → create-video、image-to-video → animate-video …,
 *    见 template-recreate.ts;想要的模型由目标面在自己的真池里切),与图像域
 *    汇总页那条「stash → 跳 create-image」同构。
 *
 * 卡本体(含封面 + hover 演示片 + 钉选)在 `SuiteToolCard`,与图像域同一份。
 */
export function VideoSuiteHome() {
  const router = useRouter();
  const templateFilters = getTemplateFilters('video');
  const applyTemplate = (preset: TemplatePreset) => {
    const target = resolveVideoTemplateTarget(preset);
    stashHandoff(videoHandoffFromPreset(preset, target));
    router.push(target.href);
  };
  const cards = VIDEO_SUITE_CARD_ORDER.map((slug) =>
    videoToolBySlug(slug)
  ).filter((tool): tool is VideoToolConfig => Boolean(tool));

  return (
    <SuiteShell
      domain="video"
      left={
        <>
          <div className="flex shrink-0 items-center justify-between px-4 pt-[8px]">
            <h1 className="flex items-center text-[16px] font-semibold text-white">
              <span className="shrink-0 p-[10px]">
                <OaDockVideo size={20} />
              </span>
              Video
            </h1>
          </div>

          {/* min-h-0:flex 列里 flex-1 的 min-height 默认是 auto,不写这条就收缩
              不到内容以下,overflow-y-auto 形同虚设,左列会被卡片撑破视口。
              视频目录比图像域的 9 张更容易撞到这条。 */}
          <div className="mt-2 min-h-0 flex-1 overflow-y-auto px-2">
            {/* 实测:滚动区与网格各有一层 8px 内距,卡片内容从面板 +16 起。 */}
            <div className="grid grid-cols-3 gap-1.5 px-2 pb-2">
              {cards.map((tool) => (
                <SuiteToolCard
                  key={tool.slug}
                  /*
                   * 目录使用裸路由，具体默认模型由工具入口解析。
                   */
                  href={`/suite/${tool.slug}`}
                  slug={tool.slug}
                  label={tool.cardLabel ?? tool.label}
                />
              ))}
            </div>
          </div>

          <SuiteDock active="video" />
        </>
      }
      right={
        <AssetLibrary
          showTemplates={templateFilters.show}
          templatesHero={null}
          templatesFilters={{ resourceType: 'video' }}
          onApplyTemplate={applyTemplate}
        />
      }
    />
  );
}
