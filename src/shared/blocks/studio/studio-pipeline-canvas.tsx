'use client';

/**
 * 剧本」→ 角色设计师(每个角色一张卡:选角主图 + 参考)→ 场景设计师(每个
 * 场景一张卡:主图 + 多视角)→ 分镜师(一张大面板:逐镜卡 + 底部「打开剪辑」)
 * → 成片节点,自上而下排成一列,组间用曲线相连,组上方挂 agent 徽标;顶部
 * 「总览 · 剧本 · 角色 · 场景 · 分镜」导航把视口定位到对应组(2026-10-22
 *
 * 这里只读投影:数据全部来自 board / story 实体 / 最近一次导出,布局按卡片
 * 固定尺寸确定性计算,不落库、不与 workflow 视图的画布文档互相影响 ——
 * 回合进行中 board 刷新只会替换卡片内容,不会让画布清空或跳位。
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  getViewportForBounds,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  useReactFlow,
  useViewport,
  type Edge,
  type Node,
  type NodeProps,
  type ReactFlowInstance,
} from '@xyflow/react';
import {
  Box,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Film,
  ImageIcon,
  Loader2,
  Map as MapIcon,
  Maximize,
  Minus,
  Music2,
  Pencil,
  Play,
  Plus,
  Scissors,
  Smile,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';

import type { CanvasNode } from '@/shared/contracts/director-canvas';

import { duplicateCanvasNodes, editCanvasGroup } from './studio-canvas-editing';
import {
  GROUP_COLORS,
  shortcutAction,
  shortcutChord,
} from './studio-shortcuts';

import '@xyflow/react/dist/style.css';

import type { DirectorGenerationCatalog } from '@/shared/blocks/director/director-action-panel';
import { AgentAvatar } from '@/shared/blocks/director/director-agent-avatar';
import {
  useAgentElapsed,
  useAgentRoleName,
  useDirectorStudioT,
} from '@/shared/blocks/director/director-studio-i18n';
import type {
  DirectorSubmitRequest,
  DirectorSubmitResult,
} from '@/shared/blocks/director/use-director-generation';
import type { DirectorTimelineApi } from '@/shared/blocks/director/use-director-timeline';
import type { CreativeEntity } from '@/shared/contracts/creative-entities';
import {
  agentRoleById,
  type DirectorBoard,
  type DirectorExport,
  type DirectorScene,
} from '@/shared/contracts/director';
import type { CanvasDocument } from '@/shared/contracts/director-canvas';
import { DIRECTOR_COLOR_LABELS } from '@/shared/contracts/director-color-label';
import { onUserSignal } from '@/shared/lib/user-signal-socket';

import type { PipelinePreferences } from './studio-canvas-tools';
import { PipelineShotEditor } from './studio-pipeline-shot-editor';
import type { PipelineTrimPreview } from './studio-pipeline-trim';
import { studioNodeContent, type StudioProjection } from './studio-types';
import { MediaNode } from './studio-workflow';

/* ------------------------------------------------------------------ */
/* 尺寸(卡片固定尺寸 = 布局可确定性计算)                               */
/* ------------------------------------------------------------------ */

const GROUP_GAP = 140;
const SCRIPT_SIZE = { width: 440, height: 560 };
const ENTITY_CARD = { width: 460, height: 330 };
const ENTITY_COLUMNS = 3;
const SHOT_CARD = { width: 540, height: 340 };
const SHOT_COLUMNS = 3;
const STORYBOARD_PADDING = 36;
const STORYBOARD_FOOTER = 96;
const FINAL_SIZE = { width: 360, height: 300 };

export type PipelineStageId =
  | 'script'
  | 'characters'
  | 'scenes'
  | 'props'
  | 'storyboard'
  | 'final';

/** 角色 / 场景 / 道具三组共用同一种实体卡。 */
type EntityStageId = 'characters' | 'scenes' | 'props';
const ENTITY_STAGES: readonly PipelineStageId[] = [
  'characters',
  'scenes',
  'props',
];
function isEntityStage(stage: PipelineStageId): stage is EntityStageId {
  return ENTITY_STAGES.includes(stage);
}

export const PIPELINE_NAV = [
  'overview',
  'script',
  'characters',
  'scenes',
  'storyboard',
] as const;

/* ------------------------------------------------------------------ */
/* 投影                                                               */
/* ------------------------------------------------------------------ */

export interface PipelineEntityCard {
  id: string;
  name: string;
  slots: { slot: PipelineSlot; url: string | null; pending?: boolean }[];
}

/** 图位文案键(pages.director-studio.canvas.slots.*)。 */
export type PipelineSlot = 'casting' | 'reference' | 'main' | 'multiView';

export interface PipelineShotCard {
  trimPreview?: PipelineTrimPreview;
  colorLabel?: keyof typeof DIRECTOR_COLOR_LABELS | null;
  id: string;
  /** 全片顺序编号(「镜头 N」;多图参考分镜段为「分镜 N」)。 */
  n: number;
  text: string;
  /** 多图参考分镜段(LQW-327):卡文字改为段内镜头逐行,并标段时长。 */
  segment?: PipelineSegment;
  thumbnail: string | null;
  isVideo: boolean;
  /** 当前版本的原始媒体(「下载所有分镜」逐镜下载用)。 */
  mediaUrl: string | null;
}

export interface PipelineSegment {
  videoPrompt?: string;
  references?: { url: string; name: string }[];
  durationSec: number;
  cuts: { index: number; framing: string; action: string }[];
}

/** 场景计划里该镜头的分镜段(只有多图参考计划带 segment)。 */
function plannedSegmentOf(scene: DirectorScene, shotId: string) {
  return scene.productionPlan?.shots.find(
    (planned) => planned.shotId === shotId
  )?.segment;
}

function segmentOf(scene: DirectorScene, shotId: string) {
  const segment = plannedSegmentOf(scene, shotId);
  if (!segment) return undefined;
  return {
    durationSec: segment.durationSec,
    ...(segment.videoPrompt ? { videoPrompt: segment.videoPrompt } : {}),
    ...(segment.referenceImages
      ? {
          references: segment.referenceImages.map((image) => ({
            url: image.url,
            name: image.name,
          })),
        }
      : {}),
    cuts: segment.cuts.map(({ index, framing, action }) => ({
      index,
      framing,
      action,
    })),
  };
}

/** 卡标题文案键:分镜段「分镜 N」,逐镜「镜头 N」。 */
export function pipelineShotLabelKey(card: { segment?: unknown }) {
  return card.segment ? 'canvas.segmentLabel' : 'canvas.shotLabel';
}

export interface PipelineProjection {
  title: string;
  /** 剧本正文:有描述的场景,带场景序号。 */
  script: { n: number; text: string }[];
  characters: PipelineEntityCard[];
  scenes: PipelineEntityCard[];
  props: PipelineEntityCard[];
  shots: PipelineShotCard[];
  finalExportId: string | null;
}

function entityCard(
  entity: CreativeEntity,
  slots: [PipelineSlot, PipelineSlot]
): PipelineEntityCard {
  const main = entity.thumbUrl ?? entity.refs[0] ?? null;
  /*
   * 第二图位认视图标记(view_refs,0146),不按 refs 顺序猜 —— 重拍主图后
   * 「主图之外第一张」是旧主图。场景 / 道具只有真正的多视角才填;角色先认
   * Face ID,没有时回落其它参考图(角色库里用户挂的参考)。
   */
  const second =
    slots[1] === 'multiView'
      ? (entity.viewRefs?.multi_view ?? null)
      : (entity.viewRefs?.face_id ??
        entity.refs.find((url) => url !== main) ??
        null);
  return {
    id: entity.id,
    name: entity.name,
    slots: [
      { slot: slots[0], url: main },
      { slot: slots[1], url: second },
    ],
  };
}

/** 在途的锚点图单(任务列表里带 anchor 的那些)。 */
export interface PipelinePendingAnchor {
  jobId: string;
  kind: 'character' | 'location' | 'prop';
  name: string;
  /** 给已有锚点补视图(多视角 / Face ID):loading 挂第二图位。 */
  view?: 'multi_view' | 'face_id';
}

const ANCHOR_STAGE: Record<PipelinePendingAnchor['kind'], EntityStageId> = {
  character: 'characters',
  location: 'scenes',
  prop: 'props',
};

const nameKey = (name: string) => name.trim().toLowerCase();

/**
 * 在途锚点图 → 画布上的「生成中」。实体要等图出来才落库,所以:
 * - 同组同名的卡已经在(重生成)→ 它的主图位转 loading;
 * - 还没有这张卡(首次生成)→ 先放一张占位卡,主图位 loading,
 *   图落库后由真实体卡接替(同名,位置不跳)。
 */
function withPending(
  cards: PipelineEntityCard[],
  pending: PipelinePendingAnchor[],
  slots: [PipelineSlot, PipelineSlot]
): PipelineEntityCard[] {
  if (pending.length === 0) return cards;
  const out = cards.map((card) => ({ ...card, slots: [...card.slots] }));
  const byName = new Map(out.map((card) => [nameKey(card.name), card]));
  for (const anchor of pending) {
    const existing = byName.get(nameKey(anchor.name));
    const slotIndex = anchor.view ? 1 : 0;
    if (existing) {
      existing.slots[slotIndex] = {
        ...existing.slots[slotIndex],
        pending: true,
      };
      continue;
    }
    /* 视图只补给已有的卡;卡不在(被删了)就不凭空画一张。 */
    if (anchor.view) continue;
    const placeholder: PipelineEntityCard = {
      id: `pending:${anchor.jobId}`,
      name: anchor.name,
      slots: [
        { slot: slots[0], url: null, pending: true },
        { slot: slots[1], url: null },
      ],
    };
    out.push(placeholder);
    byName.set(nameKey(anchor.name), placeholder);
  }
  return out;
}

/** board + 实体 + 最近导出 + 在途锚点 → 各组卡片的纯数据(可单测)。 */
export function projectPipeline(
  board: DirectorBoard | null,
  entities: CreativeEntity[],
  latestExport: DirectorExport | null,
  pendingAnchors: PipelinePendingAnchor[] = []
): PipelineProjection {
  const pendingFor = (stage: EntityStageId) =>
    pendingAnchors.filter((anchor) => ANCHOR_STAGE[anchor.kind] === stage);
  const scenes = board?.scenes ?? [];
  const script = scenes
    .map((scene, index) => ({ n: index + 1, text: scene.description.trim() }))
    .filter((line) => line.text);
  const shots: PipelineShotCard[] = [];
  let shotNo = 0;
  for (const scene of scenes) {
    for (const shot of scene.shots) {
      shotNo += 1;
      const version = shot.versions.find(
        (item) => item.id === shot.activeVersionId
      );
      const segment = segmentOf(scene, shot.id);
      shots.push({
        id: shot.id,
        n: shotNo,
        colorLabel: shot.colorLabel,
        text: scene.description,
        ...(segment ? { segment } : {}),
        thumbnail:
          version?.type === 'image'
            ? version.resourceUrl
            : (version?.resourceThumbnailUrl ?? null),
        isVideo: version?.type === 'video',
        mediaUrl: version?.resourceUrl ?? null,
      });
    }
  }
  return {
    title: board?.story.title ?? '',
    script,
    characters: withPending(
      entities
        .filter((entity) => entity.kind === 'character')
        .map((entity) => entityCard(entity, ['casting', 'reference'])),
      pendingFor('characters'),
      ['casting', 'reference']
    ),
    scenes: withPending(
      entities
        .filter(
          (entity) => entity.kind === 'world' || entity.kind === 'background'
        )
        .map((entity) => entityCard(entity, ['main', 'multiView'])),
      pendingFor('scenes'),
      ['main', 'multiView']
    ),
    /* 锚点的 prop 落库为 kind 'object'(director-anchors.ts anchorKindOf)。 */
    props: withPending(
      entities
        .filter((entity) => entity.kind === 'object')
        .map((entity) => entityCard(entity, ['main', 'multiView'])),
      pendingFor('props'),
      ['main', 'multiView']
    ),
    shots,
    finalExportId:
      latestExport?.status === 'done' && latestExport.downloadReady
        ? latestExport.id
        : null,
  };
}

/* ------------------------------------------------------------------ */
/* 节点                                                               */
/* ------------------------------------------------------------------ */

type GroupData = {
  stage: PipelineStageId;
  projection: PipelineProjection;
  onOpenScript: () => void;
  onOpenEditor: () => void;
  onOpenShot: (shotId: string) => void;
  /** 选中一张分镜卡(画布单镜编辑器)。 */
  onSelectShot: (shotId: string) => void;
  selectedShotId: string | null;
  generatingShotIds: readonly string[];
  onDeleteShot: (shotId: string) => Promise<void>;
  onUpdateFinal: () => void;
  /** 有导出在排队/合成中:「更新最终视频」置灰显示合成中。 */
  exportBusy: boolean;
};
/* 类型名不能叫 'group':那是 React Flow 内置组节点,自带灰底灰框样式。 */
type GroupNode = Node<GroupData, 'pipelineGroup'>;

const STAGE_AGENT: Record<PipelineStageId, string | null> = {
  script: 'screenwriter',
  characters: 'character_designer',
  scenes: 'scene_designer',
  props: 'scene_designer',
  storyboard: 'storyboard_artist',
  final: null,
};

function AgentBadge({ agent }: { agent: string }) {
  const roleName = useAgentRoleName();
  return (
    <div className="pipeline-drag-handle absolute -top-11 left-0 flex cursor-grab items-center gap-2">
      <AgentAvatar agent={agent} size={28} />
      <span className="text-[16px] font-semibold text-[#edeef0] italic">
        {roleName(agent)}
      </span>
    </div>
  );
}

function Slot({
  label,
  url,
  pending = false,
}: {
  label: string;
  url: string | null;
  pending?: boolean;
}) {
  const t = useDirectorStudioT();
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <span className="flex items-center gap-1.5 text-[13px] text-[#b0b4ba]">
        <ImageIcon size={13} />
        {label}
      </span>
      {pending ? (
        /* 生成中:旧图(重生成时)垫底压暗,上面叠流光 + 转圈。 */
        <div
          role="status"
          aria-label={t('canvas.generating')}
          className="relative h-[240px] w-full overflow-hidden rounded-[10px] bg-white/[0.04]"
        >
          {url ? (
            <img
              src={url}
              alt={label}
              draggable={false}
              className="h-full w-full object-cover opacity-40"
            />
          ) : null}
          <div className="absolute inset-0 animate-pulse bg-gradient-to-br from-white/[0.06] via-white/[0.12] to-white/[0.04]" />
          <span className="absolute inset-0 flex items-center justify-center gap-1.5 text-[12px] text-[#edeef0]">
            <Loader2 size={14} className="animate-spin" />
            {t('canvas.generating')}
          </span>
        </div>
      ) : url ? (
        <img
          src={url}
          alt={label}
          draggable={false}
          className="h-[240px] w-full rounded-[10px] bg-white object-cover"
        />
      ) : (
        <div className="flex h-[240px] w-full items-center justify-center rounded-[10px] bg-white/[0.04] text-[12px] text-[#696e77]">
          {t('canvas.notGenerated')}
        </div>
      )}
    </div>
  );
}

function EntityCard({ card }: { card: PipelineEntityCard }) {
  const t = useDirectorStudioT();
  return (
    <div style={{ width: ENTITY_CARD.width }}>
      <p className="m-0 mb-2 flex items-center gap-1.5 text-[15px] font-semibold text-[#edeef0]">
        <Smile size={15} />
        {card.name}
      </p>
      <div className="flex gap-4 rounded-[18px] bg-[#1a1a1a] p-4">
        {card.slots.map((slot) => (
          <Slot
            key={slot.slot}
            label={t(`canvas.slots.${slot.slot}`)}
            url={slot.url}
            pending={slot.pending}
          />
        ))}
      </div>
    </div>
  );
}

function ShotCard({
  shot,
  selected,
  generating,
  onOpen,
  onDelete,
}: {
  shot: PipelineShotCard;
  selected: boolean;
  generating: boolean;
  onOpen: () => void;
  onDelete: () => Promise<void>;
}) {
  const t = useDirectorStudioT();
  const label = t(pipelineShotLabelKey(shot), { n: shot.n });
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !shot.trimPreview) return;
    video.pause();
    video.currentTime = shot.trimPreview.seekMs / 1000;
  }, [shot.trimPreview?.seekMs]);
  const text = shot.segment
    ? shot.segment.cuts
        .map((cut) =>
          t('canvas.cutLine', {
            n: cut.index,
            framing: cut.framing,
            action: cut.action,
          })
        )
        .join('\n')
    : shot.text;
  /* 删除两步确认(画布里不弹浏览器 confirm,会卡死扩展与自动化)。 */
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  return (
    <div
      className="group/shot flex flex-col"
      style={{ width: SHOT_CARD.width }}
    >
      <div className="mb-2 flex h-6 items-center justify-between text-sm text-[#dedede]">
        <span className="flex items-center gap-2">
          {shot.colorLabel && (
            <span
              aria-label={t(`advancedVideo.colors.${shot.colorLabel}`)}
              className="size-3 rounded-full"
              style={{ background: DIRECTOR_COLOR_LABELS[shot.colorLabel] }}
            />
          )}
          {label}
        </span>
        <span className="flex items-center gap-3 opacity-0 transition-opacity group-focus-within/shot:opacity-100 group-hover/shot:opacity-100">
          <button
            type="button"
            onClick={onOpen}
            aria-label={t(
              shot.segment ? 'canvas.editSegment' : 'canvas.editShot',
              { n: shot.n }
            )}
          >
            <Pencil size={14} />
          </button>
          {confirming ? (
            <button
              type="button"
              disabled={deleting}
              className="text-red-300"
              onClick={() => {
                setDeleting(true);
                void onDelete().finally(() => {
                  setDeleting(false);
                  setConfirming(false);
                });
              }}
            >
              {deleting ? t('canvas.deleting') : t('canvas.confirmDelete')}
            </button>
          ) : (
            <button
              type="button"
              aria-label={t(
                shot.segment ? 'canvas.deleteSegment' : 'canvas.deleteShot',
                { n: shot.n }
              )}
              onClick={() => setConfirming(true)}
            >
              <Trash2 size={14} />
            </button>
          )}
        </span>
      </div>
      <div
        className={`relative h-[304px] w-full overflow-hidden rounded-[10px] border border-white/5 bg-[#191919] ${selected ? 'ring-2 ring-white' : ''}`}
      >
        {shot.isVideo && shot.mediaUrl ? (
          <video
            ref={videoRef}
            src={shot.mediaUrl}
            onPlay={(event) => {
              const range = shot.trimPreview;
              if (
                range &&
                (event.currentTarget.currentTime < range.inMs / 1000 ||
                  event.currentTarget.currentTime >= range.outMs / 1000)
              )
                event.currentTarget.currentTime = range.inMs / 1000;
            }}
            onTimeUpdate={(event) => {
              const range = shot.trimPreview;
              if (
                range &&
                event.currentTarget.currentTime >= range.outMs / 1000
              ) {
                event.currentTarget.pause();
                event.currentTarget.currentTime = range.inMs / 1000;
              }
            }}
            poster={shot.thumbnail ?? undefined}
            controls
            preload="metadata"
            className="h-full w-full object-contain"
            aria-label={label}
          />
        ) : (
          <button
            type="button"
            onClick={onOpen}
            aria-pressed={selected}
            aria-label={t(
              shot.segment ? 'canvas.editSegment' : 'canvas.editShot',
              { n: shot.n }
            )}
            className="h-full w-full overflow-hidden text-left"
          >
            {shot.thumbnail ? (
              <img
                src={shot.thumbnail}
                alt={label}
                draggable={false}
                className="h-full w-full object-cover"
              />
            ) : (
              <>
                <span className="flex h-[150px] items-center justify-center text-[#4a4a4a]">
                  <Film size={40} />
                </span>
                <span className="mx-5 block border-t border-white/5 pt-4">
                  <span className="mb-3 flex -space-x-1">
                    {shot.segment?.references?.slice(0, 5).map((ref, index) => (
                      <img
                        key={index}
                        src={ref.url}
                        title={ref.name}
                        alt={ref.name}
                        className="size-7 rounded-full border border-[#191919] object-cover"
                      />
                    ))}
                  </span>
                  <span className="line-clamp-3 block text-xs leading-5 text-white/25">
                    {shot.segment?.videoPrompt ?? text}
                  </span>
                </span>
              </>
            )}
          </button>
        )}
        {generating ? (
          <span className="absolute inset-0 flex items-center justify-center gap-2 bg-black/55 text-sm text-white">
            <Loader2 size={18} className="animate-spin" />
            {t('canvas.generating')}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** 「下载所有分镜 ⌄」:逐镜列出当前版本的媒体直链。 */
function DownloadShotsMenu({ shots }: { shots: PipelineShotCard[] }) {
  const t = useDirectorStudioT();
  const ready = shots.filter((shot) => shot.mediaUrl);
  return (
    <details className="relative">
      <summary className="flex h-11 cursor-pointer list-none items-center gap-2 rounded-full bg-white/10 px-5 text-[14px] text-[#edeef0] hover:bg-white/15">
        <Download size={15} />
        {t('canvas.downloadShots')}
        <ChevronDown size={14} />
      </summary>
      <div className="absolute bottom-12 left-0 z-10 min-w-[180px] rounded-[12px] border border-white/10 bg-[#1a1a1a] p-1.5">
        {ready.length === 0 ? (
          <p className="m-0 px-3 py-2 text-[12px] text-[#8a9095]">
            {t('canvas.noDownloads')}
          </p>
        ) : (
          ready.map((shot) => (
            <a
              key={shot.id}
              href={shot.mediaUrl ?? undefined}
              target="_blank"
              rel="noreferrer"
              download
              className="block rounded-[8px] px-3 py-2 text-[13px] text-[#edeef0] hover:bg-white/10"
            >
              {t(pipelineShotLabelKey(shot), { n: shot.n })}
            </a>
          ))
        )}
      </div>
    </details>
  );
}

const PipelineGroupNode = memo(function PipelineGroupNode({
  data,
}: NodeProps<GroupNode>) {
  const t = useDirectorStudioT();
  const scriptText = data.projection.script
    .map((line) => t('canvas.sceneLine', { n: line.n, text: line.text }))
    .join('\n\n');
  const { stage, projection } = data;
  const agent = STAGE_AGENT[stage];
  const handles = (
    <>
      <Handle
        type="target"
        position={Position.Top}
        isConnectable={false}
        className="!size-2 !border-0 !bg-white"
      />
      <Handle
        type="source"
        position={Position.Bottom}
        isConnectable={false}
        className="!size-2 !border-0 !bg-white"
      />
    </>
  );

  if (stage === 'script') {
    return (
      <div
        className="relative flex flex-col rounded-[18px] border border-white/10 bg-[#232323] p-8"
        style={SCRIPT_SIZE}
      >
        {agent ? <AgentBadge agent={agent} /> : null}
        {handles}
        <div className="flex items-start justify-between">
          <h3 className="m-0 text-[32px] font-bold text-[#edeef0]">
            {t('canvas.myScript')}
          </h3>
          <button
            type="button"
            aria-label={t('canvas.copyScript')}
            onClick={() => void navigator.clipboard?.writeText(scriptText)}
            className="text-[#8a9095] hover:text-[#edeef0]"
          >
            <Copy size={16} />
          </button>
        </div>
        {projection.title ? (
          <p className="m-0 mt-3 text-[13px] text-[#8a9095]">
            《{projection.title}》
          </p>
        ) : null}
        <p className="nowheel m-0 mt-5 min-h-0 flex-1 overflow-y-auto text-[13px] leading-6 whitespace-pre-wrap text-[#b0b4ba]">
          {scriptText || t('canvas.noScript')}
        </p>
        <button
          type="button"
          onClick={data.onOpenScript}
          className="mt-4 self-end rounded-full bg-white/10 px-3 py-1 text-[12px] text-[#edeef0] hover:bg-white/15"
        >
          {t('canvas.view')}
        </button>
      </div>
    );
  }

  if (isEntityStage(stage)) {
    const cards = projection[stage];
    return (
      <div className="relative" style={groupSize(stage, projection)}>
        {agent ? <AgentBadge agent={agent} /> : null}
        {handles}
        {cards.length === 0 ? (
          <div className="flex h-[200px] items-center justify-center rounded-[18px] border border-dashed border-white/10 text-[13px] text-[#696e77]">
            {stage === 'characters'
              ? t('canvas.noCharacters')
              : stage === 'scenes'
                ? t('canvas.noScenes')
                : t('canvas.noProps')}
          </div>
        ) : (
          <div
            className="grid gap-6"
            style={{
              gridTemplateColumns: `repeat(${Math.min(cards.length, ENTITY_COLUMNS)}, ${ENTITY_CARD.width}px)`,
            }}
          >
            {cards.map((card) => (
              <EntityCard key={card.id} card={card} />
            ))}
          </div>
        )}
      </div>
    );
  }

  if (stage === 'storyboard') {
    return (
      <div
        className="relative flex flex-col rounded-[28px] bg-[#101010]"
        style={{ ...groupSize(stage, projection), padding: STORYBOARD_PADDING }}
      >
        {agent ? <AgentBadge agent={agent} /> : null}
        {handles}
        {projection.shots.length === 0 ? (
          <div className="flex flex-1 items-center justify-center text-[13px] text-[#696e77]">
            {t('canvas.noShots')}
          </div>
        ) : (
          <div
            className="grid flex-1 gap-6"
            style={{
              gridTemplateColumns: `repeat(${Math.min(projection.shots.length, SHOT_COLUMNS)}, ${SHOT_CARD.width}px)`,
              gridAutoRows: SHOT_CARD.height,
            }}
          >
            {projection.shots.map((shot) => (
              <ShotCard
                key={shot.id}
                shot={shot}
                selected={data.selectedShotId === shot.id}
                generating={data.generatingShotIds.includes(shot.id)}
                onOpen={() => data.onSelectShot(shot.id)}
                onDelete={() => data.onDeleteShot(shot.id)}
              />
            ))}
          </div>
        )}
        <div className="mt-6 flex justify-center gap-3">
          <button
            type="button"
            onClick={data.onOpenEditor}
            className="flex h-11 items-center gap-2 rounded-full bg-white/10 px-5 text-[14px] text-[#edeef0] hover:bg-white/15"
          >
            <Scissors size={15} />
            {t('canvas.openEditor')}
          </button>
          <button
            type="button"
            disabled={data.exportBusy || projection.shots.length === 0}
            onClick={data.onUpdateFinal}
            className="flex h-11 items-center gap-2 rounded-full bg-white/10 px-5 text-[14px] text-[#edeef0] hover:bg-white/15 disabled:cursor-default disabled:opacity-50"
          >
            <Sparkles size={15} />
            {data.exportBusy
              ? t('canvas.updatingFinal')
              : t('canvas.updateFinal')}
          </button>
          <DownloadShotsMenu shots={projection.shots} />
        </div>
      </div>
    );
  }

  /* 成片节点:最近一次完成的导出。 */
  const exportId = projection.finalExportId;
  return (
    <div
      className="relative flex flex-col rounded-[18px] border border-white/10 bg-[#232323] p-4"
      style={FINAL_SIZE}
    >
      {handles}
      <p className="m-0 mb-3 text-[13px] font-semibold text-[#edeef0]">
        {t('canvas.final')}
      </p>
      {exportId ? (
        <>
          <video
            src={`/api/director/exports/${exportId}/download`}
            controls
            preload="metadata"
            className="min-h-0 w-full flex-1 rounded-[10px] bg-black"
          />
          <a
            href={`/api/director/exports/${exportId}/download`}
            className="mt-3 flex h-9 items-center justify-center gap-2 rounded-full bg-white/10 text-[13px] text-[#edeef0] hover:bg-white/15"
          >
            <Download size={14} />
            {t('canvas.downloadVideo')}
          </a>
        </>
      ) : (
        <div className="flex flex-1 items-center justify-center rounded-[10px] bg-white/[0.04] text-[12px] text-[#696e77]">
          {t('canvas.finalEmpty')}
        </div>
      )}
    </div>
  );
});

function Scene3DToolNode({
  data,
}: NodeProps<Node<{ onOpen: () => void }, 'scene3d'>>) {
  return (
    <section className="w-72 rounded-2xl border border-white/15 bg-[#191919] p-4 text-white">
      <div className="pipeline-drag-handle mb-4 flex cursor-grab items-center gap-2 text-sm">
        <Box size={20} />
        3D 导演台
      </div>
      <button
        className="nodrag w-full rounded-xl bg-white/10 py-3 text-sm hover:bg-white/15"
        onClick={data.onOpen}
      >
        打开导演台
      </button>
    </section>
  );
}
function FreeGroupNode({
  data,
}: NodeProps<
  Node<{
    title: string;
    color: string;
    collapsed: boolean;
    count: number;
    toggle: () => void;
    select: () => void;
    colorChange: (color: string) => void;
  }>
>) {
  return (
    <div
      className="h-full w-full rounded-2xl border-2"
      style={{ borderColor: data.color, background: `${data.color}10` }}
    >
      <div
        className="flex h-10 items-center gap-2 px-3"
        style={{ color: data.color }}
      >
        <button
          className="nodrag flex-1 text-left text-sm"
          onClick={data.select}
        >
          {data.title} · {data.count}
        </button>
        <input
          className="nodrag h-5 w-5"
          type="color"
          aria-label="分组颜色"
          value={data.color}
          onChange={(e) => data.colorChange(e.target.value)}
        />
        <button className="nodrag text-xs" onClick={data.toggle}>
          {data.collapsed ? '展开分组' : '收起分组'}
        </button>
      </div>
    </div>
  );
}
const nodeTypes = {
  freeGroup: FreeGroupNode,
  pipelineGroup: PipelineGroupNode,
  media: MediaNode,
  scene3d: Scene3DToolNode,
};

const EMPTY_IDS: readonly string[] = [];

/** 画布单镜编辑器需要的生成通道(由编辑器壳注入)。 */
export interface PipelineShotEditorWiring {
  timeline?: DirectorTimelineApi;
  catalog: DirectorGenerationCatalog;
  aspectRatioLock: string | null;
  generatingShotIds: readonly string[];
  productionActive?: boolean;
  onSubmit: (req: DirectorSubmitRequest) => Promise<DirectorSubmitResult>;
  onAskAgent: (shotId: string, label: string, text: string) => void;
  onTool?: (
    action: 'modify' | 'extend' | 'upscale' | 'grab',
    shotId: string
  ) => void;
}

/* ------------------------------------------------------------------ */
/* 布局                                                               */
/* ------------------------------------------------------------------ */

function groupSize(
  stage: PipelineStageId,
  projection: PipelineProjection
): { width: number; height: number } {
  if (stage === 'script') return SCRIPT_SIZE;
  if (stage === 'final') return FINAL_SIZE;
  if (isEntityStage(stage)) {
    const count = projection[stage].length;
    if (count === 0) return { width: ENTITY_CARD.width, height: 200 };
    const columns = Math.min(count, ENTITY_COLUMNS);
    const rows = Math.ceil(count / ENTITY_COLUMNS);
    return {
      width: columns * ENTITY_CARD.width + (columns - 1) * 24,
      height: rows * ENTITY_CARD.height + (rows - 1) * 24,
    };
  }
  const count = Math.max(1, projection.shots.length);
  const columns = Math.min(count, SHOT_COLUMNS);
  const rows = Math.ceil(count / SHOT_COLUMNS);
  return {
    width:
      columns * SHOT_CARD.width + (columns - 1) * 24 + STORYBOARD_PADDING * 2,
    height:
      rows * SHOT_CARD.height +
      (rows - 1) * 24 +
      STORYBOARD_PADDING * 2 +
      STORYBOARD_FOOTER,
  };
}

const STAGES: PipelineStageId[] = [
  'script',
  'characters',
  'scenes',
  'props',
  'storyboard',
  'final',
];

/**
 * 各组自上而下排成一列,按组宽水平居中(纯函数,可单测)。道具是可选环节
 * (场景设计师会问「要不要生成道具」):一张都没有、也没有在生成的,整组不画。
 */
export function layoutPipeline(projection: PipelineProjection): {
  id: PipelineStageId;
  x: number;
  y: number;
  width: number;
  height: number;
}[] {
  let y = 0;
  const stages = STAGES.filter(
    (stage) => stage !== 'props' || projection.props.length > 0
  );
  return stages.map((stage) => {
    const size = groupSize(stage, projection);
    const placed = { id: stage, x: -size.width / 2, y, ...size };
    y += size.height + GROUP_GAP;
    return placed;
  });
}

/** Fixed pipeline geometry is authoritative even before ResizeObserver measures nodes. */
export function pipelineViewport(
  projection: PipelineProjection,
  target: PipelineStageId | 'overview',
  size: { width: number; height: number },
  chatInset: number
) {
  if (size.width <= 0 || size.height <= 0) return null;
  const groups = layoutPipeline(projection).filter(
    (group) => target === 'overview' || group.id === target
  );
  if (!groups.length) return null;
  const x = Math.min(...groups.map((group) => group.x));
  const y = Math.min(...groups.map((group) => group.y));
  const right = Math.max(...groups.map((group) => group.x + group.width));
  const bottom = Math.max(...groups.map((group) => group.y + group.height));
  return getViewportForBounds(
    { x, y, width: right - x, height: bottom - y },
    size.width,
    size.height,
    0.1,
    2,
    { left: `${chatInset + 32}px`, right: '48px', top: '80px', bottom: '100px' }
  );
}

/** Focus one shot at native scale, leaving room for its toolbar and editor. */
export function pipelineShotViewport(
  projection: PipelineProjection,
  shotId: string,
  size: { width: number; height: number }
) {
  const index = projection.shots.findIndex((shot) => shot.id === shotId);
  const group = layoutPipeline(projection).find(
    (entry) => entry.id === 'storyboard'
  );
  if (index < 0 || !group || size.width <= 32 || size.height <= 160)
    return null;
  const columns = Math.min(projection.shots.length, SHOT_COLUMNS);
  const x =
    group.x + STORYBOARD_PADDING + (index % columns) * (SHOT_CARD.width + 24);
  const y =
    group.y +
    STORYBOARD_PADDING +
    Math.floor(index / columns) * (SHOT_CARD.height + 24);
  const zoom = Math.min(
    1,
    (size.width - 32) / SHOT_CARD.width,
    (size.height - 160) / SHOT_CARD.height
  );
  return {
    x: (size.width - SHOT_CARD.width * zoom) / 2 - x * zoom,
    y:
      Math.max(
        96,
        Math.min(
          size.height * 0.28,
          size.height - SHOT_CARD.height * zoom - 180
        )
      ) -
      y * zoom,
    zoom,
  };
}

/* ------------------------------------------------------------------ */
/* 画布                                                               */
/* ------------------------------------------------------------------ */

export function StudioPipelineCanvas({
  storyId,
  board,
  entities,
  onOpenScript,
  onOpenEditor,
  onOpenShot,
  onReload,
  shotEditor,
  chatInset = 0,
  onEditorOpenChange,
  free,
}: {
  free?: {
    document: CanvasDocument;
    disabled?: boolean;
    source: StudioProjection;
    onChange: (change: (doc: CanvasDocument) => CanvasDocument) => void;
    onSelect: (id: string | null) => void;
    selectedId: string | null;
    mode: 'select' | 'hand';
    onMode: (mode: 'select' | 'hand') => void;
    preferences: PipelinePreferences;
    onShortcut?: (action: string) => void;
    tools: React.ReactNode;
    controls: React.ReactNode;
    flowRef: React.MutableRefObject<ReactFlowInstance | null>;
  };
  storyId: string;
  board: DirectorBoard | null;
  entities: CreativeEntity[];
  onOpenScript: () => void;
  onOpenEditor: () => void;
  onOpenShot: (shotId: string) => void;
  /** 删镜等写操作后刷新 board。 */
  onReload: () => void;
  /** 画布单镜编辑器的生成通道(缺省 = 点卡直接打开镜头详情)。 */
  shotEditor?: PipelineShotEditorWiring;
  chatInset?: number;
  onEditorOpenChange?: (open: boolean) => void;
}) {
  const t = useDirectorStudioT();
  const [trimPreview, setTrimPreview] = useState<PipelineTrimPreview | null>(
    null
  );
  const [selectedShotId, setSelectedShotId] = useState<string | null>(null);
  useEffect(() => {
    onEditorOpenChange?.(Boolean(selectedShotId));
  }, [selectedShotId, onEditorOpenChange]);
  const containerRef = useRef<HTMLDivElement>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });
  const [viewport, setViewport] = useState({ x: 0, y: 0, zoom: 1 });
  useEffect(() => {
    const element = containerRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const measure = () =>
      setCanvasSize({
        width: element.clientWidth,
        height: element.clientHeight,
      });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const onSelectShot = useCallback(
    (shotId: string) => {
      if (shotEditor) setSelectedShotId(shotId);
      else onOpenShot(shotId);
    },
    [shotEditor, onOpenShot]
  );
  const generatingShotIds = shotEditor?.generatingShotIds ?? EMPTY_IDS;
  const [latestExport, setLatestExport] = useState<DirectorExport | null>(null);
  const [active, setActive] = useState<PipelineStageId | 'overview'>(
    'overview'
  );
  const flowRef = useRef<ReactFlowInstance | null>(null);

  /* 最近一次导出:成片节点的数据源。board 变化(回合推进)时刷新;有导出在
     排队/合成中时每 5 秒再看一次,直到落定。 */
  const exportBusy =
    latestExport?.status === 'queued' || latestExport?.status === 'running';
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      fetch(`/api/director/stories/${storyId}/export`, { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .then((body: { data?: { export?: DirectorExport | null } } | null) => {
          if (!cancelled) setLatestExport(body?.data?.export ?? null);
        })
        .catch(() => undefined);
    void load();
    const timer = exportBusy ? setInterval(load, 5_000) : null;
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, [storyId, board, exportBusy]);

  const onUpdateFinal = useCallback(async () => {
    try {
      const res = await fetch(`/api/director/stories/${storyId}/export`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({}),
      });
      const body = (await res.json().catch(() => null)) as {
        data?: { export?: DirectorExport };
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        toast.error(
          res.status === 409 ? t('canvas.finalBusy') : t('canvas.finalFailed')
        );
        return;
      }
      if (body?.data?.export) setLatestExport(body.data.export);
      toast.success(t('canvas.finalStarted'));
    } catch {
      toast.error(t('canvas.finalFailed'));
    }
  }, [storyId]);

  const onDeleteShot = useCallback(
    async (shotId: string) => {
      const res = await fetch(`/api/director/shots/${shotId}`, {
        method: 'DELETE',
      }).catch(() => null);
      if (!res?.ok) {
        toast.error(t('canvas.deleteFailed'));
        return;
      }
      onReload();
    },
    [onReload]
  );

  const { tasks, loadedAt } = usePipelineTasks(storyId);
  const pendingAnchors = usePendingAnchors(tasks, entities, loadedAt);
  useRefreshEntitiesWhenAnchorsLand(tasks);
  const projection = useMemo(() => {
    const result = projectPipeline(
      board,
      entities,
      latestExport,
      pendingAnchors
    );
    if (trimPreview)
      result.shots = result.shots.map((shot) =>
        shot.id === selectedShotId ? { ...shot, trimPreview } : shot
      );
    return result;
  }, [
    board,
    entities,
    latestExport,
    pendingAnchors,
    trimPreview,
    selectedShotId,
  ]);
  const focusedShotId = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedShotId) {
      focusedShotId.current = null;
      return;
    }
    if (focusedShotId.current === selectedShotId || !flowRef.current) return;
    const next = pipelineShotViewport(projection, selectedShotId, canvasSize);
    if (!next) return;
    focusedShotId.current = selectedShotId;
    setActive('storyboard');
    void flowRef.current.setViewport(next, { duration: 400 });
  }, [selectedShotId, projection, canvasSize]);

  const { nodes: stageNodes, edges } = useMemo(() => {
    const placed = layoutPipeline(projection);
    const data = {
      projection,
      onOpenScript,
      onOpenEditor,
      onOpenShot,
      onSelectShot,
      selectedShotId,
      generatingShotIds,
      onDeleteShot,
      onUpdateFinal: () => void onUpdateFinal(),
      exportBusy,
    };
    return {
      nodes: placed.map(
        (group): GroupNode => ({
          id: group.id,
          type: 'pipelineGroup',
          position: { x: group.x, y: group.y },
          width: group.width,
          height: group.height,
          draggable: false,
          selectable: false,
          /* 不可选、不可拖的节点 React Flow 会给 pointer-events:none,卡片里的
             按钮(查看 / 编辑 / 删除 / 打开剪辑 / 更新最终视频)就全点不动。 */
          style: { pointerEvents: 'all' },
          data: { stage: group.id, ...data },
        })
      ),
      edges: placed.slice(1).map(
        (group, index): Edge => ({
          id: `${placed[index].id}->${group.id}`,
          source: placed[index].id,
          target: group.id,
          type: 'default',
          style: { stroke: 'rgba(255,255,255,0.55)', strokeWidth: 1.5 },
        })
      ),
    };
  }, [
    projection,
    onOpenScript,
    onOpenEditor,
    onOpenShot,
    onSelectShot,
    selectedShotId,
    generatingShotIds,
    onDeleteShot,
    onUpdateFinal,
    exportBusy,
  ]);

  const [multiSelection, setMultiSelection] = useState<string[]>([]);
  const clipboard = useRef<CanvasNode[]>([]);
  const handHold = useRef<{
    started: number;
    previous: 'select' | 'hand';
    key: string;
    shared: boolean;
  } | null>(null);
  const [minimapOpen, setMinimapOpen] = useState(false);
  const groupColorInput = useRef<HTMLInputElement>(null);
  const freeRef = useRef(free);
  freeRef.current = free;
  useEffect(() => {
    if (free?.selectedId)
      setMultiSelection((ids) =>
        ids.includes(free.selectedId!) ? ids : [free.selectedId!]
      );
  }, [free?.selectedId]);
  function editGroup(action: string, color?: string) {
    free?.onChange((doc) =>
      editCanvasGroup(doc, multiSelection, action, color)
    );
  }
  const [dragPositions, setDragPositions] = useState<
    Record<string, { x: number; y: number }>
  >({});
  const pipelineGroups = free?.document.pipeline?.groups ?? [];
  const collapsedIds = new Set(
    pipelineGroups.filter((g) => g.collapsed).flatMap((g) => g.nodeIds)
  );
  const groupNodes: Node[] = pipelineGroups.flatMap((group) => {
    const members = free!.document.nodes.filter(
      (n) =>
        group.nodeIds.includes(n.id) &&
        free!.document.pipeline?.visibleNodeIds.includes(n.id)
    );
    if (!members.length) return [];
    const positions = members.map(
      (n) =>
        dragPositions[n.id] ??
        free!.document.pipeline?.positions[n.id] ??
        n.position
    );
    const x = Math.min(...positions.map((p) => p.x)) - 20,
      y = Math.min(...positions.map((p) => p.y)) - 50;
    const width = group.collapsed
      ? 320
      : Math.max(...positions.map((p) => p.x + 320)) - x + 20;
    const height = group.collapsed
      ? 48
      : Math.max(...positions.map((p) => p.y + 240)) - y + 20;
    return [
      {
        id: `group:${group.id}`,
        type: 'freeGroup',
        position: { x, y },
        width,
        height,
        style: { width, height, pointerEvents: 'all' },
        selectable: false,
        draggable: false,
        zIndex: -1,
        data: {
          title: group.title,
          color: group.color,
          collapsed: group.collapsed,
          count: members.length,
          select: () => setMultiSelection(group.nodeIds),
          toggle: () =>
            free!.onChange((doc) =>
              editCanvasGroup(
                doc,
                group.nodeIds,
                group.collapsed ? 'expandGroup' : 'collapseGroup'
              )
            ),
          colorChange: (color: string) =>
            free!.onChange((doc) =>
              editCanvasGroup(doc, group.nodeIds, 'color', color)
            ),
        },
      },
    ];
  });
  const nodes: Node[] = [
    ...groupNodes,
    ...(free?.document.pipeline?.scene3d
      ? [
          {
            id: 'scene3d-tool',
            type: 'scene3d',
            position: dragPositions['scene3d-tool'] ??
              free.document.pipeline.positions['scene3d-tool'] ?? {
                x: 800,
                y: 500,
              },
            draggable: free.mode === 'select',
            dragHandle: '.pipeline-drag-handle',
            selectable: false,
            style: { pointerEvents: 'all' as const },
            data: { onOpen: () => free.onShortcut?.('scene3d') },
          },
        ]
      : []),
    ...stageNodes.map((node) => ({
      ...node,
      position:
        dragPositions[node.id] ??
        free?.document.pipeline?.positions[node.id] ??
        node.position,
      draggable: free?.mode === 'select',
      dragHandle: '.pipeline-drag-handle',
    })),
    ...(free?.document.nodes
      .filter(
        (node) =>
          free.document.pipeline?.visibleNodeIds.includes(node.id) &&
          !collapsedIds.has(node.id)
      )
      .map((node) => ({
        id: node.id,
        type: 'media',
        position:
          dragPositions[node.id] ??
          free.document.pipeline?.positions[node.id] ??
          node.position,
        draggable: free.mode === 'select',
        selectable: true,
        selected: multiSelection.includes(node.id),
        data: { ...studioNodeContent(node, free.source), node, ports: [] },
      })) ?? []),
  ];
  useEffect(() => {
    if (!free || free.disabled) return;
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (
        target.closest(
          'input,textarea,select,[contenteditable="true"],[role="dialog"],[role="menu"]'
        )
      )
        return;
      if (handHold.current?.key === event.key && event.repeat) {
        event.preventDefault();
        return;
      }
      const action = shortcutAction(event, free.preferences.shortcuts);
      if (!action) return;
      if (action.startsWith('input') || action.startsWith('video')) return;
      event.preventDefault();
      const chord = shortcutChord(event);
      if (
        action === 'hand' &&
        chord !== free.preferences.shortcuts.temporaryHand
      ) {
        free.onMode(free.mode === 'hand' ? 'select' : 'hand');
        return;
      }
      if (action === 'hand' || action === 'temporaryHand') {
        if (!handHold.current) {
          handHold.current = {
            started: performance.now(),
            previous: free.mode,
            key: event.key,
            shared: chord === free.preferences.shortcuts.hand,
          };
          free.onMode('hand');
        }
        return;
      }
      if (action === 'select') free.onMode('select');
      if (action === 'fit') void flowRef.current?.fitView({ padding: 0.2 });
      if (action === 'zoomIn') void flowRef.current?.zoomIn();
      if (action === 'zoomOut') void flowRef.current?.zoomOut();
      if (action === 'actualSize') void flowRef.current?.zoomTo(1);
      if (action === 'zoom50') void flowRef.current?.zoomTo(0.5);
      if (action === 'zoom200') void flowRef.current?.zoomTo(2);
      if (action === 'minimap') setMinimapOpen((value) => !value);
      free.onShortcut?.(action);
      const selectedNodes = free.document.nodes.filter(
        (n) =>
          multiSelection.includes(n.id) &&
          free.document.pipeline?.visibleNodeIds.includes(n.id)
      );
      if (action === 'selectAll') {
        setMultiSelection(free.document.pipeline?.visibleNodeIds ?? []);
        return;
      }
      if (action === 'copy') {
        clipboard.current = structuredClone(
          selectedNodes.map((n) => ({
            ...n,
            position: free.document.pipeline?.positions[n.id] ?? n.position,
          }))
        );
      }
      if (action === 'duplicate' || action === 'paste') {
        const source = action === 'paste' ? clipboard.current : selectedNodes;
        if (!source.length || free.document.nodes.length + source.length > 500)
          return;
        const result = duplicateCanvasNodes(free.document, source);
        free.onChange(() => result.document);
        setMultiSelection(result.ids);
        if (result.ids.length === 1) free.onSelect(result.ids[0]);
      }
      if (action === 'remove' && selectedNodes.length) {
        free.onChange((doc) => ({
          ...doc,
          pipeline: {
            ...doc.pipeline,
            positions: doc.pipeline?.positions ?? {},
            visibleNodeIds: (doc.pipeline?.visibleNodeIds ?? []).filter(
              (id) => !multiSelection.includes(id)
            ),
          },
        }));
        setMultiSelection([]);
        free.onSelect(null);
      }
      if (action === 'groupColor') groupColorInput.current?.click();
      if (
        [
          'group',
          'ungroup',
          'expandGroup',
          'collapseGroup',
          'nextGroupColor',
          ...Object.keys(GROUP_COLORS),
        ].includes(action)
      )
        editGroup(action);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [free, multiSelection]);

  useEffect(() => {
    const release = (event?: KeyboardEvent) => {
      const hold = handHold.current;
      if (!hold || (event && event.key !== hold.key)) return;
      handHold.current = null;
      freeRef.current?.onMode(
        event && hold.shared && performance.now() - hold.started < 250
          ? hold.previous === 'hand'
            ? 'select'
            : 'hand'
          : hold.previous
      );
    };
    const blur = () => release();
    window.addEventListener('keyup', release);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keyup', release);
      window.removeEventListener('blur', blur);
    };
  }, []);

  /* 选中的分镜(编辑器要原始 shot:版本、首帧)与它的「镜头 N / 分镜 N」编号。 */
  const selected = useMemo(() => {
    if (!selectedShotId || !board) return null;
    let n = 0;
    for (const scene of board.scenes) {
      for (const shot of scene.shots) {
        n += 1;
        if (shot.id === selectedShotId) {
          return {
            shot,
            n,
            sceneDescription: scene.description,
            sceneId: scene.id,
            scenePlan: scene.productionPlan,
            segment: plannedSegmentOf(scene, shot.id),
          };
        }
      }
    }
    return null;
  }, [board, selectedShotId]);

  const fitStage = (
    flow: ReactFlowInstance,
    target: PipelineStageId | 'overview',
    duration = 400
  ) => {
    const element = containerRef.current;
    if (!element) return;
    const relevant = flow
      .getNodes()
      .filter((node) => target === 'overview' || node.id === target);
    if (free && relevant.length) {
      const bounds = flow.getNodesBounds(relevant);
      const next = getViewportForBounds(
        bounds,
        Math.max(300, element.clientWidth - chatInset),
        element.clientHeight - 100,
        0.1,
        2,
        0.18
      );
      void flow.setViewport({ ...next, x: next.x + chatInset }, { duration });
      return;
    }
    const next = pipelineViewport(
      projection,
      target,
      { width: element.clientWidth, height: element.clientHeight },
      chatInset
    );
    if (next) void flow.setViewport(next, { duration });
  };
  const freeReady = Boolean(free);
  const externalFlowRef = free?.flowRef;
  useEffect(() => {
    if (!freeReady || !flowRef.current) return;
    if (externalFlowRef) externalFlowRef.current = flowRef.current;
    // Canvas metadata may load after React Flow initializes.
    const frame = requestAnimationFrame(() => {
      if (flowRef.current) fitStage(flowRef.current, 'overview', 0);
    });
    return () => cancelAnimationFrame(frame);
  }, [freeReady, externalFlowRef]);

  const focus = (id: PipelineStageId | 'overview') => {
    setActive(id);
    if (flowRef.current) fitStage(flowRef.current, id);
  };

  return (
    <div ref={containerRef} className="relative h-full w-full bg-black">
      <nav
        aria-label={t('canvas.nav')}
        className="absolute top-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-5 text-[13px]"
      >
        {PIPELINE_NAV.map((id) => (
          <button
            key={id}
            type="button"
            aria-current={active === id ? 'true' : undefined}
            onClick={() => focus(id)}
            className={`flex items-center gap-1.5 ${
              active === id
                ? 'text-[#edeef0]'
                : 'text-[#8a9095] hover:text-[#edeef0]'
            }`}
          >
            <span
              className={`size-1.5 rounded-full ${active === id ? 'bg-[#edeef0]' : 'bg-[#696e77]'}`}
            />
            {t(`pipeline.stages.${id}`)}
          </button>
        ))}
      </nav>
      <ReactFlow<Node, Edge>
        nodes={nodes}
        edges={free?.preferences.connections === false ? [] : edges}
        nodeTypes={nodeTypes}
        onInit={(instance) => {
          flowRef.current = instance;
          if (free) free.flowRef.current = instance;
          fitStage(instance, 'overview', 0);
        }}
        onMove={(_event, next) => setViewport(next)}
        nodesDraggable={free?.mode === 'select'}
        nodesConnectable={false}
        elementsSelectable={Boolean(free)}
        deleteKeyCode={null}
        multiSelectionKeyCode={['Meta', 'Control', 'Shift']}
        selectionOnDrag={free?.mode === 'select'}
        panOnDrag={free?.mode === 'hand' ? true : [1, 2]}
        panOnScroll={free?.preferences.wheel === 'pan'}
        zoomOnScroll={free?.preferences.wheel !== 'pan'}
        snapToGrid={free?.preferences.snap}
        snapGrid={[20, 20]}
        onNodeClick={(event, node) => {
          if (node.type !== 'media' || !free) return;
          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
          setMultiSelection([node.id]);
          free.onSelect(node.id);
          if (free.preferences.focusSelection)
            void flowRef.current?.fitView({
              nodes: [{ id: node.id }],
              padding: 0.5,
              maxZoom: 1,
            });
        }}
        onPaneClick={() => {
          setMultiSelection([]);
          free?.onSelect(null);
        }}
        onNodesChange={(changes) => {
          const selections = changes.filter((c) => c.type === 'select');
          if (selections.length)
            setMultiSelection((ids) => {
              const next = new Set(ids);
              for (const c of selections) {
                if (c.type === 'select') {
                  if (c.selected) next.add(c.id);
                  else next.delete(c.id);
                }
              }
              return [...next];
            });
          const moved: Record<string, { x: number; y: number }> = {};
          changes.forEach((change) => {
            if (change.type === 'position' && change.position)
              moved[change.id] = change.position;
          });
          if (Object.keys(moved).length)
            setDragPositions((current) => ({ ...current, ...moved }));
        }}
        onNodeDragStop={(_, node, movedNodes) => {
          free?.onChange((doc) => ({
            ...doc,
            pipeline: {
              ...doc.pipeline,
              visibleNodeIds: doc.pipeline?.visibleNodeIds ?? [],
              positions: {
                ...doc.pipeline?.positions,
                ...Object.fromEntries(
                  (movedNodes.length ? movedNodes : [node]).map((n) => [
                    n.id,
                    n.position,
                  ])
                ),
              },
            },
          }));
          setDragPositions({});
        }}
        minZoom={0.1}
        maxZoom={2}
        proOptions={{ hideAttribution: true }}
        colorMode="dark"
        style={{ background: '#050505' }}
      >
        {(!free || free.preferences.grid) && (
          <Background
            variant={BackgroundVariant.Dots}
            gap={22}
            size={1}
            color="rgba(255,255,255,0.18)"
            bgColor="#050505"
          />
        )}
        <input
          ref={groupColorInput}
          type="color"
          className="sr-only"
          aria-label="所选分组颜色"
          onChange={(e) => editGroup('color', e.target.value)}
        />
        {multiSelection.length > 1 && (
          <div className="absolute top-16 right-5 z-10 flex gap-2 rounded-xl bg-[#232323] p-2 text-xs text-white">
            <span className="p-2">已选 {multiSelection.length} 项</span>
            <button onClick={() => editGroup('group')}>打组</button>
            <button onClick={() => editGroup('ungroup')}>解组</button>
          </div>
        )}
        {free?.tools}
        <PipelineCanvasControls
          onFit={() => focus('overview')}
          extra={free?.controls}
          map={minimapOpen}
          setMap={setMinimapOpen}
        />
      </ReactFlow>
      <PipelineTaskList storyId={storyId} tasks={tasks} loadedAt={loadedAt} />
      {selected && shotEditor ? (
        <div
          className="pointer-events-none absolute inset-y-0 right-0 [&>*]:pointer-events-auto"
          style={{ left: chatInset }}
        >
          <PipelineShotEditor
            key={selected.shot.id}
            shot={selected.shot}
            shortcuts={free?.preferences.shortcuts}
            timeline={shotEditor.timeline}
            onTrimPreview={setTrimPreview}
            label={t(pipelineShotLabelKey(selected), { n: selected.n })}
            sceneDescription={selected.sceneDescription}
            protectedTerms={entities.map((entity) => entity.name)}
            segment={selected.segment}
            storyId={storyId}
            sceneId={selected.sceneId}
            scenePlan={selected.scenePlan}
            onReload={onReload}
            storyboardPlan={board?.story.storyboardPlan ?? null}
            catalog={shotEditor.catalog}
            aspectRatioLock={shotEditor.aspectRatioLock}
            generating={
              Boolean(shotEditor.productionActive) ||
              generatingShotIds.includes(selected.shot.id)
            }
            anchor={(() => {
              const group = nodes.find((node) => node.id === 'storyboard');
              const index = projection.shots.findIndex(
                (shot) => shot.id === selected.shot.id
              );
              if (!group || index < 0 || canvasSize.width < 900)
                return undefined;
              const x =
                viewport.x +
                (group.position.x +
                  STORYBOARD_PADDING +
                  (index % SHOT_COLUMNS) * (SHOT_CARD.width + 24)) *
                  viewport.zoom;
              const y =
                viewport.y +
                (group.position.y +
                  STORYBOARD_PADDING +
                  Math.floor(index / SHOT_COLUMNS) * (SHOT_CARD.height + 24) +
                  SHOT_CARD.height) *
                  viewport.zoom;
              return {
                left: Math.max(
                  16,
                  Math.min(x - chatInset, canvasSize.width - chatInset - 696)
                ),
                top: Math.max(80, Math.min(y + 12, canvasSize.height - 460)),
                trimLeft: Math.max(
                  16,
                  Math.min(
                    x + (SHOT_CARD.width * viewport.zoom) / 2 - 340 - chatInset,
                    canvasSize.width - chatInset - 696
                  )
                ),
                trimTop: Math.max(
                  80,
                  Math.min(y + 12, canvasSize.height - 120)
                ),
                toolbarTop: Math.max(
                  64,
                  y - SHOT_CARD.height * viewport.zoom - 48
                ),
                toolbarLeft: Math.max(
                  Math.min(480, (canvasSize.width - chatInset) / 2),
                  Math.min(
                    x + (SHOT_CARD.width * viewport.zoom) / 2 - chatInset,
                    canvasSize.width -
                      chatInset -
                      Math.min(480, (canvasSize.width - chatInset) / 2)
                  )
                ),
                availableWidth: canvasSize.width - chatInset - 32,
              };
            })()}
            onSubmit={shotEditor.onSubmit}
            onAskAgent={(text) => {
              onEditorOpenChange?.(false);
              shotEditor.onAskAgent(
                selected.shot.id,
                t(pipelineShotLabelKey(selected), { n: selected.n }),
                text
              );
            }}
            onTool={
              shotEditor.onTool
                ? (action) => {
                    onEditorOpenChange?.(false);
                    shotEditor.onTool?.(action, selected.shot.id);
                    setSelectedShotId(null);
                  }
                : undefined
            }
            onOpenTimeline={onOpenEditor}
            onOpenShotView={() => onOpenShot(selected.shot.id)}
            onClose={() => setSelectedShotId(null)}
          />
        </div>
      ) : null}
    </div>
  );
}

/**
 * 锚点单离开任务列表(作业到终态)→ 让编辑器壳重拉(含实体)。实体是作业
 * 结束后由回合写入的,比作业终态晚几秒,所以隔 5s 再拉一次。壳在
 * `director:board-invalidated` 上挂着 reloadAll;回合不在本页发送时(服务端
 * 续跑 / 别的标签页)这是画布唯一能及时看到新实体的路。
 */
const ANCHOR_SETTLE_RELOAD_MS = 5_000;

export function useRefreshEntitiesWhenAnchorsLand(tasks: PipelineTask[]) {
  const liveRef = useRef<Set<string>>(new Set());
  /* 任务列表每次重拉都是新数组:延迟那一拍不能挂在 effect cleanup 上,否则
     下一次重拉(信号触发时只隔 300ms)就把它取消了。只在卸载时清。 */
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(
    () => () => {
      for (const timer of timersRef.current) clearTimeout(timer);
    },
    []
  );
  useEffect(() => {
    const live = new Set(
      tasks.filter((task) => task.anchor).map((task) => task.id)
    );
    const landed = [...liveRef.current].some((id) => !live.has(id));
    liveRef.current = live;
    if (!landed || typeof window === 'undefined') return;
    const invalidate = () =>
      window.dispatchEvent(new Event('director:board-invalidated'));
    invalidate();
    timersRef.current.push(setTimeout(invalidate, ANCHOR_SETTLE_RELOAD_MS));
  }, [tasks]);
}

/**
 * 任务列表里的锚点单 → 画布「生成中」。作业一到终态就离开任务列表,而实体
 * 要等回合把图落库、外壳重拉实体后才出现 —— 中间那几秒占位卡不该闪没:
 * 离开列表的锚点继续挂着,直到同名实体出现或超过 ANCHOR_LINGER_MS。
 */
const ANCHOR_LINGER_MS = 20_000;

function usePendingAnchors(
  tasks: PipelineTask[],
  entities: CreativeEntity[],
  now: number
): PipelinePendingAnchor[] {
  const seenRef = useRef(
    new Map<string, { anchor: PipelinePendingAnchor; lastSeen: number }>()
  );
  return useMemo(() => {
    const seen = seenRef.current;
    const live = new Set<string>();
    for (const task of tasks) {
      if (!task.anchor) continue;
      live.add(task.id);
      seen.set(task.id, {
        anchor: { jobId: task.id, ...task.anchor },
        lastSeen: now,
      });
    }
    const byName = new Map(
      entities.map((entity) => [nameKey(entity.name), entity])
    );
    /* 落地判据:主图单 = 同名实体出现;视图单 = 那个实体有了第二张图。 */
    const landed = (anchor: PipelinePendingAnchor) => {
      const entity = byName.get(nameKey(anchor.name));
      if (!entity) return false;
      if (!anchor.view) return true;
      return Boolean(entity.viewRefs?.[anchor.view]);
    };
    const out: PipelinePendingAnchor[] = [];
    for (const [jobId, entry] of seen) {
      const lingering = !live.has(jobId);
      if (
        lingering &&
        (landed(entry.anchor) || now - entry.lastSeen > ANCHOR_LINGER_MS)
      ) {
        seen.delete(jobId);
        continue;
      }
      out.push(entry.anchor);
    }
    return out;
  }, [tasks, entities, now]);
}

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

export interface PipelineTask {
  id: string;
  mediaType: string;
  canonicalModelId: string;
  state: string;
  createdAt: number;
  /** 锚点图单的归属(director-story-tasks.ts);老服务端没有这个键。 */
  anchor?: {
    kind: PipelinePendingAnchor['kind'];
    name: string;
    view?: PipelinePendingAnchor['view'];
  } | null;
}

const TASK_TYPES = ['image', 'video', 'audio'] as const;

/**
 * 本 story 的在途作业:6s 轮询 + 受理/结算信号即时重拉(user-signal-socket)。
 * 画布(锚点 loading)与任务列表浮窗共用这一份。storyId 为 null = 不拉。
 */
export function usePipelineTasks(storyId: string | null): {
  tasks: PipelineTask[];
  loadedAt: number;
} {
  const [state, setState] = useState<{
    tasks: PipelineTask[];
    loadedAt: number;
  }>(() => ({ tasks: [], loadedAt: Date.now() }));

  useEffect(() => {
    if (!storyId) return;
    let cancelled = false;
    const load = () =>
      fetch(`/api/director/stories/${storyId}/tasks`, { cache: 'no-store' })
        .then((res) => (res.ok ? res.json() : null))
        .then((body: { data?: { tasks?: PipelineTask[] } } | null) => {
          if (cancelled) return;
          setState((prev) => ({
            tasks: body?.data?.tasks ?? prev.tasks,
            loadedAt: Date.now(),
          }));
        })
        .catch(() => undefined);
    void load();
    const timer = setInterval(load, 6_000);
    let signalTimer: ReturnType<typeof setTimeout> | null = null;
    const offSignal = onUserSignal(() => {
      if (signalTimer) return;
      signalTimer = setTimeout(() => {
        signalTimer = null;
        void load();
      }, 300);
    }, ['jobs']);
    return () => {
      cancelled = true;
      clearInterval(timer);
      offSignal();
      if (signalTimer) clearTimeout(signalTimer);
    };
  }, [storyId]);

  return state;
}

export function PipelineTaskList({
  storyId,
  tasks: provided,
  loadedAt,
}: {
  storyId: string;
  /** 由画布传入时不再自己拉(见 usePipelineTasks)。 */
  tasks?: PipelineTask[];
  loadedAt?: number;
}) {
  const t = useDirectorStudioT();
  const elapsed = useAgentElapsed();
  const own = usePipelineTasks(provided ? null : storyId);
  const tasks = provided ?? own.tasks;
  const now = (provided ? loadedAt : own.loadedAt) ?? Date.now();
  const [open, setOpen] = useState(false);

  return (
    <div className="absolute right-5 bottom-16 z-10 w-[250px] rounded-[18px] border border-white/10 bg-[#1a1a1a]/95 text-[#edeef0]">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-3 px-3 py-2.5 text-left"
      >
        <span className="flex size-8 items-center justify-center rounded-[10px] bg-white/10">
          {tasks.length > 0 ? (
            <Loader2 size={15} className="animate-spin" />
          ) : (
            <Check size={15} />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-semibold">
            {t('tasks.title')}
          </span>
          <span className="block text-[11px] text-[#8a9095]">
            {tasks.length > 0
              ? t('tasks.remaining', { count: tasks.length })
              : t('tasks.none')}
          </span>
        </span>
        {open ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
      </button>
      {open && tasks.length > 0 ? (
        <ul className="m-0 max-h-[240px] list-none overflow-y-auto border-t border-white/10 p-1.5">
          {tasks.map((task) => (
            <li
              key={task.id}
              className="flex items-center gap-2 rounded-[8px] px-2 py-1.5 text-[12px]"
            >
              {task.mediaType === 'video' ? (
                <Film size={13} />
              ) : task.mediaType === 'audio' ? (
                <Music2 size={13} />
              ) : (
                <ImageIcon size={13} />
              )}
              <span className="min-w-0 flex-1 truncate">
                {(TASK_TYPES as readonly string[]).includes(task.mediaType)
                  ? t(`tasks.${task.mediaType as (typeof TASK_TYPES)[number]}`)
                  : t('tasks.other')}
              </span>
              <span className="shrink-0 text-[#8a9095]">
                {elapsed(now - task.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function PipelineCanvasControls({
  onFit,
  extra,
  map,
  setMap,
}: {
  onFit: () => void;
  extra?: React.ReactNode;
  map: boolean;
  setMap: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  const flow = useReactFlow();
  const { zoom } = useViewport();
  const t = useDirectorStudioT();

  const percent = Math.round(zoom * 100);
  return (
    <>
      {map ? (
        <MiniMap
          position="bottom-right"
          pannable
          zoomable
          style={{ bottom: 54, background: '#151515' }}
          maskColor="rgba(0,0,0,0.5)"
          nodeColor="#444"
        />
      ) : null}
      <div className="absolute right-5 bottom-4 z-10 flex items-center gap-2 text-[#c8c8c8]">
        {extra}
        <button
          type="button"
          aria-label={t('canvas.fit')}
          onClick={onFit}
          className="flex size-9 items-center justify-center rounded-full border border-white/10 bg-[#171717]"
        >
          <Maximize size={14} />
        </button>
        <div className="flex h-9 items-center rounded-full border border-white/10 bg-[#171717] px-1">
          <button
            type="button"
            aria-label={t('canvas.zoomOut')}
            onClick={() => void flow.zoomOut({ duration: 150 })}
            className="px-2"
          >
            <Minus size={14} />
          </button>
          <select
            aria-label={t('canvas.zoom')}
            value={percent}
            onChange={(event) =>
              void flow.zoomTo(Number(event.target.value) / 100, {
                duration: 150,
              })
            }
            className="w-14 appearance-none bg-transparent text-center text-xs outline-none"
          >
            {[...new Set([25, 50, 65, 75, 100, 125, 150, 200, percent])]
              .sort((a, b) => a - b)
              .map((value) => (
                <option key={value} value={value}>
                  {value}%
                </option>
              ))}
          </select>
          <button
            type="button"
            aria-label={t('canvas.zoomIn')}
            onClick={() => void flow.zoomIn({ duration: 150 })}
            className="px-2"
          >
            <Plus size={14} />
          </button>
        </div>
        <button
          type="button"
          aria-label={t('canvas.minimap')}
          aria-expanded={map}
          onClick={() => setMap(!map)}
          className="flex size-9 items-center justify-center rounded-full border border-white/10 bg-[#171717]"
        >
          <MapIcon size={14} />
        </button>
      </div>
    </>
  );
}
