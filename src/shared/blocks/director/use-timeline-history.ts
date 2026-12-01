'use client';

/**
 * 时间线撤销/重做(批②-B):包在 useDirectorTimeline 外面的动作历史层。
 *
 * 形状:每次成功的 create/patch/delete 压一条 {undo, redo} 自包含操作对;
 * undo 执行逆操作并把该条移入 redo 栈,redo 反之;新动作清空 redo 栈。
 * 经典坑=delete 的逆操作(重建)会拿到**新 id**,栈里后续条目引用旧 id
 * 即断链 —— 用「逻辑 id + 别名表」解:操作存首次见到的 server id,执行时
 * 经 aliasRef 解析到当前 id,重建后回写别名。
 *
 * 边界:只盖时间线 clip 操作(故事板 scene/shot 归 agent/板环,不入栈);
 * 含 before/afterClipId 的排序补丁今天 UI 不会发,真遇到就清栈降级
 * (诚实失忆好过错误还原)。栈深 50。
 */
import { useCallback, useMemo, useRef, useState } from 'react';

import type {
  DirectorClip,
  DirectorClipCreateInput,
  DirectorClipPatchInput,
} from '@/shared/contracts/director';
import {
  clipEditState,
  inverseClipEdit,
  type DirectorClipEdit,
} from '@/shared/contracts/director-clip-edit';
import { planInlineVideoEdit } from '@/shared/lib/director-inline-video-edit';
import { getUuid } from '@/shared/lib/hash';

import type { DirectorTimelineApi } from './use-director-timeline';

const STACK_MAX = 50;

/** 可逆的值字段(与 DirectorClipPatchInput 同名)。 */
const PATCH_KEYS = [
  'timelineStartMs',
  'durationMs',
  'sourceInMs',
  'sourceOutMs',
  'speed',
  'volume',
  'text',
  'style',
  'position',
] as const;

type Op =
  | { type: 'atomic'; edit: DirectorClipEdit }
  | { type: 'create'; logicalId: string; input: DirectorClipCreateInput }
  | { type: 'patch'; logicalId: string; patch: DirectorClipPatchInput }
  /** 涟漪编辑:一次拖拽会挪动后面所有 clip,必须整批当一条撤销记录。 */
  | {
      type: 'patch-many';
      patches: { logicalId: string; patch: DirectorClipPatchInput }[];
    }
  | { type: 'delete'; logicalId: string };

interface HistoryEntry {
  undo: Op;
  redo: Op;
}

function clipToCreateInput(
  clip: DirectorClip,
  clips: DirectorClip[]
): DirectorClipCreateInput {
  const track = (clip.trackId.split(':').pop() ?? 'video') as never;
  // 同轨内按 order 排,取被删 clip 的前驱做重建锚点(恢复原位)。
  const sameTrack = clips
    .filter((c) => c.trackId === clip.trackId && c.id !== clip.id)
    .sort((a, b) => (a.order < b.order ? -1 : 1));
  const prev = [...sameTrack].reverse().find((c) => c.order < clip.order);
  return {
    track,
    kind: clip.kind,
    afterClipId: prev?.id,
    shotId: clip.shotId ?? undefined,
    resourceUrl: clip.resourceUrl ?? undefined,
    resourceType: (clip.resourceType ?? undefined) as never,
    timelineStartMs: clip.timelineStartMs,
    durationMs: clip.durationMs ?? undefined,
    sourceInMs: clip.sourceInMs ?? undefined,
    sourceOutMs: clip.sourceOutMs ?? undefined,
    speed: clip.speed,
    volume: clip.volume,
    text: clip.text ?? undefined,
    style: (clip.style ?? undefined) as never,
    position: (clip.position ?? undefined) as never,
  };
}

export function useTimelineHistory(timeline: DirectorTimelineApi) {
  const [undoStack, setUndoStack] = useState<HistoryEntry[]>([]);
  const [redoStack, setRedoStack] = useState<HistoryEntry[]>([]);
  const aliasRef = useRef(new Map<string, string>());
  const busyRef = useRef(false);

  const clipsRef = useRef(timeline.clips);
  clipsRef.current = timeline.clips;

  const resolve = (logicalId: string) =>
    aliasRef.current.get(logicalId) ?? logicalId;

  const push = (entry: HistoryEntry) => {
    setUndoStack((prev) => [...prev.slice(-(STACK_MAX - 1)), entry]);
    setRedoStack([]);
  };

  const clearHistory = () => {
    setUndoStack([]);
    setRedoStack([]);
    aliasRef.current.clear();
  };

  const createClip = useCallback(
    async (input: DirectorClipCreateInput) => {
      const id = await timeline.createClip(input);
      if (id) {
        push({
          undo: { type: 'delete', logicalId: id },
          redo: { type: 'create', logicalId: id, input },
        });
      }
      return id;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [timeline.createClip]
  );

  const patchClip = useCallback(
    async (clipId: string, patch: DirectorClipPatchInput) => {
      if (patch.beforeClipId !== undefined || patch.afterClipId !== undefined) {
        // 排序补丁不可逆记录(今天 UI 不发)——降级清栈。
        const ok = await timeline.patchClip(clipId, patch);
        if (ok) clearHistory();
        return ok;
      }
      const prev = clipsRef.current.find((c) => c.id === clipId);
      const ok = await timeline.patchClip(clipId, patch);
      if (ok && prev) {
        const reverse: Record<string, unknown> = {};
        for (const key of PATCH_KEYS) {
          if (patch[key] !== undefined && prev[key] != null) {
            reverse[key] = prev[key];
          }
        }
        if (Object.keys(reverse).length > 0) {
          push({
            undo: {
              type: 'patch',
              logicalId: clipId,
              patch: reverse as DirectorClipPatchInput,
            },
            redo: { type: 'patch', logicalId: clipId, patch },
          });
        }
      }
      return ok;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [timeline.patchClip]
  );

  /** 底层没给批量口(只读示例壳的 stub)就退回逐条,行为不变只是多几次刷。 */
  const runPatchMany = useCallback(
    async (patches: { clipId: string; patch: DirectorClipPatchInput }[]) => {
      if (timeline.patchClips) return timeline.patchClips(patches);
      let ok = true;
      for (const { clipId, patch } of patches) {
        if (!(await timeline.patchClip(clipId, patch))) ok = false;
      }
      return ok;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [timeline.patchClips, timeline.patchClip]
  );

  /**
   * 批量补丁(涟漪):整批只压**一条**历史记录 —— 一次拖拽在用户眼里就是
   * 一步,撤销要一次性还原,不能让人按 N 次 ⌘Z 才回到原样。
   */
  const patchClips = useCallback(
    async (patches: { clipId: string; patch: DirectorClipPatchInput }[]) => {
      if (patches.length === 0) return true;
      const before = patches.map(({ clipId, patch }) => {
        const prev = clipsRef.current.find((c) => c.id === clipId);
        const reverse: Record<string, unknown> = {};
        if (prev) {
          for (const key of PATCH_KEYS) {
            if (patch[key] !== undefined && prev[key] != null) {
              reverse[key] = prev[key];
            }
          }
        }
        return {
          logicalId: clipId,
          patch: reverse as DirectorClipPatchInput,
          reversible: Object.keys(reverse).length > 0,
        };
      });
      const ok = await runPatchMany(patches);
      const reversible = before.filter((b) => b.reversible);
      if (ok && reversible.length > 0) {
        push({
          undo: {
            type: 'patch-many',
            patches: reversible.map(({ logicalId, patch }) => ({
              logicalId,
              patch,
            })),
          },
          redo: {
            type: 'patch-many',
            patches: patches.map(({ clipId, patch }) => ({
              logicalId: clipId,
              patch,
            })),
          },
        });
      }
      return ok;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [runPatchMany]
  );

  const editClips = useCallback(
    async (edit: DirectorClipEdit) => {
      if (busyRef.current || !timeline.editClips) return false;
      busyRef.current = true;
      try {
        const ok = await timeline.editClips(edit);
        if (ok)
          push({
            undo: { type: 'atomic', edit: inverseClipEdit(edit) },
            redo: { type: 'atomic', edit },
          });
        return ok;
      } finally {
        busyRef.current = false;
      }
    },
    [timeline.editClips]
  );

  /** Use the same atomic source-window edit as inline splitting: no new shot,
   * no stale board reference, and both halves form one reversible operation. */
  const splitClip = useCallback(
    async (clipId: string, atMs: number) => {
      if (!timeline.editClips) return null;
      const clip = clipsRef.current.find(
        (candidate) => candidate.id === clipId
      );
      if (!clip || clip.kind === 'text' || !Number.isFinite(atMs)) return null;
      if (clip.sourceOutMs == null && clip.durationMs == null) return null;
      const sourceIn = clip.sourceInMs ?? 0;
      const sourceOut =
        clip.sourceOutMs ??
        Math.round(sourceIn + clip.durationMs! * clip.speed);
      const sourceSplit = Math.round(
        sourceIn + (atMs - clip.timelineStartMs) * clip.speed
      );
      const rightId = `dcl_${getUuid()}`;
      let edit: DirectorClipEdit;
      try {
        edit = planInlineVideoEdit({
          kind: 'split',
          clip,
          shotId: clip.shotId ?? '',
          url: clip.resourceUrl ?? '',
          totalMs: sourceOut,
          splitMs: sourceSplit,
          clips: clipsRef.current,
          leftId: clip.id,
          rightId,
        });
      } catch {
        return null;
      }
      return (await editClips(edit)) ? rightId : null;
    },
    [timeline.editClips, editClips]
  );

  const deleteClip = useCallback(
    async (clipId: string) => {
      const prev = clipsRef.current.find((c) => c.id === clipId);
      if (prev && timeline.editClips) {
        return editClips({
          changes: [{ id: clipId, expected: clipEditState(prev), next: null }],
        });
      }
      const ok = await timeline.deleteClip(clipId);
      if (ok && prev) {
        push({
          undo: {
            type: 'create',
            logicalId: clipId,
            input: clipToCreateInput(prev, clipsRef.current),
          },
          redo: { type: 'delete', logicalId: clipId },
        });
      }
      return ok;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [timeline.deleteClip, timeline.editClips, editClips]
  );

  /** 执行一个自包含操作;create 成功回写别名让后续条目跟上新 id。 */
  const runOp = useCallback(
    async (op: Op): Promise<boolean> => {
      if (op.type === 'atomic') {
        return (
          timeline.editClips?.({
            changes: op.edit.changes.map((c) => ({ ...c, id: resolve(c.id) })),
          }) ?? false
        );
      }
      if (op.type === 'create') {
        const newId = await timeline.createClip(op.input);
        if (!newId) return false;
        aliasRef.current.set(op.logicalId, newId);
        return true;
      }
      if (op.type === 'patch') {
        return timeline.patchClip(resolve(op.logicalId), op.patch);
      }
      if (op.type === 'patch-many') {
        return runPatchMany(
          op.patches.map(({ logicalId, patch }) => ({
            clipId: resolve(logicalId),
            patch,
          }))
        );
      }
      return timeline.deleteClip(resolve(op.logicalId));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      timeline.createClip,
      timeline.patchClip,
      runPatchMany,
      timeline.deleteClip,
      timeline.editClips,
    ]
  );

  const undo = useCallback(async () => {
    if (busyRef.current) return;
    const entry = undoStack[undoStack.length - 1];
    if (!entry) return;
    busyRef.current = true;
    try {
      const ok = await runOp(entry.undo);
      if (!ok && entry.undo.type === 'atomic') return;
      setUndoStack((prev) => prev.slice(0, -1));
      // 失败(clip 已被并发改掉等)丢弃该条不入 redo:错误还原更糟。
      if (ok) setRedoStack((prev) => [...prev, entry]);
    } finally {
      busyRef.current = false;
    }
  }, [undoStack, runOp]);

  const redo = useCallback(async () => {
    if (busyRef.current) return;
    const entry = redoStack[redoStack.length - 1];
    if (!entry) return;
    busyRef.current = true;
    try {
      const ok = await runOp(entry.redo);
      if (!ok && entry.redo.type === 'atomic') return;
      setRedoStack((prev) => prev.slice(0, -1));
      if (ok) setUndoStack((prev) => [...prev, entry]);
    } finally {
      busyRef.current = false;
    }
  }, [redoStack, runOp]);

  return useMemo(
    () => ({
      ...timeline,
      createClip,
      patchClip,
      patchClips,
      splitClip,
      editClips: timeline.editClips ? editClips : undefined,
      deleteClip,
      undo,
      redo,
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
    }),
    [
      timeline,
      createClip,
      patchClip,
      patchClips,
      splitClip,
      editClips,
      deleteClip,
      undo,
      redo,
      undoStack.length,
      redoStack.length,
    ]
  );
}

export type TimelineHistoryApi = ReturnType<typeof useTimelineHistory>;
