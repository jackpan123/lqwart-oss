'use client';

/**
 * Director 示例项目壳(P7):/suite/director/example/[slug] 的只读编辑器。
 *
 * 外壳交给 DirectorConsoleFrame(覆盖层 + 可拖宽聊天列 + 编辑器 tab 栏),
 * 顶部横幅(DirectorExampleBanner)+ 输入区半透明禁用(placeholder 与真
 * 图片九宫格、音频卡、成片卡带 Download);编辑器列 = 真编辑器三视图。
 *
 * 实现:复用 DirectorTimelineView / SceneView / ShotView / RightPanel,
 * 数据喂静态种子、mutator 全部 no-op(编辑锁的实质);不落库、不建 API。
 */
import { useMemo, useState } from 'react';
import { ArrowUp, Upload } from 'lucide-react';

import {
  AgentMarkdown,
  DocCard,
  FeedbackRow,
  MediaGroupCard,
  StepGroup,
  TrailerCard,
} from '@/shared/blocks/agent-chat/message-cards';

import {
  DirectorConsoleFrame,
  DirectorExampleBanner,
  type DirectorConsoleView,
} from './director-console-frame';
import { DirectorRightPanel } from './director-right-panel';
import { DirectorSceneView } from './director-scene-view';
import { DirectorShotView } from './director-shot-view';
import { DirectorTimelineView } from './director-timeline';
import type {
  DirectorExampleChatItem,
  DirectorExampleSeed,
} from './example-data';
import { boardAspectLabel } from './shot-media';
import type { DirectorBoardApi } from './use-director-board';
import { DIRECTOR_COMPOSER_COPY } from './director-composer-copy';
import type { DirectorGenerationApi } from './use-director-generation';
import type { DirectorTimelineApi } from './use-director-timeline';
import type { StoryEntitiesApi } from './use-story-entities';

type ViewKey = DirectorConsoleView;

/** 编辑锁:mutator 全部 no-op,读面走静态种子。 */
function lockedBoardApi(seed: DirectorExampleSeed): DirectorBoardApi {
  return {
    board: seed.board,
    failed: false,
    reload: async () => undefined,
    createScene: async () => false,
    patchScene: async () => false,
    duplicateScene: async () => null,
    deleteScene: async () => false,
    createShot: async () => null,
    patchShot: async () => false,
    duplicateShot: async () => null,
    deleteShot: async () => false,
    deleteVersion: async () => false,
    addVersionFromUrl: async () => false,
    uploadVersion: async () => false,
  };
}

function lockedTimelineApi(seed: DirectorExampleSeed): DirectorTimelineApi {
  return {
    clips: seed.clips,
    reload: async () => undefined,
    createClip: async () => null,
    patchClip: async () => false,
    deleteClip: async () => false,
  };
}

/** 示例项目不绑实体:空列表 + no-op(与 board/timeline stub 同一哲学)。 */
const lockedStoryEntities: StoryEntitiesApi = {
  entities: [],
  loaded: true,
  reload: async () => undefined,
  attach: async () => false,
  detach: async () => false,
};

const lockedGenerationApi: DirectorGenerationApi = {
  tracked: [],
  submit: async () => ({ ok: false, message: 'This example is read-only.' }),
  handleSettled: () => undefined,
  dismissFailure: () => undefined,
};

function CollapsibleUserBubble({
  text,
  collapsible,
}: {
  text: string;
  collapsible?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="ml-auto max-w-[85%] rounded-[14px] bg-white/[0.06] px-4 py-3 text-[13px] leading-relaxed text-[#edeef0]">
      <div
        className={
          collapsible && !expanded
            ? 'line-clamp-4 whitespace-pre-wrap'
            : 'whitespace-pre-wrap'
        }
      >
        {text}
      </div>
      {collapsible ? (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="mt-2 cursor-pointer text-[12px] font-medium text-[#b0b4ba] hover:text-white"
        >
          {expanded ? 'Collapse' : 'Expand'}
        </button>
      ) : null}
    </div>
  );
}

function QaBubble({ items }: { items: Array<{ q: string; a: string }> }) {
  return (
    <div className="ml-auto max-w-[85%] space-y-2 rounded-[14px] bg-white/[0.06] px-4 py-3 text-[13px] leading-relaxed text-[#edeef0]">
      {items.map((entry, i) => (
        <div key={`${entry.q}:${i}`}>
          <p className="text-[#8a9095]">Q: {entry.q}</p>
          <p>A: {entry.a}</p>
        </div>
      ))}
    </div>
  );
}

/**
 * 回放条目 → 渲染块。连续的 step 先聚成一个可折叠工序组(与真聊天流
 * 同一条规则),其余逐条映射到共用卡片。
 */
type TranscriptBlock =
  | { kind: 'item'; item: DirectorExampleChatItem; key: string }
  | { kind: 'steps'; titles: string[]; key: string };

function groupTranscript(items: DirectorExampleChatItem[]): TranscriptBlock[] {
  const blocks: TranscriptBlock[] = [];
  items.forEach((item, i) => {
    if (item.type === 'step') {
      const last = blocks[blocks.length - 1];
      if (last?.kind === 'steps') {
        last.titles.push(item.title);
        return;
      }
      blocks.push({ kind: 'steps', titles: [item.title], key: `s${i}` });
      return;
    }
    blocks.push({ kind: 'item', item, key: `i${i}` });
  });
  return blocks;
}

function TranscriptItem({
  item,
  itemKey,
}: {
  item: DirectorExampleChatItem;
  itemKey: string;
}) {
  if (item.type === 'user') {
    return (
      <CollapsibleUserBubble text={item.text} collapsible={item.collapsible} />
    );
  }
  if (item.type === 'qa') {
    return <QaBubble items={item.items} />;
  }
  if (item.type === 'assistant') {
    return (
      <div className="max-w-[92%]">
        <AgentMarkdown text={item.text} />
        <div className="mt-1.5">
          <FeedbackRow messageKey={itemKey} locked />
        </div>
      </div>
    );
  }
  if (item.type === 'doc') {
    return (
      <div className="max-w-[92%]">
        <DocCard title={item.title} body={item.body} />
      </div>
    );
  }
  if (item.type === 'images') {
    return (
      <div className="max-w-[92%]">
        {/* label 必须传:种子里有「用户上传件 / 锁定参考图」这类组,
            套上写死的 "Generated Images" 就把出处说反了(审查实锤)。 */}
        <MediaGroupCard
          kind="image"
          model={item.model}
          caption={item.label}
          keys={item.keys}
        />
      </div>
    );
  }
  if (item.type === 'audio') {
    return (
      <div className="max-w-[92%]">
        <MediaGroupCard
          kind="audio"
          model={item.model}
          caption={item.label}
          keys={[item.mediaKey]}
          labels={[`${item.label} · ${item.duration}`]}
        />
      </div>
    );
  }
  /* step 已在 groupTranscript 里聚成工序组,不会走到这里。 */
  if (item.type !== 'video') return null;
  return (
    <TrailerCard
      title={item.title}
      videoKey={item.videoKey}
      posterKey={item.posterKey}
      downloadName={`${item.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.mp4`}
    />
  );
}

export function DirectorExampleShell({ seed }: { seed: DirectorExampleSeed }) {
  const board = useMemo(() => lockedBoardApi(seed), [seed]);
  const timeline = useMemo(() => lockedTimelineApi(seed), [seed]);
  const [view, setView] = useState<ViewKey>('timeline');
  const [previewNonce, setPreviewNonce] = useState(0);
  const aspectLabel = useMemo(() => boardAspectLabel(seed.board), [seed]);
  const [selectedShotId, setSelectedShotId] = useState<string | null>(
    seed.board.scenes[0]?.shots[0]?.id ?? null
  );

  const openShot = (shotId: string) => {
    setSelectedShotId(shotId);
    setView('shot');
  };

  return (
    <DirectorConsoleFrame
      banner={<DirectorExampleBanner />}
      title={seed.title}
      view={view}
      onViewChange={setView}
      toolbar={{
        aspectLabel,
        undoDisabled: true,
        redoDisabled: true,
        lockedHint: 'Editing is locked in example projects',
        onPreview: () => {
          setView('timeline');
          setPreviewNonce((n) => n + 1);
        },
        exportSlot: (
          <button
            type="button"
            disabled
            title="Editing is locked in example projects"
            className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs leading-4 font-medium text-[#c8cbd0] opacity-35"
          >
            <Upload size={13} />
            Export
          </button>
        ),
      }}
      chatBody={groupTranscript(seed.transcript).map((block) =>
        block.kind === 'steps' ? (
          <StepGroup key={block.key} titles={block.titles} />
        ) : (
          <TranscriptItem
            key={block.key}
            item={block.item}
            itemKey={block.key}
          />
        )
      )}
      chatFooterLocked
      chatFooter={
        <div className="rounded-[20px] border border-white/5 bg-[#090a0a] px-4 py-3">
          <textarea
            rows={2}
            disabled
            placeholder={DIRECTOR_COMPOSER_COPY.ready}
            className="w-full resize-none bg-transparent text-[13px] leading-relaxed text-white outline-none placeholder:text-[#6f7479]"
          />
          <div className="mt-2 flex items-center justify-end">
            <span className="flex size-8 items-center justify-center rounded-full bg-white/[0.06] text-[#4a4e53]">
              <ArrowUp size={14} />
            </span>
          </div>
        </div>
      }
    >
      {view === 'timeline' ? (
        <DirectorTimelineView
          board={seed.board}
          timeline={timeline}
          previewSignal={previewNonce}
          locked
          onEditShot={openShot}
          onShotAction={(_action, shotId) => openShot(shotId)}
          onInsertShot={() => undefined}
        />
      ) : view === 'scene' ? (
        /* 与 director-editor-shell 同一行编排:主面板 + 竖把手 + aside。 */
        <div className="relative flex h-full min-h-0 flex-1 overflow-hidden">
          <DirectorSceneView
            board={board}
            onEditShot={openShot}
            onPreviewScene={() => undefined}
          />
          <DirectorRightPanel
            board={board}
            mode="scene"
            selectedShotId={selectedShotId}
            generation={lockedGenerationApi}
            storyEntities={lockedStoryEntities}
            clips={seed.clips}
            locked
            onGenerate={() => undefined}
            onOpenShot={openShot}
          />
        </div>
      ) : (
        <div className="relative flex h-full min-h-0 flex-1 overflow-hidden">
          <DirectorShotView
            board={board}
            selectedShotId={selectedShotId}
            onSelectShot={setSelectedShotId}
            onBack={() => setView('scene')}
            onAction={() => undefined}
            generatingShotIds={new Set<string>()}
          />
          <DirectorRightPanel
            board={board}
            mode="shot"
            selectedShotId={selectedShotId}
            generation={lockedGenerationApi}
            storyEntities={lockedStoryEntities}
            clips={seed.clips}
            locked
            onGenerate={() => undefined}
          />
        </div>
      )}
    </DirectorConsoleFrame>
  );
}
