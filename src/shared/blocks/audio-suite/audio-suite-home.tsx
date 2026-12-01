'use client';

/**
 * Audio 域汇总页(/suite/audio)的左右两面板。
 *
 * 逐层对位:h56 头 → 滚动区(双入口卡行 + Quick Starts 网格)→ 五域 dock。
 *
 * ## 与 image / video 两个域页的三处真实差异(都不是遗漏)
 *
 *    是空的;image/video 域才有那颗胶囊。顺手补一颗看着「统一」,但那是我们自己
 *    发明的按钮。
 * 2. **网格上方多一行双入口卡**(Create Voice / Voice Library),它们不是工具:
 *    一个开弹窗、一个换右面板,详见下面各自的注释。
 * 3. **网格是容器查询而不是定宽 3 列**:`@[450px]/panel:grid-cols-3`,面板被拖到
 *    450 以下时掉成 2 列。所以本组件根上必须有 `@container/panel` —— SuiteShell
 *    的面板容器不是我们的文件,容器上下文只能由这里建立;漏掉不会报任何错,只是
 *    断点静默失效、永远停在 2 列。
 *
 * 卡本体在 `./suite-tool-card.tsx`(audio 域自带一份,与 image/video 共用的那份
 * 形态不同,见该文件头注)。
 */
import { Suspense, useState } from 'react';
import Image from 'next/image';

import { isToolAvailable } from '@/config/tools/availability';
import { AssetLibrary } from '@/shared/blocks/image-suite/asset-library';
import { SuiteDock } from '@/shared/blocks/image-suite/suite-dock';
import { SuiteEntryCard } from '@/shared/blocks/image-suite/suite-entry-card';
import { SuiteShell } from '@/shared/blocks/image-suite/suite-shell';

import { VOICE_LIBRARY_ENTRY_IMAGE } from './assets';
import { CreateVoiceDialog } from './create-voice-dialog';
import {
  AUDIO_SUITE_CARD_ORDER,
  audioToolBySlug,
  audioToolHref,
  CREATE_VOICE_HREF,
  type AudioToolConfig,
} from './data';
import {
  AudioWaveIcon,
  ChevronCircleRightIcon,
  CreateVoiceIcon,
  PlusCircleIcon,
} from './icons';
import { AudioToolCard } from './suite-tool-card';
import type { AudioToolModel } from './tool-model';
import { VoiceLibraryPanel } from './voice-library-panel';

export function AudioSuiteHome({
  designModel = null,
}: {
  /** Design a voice 的 registry 投影(audio.voice_design);null = 未上架。 */
  designModel?: AudioToolModel | null;
}) {
  /**
   * Voice Library 是**同页 toggle**,不是路由也不改 URL(实测:点它地址栏纹丝
   * 不动,只有右面板整块换成 My Voice)。所以状态就住在这里,不进 URL、不落库。
   */
  const [libraryOpen, setLibraryOpen] = useState(false);

  const cards = AUDIO_SUITE_CARD_ORDER.map((slug) =>
    audioToolBySlug(slug)
  ).filter((tool): tool is AudioToolConfig => Boolean(tool));

  return (
    <>
      <SuiteShell
        domain="audio"
        left={

          <div className="@container/panel flex min-h-0 flex-1 flex-col">
            {/* 实测 header:h56、四周 8 内距;标题再 ml-8,图标容器自带 p-10
                ⇒ 图标左边距面板 26。别按 image 域那份 `px-4` 抄,数字虽然凑巧
                相同,层级不同,将来一改就漂。 */}
            <header className="flex h-[56px] shrink-0 items-center px-[8px] py-[8px]">
              <div className="flex min-w-0 items-center md:flex-1">
                {/* `font-sans` 不是多余的:global.css:15-20 的 `@layer base` 里有
                    一条无条件的 `h1..h4 → var(--font-display)`(Bricolage),而
                    规格这枚 h1 的类串里**没有任何字体
                    fontFamily 是 `ui-sans-serif, system-ui`。不写就静默落到展示
                    体,字形与字宽一起变,而且不报任何错。真正该用 Bricolage 的
                    只有 7 张卡的卡名(两张入口卡 + 5 张工具卡)。
                    工作台头部同款写法见 fields.tsx:134。 */}
                <h1 className="ml-[8px] flex min-w-0 items-center font-sans text-[16px] leading-[24px] font-semibold tracking-[-0.12px] text-white">
                  {/* 20px 白色填充音波,外面**没有**渐变方块 —— 与 SuiteDock 的
                      Audio 胶囊同一枚图标(AudioWaveIcon 转发的就是它)。 */}
                  <span className="shrink-0 p-[10px]">
                    <AudioWaveIcon size={20} />
                  </span>
                  <span className="line-clamp-1 text-ellipsis">Audio</span>
                </h1>
              </div>
            </header>

            {/* min-h-0:flex 列里 flex-1 的 min-height 默认是 auto,漏掉这条
                overflow-y-auto 形同虚设,左列会被内容撑破视口。 */}
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="flex min-h-full flex-col gap-[6px] px-2 pb-0">
                <div className="flex h-full flex-col gap-2">
                  {/* 双入口卡行:两卡 flex-1 等分,行自带 8 内距(叠上滚动区的
                      px-2 = 卡片左边距面板 16)。 */}
                  <div className="flex w-full gap-[6px] px-[8px]">
                    {isToolAvailable('design-voice') && (
                      <SuiteEntryCard
                        label="Create Voice"
                        icon={<CreateVoiceIcon size={40} />}
                        trailingIcon={<PlusCircleIcon size={16} />}

                        href={CREATE_VOICE_HREF}
                      />
                    )}
                    <SuiteEntryCard
                      label="Voice Library"

                      icon={
                        <Image
                          src={VOICE_LIBRARY_ENTRY_IMAGE}
                          alt=""
                          width={96}
                          height={40}
                          unoptimized
                          className="h-10 w-24 object-contain"
                        />
                      }
                      trailingIcon={<ChevronCircleRightIcon size={16} />}
                      onClick={() => setLibraryOpen((open) => !open)}
                      active={libraryOpen}
                      pressGlow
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
                      {cards.map((tool) => (
                        <AudioToolCard
                          key={tool.slug}
                          href={audioToolHref(tool)}
                          slug={tool.slug}
                          label={tool.cardLabel}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <SuiteDock active="audio" />
          </div>
        }
        right={

          libraryOpen ? (
            <VoiceLibraryPanel onClose={() => setLibraryOpen(false)} />
          ) : (
            <AssetLibrary />
          )
        }
      />

      {/*
       * Suspense 边界是**必须**的,不是保险:弹窗内部读 useSearchParams,而在
       * App Router 里任何读它的客户端组件都要有边界,否则一旦这条路由被静态
       * 预渲染,构建会直接失败(CSR bailout)。app-shell.tsx 给 AppTopbar 包的
       */}
      <Suspense fallback={null}>
        {isToolAvailable('design-voice') && (
          <CreateVoiceDialog designModel={designModel} />
        )}
      </Suspense>
    </>
  );
}
