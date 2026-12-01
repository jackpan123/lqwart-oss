'use client';

/**
 * 我们换成 `x-lqwart-*` 同形三键;OS 文件拖放(dataTransfer.files)另走一路。
 *
 * 右 25% = after(在该镜前/后**插入新镜**),中间 = replace(覆盖本镜)。
 */
import { useCallback, useRef, useState, type DragEvent } from 'react';

export const MENTION_DRAG_MIME = 'application/x-lqwart-mention';
export const MEDIA_DRAG_MIME = 'application/x-lqwart-director-media';

/** 自拖标记:拖起时写一条 `…source-shot.{id}`,目标镜是自己时整条不生效。 */
export function sourceShotMime(shotId: string): string {
  return `application/x-lqwart-source-shot.${shotId.toLowerCase()}`;
}

export interface DirectorMediaDragData {
  url: string;
  thumbnailUrl?: string;
  mediaType: 'image' | 'video' | 'audio';
  width?: number;
  height?: number;
  sourceShotId?: string;
}

export type MentionDragPayload =
  | { type: 'shot'; id: string; label: string; resourceUrl?: string }
  | { type: 'scene'; id: string; label: string };

/** 聊天 @mention 负载(消费方:composer 的 drop 区,见 needsFromOthers)。 */
export function setMentionDragData(
  dt: DataTransfer,
  payload: MentionDragPayload
) {
  dt.setData(MENTION_DRAG_MIME, JSON.stringify(payload));
  dt.setData('text/plain', `@${payload.label}`);
  dt.effectAllowed = 'copy';
}

export function readMentionDragData(dt: DataTransfer): MentionDragPayload | null {
  const raw = dt.getData(MENTION_DRAG_MIME);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as MentionDragPayload;
    if (
      (parsed?.type === 'shot' || parsed?.type === 'scene') &&
      typeof parsed.id === 'string' &&
      parsed.id.length > 0
    ) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function setDirectorMediaDragData(
  dt: DataTransfer,
  data: DirectorMediaDragData
) {
  dt.setData(MEDIA_DRAG_MIME, JSON.stringify(data));
  dt.setData('text/uri-list', data.url);
  dt.effectAllowed = 'copy';
  if (data.sourceShotId) dt.setData(sourceShotMime(data.sourceShotId), '1');
}

export function readDirectorMediaDragData(
  dt: DataTransfer
): DirectorMediaDragData | null {
  const raw = dt.getData(MEDIA_DRAG_MIME);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as DirectorMediaDragData;
    return typeof parsed?.url === 'string' && parsed.url.length > 0
      ? parsed
      : null;
  } catch {
    return null;
  }
}

export function setShotDragData(
  dt: DataTransfer,
  input: {
    shotId: string;
    label: string;
    media?: {
      url: string;
      thumbnailUrl?: string;
      mediaType: 'image' | 'video';
      width?: number;
      height?: number;
    };
  }
) {
  setMentionDragData(dt, {
    type: 'shot',
    id: input.shotId,
    label: input.label,
    ...(input.media ? { resourceUrl: input.media.url } : {}),
  });
  if (input.media) {
    setDirectorMediaDragData(dt, {
      ...input.media,
      sourceShotId: input.shotId,
    });
  }
}

export function setSceneDragData(
  dt: DataTransfer,
  input: { sceneId: string; label: string }
) {
  setMentionDragData(dt, {
    type: 'scene',
    id: input.sceneId,
    label: input.label,
  });
}

/** 一次 drop 能落到镜头上的东西:OS 文件,或站内已有 URL 的媒体。 */
export type ShotDropPayload =
  | { kind: 'file'; file: File; mediaType: 'image' | 'video' }
  | {
      kind: 'media';
      url: string;
      thumbnailUrl?: string;
      mediaType: 'image' | 'video';
      width?: number;
      height?: number;
    };

export type ShotDropZone = 'before' | 'after' | 'replace';

function fileMediaType(file: File): 'image' | 'video' | null {
  if (file.type.startsWith('image/')) return 'image';
  if (file.type.startsWith('video/')) return 'video';
  return null;
}

function payloadFromEvent(
  dt: DataTransfer,
  targetShotId?: string
): ShotDropPayload | null {
  const media = readDirectorMediaDragData(dt);
  if (media) {
    if (media.mediaType === 'audio') return null;
    if (targetShotId && media.sourceShotId === targetShotId) return null;
    return {
      kind: 'media',
      url: media.url,
      ...(media.thumbnailUrl ? { thumbnailUrl: media.thumbnailUrl } : {}),
      mediaType: media.mediaType,
      ...(media.width ? { width: media.width } : {}),
      ...(media.height ? { height: media.height } : {}),
    };
  }
  const file = dt.files?.[0];
  if (file) {
    const mediaType = fileMediaType(file);
    if (!mediaType) return null;
    return { kind: 'file', file, mediaType };
  }
  return null;
}

/** 拖进来的东西是不是我们认的(dragover 阶段只能看 types,看不到内容)。 */
function draggingMedia(dt: DataTransfer | null): boolean {
  if (!dt) return false;
  const types = Array.from(dt.types ?? []);
  return types.includes(MEDIA_DRAG_MIME) || types.includes('Files');
}

/**
 * 镜头拖放靶。`edges` 为 false 时只有 replace 一区(Shot 视图画布);
 * 为 true 时按指针 x 分 before / replace / after(Scene 卡)。
 */
export function useShotMediaDrop({
  onDrop,
  onInsert,
  disabled,
  targetShotId,
  edges = false,
}: {
  onDrop: (payload: ShotDropPayload) => void;
  /** 左右缘落点:在本镜之前/之后插入新镜(缺省则边缘也按 replace 处理)。 */
  onInsert?: (side: 'before' | 'after', payload: ShotDropPayload) => void;
  disabled?: boolean;
  targetShotId?: string;
  edges?: boolean;
}) {
  const [dropZone, setDropZone] = useState<ShotDropZone | null>(null);
  const depth = useRef(0);

  const zoneFor = useCallback(
    (event: DragEvent<HTMLElement>): ShotDropZone => {
      if (!edges || !onInsert) return 'replace';
      const rect = event.currentTarget.getBoundingClientRect();
      if (rect.width <= 0) return 'replace';
      const ratio = (event.clientX - rect.left) / rect.width;
      if (ratio < 0.25) return 'before';
      if (ratio > 0.75) return 'after';
      return 'replace';
    },
    [edges, onInsert]
  );

  const reset = useCallback(() => {
    depth.current = 0;
    setDropZone(null);
  }, []);

  const dropProps = {
    onDragEnter: (event: DragEvent<HTMLElement>) => {
      if (disabled || !draggingMedia(event.dataTransfer)) return;
      event.preventDefault();
      depth.current += 1;
      setDropZone(zoneFor(event));
    },
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (disabled || !draggingMedia(event.dataTransfer)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      setDropZone(zoneFor(event));
    },
    onDragLeave: (event: DragEvent<HTMLElement>) => {
      if (disabled) return;
      event.preventDefault();
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setDropZone(null);
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      if (disabled || !draggingMedia(event.dataTransfer)) return;
      event.preventDefault();
      event.stopPropagation();
      const zone = zoneFor(event);
      reset();
      const payload = payloadFromEvent(event.dataTransfer, targetShotId);
      if (!payload) return;
      if (zone !== 'replace' && onInsert) onInsert(zone, payload);
      else onDrop(payload);
    },
  };

  return { dropProps, dropZone, isDragOver: dropZone !== null };
}
