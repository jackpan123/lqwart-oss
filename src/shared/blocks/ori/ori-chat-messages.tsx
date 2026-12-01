'use client';

/**
 * Agent Ori 消息列(批③b):事件流 → 屏幕。
 *
 * 与 director/director-chat.tsx 是**同一套事件流的两份投影** —— 分组算法、
 * 折叠、贴底跟随、流式打字机的做法照它,但一行代码都不共用:那份还长着
 * Director 自己域里的东西(底部实时进度卡、成片评审卡、Credits Used 反馈
 * 行),抽公共层要连它一起动,这一批不碰。真正没有域概念的是**卡片**
 * (agent-chat/message-cards.tsx)与契约,那两层才是共用的。
 *
 * ## Ori 现在只产这几族
 *
 * `user_message` / `token` / 工序三件套(`tool_start` + `tool_end` +
 * `status`)/ `ui_block`(blockType 六种:`ask` 提问卡、`generation_summary`
 * 生成确认卡、`generation_submitted` 提交事件、`generation_starting` 缩略图砖、
 * `director_handoff` / `tool_handoff` 两张交接卡),外加一个**不渲染**的
 * `awaiting_user_input` —— 它只是回合终点标记,payload 里的账单这一屏用不上
 *
 * 认不出的族一律**静默跳过,绝不抛**:事件日志是历史,一条读不懂的旧记录
 * 不该让整条会话白屏(AGENT_EVENT_KINDS 那条「快照是全量 parse,写进词表外
 * 的 kind 整条读面 500」教训的同族)。`ui_block` 里认不出的 blockType 同理
 * —— 下一批往这个 kind 上挂新卡时,旧版前端的行为是「当它不存在」。
 *
 * ## 同一张提案卡只画一张、确认钮只出现在未提交的卡上
 *
 * 一次生成在事件流里留这几条 `ui_block`(靠 `proposalId` 配对):
 * - `generation_summary` 可能有**多条**(批⑦:「Change settings」改完表单,
 *   服务端重发一张同 proposalId 的新卡)—— 只画**最新**那张,旧的整条丢掉;
 * - `generation_starting`(砖)+ `generation_submitted`(jobId):确认之后
 *   服务端连落这两条(批⑦起 Ask / Auto 两种模式都这么落,不再看 `auto`)。
 *   提交事件把 jobId 交给同 proposalId 的那块砖;同时让那张 summary 画成
 *   丢掉的话卡上的参数与 prompt 就一起没了。确认钮只在**没有**提交事件的卡上
 *   出现:再点一次是资金级事故的入口。
 * - 只有提交事件、既没砖也没 summary(历史流里 payload 坏了)才退回画一张
 *   精简的已提交卡,至少让人知道这一单下了。
 *
 * ## 👍👎 反馈行
 *
 * 助手回复(含确认卡之后)底下都有 `Helpful / Not helpful` 28×28 两钮紧挨。
 * 复用 Director 的 FeedbackRow(落既有 /api/user/submit-feedback),按「一段连续的
 * 非用户条目」挂一行,账单合并该段内所有回合终点的 credits/breakdown。
 */
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { AlertTriangle, FileAudio, Loader2, Play } from 'lucide-react';
import { z } from 'zod';

import {
  AgentMarkdown,
  FeedbackRow,
  StepGroup,
  type AgentCreditLine,
} from '@/shared/blocks/agent-chat/message-cards';
import type { AgentChatApi } from '@/shared/blocks/agent-chat/types';
import { videoFrameUrl } from '@/shared/blocks/image-suite/asset-url';
import { ReferencePreviewLightbox } from '@/shared/blocks/image-suite/reference-preview-lightbox';
import {
  AgentAskBlock,
  AgentChatAttachment,
  AgentChatReference,
  type AgentEvent,
} from '@/shared/contracts/agent-chat';
import {
  OriDirectorHandoffBlock,
  OriGenerationStartingBlock,
  OriGenerationSubmittedBlock,
  OriGenerationSummaryBlock,
  OriToolHandoffBlock,
} from '@/shared/contracts/ori';

import {
  OriGenerationCard,
  OriGenerationSubmittedCard,
} from './ori-generation-card';
import {
  OriGenerationTile,
  type OriGenerationBridge,
} from './ori-generation-tile';
import {
  OriDirectorHandoffCard,
  OriToolHandoffCard,
} from './ori-handoff-cards';

/** 用户气泡正文收起时的高度上限(≈ 13px / leading-relaxed 的 4.7 行)。 */
const COLLAPSED_TEXT_MAX = 100;

/**
 * 收起态的底部渐隐。
 *
 * 用 mask 而不是「一层同色渐变盖上去」:气泡底是 `bg-white/[0.06]`,它叠在
 * 页面底色上的**合成色**没法用一个字面量写准(外层底色还可能换),猜一个
 * 近似值就是一条肉眼可见的横带。mask 与背景无关,永远对。
 */
const FADE_MASK = 'linear-gradient(to bottom, #000 62%, transparent 100%)';

type ChatItem = { key: string; seq: number } & (
  | {
      type: 'user';
      text: string;
      references: AgentChatReference[];
      attachments: AgentChatAttachment[];
    }
  | {
      type: 'assistant';
      text: string;
      /** 所属回合(服务端一个回合一个 messageId)—— 流式判据按它归一。 */
      messageId: string;
    }
  | { type: 'steps'; titles: string[]; error: boolean }
  | { type: 'ask'; block: AgentAskBlock }
  | {
      type: 'gen';
      block: OriGenerationSummaryBlock;
      /** 事件流里已有这张卡的提交事件 → 画成已提交态(卡体 + View)。 */
      submitted?: { jobId: string };
    }
  | { type: 'gen-submitted'; block: OriGenerationSubmittedBlock }
  | {
      type: 'gen-tile';
      block: OriGenerationStartingBlock;
      /** 提交事件到了才有;缺席画占位。 */
      jobId?: string;
    }
  | { type: 'director-handoff'; block: OriDirectorHandoffBlock }
  | { type: 'tool-handoff'; block: OriToolHandoffBlock }
);

/** 事件 payload 是 unknown —— 逐个字段收口,不整体断言。 */
function payloadOf(event: AgentEvent): Record<string, unknown> {
  const payload = event.payload;
  return payload && typeof payload === 'object'
    ? (payload as Record<string, unknown>)
    : {};
}

function textOf(event: AgentEvent): string {
  const text = payloadOf(event).text;
  return typeof text === 'string' ? text : '';
}

/** 工序事件的标题与错误态(三种工序事件共用同一条规则)。 */
function stepTitleOf(event: AgentEvent): { title: string; error: boolean } {
  const payload = payloadOf(event);
  /*
   * Ori 的 tool_start payload 是**扁的** `{ tool, title }`,Director 那边是
   * `{ progress: { title } }`。两种形状都收:写入方哪天对齐成另一种,这里
   * 不会安静地取到空标题、把整步跳掉(空标题是要 continue 的)。
   */
  const flat = typeof payload.title === 'string' ? payload.title : '';
  const progress = payload.progress;
  const nested =
    progress && typeof progress === 'object'
      ? (progress as { title?: unknown }).title
      : undefined;
  return {
    title: flat || (typeof nested === 'string' ? nested : ''),
    error: payload.error === true,
  };
}

/**
 * 预扫一遍:每个提案的提交 jobId,以及每个提案**最新**那张 summary 的 seq
 * (见头注「同一张提案卡只画一张」)。
 *
 * 这一遍**不做 zod 全量 parse**:配对只需要 proposalId / jobId,而一条 payload
 * 因为别的字段脏掉解析不过时,配对本身仍然成立 —— 用全量 parse 当过滤器,
 * 会让那种情况退化成「确认钮又回来了」。
 */
function scanProposals(events: AgentEvent[]): {
  jobByProposal: Map<string, string>;
  latestSummarySeq: Map<string, number>;
} {
  const jobByProposal = new Map<string, string>();
  const latestSummarySeq = new Map<string, number>();
  for (const event of events) {
    if (event.kind !== 'ui_block') continue;
    const payload = payloadOf(event);
    if (typeof payload.proposalId !== 'string') continue;
    if (payload.blockType === 'generation_submitted') {
      jobByProposal.set(
        payload.proposalId,
        typeof payload.jobId === 'string' ? payload.jobId : ''
      );
    } else if (payload.blockType === 'generation_summary') {
      /* 事件按 seq 升序,后写的覆盖前写的 = 最新那张。 */
      latestSummarySeq.set(payload.proposalId, event.seq);
    }
  }
  return { jobByProposal, latestSummarySeq };
}

function itemsFromEvents(events: AgentEvent[]): ChatItem[] {
  const items: ChatItem[] = [];
  const { jobByProposal, latestSummarySeq } = scanProposals(events);
  let assistantKey: string | null = null;
  /*
   * 隐藏消息(自动接力那条)不进流,但它仍然是**回合边界** —— 不断开的话
   * 跨回合的工序会并进上一组。Ori 的回合引擎目前还不发接力消息,这一分支
   * 是给它预留的,顺手也挡住任何别处塞进来的 hidden。
   */
  let breakSteps = false;
  /** 还没配到 tool_end 的 tool_start 标题计数(见 tool_end 分支)。 */
  const openSteps = new Map<string, number>();
  /** 砖,按 proposalId 记着,等提交事件来交 jobId。 */
  const tilesByProposal = new Map<
    string,
    Extract<ChatItem, { type: 'gen-tile' }>
  >();

  for (const event of events) {
    if (event.kind === 'user_message') {
      const payload = payloadOf(event);
      if (payload.hidden === true) {
        breakSteps = true;
        continue;
      }
      assistantKey = null;
      openSteps.clear();
      /* 一条脏 payload 只让这条消息少一行引用/附件,不该炸掉整条会话。 */
      const references = z
        .array(AgentChatReference)
        .catch([])
        .parse(payload.references ?? []);
      const attachments = z
        .array(AgentChatAttachment)
        .catch([])
        .parse(payload.attachments ?? []);
      items.push({
        type: 'user',
        key: `u${event.seq}`,
        seq: event.seq,
        text: textOf(event),
        references,
        attachments,
      });
    } else if (event.kind === 'token') {
      /* 服务端按一句话量级(agent-token-flush)切块落 token —— 同一 messageId
         连着的块归并成一段正文,否则一条回复会被切成几十个 markdown 块各自
         排版。 */
      const groupKey = event.messageId ?? `m${event.seq}`;
      const last = items[items.length - 1];
      if (assistantKey === groupKey && last?.type === 'assistant') {
        last.text += textOf(event);
      } else {
        assistantKey = groupKey;
        items.push({
          type: 'assistant',
          key: `a${event.seq}`,
          seq: event.seq,
          text: textOf(event),
          messageId: groupKey,
        });
      }
    } else if (
      event.kind === 'tool_start' ||
      event.kind === 'tool_end' ||
      event.kind === 'status'
    ) {
      const { title, error: isError } = stepTitleOf(event);
      if (!title) continue;
      if (event.kind === 'tool_end') {
        /*
         * tool_end 的 title 就是它那条 tool_start 的**原值**(服务端按
         * toolCallId 查表回填)。照单渲染的话每个工具都会在组里出现两遍同名
         * 行,收起态那一行还永远是刚结束那步的重复。所以配得上的 tool_end
         * 只当收尾信号、不占行;配不上的(历史只剩下半截)才自己占一行 ——
         * 宁可多一行,也不要整步凭空消失。
         */
        const open = openSteps.get(title) ?? 0;
        if (open > 0) {
          openSteps.set(title, open - 1);
          continue;
        }
      } else if (event.kind === 'tool_start') {
        openSteps.set(title, (openSteps.get(title) ?? 0) + 1);
      }
      assistantKey = null;
      const last = items[items.length - 1];
      /* 错误态自成一组:折进正常工序里就等于把失败藏起来。 */
      if (!breakSteps && last?.type === 'steps' && last.error === isError) {
        last.titles.push(title);
      } else {
        breakSteps = false;
        items.push({
          type: 'steps',
          key: `s${event.seq}`,
          seq: event.seq,
          titles: [title],
          error: isError,
        });
      }
    } else if (event.kind === 'ui_block') {
      /*
       * 先按 blockType 分流,再各自 safeParse。形状不合契约就整条跳过 ——
       * 认不出的 blockType 也走这条路径:当它不存在,而不是崩掉整条会话。
       */
      const blockType = payloadOf(event).blockType;

      if (blockType === 'generation_summary') {
        const parsed = OriGenerationSummaryBlock.safeParse(event.payload);
        if (!parsed.success) continue;
        /* 同 proposalId 只画最新那张(改设置会重发卡);旧的整条丢掉。 */
        if (latestSummarySeq.get(parsed.data.proposalId) !== event.seq) {
          continue;
        }
        assistantKey = null;
        const jobId = jobByProposal.get(parsed.data.proposalId);
        items.push({
          type: 'gen',
          key: `g${event.seq}`,
          seq: event.seq,
          block: parsed.data,
          /* 已提交 → 卡画成已提交态(卡体 + View),确认钮不再出现。jobId
             为空串(提交事件 payload 坏了)也算已提交:钮绝不能回来。 */
          ...(jobId !== undefined ? { submitted: { jobId } } : {}),
        });
        continue;
      }

      if (blockType === 'director_handoff') {
        const parsed = OriDirectorHandoffBlock.safeParse(event.payload);
        if (!parsed.success) continue;
        assistantKey = null;
        items.push({
          type: 'director-handoff',
          key: `h${event.seq}`,
          seq: event.seq,
          block: parsed.data,
        });
        continue;
      }

      if (blockType === 'tool_handoff') {
        const parsed = OriToolHandoffBlock.safeParse(event.payload);
        if (!parsed.success) continue;
        assistantKey = null;
        items.push({
          type: 'tool-handoff',
          key: `h${event.seq}`,
          seq: event.seq,
          block: parsed.data,
        });
        continue;
      }

      if (blockType === 'generation_starting') {
        const parsed = OriGenerationStartingBlock.safeParse(event.payload);
        if (!parsed.success) continue;
        assistantKey = null;
        const tile: Extract<ChatItem, { type: 'gen-tile' }> = {
          type: 'gen-tile',
          key: `t${event.seq}`,
          seq: event.seq,
          block: parsed.data,
        };
        tilesByProposal.set(parsed.data.proposalId, tile);
        items.push(tile);
        continue;
      }

      if (blockType === 'generation_submitted') {
        const parsed = OriGenerationSubmittedBlock.safeParse(event.payload);
        if (!parsed.success) continue;
        /* 把 jobId 交给砖(Ask / Auto 两种模式批⑦起都落砖,不再看 `auto`)。
           砖是就地改的同一个对象,items 里那条引用跟着变。 */
        const tile = tilesByProposal.get(parsed.data.proposalId);
        if (tile) {
          tile.jobId = parsed.data.jobId;
          continue;
        }
        /* 没砖但有 summary:那张 summary 已经画成已提交态,这里不再另起一张。 */
        if (latestSummarySeq.has(parsed.data.proposalId)) continue;
        assistantKey = null;
        items.push({
          type: 'gen-submitted',
          key: `j${event.seq}`,
          seq: event.seq,
          block: parsed.data,
        });
        continue;
      }

      const parsed = AgentAskBlock.safeParse(event.payload);
      if (!parsed.success) continue;
      assistantKey = null;
      items.push({
        type: 'ask',
        key: `q${event.seq}`,
        seq: event.seq,
        block: parsed.data,
      });
    }
    /* awaiting_user_input 与其余族:不渲染。 */
  }
  return items;
}

/** 引用 pill(外层 inline-flex + 内层 truncate —— ellipsis 对 flex 容器不
    生效,必须落在普通 span 上)。 */
function MentionPill({ label }: { label: string }) {
  return (
    <span className="mx-0.5 inline-flex h-[20px] max-w-[180px] items-center rounded-[5px] bg-white/[0.1] px-1.5 align-middle text-[12px] text-[#d5d7da]">
      <span className="truncate">@{label}</span>
    </span>
  );
}

/**
 * 正文里的 `@label` 就地换成 pill,并把**没出现在正文里**的引用挑出来。
 *
 * 关键事实:composer 发的 text 来自 `editor.getText()`,而 mention 节点的
 * `renderText` 返回 `@label` —— 正文**已经**带着引用文本了。所以「气泡上方
 * 排一行 pill」不能无条件做,那会让每个引用显示两遍(Director 那边的对抗
 * 审查实锤,就是这么修的)。这里的分工:能就地换的就地换,换不掉的(用户
 * 把 @词删了、或引用来自别处)才排到气泡上方那一行 —— 一个不丢,也一个不重。
 */
function splitMentions(
  text: string,
  references: AgentChatReference[]
): { nodes: ReactNode; missing: string[] } {
  if (references.length === 0) return { nodes: text, missing: [] };
  /* 长标签优先:短标签是长标签前缀时(「Bag」/「Bag Hero」),先匹配短的
     会把长的切成两半。 */
  const labels = Array.from(new Set(references.map((r) => r.label))).sort(
    (a, b) => b.length - a.length
  );
  const pattern = labels
    .map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
  const matcher = new RegExp(`@(?:${pattern})`, 'g');
  const parts: ReactNode[] = [];
  const seen = new Set<string>();
  let cursor = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = matcher.exec(text)) !== null) {
    if (match.index > cursor) parts.push(text.slice(cursor, match.index));
    const label = match[0].slice(1);
    seen.add(label);
    parts.push(<MentionPill key={`m${key++}`} label={label} />);
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return {
    nodes: parts.length > 0 ? parts : text,
    missing: labels.filter((label) => !seen.has(label)),
  };
}

/**
 * 附件缩略图(图 90 方 / 视频 160×90 / 音频 90 砖)。
 *
 * 视频**不摆 `<video>`**:2026-08-17 线上实测,一屏几十个
 * `<video preload="metadata">` 会各自去拉**整段** mp4,全部卡在
 * readyState=0,屏幕上是一片黑格(asset-url.ts 的 videoFrameUrl 头注记的就
 * 是这一次)。走边缘取帧,一格只回一张几十 KB 的 jpeg。
 */
function AttachmentThumb({
  attachment,
  onPreview,
}: {
  attachment: AgentChatAttachment;
  onPreview?: () => void;
}): ReactElement {
  const frame =
    attachment.type === 'video' ? videoFrameUrl(attachment.url, 320) : '';
  /*
   * 取帧端点只认自己账户下的源,别的域 videoFrameUrl 原样返回 —— 那时把
   * mp4 塞进 `<img>` 就是一张必然破的图。这种情况(以及取帧真 400)退到
   * 图标砖:不好看,但不是坏图。
   */
  const [frameBroken, setFrameBroken] = useState(frame === attachment.url);
  const label = attachment.name ?? attachment.type;

  const shell =
    'relative flex shrink-0 items-center justify-center overflow-hidden rounded-[10px] border border-white/[0.06] bg-white/[0.04] transition-opacity hover:opacity-85';

  if (attachment.type === 'image') {
    return (
      <button
        type="button"
        aria-label={`Preview ${label}`}
        onClick={onPreview}
        title={label}
        className={`${shell} size-[90px]`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={attachment.url}
          alt={label}
          className="size-full object-cover"
        />
      </button>
    );
  }

  if (attachment.type === 'video') {
    return (
      <a
        href={attachment.url}
        target="_blank"
        rel="noreferrer"
        title={label}
        className={`${shell} h-[90px] w-[160px]`}
      >
        {frameBroken ? (
          <Play size={16} className="text-[#8a9095]" />
        ) : (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={frame}
              alt={label}
              onError={() => setFrameBroken(true)}
              className="size-full object-cover"
            />
            <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <span className="flex size-7 items-center justify-center rounded-full bg-black/55 text-white">
                <Play size={12} />
              </span>
            </span>
          </>
        )}
      </a>
    );
  }

  return (
    <a
      href={attachment.url}
      target="_blank"
      rel="noreferrer"
      title={label}
      className={`${shell} size-[90px] flex-col gap-1.5 px-2`}
    >
      <FileAudio size={18} className="text-[#8a9095]" />
      <span className="w-full truncate text-center text-[11px] text-[#8a9095]">
        {label}
      </span>
    </a>
  );
}

/** 用户消息:引用 pill 行 + 附件缩略图行 + 右对齐气泡(长正文可收起)。 */
function UserMessage({
  text,
  references,
  attachments,
}: {
  text: string;
  references: AgentChatReference[];
  attachments: AgentChatAttachment[];
}): ReactElement {
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const imageUrls = attachments
    .filter((attachment) => attachment.type === 'image')
    .map((attachment) => attachment.url);
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const { nodes, missing } = useMemo(
    () => splitMentions(text, references),
    [text, references]
  );

  /*
   * 「长到该给 Expand 了没有」只能量,不能按字数猜:同样 200 字符,一行 CJK
   * 与一行英文差着一倍行数,栏宽还随窗口变。量的就是被 `max-height` 裁着的
   * 那个元素本身 —— scrollHeight 给的是内容全高,不受裁剪影响。
   */
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const measure = () => {
      /* 4px 容差:行高取整会让「刚好一屏」的正文多出零点几像素。 */
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setOverflowing(el.scrollHeight > COLLAPSED_TEXT_MAX + 4);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    /* 栏宽变了行数就变 —— 拖宽左栏后 Expand 该消失就得消失。 */
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text]);

  const collapsed = overflowing && !expanded;

  return (
    <div className="flex flex-col items-end gap-1.5">
      <ReferencePreviewLightbox
        fullScreen
        refs={imageUrls}
        index={previewIndex}
        onIndexChange={setPreviewIndex}
      />
      {missing.length > 0 ? (
        <div className="flex max-w-[85%] flex-wrap justify-end gap-1">
          {missing.map((label) => (
            <MentionPill key={label} label={label} />
          ))}
        </div>
      ) : null}

      {attachments.length > 0 ? (
        <div className="flex max-w-[85%] flex-wrap justify-end gap-1.5">
          {attachments.map((attachment) => (
            <AttachmentThumb
              key={attachment.url}
              attachment={attachment}
              onPreview={() =>
                setPreviewIndex(imageUrls.indexOf(attachment.url))
              }
            />
          ))}
        </div>
      ) : null}

      {/* 只有附件、没有正文也发得出去(composer 允许)—— 那时不摆一个空气泡。 */}
      {text ? (
        <div className="max-w-[80%] rounded-[12px] border border-[rgba(214,225,255,0.02)] bg-[#1b1d1f] px-4 py-3 text-[14px] leading-[22px] text-[#edeef0]">
          <div
            ref={bodyRef}
            style={
              collapsed
                ? {
                    maxHeight: COLLAPSED_TEXT_MAX,
                    overflow: 'hidden',
                    maskImage: FADE_MASK,
                    WebkitMaskImage: FADE_MASK,
                  }
                : undefined
            }
            className="[overflow-wrap:anywhere] whitespace-pre-wrap"
          >
            {nodes}
          </div>
          {overflowing ? (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="mt-2 inline-flex h-6 cursor-pointer items-center rounded-[6px] border border-white/95 px-3.5 text-[11px] font-medium text-white/95 transition-colors hover:bg-white/10"
            >
              {expanded ? 'Collapse' : 'Expand'}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * 提问卡(`ui_block` / blockType='ask')。
 *
 * 回答**不新增端点**:以一条普通用户消息发出去、带上 `answersAskId`,服务端
 * 落进 payload,客户端据此把卡标成已答。
 *
 * 答案文本写成 `Q: …\nA: …` 而不是裸选项标签 —— 因为 `ui_block` **不进 LLM
 * 历史**(ori-agent-turn.ts 的 historyFromEvents 只取 user_message 与
 * token)。只发一句「Blue」的话,模型下一轮根本看不到自己问过什么,等于对着
 * 一个孤零零的词猜上下文。Director 那边同样处理。
 */
function OriAskCard({
  block,
  answered,
  /** 已答 / 回合在跑 / 卡已过期:整卡不可点(只有「已答」那种才置灰)。 */
  locked,
  onAnswer,
}: {
  block: AgentAskBlock;
  answered: boolean;
  locked: boolean;
  onAnswer: (answer: string) => void;
}): ReactElement {
  const [custom, setCustom] = useState('');

  const answer = (value: string) => {
    if (locked) return;
    const trimmed = value.trim();
    if (!trimmed) return;
    onAnswer(`Q: ${block.question}\nA: ${trimmed}`);
  };

  return (
    <div
      className={`flex w-full flex-col gap-2 rounded-[14px] border border-white/[0.06] bg-[#101112] py-2.5 ${
        answered ? 'opacity-55' : ''
      }`}
    >
      <p className="px-4 text-[13px] leading-5 font-medium text-white">
        {block.question}
      </p>

      <div className="flex w-full flex-col gap-1 px-2">
        {block.options.map((option, index) => (
          <button
            key={`${option.label}:${index}`}
            type="button"
            disabled={locked}
            onClick={() => answer(option.label)}
            className={`flex w-full items-start gap-2.5 rounded-[10px] px-2 py-2 text-left transition-colors ${
              locked ? 'cursor-default' : 'cursor-pointer hover:bg-white/[0.06]'
            }`}
          >
            <span className="mt-px flex size-5 shrink-0 items-center justify-center rounded-[6px] border border-white/[0.12] bg-white/[0.04] text-[11px] font-medium text-[#8a9095]">
              {index + 1}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] leading-5 text-[#edeef0]">
                {option.label}
                {option.recommended ? (
                  <span className="ml-1.5 align-middle text-[11px] text-[#fb23c2]">
                    recommended
                  </span>
                ) : null}
              </span>
              {option.description ? (
                <span className="mt-0.5 block text-[12px] leading-[18px] text-[#8a9095]">
                  {option.description}
                </span>
              ) : null}
            </span>
          </button>
        ))}
      </div>

      {block.allowCustom || block.allowSkip ? (
        <div className="flex w-full items-center gap-2 px-4 pt-0.5">
          {block.allowCustom ? (
            <input
              value={custom}
              disabled={locked}
              onChange={(event) => setCustom(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return;
                event.preventDefault();
                answer(custom);
              }}
              placeholder="Custom…"
              aria-label="Answer in your own words"
              className="h-8 min-w-0 flex-1 rounded-[8px] border border-white/[0.08] bg-white/[0.03] px-2.5 text-[12px] text-white transition-colors outline-none placeholder:text-[#6f7479] focus:border-white/[0.18] disabled:cursor-not-allowed disabled:opacity-60"
            />
          ) : (
            <span className="flex-1" />
          )}
          {block.allowSkip ? (
            <button
              type="button"
              disabled={locked}
              onClick={() =>
                answer('You decide — go with whatever you think fits best.')
              }
              className="flex h-8 shrink-0 cursor-pointer items-center rounded-[8px] px-3 text-[12px] font-medium text-[#b0b4ba] transition-colors hover:bg-white/[0.06] hover:text-white disabled:cursor-default disabled:opacity-50"
            >
              Skip
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** 回合在跑时列尾那一行。停止按过之后换句实话:手上这一步是停不掉的。 */
function PendingRow({ stopped }: { stopped: boolean }): ReactElement {
  return (
    <div
      role="status"
      className="flex items-center gap-1.5 text-[12px] text-[#8a9095]"
    >
      <Loader2 size={11} className="shrink-0 animate-spin" />
      <span>
        {stopped ? 'Wrapping up this step, then stopping…' : 'Ori is working…'}
      </span>
    </div>
  );
}

export function OriChatMessages({
  agent,
  leading,
  sessionId,
  bridge,
}: {
  agent: AgentChatApi;
  /** 列表最前的插槽(不传就什么都不渲染)。 */
  leading?: ReactNode;
  /**
   * 砖 / 追单卡的在飞与终态上报(批⑥右栏在途格)。消息列只透传,不看内容:
   * 它不知道右栏存在,也不该知道。
   */
  bridge?: OriGenerationBridge;
  /**
   * 当前会话 id —— 生成确认卡要拿它打 confirm 端点。
   *
   * 可选是因为宿主在懒创建期(还没发第一条消息)手上就是 null,而那一刻
   * 事件流里也不可能有提案卡。真缺席时确认钮会置灰并说明原因,不会摆一颗
   * 点下去只会 404 的钮。
   */
  sessionId?: string;
}): ReactElement {
  const items = useMemo(() => itemsFromEvents(agent.events), [agent.events]);
  const bottomRef = useRef<HTMLDivElement>(null);
  /**
   * 确认卡提交后的贴底触发键。
   *
   * 下面那个贴底 effect 的触发键是「内容总字数 / 条数」,而确认卡切成追单格
   * 时两者都没变 —— 卡却长高了,底部的输入区会被顶出视口。这个计数器让那次
   * 布局变化也能走一遍跟随判定。
   */
  const [submitTick, setSubmitTick] = useState(0);

  /**
   * 提问卡的两个状态。
   *
   * - `answered`:这张卡真被答过 —— 卡自带的 `answered`,或事件流里出现了带
   *   `answersAskId` 的用户消息。置灰。
   * - `stale`:卡出现之后用户又说了别的话。提问卡是回合终点,后面任何一条
   *   人说的话都意味着这张卡已经过去了 —— 再点它只会把一个陈旧问题重新问一
   *   遍(Director 那边的审查实锤)。这种**不置灰**(它没被答过,置灰是在说
   *   谎),只是不可点。
   *
   * 接力那条隐藏消息不是人说的话,不参与判定。
   */
  const askState = useMemo(() => {
    const answered = new Set<string>();
    const stale = new Set<string>();
    let open: string[] = [];
    for (const event of agent.events) {
      if (event.kind === 'ui_block') {
        const askId = payloadOf(event).askId;
        if (typeof askId === 'string') open.push(askId);
      } else if (event.kind === 'user_message') {
        const payload = payloadOf(event);
        if (payload.hidden === true) continue;
        const marked = payload.answersAskId;
        if (typeof marked === 'string') answered.add(marked);
        for (const askId of open) stale.add(askId);
        open = [];
      }
    }
    return { answered, stale };
  }, [agent.events]);

  /*
   * 正在流式的回合 = sending 期间流尾那条 assistant 的 messageId。
   *
   * 不用「是不是最后一条 item」:sending 翻 true 到本回合第一条事件落地之间
   * 有 ~1.2s 空窗,那段时间尾部还是**上一回合**的正文,会被画成正在打字。
   * 已经落过终点事件的回合也一律不算在流(收尾了就该按 markdown 排版)。
   */
  const streamingMessageId = useMemo(() => {
    if (!agent.sending) return null;
    const finished = new Set(
      agent.events
        .filter((e) => e.kind === 'awaiting_user_input' && e.messageId)
        .map((e) => e.messageId as string)
    );
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i];
      if (item.type === 'user') return null; // 新回合开了,还没吐字
      if (item.type === 'assistant') {
        return finished.has(item.messageId) ? null : item.messageId;
      }
    }
    return null;
  }, [agent.sending, agent.events, items]);

  /*
   * 贴底纪律(Director 那边审查实锤的两条,这里同样适用):
   * - 触发键是**内容总字数**,不是条数 —— 流式文本在同一段里长,条数不变;
   * - 只滚**最近的可滚祖先**,且仅当用户本来就在底部附近:上翻读旧消息时被
   *   抢滚动比不跟随更烦人,`scrollIntoView` 更是会连页面一起拽。
   */
  const totalChars = useMemo(
    () =>
      items.reduce(
        (sum, item) =>
          sum +
          (item.type === 'user' || item.type === 'assistant'
            ? item.text.length
            : item.type === 'steps'
              ? item.titles.length * 24
              : 24),
        0
      ),
    [items]
  );
  /**
   * 「用户自己刚说了话」与「刚打开这条会话」要**无条件**贴底。
   *
   * 上面那条「离底 160px 内才跟随」是给流式增长用的,对这两种情形不成立 ——
   * 生产实测(2026-08-31 首验)两个现场:
   * - 上一轮留下一张很长的提问卡、视图停在顶部,答完之后自己的回答与新回复
   *   全落在屏幕外,看上去像「点了没反应」;
   * - 深链进一条已有会话,停在第一条,得手动滚到底才看得到最新的。
   */
  const userTurns = useMemo(
    () => items.filter((item) => item.type === 'user').length,
    [items]
  );
  const lastUserTurnsRef = useRef(userTurns);
  /**
   * 首次装到内容的哨兵。它按实例存活,所以面板必须**按 sessionId 给本组件
   * 换 key**(ori-chat-panel.tsx 已这么做);不换 key 的话切到另一条会话时
   * 哨兵还是 true,新会话就不会贴底了。
   */
  const landedRef = useRef(false);

  useEffect(() => {
    const anchor = bottomRef.current;
    if (!anchor) return;
    let parent: HTMLElement | null = anchor.parentElement;
    while (parent && parent.scrollHeight <= parent.clientHeight) {
      parent = parent.parentElement;
    }
    if (!parent) return;

    const spoke = userTurns > lastUserTurnsRef.current;
    lastUserTurnsRef.current = userTurns;

    const firstLanding = !landedRef.current && items.length > 0;
    if (firstLanding) landedRef.current = true;

    if (firstLanding || spoke) {
      parent.scrollTop = parent.scrollHeight;
      return;
    }
    const distance =
      parent.scrollHeight - parent.scrollTop - parent.clientHeight;
    if (distance < 160) parent.scrollTop = parent.scrollHeight;
  }, [totalChars, agent.sending, userTurns, items.length, submitTick]);

  /*
   * 之后一行,确认卡之后也有)。账单按段合并:段内所有回合终点事件
   * (awaiting_user_input,含接力各棒)的 credits / breakdown 相加 —— 接力是
   * 我们的实现细节,用户看到的是一段回复。正在流式的那一段置灰。
   */
  const feedbackAfter = useMemo(() => {
    const map = new Map<
      string,
      {
        messageKey: string;
        locked: boolean;
        credits?: number;
        breakdown: AgentCreditLine[];
      }
    >();
    const settles = agent.events.filter(
      (e) => e.kind === 'awaiting_user_input'
    );
    let runStart = -1;
    let runStartSeq = 0;
    for (let i = 0; i <= items.length; i++) {
      const item = items[i];
      const boundary = i === items.length || item.type === 'user';
      if (!boundary) {
        if (runStart === -1) runStart = i;
        continue;
      }
      if (runStart !== -1) {
        const last = items[i - 1];
        const endSeq = item ? item.seq : Number.POSITIVE_INFINITY;
        let credits = 0;
        let charged = false;
        const breakdown: AgentCreditLine[] = [];
        for (const e of settles) {
          if (e.seq <= runStartSeq || e.seq >= endSeq) continue;
          const payload = payloadOf(e);
          if (payload.charged === true && typeof payload.credits === 'number') {
            charged = true;
            credits += payload.credits;
          }
          if (Array.isArray(payload.breakdown)) {
            for (const row of payload.breakdown as unknown[]) {
              if (!row || typeof row !== 'object') continue;
              const line = row as { label?: unknown; credits?: unknown };
              if (typeof line.label !== 'string') continue;
              if (typeof line.credits !== 'number') continue;
              breakdown.push({ label: line.label, credits: line.credits });
            }
          }
        }
        let messageKey = last.key;
        for (let j = i - 1; j >= runStart; j--) {
          const it = items[j];
          if (it.type === 'assistant') {
            messageKey = it.messageId;
            break;
          }
        }
        map.set(last.key, {
          messageKey,
          locked: i === items.length && agent.sending,
          credits: charged ? credits : undefined,
          breakdown,
        });
        runStart = -1;
      }
      if (item) runStartSeq = item.seq;
    }
    return map;
  }, [agent.events, agent.sending, items]);

  /** 单条条目的画法(与反馈行分离,好在每条后面按需补一行)。 */
  const renderItem = (item: ChatItem): ReactNode =>
    item.type === 'user' ? (
      <UserMessage
        key={item.key}
        text={item.text}
        references={item.references}
        attachments={item.attachments}
      />
    ) : item.type === 'assistant' ? (
      <div key={item.key} className="max-w-[92%]">
        <AgentMarkdown
          text={item.text}
          streaming={streamingMessageId === item.messageId}
        />
      </div>
    ) : item.type === 'ask' ? (

      item.block.answered === true ||
      askState.answered.has(item.block.askId) ? null : (
        <OriAskCard
          key={item.key}
          block={item.block}
          /* 能画出来的都是没答过的(答过的上面已经 null 掉)。 */
          answered={false}
          /* 点下去到卡被标成已答之间不需要本地锁:answer() 在同一次点击里
               同步把 sending 翻真,React 批到同一帧,中间没有能连点的空窗。 */
          locked={askState.stale.has(item.block.askId) || agent.sending}
          onAnswer={(text) => void agent.answer(item.block.askId, text)}
        />
      )
    ) : item.type === 'gen' ? (
      <OriGenerationCard
        key={item.key}
        block={item.block}
        /* 宿主还没把 sessionId 传下来时给空串:卡自己据此把确认钮置灰
               并说明原因,而不是往 /api/ori/sessions//… 打一发必然 404。 */
        sessionId={sessionId ?? ''}
        submitted={item.submitted}
        onSubmitted={() => setSubmitTick((n) => n + 1)}
        bridge={bridge}
      />
    ) : item.type === 'gen-submitted' ? (
      <OriGenerationSubmittedCard
        key={item.key}
        block={item.block}
        bridge={bridge}
      />
    ) : item.type === 'director-handoff' ? (
      <OriDirectorHandoffCard key={item.key} block={item.block} />
    ) : item.type === 'tool-handoff' ? (
      <OriToolHandoffCard key={item.key} block={item.block} />
    ) : item.type === 'gen-tile' ? (
      <OriGenerationTile
        key={item.key}
        block={item.block}
        jobId={item.jobId}
        onSubmitted={bridge?.onSubmitted}
        onSettled={bridge?.onSettled}
      />
    ) : item.error ? (
      <div
        key={item.key}
        className="flex flex-col gap-1 text-[12px] text-[#ff7a8a]"
      >
        {item.titles.map((title, i) => (
          <p key={`${item.key}:${i}`} className="flex items-start gap-1.5">
            <AlertTriangle size={11} className="mt-0.5 shrink-0" />
            <span className="min-w-0">{title}</span>
          </p>
        ))}
      </div>
    ) : (
      <StepGroup key={item.key} titles={item.titles} />
    );

  return (
    <div className="flex flex-col gap-4">
      {leading}
      {items.map((item) => (
        <Fragment key={item.key}>
          {renderItem(item)}
          {feedbackAfter.get(item.key) ? (
            <FeedbackRow
              messageKey={feedbackAfter.get(item.key)!.messageKey}
              locked={feedbackAfter.get(item.key)!.locked}
              creditsUsed={feedbackAfter.get(item.key)!.credits}
              breakdown={feedbackAfter.get(item.key)!.breakdown}
              agentLabel="Agent Ori"
              surfaceLabel="Agent Ori"
            />
          ) : null}
        </Fragment>
      ))}
      {agent.sending ? <PendingRow stopped={agent.relayStopped} /> : null}
      <div ref={bottomRef} />
    </div>
  );
}
