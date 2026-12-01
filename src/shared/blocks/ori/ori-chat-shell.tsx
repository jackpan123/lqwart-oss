'use client';

/**
 * 聊天页壳(批⑥):左栏 Ori 面板 + 右栏资产库,外加两者之间的事件桥。
 *
 * 此前两个 page.tsx 各自直接拼 `SuiteShell left={<OriChatPanel/>} right=
 * {<MediaLibrary/>}`,左右互不认识。右栏要长出「Current chat」作用域与在途格,
 * 就得有一个**同时看得见会话 id 与聊天里那些 job** 的层 —— 页面是 server
 * component 做不了,所以抽这一层 client 壳,两个页面只剩取用户 + 渲染它。
 *
 * ## 壳持有的三样东西
 *
 * - `sessionId`:会话真相搬到这里(面板受控,见 ori-chat-panel.tsx 头注),
 *   右栏拿它当 `chatSessionId`。
 * - `inFlightJobs`:聊天里砖 / 确认卡报上来的在飞 job,右栏每条一格
 *   `LiveGenerationCell`(与工作台网格首格同款)。
 * - `refreshToken`:job 完成时 +1,右栏重取、新产物以真资产卡出现(与
 *   image-suite/workbench.tsx 的 handleCellSettled 同一范式)。
 *
 * ## 右栏那格为什么自己也订阅
 *
 * 砖已经订阅了一路 job 状态,右栏再挂一个 `LiveGenerationCell` 就是
 * 同一 jobId 的第二条 SSE。另一种做法是右栏只画「Generating + 秒表」的轻壳、
 * 右栏那格与工作台首格本就是同一个组件。多一条连接换零新组件,选后者。
 * 终态两边都会回头(先到的那个生效),所以下面按 jobId 去重。
 *
 * ## 确认卡的三条去处(批⑦,批⑩ 扩面)
 *
 * 卡自己不认识路由、右栏与数据环,三件事都在这里转手:
 * - `Change settings`:注册表(ori-settings-panels.tsx)里有面板的面 ——
 *   create-image / create-video / animate-video / create-voice-over /
 *   create-music / create-sound-effect —— 在聊天列上**盖**一层
 *   的面(edit-image:画布式工作台)→ 取提案表单值、`stashHandoff` 预填、跳该
 *   工具页兜底(与交接卡同一通道)。
 *   盖层用 absolute 叠在面板上而不是把面板换掉:数据环(`useOriChat`)长在
 *   面板里,卸了它回执气泡就没处发,正在跑的回合也会被掐断。
 * - 确认受理 / 改完设置提交:经面板把手发一条**普通用户消息**(`Create image`
 *   / `Create with changes`,带 `interaction` 标记),服务端把它当普通回合跑、
 * - `View`:右栏切到 Current chat(`requestedScope`,nonce 递增)。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { useRouter } from '@/core/i18n/navigation';
import { MediaLibrary } from '@/shared/blocks/assets/media-library';
import { LiveGenerationCell } from '@/shared/blocks/image-suite/generation-cell';
import { stashHandoff } from '@/shared/blocks/image-suite/handoff';
import { SuiteDock } from '@/shared/blocks/image-suite/suite-dock';
import { SuiteShell } from '@/shared/blocks/image-suite/suite-shell';
import {
  OriProposalDetail,
  type OriGenerationMediaType,
} from '@/shared/contracts/ori';
import type { GenerationJobView } from '@/shared/hooks/use-generation-job';

import { OriChatPanel, type OriChatPanelHandle } from './ori-chat-panel';
import type { OriGenerationBridge } from './ori-generation-tile';
import { suiteToolHref } from './ori-handoff-cards';
import {
  OriSettingsOverlay,
  type OriSettingsSubmitted,
} from './ori-settings-overlay';
import {
  hasOriSettingsPanel,
  type OriSettingsCatalogs,
  type OriSettingsPanelTool,
} from './ori-settings-panels';
import { showcaseMediaUrl } from '@/shared/lib/demo-media';

interface InFlightJob {
  jobId: string;
  mediaType: OriGenerationMediaType;
}

/**
 * 在途格的副标题位。工作台那格写模型名,聊天里下单没有模型名可写(提案卡
 * 也没有),照追单卡的做法写「要出什么」。`Record` 写全:契约加一种产物时
 * 这里编译期红,而不是线上安静地空一行。
 */
const RAIL_LABEL: Record<OriGenerationMediaType, string> = {
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
  world: 'World',
};

/** 提案表单值里我们认得的两个字段(带参跳工具页要它们;别的字段目标面认不出)。 */
function handoffFieldsOf(input: Record<string, unknown>): {
  prompt?: string;
  refs?: string[];
} {
  const prompt = typeof input.prompt === 'string' ? input.prompt : undefined;
  const urls = Array.isArray(input.imageUrls)
    ? input.imageUrls.filter((u): u is string => typeof u === 'string')
    : undefined;
  return { prompt, refs: urls && urls.length > 0 ? urls : undefined };
}

export function OriChatShell({
  initialSessionId,
  initialStarterId = null,
  userId,
  catalogs,
}: {
  /** 路由给的会话 id;null = /suite/chat 空态入口。 */
  initialSessionId: string | null;
  /** `/suite/chat?starter={id}` 深链预填(批⑧),原样交给面板。 */
  initialStarterId?: string | null;
  /** 首次引导气泡的宿主用户 id(右栏按它拼 localStorage 键);未登录不传。 */
  userId?: string;
  /**
   * 六面的模型供给(RSC 注入,与各工具 /suite 页同源,见
   * ori-settings-panels.tsx 的 `OriSettingsCatalogs`),给盖层表单。
   */
  catalogs: OriSettingsCatalogs;
}) {
  const router = useRouter();
  /*
   * 深链换会话(/suite/chat/a → /suite/chat/b)时 prop 会变,这里**不另写
   * 同步 effect**:面板自己那条 `initialSessionId` 守卫 effect 会喊
   * onSessionChange,一处跟进就够,两处同时跟会各清一次在途表。
   */
  const [sessionId, setSessionId] = useState(initialSessionId);
  const [refreshToken, setRefreshToken] = useState(0);
  const [inFlightJobs, setInFlightJobs] = useState<InFlightJob[]>([]);
  /** 正在盖着表单面板的提案(及其面);null = 聊天列正常显示。 */
  const [settings, setSettings] = useState<{
    proposalId: string;
    tool: OriSettingsPanelTool;
  } | null>(null);
  /** 右栏切范围的请求(见 AssetLibraryProps.requestedScope)。 */
  const [requestedScope, setRequestedScope] = useState<
    { value: 'chat'; nonce: number } | undefined
  >(undefined);
  /**
   * 已进过在途表的 jobId。上报方都只在「确定在飞」时报(砖等首帧、Ask 卡在
   * 确认受理那一刻),正常不会重复;这里仍按 jobId 去重当兜底 —— 同一 job
   * 的终态两边(聊天里的格 + 右栏的格)都会回头,撤格与刷新只能生效一次。
   */
  const announcedRef = useRef(new Set<string>());
  /** 已结算的 jobId:结算后再来的上报不该把它重新摆回去。 */
  const settledRef = useRef(new Set<string>());
  const panelRef = useRef<OriChatPanelHandle | null>(null);

  /* 换会话 / 新建 / 删当前:在途表跟会话走,别把 A 的格子带进 B;盖着的
     表单面板属于旧会话的某张卡,一并收掉。 */
  const handleSessionChange = useCallback((next: string | null) => {
    setSessionId(next);
    announcedRef.current.clear();
    settledRef.current.clear();
    setInFlightJobs([]);
    setSettings(null);
  }, []);

  const handleSubmitted = useCallback(
    (jobId: string, mediaType: OriGenerationMediaType) => {
      if (announcedRef.current.has(jobId) || settledRef.current.has(jobId)) {
        return;
      }
      announcedRef.current.add(jobId);
      setInFlightJobs((prev) => [...prev, { jobId, mediaType }]);
    },
    []
  );

  /*
   * 终态:撤格;完成才 bump 刷新令牌 —— 失败没有新资产,刷一趟只是白跑。
   * 失败在聊天那边已经画了失败砖,右栏不再摆第二张(工作台才把首格换成
   * FailedGenerationCell,那里没有别的地方能看到失败)。
   * 没进过在途表的 job(历史砖重挂后的终态)一律忽略。
   */
  const handleSettled = useCallback(
    (jobId: string, view: GenerationJobView) => {
      if (!announcedRef.current.delete(jobId)) return;
      settledRef.current.add(jobId);
      setInFlightJobs((prev) => prev.filter((job) => job.jobId !== jobId));
      if (view.status === 'completed') setRefreshToken((token) => token + 1);
    },
    []
  );

  /**
   * 确认受理后的回执气泡:一条普通用户消息 + `interaction` 标记。服务端据
   * 标记给模型补「这单已经下了」的上下文,agent 回一句;回合终点若有欠单
   * 就挂接力,出图后砖贴图。面板把手缺席(理论上不会:卡只在会话里出现)
   * 就静默 —— 单已经下了,气泡发不出去不该报成错误。
   *
   * 把手的 `send` 是**带队列**的(见 OriChatPanelHandle.send):回合进行中
   * (含接力等待)按下另一张卡,回执先排队、`sending` 翻假后补发,不会丢。
   * 所以这里不用看返回值。
   */
  const handleConfirmed = useCallback(
    ({
      proposalId,
      resumeText,
    }: {
      proposalId: string;
      resumeText: string;
    }) => {
      void panelRef.current?.send(resumeText, {
        interaction: { action: 'create', proposalId },
      });
    },
    []
  );

  /**
   * `Change settings`:注册表里有面板的面盖面板;没有的(edit-image)取表单
   * 值带参跳工具页兜底。
   *
   * 按 tool 而不是按 mediaType 分流:edit-image 也是 image,但它的表单不是
   * Create Image 那张(画布式,不走 field schema),拿它的值去水合 create-image
   * 面板只会填出一张错的表。
   */
  const handleChangeSettings = useCallback(
    (proposal: {
      proposalId: string;
      mediaType: OriGenerationMediaType;
      tool: string;
      model: string;
    }) => {
      if (!sessionId) return;
      if (hasOriSettingsPanel(proposal.tool)) {
        setSettings({ proposalId: proposal.proposalId, tool: proposal.tool });
        return;
      }
      void (async () => {
        try {
          const res = await fetch(
            `/api/ori/sessions/${encodeURIComponent(sessionId)}/proposals/${encodeURIComponent(proposal.proposalId)}`
          );
          const payload = (await res.json().catch(() => null)) as {
            success?: boolean;
            data?: unknown;
            error?: { message?: string };
          } | null;
          const detail = payload?.success
            ? OriProposalDetail.safeParse(payload.data)
            : null;
          if (!detail?.success) {
            toast.error(
              payload?.error?.message ??
                "Couldn't load this generation's settings."
            );
            return;
          }
          const { prompt, refs } = handoffFieldsOf(detail.data.input);
          /* 与交接卡 / Use ⌄ 同一条 sessionStorage 通道;目标面按自己的字段
             落位,认不出的跳过。 */
          stashHandoff({
            tool: detail.data.tool,
            prompt,
            refs,
            source: refs?.[0],
          });
          router.push(suiteToolHref(detail.data.tool));
        } catch {
          toast.error("Couldn't reach the server — try again.");
        }
      })();
    },
    [router, sessionId]
  );

  /** `View`:右栏切到 Current chat。nonce 递增,同一颗钮连点也每次生效。 */
  const handleView = useCallback(() => {
    setRequestedScope((prev) => ({
      value: 'chat',
      nonce: (prev?.nonce ?? 0) + 1,
    }));
  }, []);

  /** 盖层里 PATCH + confirm 全成功:关面板、报在途格、发回执气泡。 */
  const handleSettingsSubmitted = useCallback(
    ({ proposalId, jobId, mediaType, resumeText }: OriSettingsSubmitted) => {
      setSettings(null);
      handleSubmitted(jobId, mediaType);
      void panelRef.current?.send(resumeText, {
        interaction: { action: 'edit_submitted', proposalId },
      });
    },
    [handleSubmitted]
  );

  /* 已提交态的 View 在途时置灰要看它;随在途表变,桥跟着重建,卡随之重渲。 */
  const inFlightJobIds = useMemo(
    () => new Set(inFlightJobs.map((job) => job.jobId)),
    [inFlightJobs]
  );

  const bridge = useMemo<OriGenerationBridge>(
    () => ({
      onSubmitted: handleSubmitted,
      onSettled: handleSettled,
      onChangeSettings: handleChangeSettings,
      onConfirmed: handleConfirmed,
      onView: handleView,
      inFlightJobIds,
    }),
    [
      handleSubmitted,
      handleSettled,
      handleChangeSettings,
      handleConfirmed,
      handleView,
      inFlightJobIds,
    ]
  );

  /**
   * 盖层收起后把左栏祖先链上残留的程序滚动归零(见盖层容器的注)。只看
   * 左栏往上 6 层:再往上是页面主滚动区,那是用户自己的滚动位置,不碰。
   */
  const leftRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (settings) return;
    let node: HTMLElement | null = leftRef.current?.parentElement ?? null;
    for (let depth = 0; depth < 6 && node; depth += 1) {
      if (node.scrollTop > 0) node.scrollTop = 0;
      node = node.parentElement;
    }
  }, [settings]);

  const leadingCells = useMemo(
    () =>
      inFlightJobs.map((job) => (
        <LiveGenerationCell
          key={job.jobId}
          jobId={job.jobId}
          modelName={RAIL_LABEL[job.mediaType]}
          // 典型耗时(秒),超 1.75 倍出「Taking longer」提示(LQW-173 默认值表)。
          estimatedSeconds={90}
          onSettled={handleSettled}
        />
      )),
    [handleSettled, inFlightJobs]
  );

  return (
    <SuiteShell
      left={
        /*
         * 覆盖,✕ 关回聊天、卡原样)。面板与 dock 都留在树上,见文件头注。
         */
        <div
          ref={leftRef}
          className="relative flex min-h-0 flex-1 flex-col"
          style={
            sessionId === null
              ? {
                  backgroundImage:
                    `url(${showcaseMediaUrl('suite/presets/ori/chat-background.webp') ?? ''})`,
                  backgroundSize: '100% calc(100% - 56px)',
                  backgroundPosition: 'top',
                  backgroundRepeat: 'no-repeat',
                }
              : undefined
          }
        >
          <OriChatPanel
            initialSessionId={initialSessionId}
            initialStarterId={initialStarterId}
            sessionId={sessionId}
            onSessionChange={handleSessionChange}
            bridge={bridge}
            controlRef={panelRef}
          />
          {/*
           * 都是这对(不只聊天页),所以聊天页专用的那只并回了通用 SuiteDock,
           * Tools 药丸去「切走前的创作面」(见 suite-surface-memory.ts)。
           */}
          <SuiteDock active="chat" />
          {settings && sessionId ? (
            /*
             * `overflow-y-auto` 而不是 hidden:面板挂上时提示词框会聚焦,浏览器
             * 把**最近的可滚祖先**滚到能看见它 —— overflow-hidden 的盒子也会被
             * 程序滚动。之前这层是 hidden,滚的就是外面那只 SuiteShell 左栏,
             * 面板关掉后那 59~189px 的偏移留在原地,整条聊天列往上错位、底下
             * 空一截(09-02 生产实测,视频 / 音乐面板都复现)。让盖层自己当
             * 滚动容器,滚多少都随它一起卸载;下面的 effect 再兜一道。
             */
            <div className="absolute inset-0 z-30 flex flex-col overflow-y-auto bg-[#121314]">
              <OriSettingsOverlay
                /* 换一张卡就换一份实例:GET 与表单状态都跟着 proposalId 走。 */
                key={settings.proposalId}
                sessionId={sessionId}
                proposalId={settings.proposalId}
                tool={settings.tool}
                catalogs={catalogs}
                onClose={() => setSettings(null)}
                onSubmitted={handleSettingsSubmitted}
              />
            </div>
          ) : null}
        </div>
      }
      right={
        /*
         * 右栏 = 资产库的**全宽版**(`variant='page'`,MediaLibrary 就是那一
         * 我们 VARIANT.page.pad 逐条对得上(gap-[8px] / overflow-clip /
         * px-0 md:px-[8px] / md:rounded-[20px] md:border),不是工作台右面板
         * 那一档。
         *
         * 外面这层的三件事都是功能性的:
         * - `@container/assets`:page 档的容器**不在**资产库根上(见
         *   asset-library.tsx 头注的变体表),漏声明不报错,只是工具条的五个
         *   断点全体静默失效、永远停在最窄的竖排形态。
         * - `flex-1 min-w-0`:SuiteShell 的右槽是裸 flex 项,不给弹性就被内容
         *   撑出面板。
         *   `relative h-full w-full`,那圈 1px 与底色由资产库自己那串带来;
         *   /suite/media 全宽页多的那道边是页面壳的,这里没有页面壳。
         */
        <div className="@container/assets relative flex min-h-0 min-w-0 flex-1 flex-col">
          <MediaLibrary
            chatSessionId={sessionId}
            coachmarkUserId={userId}
            refreshToken={refreshToken}
            leadingCells={leadingCells}
            requestedScope={requestedScope}
            /* 与顶栏 New chat 同一个动作(面板把手,见 OriChatPanelHandle)。 */
            onStartNewChat={() => panelRef.current?.startNewChat()}
          />
        </div>
      }
    />
  );
}
