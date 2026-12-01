'use client';

/**
 * Create World / Browse Library 两大入口卡 + Quick Starts 三张卡 + SuiteDock;
 * 右面板缺省是 AssetLibrary,点 Browse Library 整块换成 World 库
 * (同页 toggle,audio 域 Voice Library 同款交互)。
 *
 * /suite/3d-world-cam、/suite/cast-in-scene 独立页 —— 目录卡 getToolHref 指
 * `/suite/world?tool=create-3d-world` / `?tool=take-photo`):本页消费 ?tool=
 * Quick Starts 后两张卡原地弹同一个选择器;选中后**同页覆盖层**开镜头并直接
 * 落拍摄态(autoTakeShots),URL 全程停在 /suite/world —— 此前选完还要
 * router.push 独立黑屏页再跳一次,已改。旧路由保留为 redirect(外链不 404)。
 *
 * 右面板缺省 AssetLibrary 带 Templates 胶囊(2026-08-21,spec §5.5):42 个
 * 官方世界由页面 SSR 传入,hover Enter → 同页覆盖层**纯漫游**(不带
 * Create World 弹窗「Create from image」步预填 caption + 原图(走 requireUser,
 * 与左栏入口同一闸)。
 */
import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';

import { useRouter } from '@/core/i18n/navigation';
import { isToolAvailable } from '@/config/tools/availability';
import { toolCardMedia } from '@/shared/blocks/ai-tools/assets';
import { SuiteQuickStartCard } from '@/shared/blocks/characters-worlds/quick-start-card';
import {
  OaChevronCircleRightFill,
  OaDockWorld,
  OaPlusCircleFill,
  OaWorld,
} from '@/shared/blocks/icons/oa';
import { AssetLibrary } from '@/shared/blocks/image-suite/asset-library';
import { SuiteDock } from '@/shared/blocks/image-suite/suite-dock';
import { SuiteEntryCard } from '@/shared/blocks/image-suite/suite-entry-card';
import { SuiteShell } from '@/shared/blocks/image-suite/suite-shell';
import { getTemplateFilters } from '@/shared/blocks/image-suite/template-filters';
import type { TemplatePreset } from '@/shared/blocks/image-suite/template-presets';
import { useAppContext } from '@/shared/contexts/app';

import { CamOverlay, type CamOverlayState } from './cam-overlay';
import { ChooseWorldDialog } from './choose-world-dialog';
import { CreateWorldDialog, type CreateWorldSeed } from './create-world-dialog';
import {
  WORLD_BROWSE_LIBRARY_STRIP,
  WORLD_QUICK_STARTS,
  worldQuickStartPinKey,
  type WorldSuiteModels,
} from './data';
import { listWorlds, type WorldEntity } from './world-entities';
import { WorldLibraryView } from './world-library-view';
import {
  WorldTemplatesView,
  type WorldTemplatesIntro,
} from './world-templates-view';

export function WorldSuiteHome({
  models,
  initialCreate = false,
  initialSeed = null,
  initialResumeId = null,
  initialTool = null,
  templates = [],
  templatesIntro = null,
}: {
  models: WorldSuiteModels;
  /** /suite/create-world 深链入口:挂载即开 Create World 弹窗。 */
  initialCreate?: boolean;
  /**
   * `/suite/world?tool=create-3d-world|take-photo`(目录卡 / 旧路由 redirect
   * 的工具入口):挂载即弹 Choose a World,并 router.replace 抹掉参数 ——
   */
  initialTool?: 'create-3d-world' | 'take-photo' | null;
  /**
   * `/suite/create-world?recreate={id}`(角色库页世界详情的 Recreate world):
   * 服务端把该世界的名字 / 描述 / 全景原图解成种子,弹窗开在「Create from
   * image」步并预填 —— 与 World 模板 ↻ 同一条路。
   */
  initialSeed?: CreateWorldSeed | null;
  /**
   * `/suite/world?resume={id}`(角色库页没全景的草稿 Continue):挂载后按 id
   * 找到草稿,开 Create World 弹窗接着建。找不到(别人的 / 已删)静默当没传。
   */
  initialResumeId?: string | null;
  /** 右栏 Templates:官方世界模板全量(服务端一次取出,spec §4.1)。 */
  templates?: TemplatePreset[];
  /** 右栏 Templates hero(create-pano intro);null = 退回「Create World」标题。 */
  templatesIntro?: WorldTemplatesIntro | null;
}) {
  const router = useRouter();
  const { user, setIsShowSignModal } = useAppContext();
  const [createOpen, setCreateOpen] = useState(
    initialCreate && isToolAvailable('create-world')
  );
  const [resumeWorld, setResumeWorld] = useState<WorldEntity | null>(null);
  const [pickMode, setPickMode] = useState<'cam' | 'cast' | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryRefresh, setLibraryRefresh] = useState(0);
  /** World 模板 ↻ Recreate 的种子;手动开 Create World 必清,否则预填别人的 caption。 */
  const [templateSeed, setTemplateSeed] = useState<CreateWorldSeed | null>(
    initialSeed
  );
  /** 同页镜头覆盖层的进入状态(模板漫游 / 选中世界开拍);null = 没在漫游。 */
  const [overlay, setOverlay] = useState<CamOverlayState | null>(null);

  /*
   * `?resume=` 深链:只在挂载那一次找草稿。未登录时 listWorlds 回空集,自然
   * 从库页再点一次即可。
   */
  const resumeConsumed = useRef(false);
  useEffect(() => {
    if (
      !isToolAvailable('create-world') ||
      !initialResumeId ||
      resumeConsumed.current
    )
      return;
    resumeConsumed.current = true;
    let cancelled = false;
    void listWorlds().then((worlds) => {
      if (cancelled) return;
      const hit = worlds.find((world) => world.id === initialResumeId);
      if (!hit) return;
      setTemplateSeed(null);
      setResumeWorld(hit);
      setCreateOpen(true);
    });
    return () => {
      cancelled = true;
    };
  }, [initialResumeId]);

  /*
   * `?tool=` 工具入口:挂载那一次弹 Choose a World,随即 replace 抹参数
   * 开选择器逛官方世界,登录闸在 Take Shot(上传+扣分)那一步。
   */
  const toolConsumed = useRef(false);
  useEffect(() => {
    if (!initialTool || toolConsumed.current) return;
    toolConsumed.current = true;
    if (initialTool !== 'take-photo' || isToolAvailable('take-photo')) {
      setPickMode(initialTool === 'take-photo' ? 'cast' : 'cam');
    }
    router.replace('/suite/world', { scroll: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 只在挂载消费一次
  }, [initialTool]);
  const templateFilters = getTemplateFilters('world');

  const requireUser = (action: () => void) => {
    if (!user) {
      setIsShowSignModal(true);
      return;
    }
    action();
  };

  const openCreate = () =>
    requireUser(() => {
      setResumeWorld(null);
      setTemplateSeed(null);
      setCreateOpen(true);
    });

  const onQuickStart = (action: 'create' | 'cam' | 'cast') => {
    if (action === 'create') {
      openCreate();
      return;
    }
    // 不闸登录:选择器里有官方世界可逛(匿名 My World 空 → 自动切官方 tab),
    setPickMode(action);
  };

  /**
   * Templates 的 Enter:官方世界只读漫游(公开资源,不要求登录)。
   *
   * 盖在 /suite/world 上的世界视口。漫游需要的三样(名字/泼溅/全景)模板投影
   * 默认 false,保持中央 Take Shots 按钮态。
   */
  const enterTemplate = (template: TemplatePreset) =>
    setOverlay({
      kind: 'template',
      template,
      mode: 'cam',
      autoTakeShots: false,
    });

  /** Templates 的 ↻:开 Create World 弹窗的「Create from image」步,预填 caption + 原图。 */
  const recreateTemplate = (template: TemplatePreset) =>
    requireUser(() => {
      setResumeWorld(null);
      setTemplateSeed({
        name: template.name,
        description: template.prompt,
        ...(template.inputImageUrl ? { imageUrl: template.inputImageUrl } : {}),
      });
      setCreateOpen(true);
    });

  return (
    <>
      <SuiteShell
        domain="world"
        left={
          // @container/panel:Quick Starts 网格的列数认这个容器的宽度 ——
          // flex-col ...`),SuiteShell 的面板容器不是我们的文件,容器上下文只能
          // 由这里建立;漏掉不报错,只是断点静默失效、永远停在一档。
          <div className="@container/panel flex min-h-0 flex-1 flex-col">
            <header className="flex h-[56px] shrink-0 items-center px-[8px] py-[8px]">
              <div className="flex min-w-0 items-center md:flex-1">
                {/* `font-sans` 见 character-suite-home 同位注释:global.css 的*/}
                <h1 className="ml-[8px] flex min-w-0 items-center font-sans text-[16px] leading-[24px] font-semibold tracking-[-0.12px] text-white">
                  <span className="shrink-0 p-[10px]">
                    <OaDockWorld size={20} />
                  </span>
                  <span className="line-clamp-1 text-ellipsis">World</span>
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
                    {isToolAvailable('create-world') && (
                      <SuiteEntryCard
                        label="Create World"

                        icon={<OaWorld size={40} />}
                        trailingIcon={<OaPlusCircleFill size={16} />}
                        onClick={openCreate}
                        testId="world-create-entry"
                      />
                    )}
                    <SuiteEntryCard
                      label="Browse Library"

                      icon={
                        <Image
                          src={WORLD_BROWSE_LIBRARY_STRIP}
                          alt=""
                          width={96}
                          height={40}
                          unoptimized
                          className="h-10 w-24 object-contain"
                        />
                      }
                      trailingIcon={<OaChevronCircleRightFill size={16} />}
                      /* 纯 toggle:右面板整块换成 World 库,地址不变*/
                      onClick={() => requireUser(() => setLibraryOpen(true))}
                      active={libraryOpen}
                      pressGlow
                      testId="world-browse-entry"
                    />
                  </div>

                  <div className="flex w-full flex-col">
                    <div className="flex items-center px-2 py-1">
                      <p className="py-2 text-[14px] leading-5 font-semibold text-white">
                        Quick Starts
                      </p>
                    </div>

                    {/* 容器查询网格:面板 ≥450 时 3 列,否则 2 列。gap 在 md 以下
                        是 8、md 以上收到 6(实测两档不同,不是笔误)。此前这里
                        写死 grid-cols-3,面板拖窄就把三张卡挤成条。 */}
                    <div className="grid grid-cols-2 gap-2 p-0 md:gap-[6px] md:px-2 @[450px]/panel:grid-cols-3">
                      {WORLD_QUICK_STARTS.filter(
                        (card) =>
                          card.action === 'cam' ||
                          isToolAvailable(
                            card.action === 'create'
                              ? 'create-world'
                              : 'cast-in-scene'
                          )
                      ).map((card) => {
                        const media = toolCardMedia(card.mediaKey);
                        return (
                          <SuiteQuickStartCard
                            key={card.key}
                            title={card.title}
                            poster={media?.poster ?? null}
                            video={media?.video ?? null}
                            pinKey={worldQuickStartPinKey(card.key)}
                            testId={`world-quickstart-${card.key}`}
                            onSelect={() => onQuickStart(card.action)}
                          />
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <SuiteDock active="world" />
          </div>
        }
        right={
          libraryOpen ? (
            <WorldLibraryView
              refreshToken={libraryRefresh}
              onClose={() => setLibraryOpen(false)}

              onOpenWorld={(world) =>
                setOverlay({
                  kind: 'world',
                  world,
                  mode: 'cam',
                  autoTakeShots: true,
                })
              }
              onResumeDraft={
                isToolAvailable('create-world')
                  ? (world) => {
                      setResumeWorld(world);
                      setCreateOpen(true);
                    }
                  : undefined
              }
              templates={templates}
              onEnterTemplate={enterTemplate}
            />
          ) : (
            <AssetLibrary
              showTemplates={templateFilters.show}
              templatesView={
                <WorldTemplatesView
                  templates={templates}
                  intro={templatesIntro}
                  onEnter={enterTemplate}
                  onRecreate={
                    isToolAvailable('create-world')
                      ? recreateTemplate
                      : undefined
                  }
                />
              }
            />
          )
        }
      />

      {isToolAvailable('create-world') && (
        <CreateWorldDialog
          open={createOpen}
          onOpenChange={(next) => {
            setCreateOpen(next);
            if (!next) {
              setResumeWorld(null);
              setTemplateSeed(null);
            }
          }}
          models={models}
          resume={resumeWorld}
          initial={templateSeed}
          onWorldChanged={() => setLibraryRefresh((token) => token + 1)}
          templates={templates}
          onEnterTemplate={enterTemplate}
        />
      )}

      <CamOverlay
        state={overlay}
        models={models}
        onExit={() => setOverlay(null)}
      />

      <ChooseWorldDialog
        open={pickMode !== null}
        onOpenChange={(next) => {
          if (!next) setPickMode(null);
        }}
        toolLabel={pickMode === 'cast' ? 'Cast in Scene' : '3D World Cam'}

        onPick={(world) => {
          const mode = pickMode ?? 'cam';
          setPickMode(null);
          if (world.world?.panoR2Key) {
            setOverlay({ kind: 'world', world, mode, autoTakeShots: true });
          } else {
            setResumeWorld(world);
            setCreateOpen(true);
          }
        }}

        templates={templates}
        onPickTemplate={(template) => {
          const mode = pickMode ?? 'cam';
          setPickMode(null);
          setOverlay({ kind: 'template', template, mode, autoTakeShots: true });
        }}
      />
    </>
  );
}
