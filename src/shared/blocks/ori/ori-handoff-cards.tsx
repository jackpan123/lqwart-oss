'use client';

/**
 * 聊天里做不了的事,agent 不假装做,而是出一张卡把人**带过去**:
 * - `director_handoff`(target `director_agent`):「Handoff to Director」——
 *   点钮建一个 Director 故事(brief = 聊天里定下的 prompt)并跳过去;
 * - `tool_handoff`(target `suite_tool`):lip-sync / upscale / world / vfx 这类
 *   做了图片面,而这些面本来就是聊天里做不了的,所以**点开 = 带参跳该工具页**
 *   (`stashHandoff` 预填 + `router.push`),与 Use ⌄ / Recreate 走同一条通道。
 *
 * 两张卡都**不花钱、不进 ori_generation**:agent 那边的工具只 push ui_block。
 * 上的工具海报(`suiteToolMedia`),无海报时退成媒体图标砖。
 */
import { useRef, useState, type ReactElement } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  AudioLines,
  Clapperboard,
  Globe,
  ImageIcon,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';

import { useRouter } from '@/core/i18n/navigation';
import { TOOL_CATALOG } from '@/config/tools/catalog';
import { suiteToolMedia } from '@/shared/blocks/ai-tools/assets';
import { BrandMark } from '@/shared/blocks/common/brand-mark';
import { toolBySlug } from '@/shared/blocks/image-suite/data';
import { stashDirectorKickoff } from '@/shared/blocks/director/director-kickoff';
import { stashHandoff } from '@/shared/blocks/image-suite/handoff';
import { SUITE_BASE, toolHref } from '@/shared/blocks/image-suite/routes';
import type {
  OriDirectorHandoffBlock,
  OriGenerationMediaType,
  OriToolHandoffBlock,
} from '@/shared/contracts/ori';

/**
 * 工具卡标题行的分组名与无海报时的图标,按媒体类型分派。写成
 * `Record<OriGenerationMediaType, …>`:契约加一种产物时这里编译期红,而不是
 * 是自己的一区,卡上就该写 `World`。
 */
const MEDIA_GROUP: Record<
  OriGenerationMediaType,
  { label: string; icon: LucideIcon }
> = {
  image: { label: 'Image', icon: ImageIcon },
  video: { label: 'Video', icon: Clapperboard },
  audio: { label: 'Audio', icon: AudioLines },
  world: { label: 'World', icon: Globe },
};

/** `/suite/{slug}` 里的工具段(catalog 的 href 可能带模型段,按段取不按末段)。 */
const suiteSlugOf = (href: string): string | null =>
  /^\/suite\/([^/?#]+)/.exec(href)?.[1] ?? null;

/**
 * 工具 slug → 落地路由。
 *
 * 三层查找,**不手拼**:图片域的面走 `toolHref`(它会补默认模型段);其它域
 * 从 `TOOL_CATALOG` 反查 href(image-upscale 那条带 `/topaz-lab` 段,裸路由不
 * 是壳页,catalog 的 href 才是正确去处);两处都查不到才退到裸路由 —— agent
 * 只会交接 catalog 里有的 slug,这条兜底是给「目录改名了、旧事件还在」的历史流。
 */
export function suiteToolHref(slug: string): string {
  const imageTool = toolBySlug(slug);
  if (imageTool) return toolHref(imageTool);
  for (const section of TOOL_CATALOG) {
    const card = section.cards.find((c) => suiteSlugOf(c.href) === slug);
    if (card) return card.href;
  }
  return `${SUITE_BASE}/${slug}`;
}

interface StoryCreateEnvelope {
  success: boolean;
  data?: { project: { id: string }; story: { id: string } };
  error?: { code?: string; message?: string };
}

/* ------------------------------------------------------------------ *
 * 转 Director
 * ------------------------------------------------------------------ */

export function OriDirectorHandoffCard({
  block,
}: {
  block: OriDirectorHandoffBlock;
}): ReactElement {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  /* 连点守卫用 ref:state 要等下一次渲染才生效,ref 在同一个回调里立刻挡住
     第二发 —— 建故事不是幂等的,连点两下就是两个空项目。 */
  const inFlightRef = useRef(false);

  const start = async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setBusy(true);
    try {
      /*
       * false —— 这里的人刚在 Ori 里一步步聊出了想法,进 Director 该是
       * Review each step。参考图**随首轮一起过去**(批⑫):`DirectorStoryCreateInput`
       * 没有参考图字段、首轮又是编辑器壳按 kickoff=1 自己发的,所以拿到
       * storyId 后把 referenceUrls 存进 sessionStorage,壳发首轮时取走当附件
       * (director/director-kickoff.ts)—— "Your progress here will carry over"
       * 才不是一句空话。
       */
      const res = await fetch('/api/director/stories', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ brief: block.initialPrompt, autoMode: false }),
      });
      const payload = (await res.json()) as StoryCreateEnvelope;
      if (!payload.success || !payload.data) {
        throw new Error(payload.error?.code ?? 'unknown');
      }
      if (block.referenceUrls.length > 0) {
        stashDirectorKickoff({
          storyId: payload.data.story.id,
          attachments: block.referenceUrls.slice(0, 8).map((url) => ({
            url,
            type: 'image' as const,
            name: (url.split('/').pop() ?? 'reference').slice(0, 200),
          })),
        });
      }
      router.push(
        `/suite/director/${payload.data.story.id}?mode=chat&projectId=${payload.data.project.id}&kickoff=1`
      );
      /* 跳转成功就不解锁:页面要走了,解锁只会给连点留一个窗口。 */
    } catch (err) {
      console.error('[ori] director handoff failed', err);
      toast.error('Failed to create story. Please try again.');
      inFlightRef.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="flex w-full max-w-[320px] flex-col">
      <div className="relative flex w-full flex-col overflow-hidden rounded-t-[20px] rounded-b-[24px] bg-[#101112] shadow-[inset_0_1px_0_rgba(221,234,248,0.08)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 mix-blend-exclusion"
          style={{
            backgroundImage:
              'radial-gradient(60% 100% at 50% 100%, rgba(255,255,255,0.14) 0%, rgba(255,255,255,0) 100%)',
          }}
        />
        <div className="relative flex items-center gap-3 p-4">
          <span className="flex size-6 items-center justify-center text-white">
            <BrandMark size={20} />
          </span>
          <p className="font-display truncate bg-gradient-to-r from-[#ffeefc] to-[#ff80df] bg-clip-text text-[16px] leading-6 font-bold tracking-[-0.12px] text-transparent capitalize">
            Handoff to Director
          </p>
        </div>
        <div className="relative flex flex-col px-1.5 pb-1.5">
          <div className="relative rounded-[18px] bg-gradient-to-b from-[rgba(214,225,255,0.04)] to-[rgba(214,225,255,0.08)] px-3 py-4 shadow-[0px_8px_24px_0px_rgba(0,0,0,0.45),inset_0px_-1px_0px_0px_rgba(214,225,255,0.2),inset_0px_1px_0px_0px_rgba(214,225,255,0.1)]">
            <p className="text-[13px] leading-5 text-[#b0b4ba]">
              Your progress here will carry over. A new Director project will be
              created automatically
            </p>
          </div>
        </div>
      </div>
      <div className="flex items-center px-1.5 py-3">
        <button
          type="button"
          disabled={busy}
          onClick={() => void start()}
          className="relative flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-[22px] bg-gradient-to-b from-[#ff8cdc] to-[#ff1ac2] px-4 py-2.5 text-[13px] leading-5 font-semibold text-white shadow-[inset_0px_1px_0px_0px_rgba(255,255,255,0.45)] hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? (
            'Starting...'
          ) : (
            <>
              Start in Director
              <ArrowUpRight size={16} aria-hidden="true" />
            </>
          )}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 转工具页
 * ------------------------------------------------------------------ */

export function OriToolHandoffCard({
  block,
}: {
  block: OriToolHandoffBlock;
}): ReactElement {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const group = MEDIA_GROUP[block.mediaType];
  const Icon = group.icon;
  const poster = suiteToolMedia(block.tool)?.poster ?? null;
  const [posterBroken, setPosterBroken] = useState(false);

  const open = () => {
    if (busy) return;
    setBusy(true);
    /*
     * 预填走 Use ⌄ / Recreate 同一条 sessionStorage 通道:`refs` 进参考区、
     * `source` 进「被加工主体」槽 —— 目标面按自己的字段落位,没有的字段跳过。
     * 第一张参考图同时当 source:交接卡上的参考图是「拿这张去做」,对
     * lip-sync / upscale 这类面就是被加工的那张。
     */
    stashHandoff({
      tool: block.tool,
      prompt: block.prompt,
      refs: block.referenceUrls,
      source: block.referenceUrls[0],
    });
    router.push(suiteToolHref(block.tool));
  };

  return (
    <section
      data-handoff-card
      className="relative w-full max-w-[320px] overflow-hidden rounded-[16px] border border-[rgba(214,225,255,0.02)] bg-[#101112] shadow-[inset_0_1px_0_rgba(216,244,246,0.04)]"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[inherit] bg-gradient-to-b from-[rgba(214,225,255,0.04)] to-[rgba(214,225,255,0.08)]"
      />
      <div className="relative">
        <div className="flex items-center gap-1.5 p-4">
          <span className="flex size-5 shrink-0 items-center justify-center text-white">
            <BrandMark size={20} />
          </span>
          <h3 className="font-display truncate bg-gradient-to-r from-[#ffeefc] to-[#ff80df] bg-clip-text text-[15px] leading-5 font-bold tracking-[-0.12px] text-transparent">
            {group.label}
          </h3>
        </div>
        <div className="px-2 pb-2">
          <button
            type="button"
            aria-label={`Open ${block.title}`}
            disabled={busy}
            onClick={open}
            className="flex w-full min-w-0 cursor-pointer items-center gap-[7px] rounded-[12px] bg-[rgba(214,225,255,0.06)] p-1 pr-2 text-left hover:bg-[rgba(214,225,255,0.1)] disabled:opacity-60"
          >
            {poster && !posterBroken ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={poster}
                alt=""
                onError={() => setPosterBroken(true)}
                className="h-12 w-12 shrink-0 rounded-[10px] object-cover"
              />
            ) : (
              /* 无海报(或坏图)= 48px 圆角方块 + 24px 媒体图标,不留一张破图。 */
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[10px] bg-[rgba(214,225,255,0.08)] text-[#b0b4ba]">
                <Icon size={24} aria-hidden="true" />
              </span>
            )}
            <span className="min-w-0 flex-1 text-left">
              <span className="block truncate text-[13px] leading-5 font-medium text-[#edeef0]">
                {block.title}
              </span>
              {block.description ? (
                <span className="block truncate text-[11px] leading-4 tracking-[0.1px] text-[#b0b4ba]">
                  {block.description}
                </span>
              ) : null}
            </span>
            <span
              aria-hidden="true"
              className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[rgba(217,237,254,0.15)] text-white shadow-[inset_0_1px_0_rgba(217,237,254,0.15)]"
            >
              <ArrowRight size={20} strokeWidth={2.5} />
            </span>
          </button>
        </div>
      </div>
    </section>
  );
}
