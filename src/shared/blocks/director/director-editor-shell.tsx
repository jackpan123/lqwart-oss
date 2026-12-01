'use client';

/**
 * Director 编辑器壳(P2 → P3 → 控制台批①):外壳交给
 * DirectorConsoleFrame(全屏覆盖层 + 可拖宽聊天列 + 编辑器列 tab 栏,
 *
 * use-director-generation(统一总线 + toolParams 归属标),追单格进右栏
 * 版本网格,产物由服务端 reconcile 落成 generated 版本。
 *
 * ## 2026-09-06(顶栏/舞台批)
 *
 * - 【J-3 生产实锤】**agent 跑完后前端整个不刷新**:agent 说"五个镜头全好了",
 *   而屏幕上时间轴四轨全空、总长还是 00:15、Preview 仍灰,F5 一刷全都在——
 *   数据早落库了,是前端不重拉。根因是回合收尾只 `board.reload()`,而时间线
 *   片段(`useDirectorTimeline`)是**另一只数据环**,从来没人叫它重拉。
 *   这里补上:回合期间低频轮询 + 回合收尾立刻重拉板与时间线,另外留一个
 *   `director:board-invalidated` 事件给推送侧(agent 终态事件落地后直接派发,
 *   不必再等轮询)。
 *   不再把用户从 Shot/Scene 面强行切到 Timeline;Scene 行的 ▶ 走同一层。
 * - 画幅章接上真控件:值取 `story.aspectRatio`(锁过的)否则按画面反推,
 *   改动落 `PATCH /api/director/stories/[id]`。
 * - 板还没回来时整页给 `Setting the stage...`,不再先闪一屏"空时间线"。
 * - 切到 Shot 面按「当前选中 → localStorage 记忆 → 第一镜」三级取镜头。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { toast } from 'sonner';

import { StudioQualityReview } from '@/shared/blocks/studio/studio-quality-review';
import { StudioShell } from '@/shared/blocks/studio/studio-shell';
import type {
  StudioCatalog,
  StudioView,
} from '@/shared/blocks/studio/studio-types';
import { GrabFrameDialog } from '@/shared/blocks/video-suite/grab-frame-dialog';
import { useAppContext } from '@/shared/contexts/app';
/* 回合终态判据走契约层的单一出口(done/stopped/error/awaiting_user_input),
   别在这里写死一种 —— 生产库里两代形态并存。 */
import {
  isAgentTurnTerminalKind,
  type AgentChatAttachment,
} from '@/shared/contracts/agent-chat';
import { directorEditorSessionId } from '@/shared/contracts/director-editor-session';

import {
  DirectorActionPanel,
  type DirectorActionKey,
  type DirectorGenerationCatalog,
} from './director-action-panel';
import { DirectorChatMessages } from './director-chat';
import { DirectorComposer } from './director-composer';
import { DirectorConversationTabs } from './director-conversation-tabs';
import { DirectorEpisodeProduction } from './director-episode-production';
import { DirectorExportButton } from './director-export-button';
import { takeDirectorKickoff } from './director-kickoff';
import { DirectorProductionRun } from './director-production-run';
import { DirectorRightPanel } from './director-right-panel';
import { DirectorScenePlaybackReview } from './director-scene-playback-review';
import { DirectorSceneView } from './director-scene-view';
import { DirectorScriptDialog } from './director-script-dialog';
import {
  DirectorShotView,
  type DirectorShotAction,
} from './director-shot-view';
import { DirectorStageLoading } from './director-stage-loading';
import { DirectorStandalonePreview } from './director-stage-standalone-preview';
import { DirectorStartingFramePanel } from './director-starting-frame-panel';
import { useDirectorStudioT } from './director-studio-i18n';
import { DirectorTimelineView } from './director-timeline';
import { DirectorTopbarProjectSwitch } from './director-topbar-project-switch';
import { DIRECTOR_UNTITLED } from './director-topbar-tokens';
import { boardAspectLabel, shotThumbUrl } from './shot-media';
import { useDirectorAgent } from './use-director-agent';
import { useDirectorBoard } from './use-director-board';
import { useDirectorGeneration } from './use-director-generation';
import { DIRECTOR_RESOURCES_INVALIDATED } from './use-director-resources';
import { useDirectorTimeline } from './use-director-timeline';
import { useStoryEntities } from './use-story-entities';
import { useTimelineHistory } from './use-timeline-history';

type ViewKey = StudioView;

const lastShotKey = (storyId: string) => `lqwart:director:${storyId}:last-shot`;

/** agent 回合进行中的重拉节奏 —— 只在回合里跑,静默期零请求。 */
const TURN_REFRESH_MS = 6000;

/**
 * 消息路由硬闸 4000 字(agent/sessions/[id]/messages 的 MessageInput),
 * 而 story.brief 可以到 10000(落地页制片稿)—— 原样首发必被 400 拒掉,
 * 三次重试全落空。超长就改发梗概(开头一段)+ 按需取指引:导入过剧本的
 * 剧,全文在 series doc 里(read_series_script,0108);其余的让 agent
 * 先按梗概规划、缺哪段问哪段。
 */
const DIRECTOR_KICKOFF_MESSAGE_MAX = 4000;
const DIRECTOR_KICKOFF_HEAD_MAX = 2400;

function kickoffMessageFromBrief(brief: string): string {
  if (brief.length <= DIRECTOR_KICKOFF_MESSAGE_MAX) return brief;
  const head = brief.slice(0, DIRECTOR_KICKOFF_HEAD_MAX).trimEnd();
  return `${head}\n\n[Note]: the full brief is ${brief.length} characters, over the chat limit — this is its opening synopsis. If this project has an imported full script, read it with read_series_script before planning; otherwise ask which parts to expand first.`;
}

export function DirectorEditorShell({
  storyId,
  catalog,
  studioCatalog,
}: {
  storyId: string;
  catalog: DirectorGenerationCatalog;
  studioCatalog?: StudioCatalog;
}) {
  const { user } = useAppContext();
  const [productionActive, setProductionActive] = useState(false);
  const board = useDirectorBoard(storyId, Boolean(user));
  const generation = useDirectorGeneration(storyId, board, Boolean(user));
  const agent = useDirectorAgent(storyId, board, Boolean(user));
  /* 右栏 Characters & World 的绑定环(批④,0062)。 */
  const storyEntities = useStoryEntities(storyId, Boolean(user));
  /* 撤销/重做历史层包在数据环外(批②-B):只记时间线 clip 操作。 */
  const timeline = useTimelineHistory(
    useDirectorTimeline(storyId, Boolean(user))
  );
  const [view, setView] = useState<ViewKey>('pipeline');
  const editorAgent = useDirectorAgent(
    storyId,
    board,
    Boolean(user) && view === 'timeline',
    'editor'
  );
  const visibleAgent = view === 'timeline' ? editorAgent : agent;
  /** Preview 钮的播放信号:切 Timeline 并从头连播(计数器防重放)。 */
  const [previewNonce, setPreviewNonce] = useState(0);
  /** Preview scene 的起播镜头(顶栏 Preview 从头播时为 null)。 */
  const [previewFromShotId, setPreviewFromShotId] = useState<string | null>(
    null
  );
  const [previewOpen, setPreviewOpen] = useState(false);
  const [scriptOpen, setScriptOpen] = useState(false);
  const openScript = useCallback(() => setScriptOpen(true), []);
  const [qualityTarget, setQualityTarget] = useState<{
    exportId?: string;
  } | null>(null);
  const [reviewTarget, setReviewTarget] = useState<{
    sceneId?: string | null;
    exportId?: string | null;
  } | null>(null);
  const [previewSceneId, setPreviewSceneId] = useState<string | null>(null);
  const [selectedShotId, setSelectedShotId] = useState<string | null>(null);
  /** 首帧与视频动作分别使用对应面板；grab 走独立弹层。 */
  const [action, setAction] = useState<
    DirectorActionKey | 'starting-frame' | null
  >(null);
  useEffect(() => {
    if (productionActive) setAction(null);
  }, [productionActive]);
  /* Grab Frame 弹层带自己的 shotId:动作可以从时间线片段发起,那时
     selectedShotId 的 setState 还没生效,读 selected 会落到上一个镜头。 */
  const [grab, setGrab] = useState<{ url: string; shotId: string } | null>(
    null
  );

  const story = board.board?.story ?? null;
  const scenes = useMemo(() => board.board?.scenes ?? [], [board.board]);

  /*
   * 开跑,先复述节拍表再问问题;不是等人再发一句「开始」)。
   *
   * 只认 URL 上的 `kickoff=1` —— 三个建故事入口(首页 brief 框 / Quick Start
   * / Ori 的转 Director 交接卡)跳过来时带上;打开一条旧故事不带,不会平白
   * 扣一轮 token 费。只在会话已装载且还没有任何事件时发一次,发完就把参数
   * 从地址栏摘掉(replaceState,不打 RSC 往返),刷新也不会再发。首轮若被
   * 服务端拒了(events 仍为 0)参数已经没了,由人手动再发。
   */
  const searchParams = useSearchParams();
  const kickoffRequested = searchParams.get('kickoff') === '1';
  const kickedRef = useRef(false);
  /** 首轮三次都发不出去时灌回输入框的 brief(见下面的重试循环)。 */
  const [composerSeed, setComposerSeed] = useState<{
    text: string;
    nonce: number;
    attachments?: AgentChatAttachment[];
    references?: import('@/shared/contracts/agent-chat').AgentChatReference[];
  } | null>(null);
  const eventsCountRef = useRef(agent.events.length);
  eventsCountRef.current = agent.events.length;
  useEffect(() => {
    if (!kickoffRequested || kickedRef.current) return;
    if (
      agent.conversations.sessions.find(
        (s) => s.id === agent.conversations.selectedId
      )?.isPrimary === false
    )
      return;
    if (!story?.brief || !agent.session || agent.sending || agent.loadFailed)
      return;
    if (agent.events.length > 0) return;
    kickedRef.current = true;
    const next = new URLSearchParams(searchParams.toString());
    next.delete('kickoff');
    const query = next.toString();
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${query ? `?${query}` : ''}`
    );
    /* Ori 交接卡带来的参考图(批⑫):建完故事存在 sessionStorage 里,只有
       storyId 对得上才取走,作为首条消息的附件一起发。 */
    const carried = takeDirectorKickoff(storyId);
    const extras =
      carried && carried.attachments.length > 0
        ? { attachments: carried.attachments }
        : undefined;
    /* 超长 brief 不原样首发(路由硬闸 4000),改发梗概+指引(见上)。 */
    const brief = kickoffMessageFromBrief(story.brief);
    /*
     * 2026-09-06 生产实锤:首轮 POST 撞上 better-auth 的瞬时
     * `Failed to get session`,路由回 internal → 「The director is unreachable」,
     * 而 brief 就此整条丢掉(events=0、输入框也是空的),用户得重打一遍。
     * 瞬时失败要重试(退避 1.5s / 3s / 6s);服务端一旦收下(events > 0)就
     * 不再重发(否则重复扣一轮对话费);三次都不成就把 brief 灌回输入框。
     */
    void (async () => {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const ok = await agent.send(brief, extras);
        if (ok) return;
        if (eventsCountRef.current > 0) return;
        await new Promise((resolve) =>
          setTimeout(resolve, 1500 * 2 ** attempt)
        );
        if (eventsCountRef.current > 0) return;
      }
      setComposerSeed({
        text: brief,
        nonce: Date.now(),
        attachments: extras?.attachments,
      });
    })();
  }, [
    storyId,
    kickoffRequested,
    story?.brief,
    agent.session,
    agent.sending,
    agent.loadFailed,
    agent.events.length,
    agent.send,
    searchParams,
  ]);

  /* ------------------------------------------------------------------ *
   * 【J-3】agent 产出后强制重拉装配                                      *
   *                                                                      *
   * 回合里每 6s 拉一次(板 + 时间线),回合一收尾立刻再拉一次。板与时间线是
   * 两只独立数据环,agent 写完板也写了 clips —— 只刷板会出现"镜头有了、
   * 时间轴还是空的"这种半截状态,和用户看到的"什么都没生成"没有区别。
   * ------------------------------------------------------------------ */
  const reloadAll = useCallback(() => {
    void board.reload();
    void timeline.reload();
    /*
     * 角色 / 场景 / 道具实体是画布三组卡片的数据源。agent 回合里新建锚点、
     * 补多视角(add_anchor_views)都只改实体 —— 不在这里重拉,画布就一直停在
     * 页面装载时的那一份,要刷新页面才看得见(2026-10-23 线上验收实锤)。
     */
    void storyEntities.reload();
    /*
     * 【第三批收口】右面板的故事级资源库(`useDirectorStoryResources`)是
     * **第三只**数据环,而且它挂在两层组件里面(右面板 / 资产抽屉),壳拿不到
     * 它的 reload。用一条广播接上,而不是把 reload 逐层往上钻 —— 面板是按 tab
     * 挂载的,钻上来的那只回调会随 tab 开关反复失效。
     *
     * 它自己那 4s 轮询只在**列表里已经有在途条目**时才转:agent 新起的第一单
     * 在列表里还不存在,不广播就要等下一次挂载才看得见(J-3 的同一种"数据
     * 落库了、前端不重拉")。事件名与 `director:board-invalidated` 分开,
     * 否则上面那只监听器会把自己套进死循环。
     */
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(DIRECTOR_RESOURCES_INVALIDATED));
    }
  }, [board, timeline, storyEntities.reload]);
  const reloadRef = useRef(reloadAll);
  reloadRef.current = reloadAll;

  const wasSendingRef = useRef(false);
  useEffect(() => {
    if (agent.sending) {
      wasSendingRef.current = true;
      const timer = setInterval(() => reloadRef.current(), TURN_REFRESH_MS);
      return () => clearInterval(timer);
    }
    if (!wasSendingRef.current) return;
    wasSendingRef.current = false;
    reloadRef.current();
  }, [agent.sending]);

  /* 推送侧(WS 中枢)可以直接派发这个事件立刻重拉,不必等 6s 的节拍。 */
  useEffect(() => {
    const onInvalidate = () => reloadRef.current();
    window.addEventListener('director:board-invalidated', onInvalidate);
    return () =>
      window.removeEventListener('director:board-invalidated', onInvalidate);
  }, []);

  /*
   * 【J-3 的另一半】**回合终态事件一落地就重拉**。
   *
   * 上面那只环挂在本地 `agent.sending` 的下降沿上 —— 而 `sending` 是本地
   * 乐观位:WS 推来的终态、刷新页面后由服务端投影出来的终态、以及别的
   * 标签页跑完的回合,都不会让它翻。判据换成契约层的终态词表
   * (`isAgentTurnTerminalKind`,认 done/stopped/error/awaiting_user_input
   * 四种,别写死一种),按事件 seq 去重,同一棒只重拉一次。
   */
  const lastTerminalSeqRef = useRef(0);
  useEffect(() => {
    let seq = 0;
    for (const event of agent.events) {
      if (isAgentTurnTerminalKind(event.kind) && event.seq > seq)
        seq = event.seq;
    }
    if (seq === 0 || seq === lastTerminalSeqRef.current) return;
    /* 首次装载(刷新回来重放历史事件)不重拉:快照刚拉过。 */
    const first = lastTerminalSeqRef.current === 0;
    lastTerminalSeqRef.current = seq;
    if (!first) reloadRef.current();
  }, [agent.events]);

  /* 选中镜头失效(被删/未选)时回退到第一镜。 */
  useEffect(() => {
    const all = scenes.flatMap((s) => s.shots);
    if (all.length === 0) {
      if (selectedShotId !== null) setSelectedShotId(null);
      return;
    }
    if (!all.some((s) => s.id === selectedShotId)) {
      setSelectedShotId(all[0].id);
    }
  }, [scenes, selectedShotId]);

  /* 逐 story 记住选中的镜头(下次进 Shot 面回到这里)。 */
  useEffect(() => {
    if (!selectedShotId) return;
    try {
      window.localStorage.setItem(lastShotKey(storyId), selectedShotId);
    } catch {
      /* storage 不可用不影响使用。 */
    }
  }, [selectedShotId, storyId]);

  const selected = useMemo(() => {
    for (let si = 0; si < scenes.length; si++) {
      const idx = scenes[si].shots.findIndex((s) => s.id === selectedShotId);
      if (idx !== -1) {
        return {
          scene: scenes[si],
          shot: scenes[si].shots[idx],
          label: `${si + 1}.${idx + 1}`,
        };
      }
    }
    return null;
  }, [scenes, selectedShotId]);

  /** 有在途生成的镜头(追单格之外,条带缩略也标一个转圈)。 */
  const generatingShotIds = useMemo(
    () =>
      new Set(
        generation.tracked.filter((t) => !t.failure).map((t) => t.shotId)
      ),
    [generation.tracked]
  );

  /** 同一份数据的数组形态(时间线收 readonly string[])。 */
  const generatingShotIdList = useMemo(
    () => [...generatingShotIds],
    [generatingShotIds]
  );

  const failedShotIds = useMemo(
    () =>
      new Set(generation.tracked.filter((t) => t.failure).map((t) => t.shotId)),
    [generation.tracked]
  );

  /**
   * 画幅章:锁过就用锁的值(story.aspectRatio),没锁按首个视频版本的真实
   * 宽高反推(无内容默认 16:9)。乐观改本地 + 落库,失败回滚。
   */
  const inferredAspect = useMemo(
    () => boardAspectLabel(board.board),
    [board.board]
  );
  const [aspectOverride, setAspectOverride] = useState<string | null>(null);
  useEffect(() => setAspectOverride(null), [story?.aspectRatio]);
  const aspectLabel = aspectOverride ?? story?.aspectRatio ?? inferredAspect;

  const changeAspect = useCallback(
    (value: string) => {
      const previous = aspectOverride;
      setAspectOverride(value);
      void (async () => {
        try {
          /* story 级的写面归 story 路由(此前短暂另开过一条
             `POST /api/director/exports/render-lock`,已并进这里并删除)。 */
          const res = await fetch(`/api/director/stories/${storyId}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ aspectRatio: value }),
          });
          const payload = (await res.json()) as { success?: boolean };
          if (!payload.success) throw new Error('render lock failed');
          await board.reload();
        } catch {
          setAspectOverride(previous);
        }
      })();
    },
    [aspectOverride, board, storyId]
  );

  /** composer 工具行「风格」:写 story.styleId,规划层下一棒起按新风格出图。 */
  const t = useDirectorStudioT();
  const styleFailedText = t('composer.styleFailed');
  const changeStyle = useCallback(
    (styleId: string | null) => {
      void (async () => {
        try {
          const res = await fetch(`/api/director/stories/${storyId}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ styleId }),
          });
          const payload = (await res.json()) as { success?: boolean };
          if (!payload.success) throw new Error('style save failed');
          await board.reload();
        } catch {
          toast.error(styleFailedText);
        }
      })();
    },
    [board, storyId, styleFailedText]
  );

  /** 顶栏 Preview / Scene 行 ▶:开站内全屏预览层(不再强切 Timeline)。 */
  const startPreview = (fromShotId?: string) => {
    setPreviewSceneId(null);
    setPreviewFromShotId(fromShotId ?? null);
    setPreviewNonce((n) => n + 1);
    setPreviewOpen(true);
  };

  const openShot = (shotId: string) => {
    setSelectedShotId(shotId);
    setView('shot');
  };

  /**
   * 第一镜」三级取镜头 —— 此前是纯 setState,从 Timeline 切过去经常落在
   * 一个跟你刚才在看的东西无关的镜头上。
   */
  const changeView = (next: ViewKey) => {
    if (next === 'shot') {
      const all = scenes.flatMap((s) => s.shots);
      if (all.length > 0 && !all.some((s) => s.id === selectedShotId)) {
        let remembered: string | null = null;
        try {
          remembered = window.localStorage.getItem(lastShotKey(storyId));
        } catch {
          /* storage 不可用就直接回落第一镜。 */
        }
        const hit = remembered && all.some((s) => s.id === remembered);
        setSelectedShotId(hit ? remembered : all[0].id);
      }
    }
    setView(next);
  };

  /**
   * 六动作的唯一入口:Shot 视图底部动作条、时间线视频片段的 ⋮ 菜单
   * 都走这里。shotId 显式传入 —— 时间线上点的片段未必是当前选中镜头。
   */
  const runShotAction = (key: DirectorShotAction, shotId: string) => {
    if (productionActive && key !== 'grab') {
      toast.info('Stop the active production run before generating manually.');
      return;
    }
    const shot = scenes.flatMap((s) => s.shots).find((s) => s.id === shotId);
    if (!shot) return;
    setSelectedShotId(shotId);
    if (key === 'grab') {
      const active = shot.versions.find((v) => v.id === shot.activeVersionId);
      if (active?.type === 'video')
        setGrab({ url: active.resourceUrl, shotId });
      return;
    }
    if (key === 'dub') return; // 零后端,菜单项本身是禁用态。
    setAction(key);
  };

  /** 导出状态卡左侧那枚 40px 缩略(首个有画面的镜头)。 */
  const exportThumb = useMemo(() => {
    for (const scene of scenes) {
      for (const shot of scene.shots) {
        const url = shotThumbUrl(shot, 96);
        if (url) return url;
      }
    }
    return null;
  }, [scenes]);

  /*
   * 板还没回来 = **加载中**,不是"空项目"。此前首帧直接命中时间线空态
   * (「Add shots to the timeline to preview your video.」),打开一条有 30s
   */
  if (user && !board.board && !board.failed) {
    /* 与控制台同一层:fixed 覆盖整屏(编辑器本身就是覆盖层工作区)。 */
    return <DirectorStageLoading className="fixed inset-0 z-50" />;
  }

  return (
    <>
      <StudioShell
        storyId={storyId}
        catalog={studioCatalog}
        projection={{ board: board.board, entities: storyEntities.entities }}
        productionActive={productionActive}
        onShotAction={runShotAction}
        onOpenShot={openShot}
        onReload={reloadAll}
        onOpenScript={openScript}
        shotEditor={{
          timeline,
          productionActive,
          onTool: runShotAction,
          catalog,
          aspectRatioLock: story?.aspectRatio ?? null,
          generatingShotIds: generation.tracked
            .filter((job) => !job.failure)
            .map((job) => job.shotId),
          onSubmit: generation.submit,
          onAskAgent: (shotId, label, text) =>
            void agent.send(text, {
              references: [{ kind: 'shot', id: shotId, label }],
            }),
        }}
        onReference={(node, text, url) => {
          const identity =
            node.type === 'shot'
              ? node.ref.shotId
              : node.type === 'entity'
                ? node.ref.entityId
                : node.type === 'asset'
                  ? node.ref?.resourceId
                  : node.id;
          setComposerSeed({
            text,
            nonce: Date.now(),
            ...(identity && ['entity', 'shot'].includes(node.type)
              ? {
                  references: [
                    {
                      kind: node.type as 'entity' | 'shot',
                      id: identity,
                      label:
                        node.type === 'entity'
                          ? storyEntities.entities.find(
                              (entity) => entity.id === identity
                            )?.name || 'Asset'
                          : 'Shot',
                    },
                  ],
                }
              : node.type === 'asset' && identity?.startsWith('asset:')
                ? {
                    references: [
                      {
                        kind: 'asset' as const,
                        id: identity.slice(6),
                        label: node.data.title || 'Asset',
                      },
                    ],
                  }
                : {}),
            ...(url &&
            (node.type === 'entity' ||
              (node.type === 'asset' && node.data.mediaKind === 'image'))
              ? { attachments: [{ type: 'image' as const, url }] }
              : {}),
          });
        }}
        title={story?.title || DIRECTOR_UNTITLED}
        backHref={
          story?.projectId
            ? `/suite/director?projectId=${story.projectId}`
            : '/suite/director'
        }
        titleSlot={
          <DirectorTopbarProjectSwitch
            title={story?.title || DIRECTOR_UNTITLED}
            storyId={storyId}
            projectId={story?.projectId ?? null}
            onRenamed={() => void board.reload()}
          />
        }
        view={view}
        onViewChange={changeView}
        toolbar={{
          aspectLabel,
          onAspectChange: (value) => changeAspect(value),
          undoDisabled: !timeline.canUndo,
          onUndo: () => void timeline.undo(),
          redoDisabled: !timeline.canRedo,
          onRedo: () => void timeline.redo(),

          previewDisabled: false,
          onPreview: () => startPreview(),
          exportSlot: (
            <DirectorExportButton
              onPlaybackReview={(exportId) => setQualityTarget({ exportId })}
              storyId={storyId}
              aspectRatio={aspectLabel}
              thumbnailUrl={exportThumb}
            />
          ),
        }}
        production={
          story ? (
            <>
              <DirectorProductionRun
                board={board.board!}
                catalog={catalog}
                onChanged={reloadAll}
                onActiveChange={setProductionActive}
                entities={storyEntities.entities}
                onQualityReview={(exportId) => setQualityTarget({ exportId })}
              />
              {story.episodeNo !== null && !productionActive ? (
                <DirectorEpisodeProduction
                  board={board.board!}
                  clips={timeline.clips}
                  catalog={catalog}
                  agent={agent}
                />
              ) : null}
            </>
          ) : null
        }
        chatHeader={
          view === 'timeline' ? (
            <span>{t('editorAssistant.title')}</span>
          ) : (
            <DirectorConversationTabs
              conversations={visibleAgent.conversations}
              disabled={visibleAgent.sending || productionActive}
            />
          )
        }
        chatBody={
          story ? (
            <>
              {view === 'timeline' && !visibleAgent.events.length && (
                <p className="px-3 text-sm leading-6 text-white/75">
                  {t('editorAssistant.welcome')}
                </p>
              )}
              <DirectorChatMessages
                brief={
                  view === 'timeline' ||
                  story.episodeNo !== null ||
                  visibleAgent.conversations.sessions.find(
                    (s) => s.id === visibleAgent.conversations.selectedId
                  )?.isPrimary === false
                    ? ''
                    : story.brief
                }
                agent={visibleAgent}
                onOpenScript={openScript}
              />
            </>
          ) : board.failed ? (
            <p className="text-[13px] text-[#ff7a8a]">
              This project could not be loaded.
            </p>
          ) : null
        }
        chatFooter={
          action && selected && view !== 'timeline' && !productionActive ? (
            action === 'starting-frame' ? (
              <DirectorStartingFramePanel
                key={`${action}:${selected.shot.id}`}
                shot={selected.shot}
                sceneDescription={selected.scene.description}
                onSubmit={generation.submit}
                onClose={() => setAction(null)}
              />
            ) : (
              <DirectorActionPanel
                translate={(key, values) => t(`advancedPanel.${key}`, values)}
                key={`${action}:${selected.shot.id}`}
                action={action}
                shot={selected.shot}
                shotLabel={selected.label}
                sceneDescription={selected.scene.description}
                catalog={catalog}
                aspectRatioLock={story?.aspectRatio}
                onSubmit={generation.submit}
                onClose={() => setAction(null)}
              />
            )
          ) : (
            <DirectorComposer
              key={
                view === 'timeline'
                  ? directorEditorSessionId(storyId)
                  : (visibleAgent.conversations.selectedId ?? storyId)
              }
              conversationKey={
                view === 'timeline'
                  ? `${storyId}:${directorEditorSessionId(storyId)}`
                  : visibleAgent.conversations.sessions.find(
                        (s) => s.id === visibleAgent.conversations.selectedId
                      )?.isPrimary === false
                    ? `${storyId}:${visibleAgent.conversations.selectedId}`
                    : storyId
              }
              agent={visibleAgent}
              board={board.board}
              clips={timeline.clips}
              storyId={storyId}
              seed={
                view === 'timeline' ? undefined : (composerSeed ?? undefined)
              }
              styleId={story?.styleId ?? null}
              onStyleChange={view === 'timeline' ? undefined : changeStyle}
            />
          )
        }
      >
        {view === 'timeline' ? (
          <DirectorTimelineView
            board={board.board}
            /* 板的 API:素材面板的上传(文件 → 末尾场景新建镜头 → 落版本)
               与资源卡菜单的 `Add to scene ▸` 靠它。 */
            boardApi={board}
            timeline={timeline}
            /* clip 上的生成中叠层 —— 壳的 generation 环已有这份数据。 */
            generatingShotIds={generatingShotIdList}
            previewSignal={previewNonce}
            previewStartShotId={previewFromShotId}
            drawerMusicModel={catalog.music}
            onEditShot={openShot}
            onShotAction={runShotAction}

            onInsertShot={(shotId, where) => {
              const shot = scenes
                .flatMap((s) => s.shots)
                .find((s) => s.id === shotId);
              if (!shot) return;
              void board.createShot(shot.sceneId, {
                ...(where === 'before'
                  ? { beforeShotId: shotId }
                  : { afterShotId: shotId }),
              });
            }}
          />
        ) : view === 'scene' ? (

          <div className="relative flex h-full min-h-0 flex-1 overflow-hidden">
            <DirectorSceneView
              onPreviewScene={(sceneId) => {
                setPreviewSceneId(sceneId);
                setPreviewFromShotId(null);
                setPreviewOpen(true);
              }}
              board={board}
              onEditShot={openShot}
              generatingShotIds={generatingShotIds}
            />
            <DirectorRightPanel
              board={board}
              mode="scene"
              selectedShotId={selectedShotId}
              generation={generation}
              storyEntities={storyEntities}
              onGenerate={() => undefined}
            />
          </div>
        ) : (
          <div className="relative flex h-full min-h-0 flex-1 overflow-hidden">
            <DirectorShotView
              board={board}
              selectedShotId={selectedShotId}
              onSelectShot={setSelectedShotId}
              onBack={() => setView('scene')}
              onAction={(key) => {
                if (selectedShotId) runShotAction(key, selectedShotId);
              }}
              generatingShotIds={generatingShotIds}
              failedShotIds={failedShotIds}
            />
            <DirectorRightPanel
              board={board}
              mode="shot"
              selectedShotId={selectedShotId}
              generation={generation}
              storyEntities={storyEntities}
              onGenerate={() => {
                if (selectedShotId) runShotAction('recreate', selectedShotId);
              }}
              onCreateFrame={
                productionActive
                  ? undefined
                  : () => {
                      if (selectedShotId)
                        runShotAction('starting-frame', selectedShotId);
                    }
              }
            />
          </div>
        )}
      </StudioShell>

      <DirectorScriptDialog
        open={scriptOpen}
        onOpenChange={setScriptOpen}
        title={story?.title ?? ''}
        scenes={board.board?.scenes ?? []}
        projectId={story?.projectId}
      />
      <DirectorStandalonePreview
        filtersHidden={
          timeline.tracks?.find((t) => t.track === 'filters')?.hidden
        }
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        board={board.board}
        clips={timeline.clips}
        storyId={storyId}
        fromShotId={previewFromShotId}
        sceneId={previewSceneId}
        onPlaybackReview={() => {
          setPreviewOpen(false);
          setReviewTarget({ sceneId: previewSceneId });
        }}
      />
      <DirectorScenePlaybackReview
        open={reviewTarget !== null}
        onOpenChange={(open) => {
          if (!open) setReviewTarget(null);
        }}
        storyId={storyId}
        board={board.board}
        initialSceneId={reviewTarget?.sceneId}
        candidateExportId={reviewTarget?.exportId}
      />
      {board.board ? (
        <StudioQualityReview
          open={qualityTarget !== null}
          onOpenChange={(open) => {
            if (!open) setQualityTarget(null);
          }}
          board={board.board}
          candidateExportId={qualityTarget?.exportId}
          onChanged={reloadAll}
        />
      ) : null}

      {grab ? (
        <GrabFrameDialog
          url={grab.url}
          frameLabel="Add to shot"
          onFrame={(uploadedUrl) =>
            // 落版失败要让弹层报错(返回 false),不许静默关掉。
            board.addVersionFromUrl(grab.shotId, {
              type: 'image',
              resourceUrl: uploadedUrl,
              resourceMetadata: { mediaType: 'image' },
            })
          }
          onClose={() => setGrab(null)}
        />
      ) : null}
    </>
  );
}
