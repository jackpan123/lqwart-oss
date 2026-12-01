'use client';

/**
 * Create Character / Browse Library 两大入口卡 + Quick Starts 五张卡 +
 * SuiteDock;右面板与 image/video/audio 三域同一个 AssetLibrary。
 *
 * Quick Starts 的后四张(Character Image / Character Video / Talking Video /
 * Motion Sync)不是独立工具,是「选个角色 → 带参跳去基础工具面」的派生入口
 * create-video / lip-sync / motion-sync)。第一张 Create Character 开三路径
 * 选择模态(Start from an image / Describe / Build)。
 *
 * 卡面素材复用 ai-tools 卡的 R2 镜像(toolCardMedia),缺键退化为渐变块,
 * 不拼 URL 不猜文件名(#102 教训)。
 *
 * 压图 / 入口卡平底无 hover),本轮按 DOM 逐层改回。层次与 /suite/audio 完全一致
 * 即可,不要各写各的。
 *
 * **网格是容器查询,不是定宽 3 列**:`@[450px]/panel:grid-cols-3`,面板被拖窄到
 * 450 以下掉成 2 列。所以本组件的左面板根上必须有 `@container/panel` ——
 * SuiteShell 的面板容器不是我们的文件,容器上下文只能由这里建立;漏掉不会报任何
 * 错,只是断点静默失效、永远停在 3 列。
 */
import { useState } from 'react';
import Image from 'next/image';

import {
  OaChevronCircleRightFill,
  OaDockCharacter,
  OaFace,
  OaPlusCircleFill,
} from '@/shared/blocks/icons/oa';
import { AssetLibrary } from '@/shared/blocks/image-suite/asset-library';
import { SuiteDock } from '@/shared/blocks/image-suite/suite-dock';
import { SuiteEntryCard } from '@/shared/blocks/image-suite/suite-entry-card';
import { SuiteShell } from '@/shared/blocks/image-suite/suite-shell';
import type {
  TemplatePreset,
  TemplatesIntro,
} from '@/shared/blocks/image-suite/template-presets';
import { useAppContext } from '@/shared/contexts/app';

import { BuildWizard } from './build-wizard';
import { CharacterPickerDialog } from './character-picker-dialog';
import { CharacterTemplatesView } from './character-templates-view';
import { CreateChooserDialog, type CreatePath } from './create-chooser-dialog';
import {
  BROWSE_LIBRARY_STRIP,
  BUILD_MODEL_ID,
  CHARACTER_QUICK_STARTS,
  CHARACTER_USE_TARGETS,
  type CharacterModelOption,
  type CharacterUseTarget,
} from './data';
import { DescribeFlow } from './describe-flow';
import { QuickStartCard } from './quick-start-card';
import { StartFromImageDialog } from './start-from-image-dialog';

export function CharacterSuiteHome({
  models,
  templates = [],
  templatesIntro = null,
  initialCreate = false,
}: {
  /** 服务端投影的 Describe 模型三选(带现行价);Build 从同一份里取。 */
  models: CharacterModelOption[];
  /**
   * `/suite/character?create=1` 深链:挂载即开三路径弹窗(角色库页的
   * 未登录照常先弹登录。
   */
  initialCreate?: boolean;
  /** 右栏 Templates:官方角色模板全量(服务端一次取出,spec §4.1 / §5.6)。 */
  templates?: TemplatePreset[];
  /** 右栏 Templates hero(create-character intro);null = 退回固定标题。 */
  templatesIntro?: TemplatesIntro | null;
}) {
  const { user, setIsShowSignModal } = useAppContext();
  /*
   * `?create=1` 深链(角色库页的 Create Character 卡跳过来):挂载即开三路径
   * 弹窗。登录门槛挪到 onPick —— 会话检查跑完之前 `user` 恒 null,挂载时判
   */
  const [chooserOpen, setChooserOpen] = useState(initialCreate);
  const [path, setPath] = useState<CreatePath | null>(null);
  const [pickTarget, setPickTarget] = useState<CharacterUseTarget | null>(null);
  /**
   * 模板 Recreate 的预填配方。非 null 时 Describe 全屏以它初始化
   * (key 用模板 prompt 保证换配方重挂);手动走三选一进 Describe 时为 null。
   */
  const [describeSeed, setDescribeSeed] = useState<{
    prompt: string;
    canonicalId: string;
    style: string;
  } | null>(null);

  const requireUser = (action: () => void) => {
    if (!user) {
      setIsShowSignModal(true);
      return;
    }
    action();
  };

  const openCreate = () =>
    requireUser(() => {
      setPickTarget(null);
      setChooserOpen(true);
    });

  const onQuickStart = (action: string) => {
    if (action === 'create') {
      openCreate();
      return;
    }
    const target = CHARACTER_USE_TARGETS.find((entry) => entry.key === action);
    if (target) requireUser(() => setPickTarget(target));
  };

  return (
    <>
      <SuiteShell
        domain="character"
        left={
          // @container/panel:Quick Starts 网格的列数认这个容器的宽度(见头注)。
          <div className="@container/panel flex min-h-0 flex-1 flex-col">
            <header className="flex h-[56px] shrink-0 items-center px-[8px] py-[8px]">
              <div className="flex min-w-0 items-center md:flex-1">
                <h1 className="ml-[8px] flex min-w-0 items-center font-sans text-[16px] leading-[24px] font-semibold tracking-[-0.12px] text-white">
                  <span className="shrink-0 p-[10px]">
                    <OaDockCharacter size={20} />
                  </span>
                  <span className="line-clamp-1 text-ellipsis">Character</span>
                </h1>
              </div>
            </header>

            {/* min-h-0:flex 列里 flex-1 的 min-height 默认是 auto,漏掉这条
                overflow-y-auto 形同虚设,左列会被内容撑破视口。 */}
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="flex min-h-full flex-col gap-[6px] px-2 pb-0">
                <div className="flex h-full flex-col gap-2">
                  {/* 双入口卡行:两卡 flex-1 等分,行自带 8 内距(叠上滚动区的*/}
                  <div className="flex w-full gap-[6px] px-[8px]">
                    <SuiteEntryCard
                      label="Create Character"
                      icon={<OaFace size={40} />}
                      trailingIcon={<OaPlusCircleFill size={16} />}
                      onClick={openCreate}
                      testId="character-create-entry"
                    />
                    <SuiteEntryCard
                      label="Browse Library"
                      icon={
                        <Image
                          src={BROWSE_LIBRARY_STRIP}
                          alt=""
                          width={96}
                          height={40}
                          unoptimized
                          className="h-10 w-24 object-contain"
                        />
                      }
                      trailingIcon={<OaChevronCircleRightFill size={16} />}

                      href="/suite/characters-and-worlds"
                      pressGlow
                      testId="character-browse-entry"
                    />
                  </div>

                  <div className="flex w-full flex-col">
                    <div className="flex items-center px-2 py-1">
                      <p className="py-2 text-[14px] leading-5 font-semibold text-white">
                        Quick Starts
                      </p>
                    </div>

                    {/* 容器查询网格:面板 ≥450 时 3 列,否则 2 列。gap 在 md 以下
                        是 8、md 以上收到 6(实测两档不同,不是笔误)。 */}
                    <div className="grid grid-cols-2 gap-2 p-0 md:gap-[6px] md:px-2 @[450px]/panel:grid-cols-3">
                      {CHARACTER_QUICK_STARTS.map((card) => (
                        <QuickStartCard
                          key={card.key}
                          card={card}
                          onSelect={() => onQuickStart(card.action)}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <SuiteDock active="character" />
          </div>
        }
        right={
          <AssetLibrary
            showTemplates
            templatesView={
              <CharacterTemplatesView
                templates={templates}
                intro={templatesIntro}
                onRecreate={(template) =>
                  requireUser(() => {
                    // 并预填配方(prompt / 模型 / 风格),用户确认再 Generate。
                    setDescribeSeed({
                      prompt: template.prompt,
                      canonicalId: BUILD_MODEL_ID,
                      style: template.style ?? '',
                    });
                    setPath('describe');
                  })
                }
              />
            }
          />
        }
      />

      <CreateChooserDialog
        buildAvailable={models.some((model) => model.canonicalId === BUILD_MODEL_ID)}
        open={chooserOpen}
        onOpenChange={setChooserOpen}
        onPick={(picked) => {
          // 深链开的弹窗可能还没登录(见 chooserOpen 初值注释):真选路径时再拦。
          if (!user) {
            setIsShowSignModal(true);
            return;
          }
          setChooserOpen(false);
          // 手动路径不带模板配方 —— 清掉上一次 Recreate 的残留 seed,
          // 否则从模板出来再手动开 Describe 会预填别人的 prompt。
          setDescribeSeed(null);
          setPath(picked);
        }}
      />

      <StartFromImageDialog
        open={path === 'image'}
        onOpenChange={(open) => {
          if (!open) setPath(null);
        }}
        onBack={() => {
          setPath(null);
          setChooserOpen(true);
        }}
      />

      {path === 'describe' && (
        <DescribeFlow
          // key:换模板配方必须重挂(initial 只在 mount 读一次)。
          key={describeSeed?.prompt ?? 'manual'}
          models={models}
          initial={describeSeed ?? undefined}
          onClose={() => {
            setPath(null);
            setDescribeSeed(null);
          }}
        />
      )}
      {path === 'build' && models.some((model) => model.canonicalId === BUILD_MODEL_ID) && (
        <BuildWizard models={models} onClose={() => setPath(null)} />
      )}

      <CharacterPickerDialog
        target={pickTarget}
        onClose={() => setPickTarget(null)}
        onCreateInstead={() => {
          setPickTarget(null);
          setChooserOpen(true);
        }}
      />
    </>
  );
}
