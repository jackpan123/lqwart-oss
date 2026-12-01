'use client';

/**
 * Director 编辑器故事板数据环(P2):一次 GET /board 取全,增删改后整刷。
 * 板体量小(≤50 scene / ≤200 shot),整刷比乐观补丁省对账;后续 P4 agent
 * 写板走事件流时再换增量。
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { appendUploadFiles } from '@/shared/blocks/image-suite/upload-duration';
import type {
  DirectorBoard,
  DirectorScenePatchInput,
  DirectorShotCreateInput,
  DirectorShotPatchInput,
} from '@/shared/contracts/director';

interface Envelope<T> {
  success: boolean;
  data?: T;
}

async function call<T = unknown>(
  url: string,
  init?: RequestInit
): Promise<T | null> {
  try {
    const res = await fetch(url, init);
    const payload = (await res.json()) as Envelope<T>;
    if (!payload.success) return null;
    return (payload.data ?? ({} as T)) as T;
  } catch {
    return null;
  }
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** 冷启瞬时 5xx 抖动下首载别一枪判死(报错≠终局),退避重试再收口。 */
const FIRST_LOAD_RETRIES = 2;
const RETRY_BASE_MS = 500;

/**
 * 浏览器侧探视频时长/尺寸:资产上传口只探图片,视频三项全空;缺 duration
 * 会让时间线把 clip 兜底成 5s、导出跟着切错时长(生产实锤:7s 上传件导
 * 出只剩 5s)。音频轨 probeAudioDurationMs 同款做法。
 */
const probeVideoMetadata = (file: File) =>
  new Promise<{ durationMs: number; width: number; height: number } | null>(
    (resolve) => {
      const url = URL.createObjectURL(file);
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.onloadedmetadata = () => {
        URL.revokeObjectURL(url);
        resolve(
          Number.isFinite(video.duration) && video.duration > 0
            ? {
                durationMs: Math.round(video.duration * 1000),
                width: video.videoWidth,
                height: video.videoHeight,
              }
            : null
        );
      };
      video.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      video.src = url;
    }
  );

/** 探测挂住(慢源 / 被拦)时的收工时限 —— 导入不为一次探测无限等下去。 */
const URL_PROBE_TIMEOUT_MS = 8_000;

/**
 * `probeMediaMetadataFromUrl` 的产物。`duration` 是**秒** —— 与
 * `DirectorResourceMetadata.duration` 同单位,别顺手换成毫秒(上面那只
 * `probeVideoMetadata` 回的才是 ms,两只不同源)。
 *
 * 写成 type 而不是 interface:它要被摊进 `resourceMetadata`
 * (`Record<string, unknown>`),interface 拿不到隐式索引签名。
 */
export type ProbedMediaMetadata = {
  width?: number;
  height?: number;
  duration?: number;
};

/**
 * 从**已有 URL** 的媒体上探真实宽高/时长 —— Import Media 弹层选中的库存件
 * 走这条(上面那只 `probeVideoMetadata` 只吃 `File`,喂不进 URL)。
 *
 * **不许被顺手删掉**:`addVersionFromUrl` 的 `resourceMetadata` 完全由调用方
 * 给,`POST /api/director/shots/[id]/versions` 是原样落库、不回填。于是
 * - 缺 `duration`:时间线把 clip 兜底成 5s、导出跟着切错时长(与
 *   `probeVideoMetadata` 同一条生产实锤:7s 的件导出只剩 5s);
 * - 缺 `width/height`:`versionAspectRatio()` 退回 `1 / 1`,右栏版本墙的两列
 *   瀑布流会把一条 16:9 的片排成方块。
 *
 * 跨源没问题:`duration` / `videoWidth` / `naturalWidth` 都是**元数据**,同源
 * 策略污染的只有像素数据(canvas 读取那一类),这里不碰像素。
 *
 * 探不到就回空对象、**不抛**:导入不该为一次探测失败整单作废 —— 落一版没有
 * 画幅数据的媒体,也远比「点了没反应」强。
 */
export function probeMediaMetadataFromUrl(
  url: string,
  type: 'image' | 'video'
): Promise<ProbedMediaMetadata> {
  return new Promise<ProbedMediaMetadata>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = (value: ProbedMediaMetadata) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(value);
    };
    timer = setTimeout(() => done({}), URL_PROBE_TIMEOUT_MS);

    if (type === 'image') {
      const image = new Image();
      image.onload = () =>
        done(
          image.naturalWidth && image.naturalHeight
            ? { width: image.naturalWidth, height: image.naturalHeight }
            : {}
        );
      image.onerror = () => done({});
      image.src = url;
      return;
    }

    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () =>
      done({
        ...(video.videoWidth ? { width: video.videoWidth } : {}),
        ...(video.videoHeight ? { height: video.videoHeight } : {}),
        ...(Number.isFinite(video.duration) && video.duration > 0
          ? { duration: video.duration }
          : {}),
      });
    video.onerror = () => done({});
    video.src = url;
  });
}

/**
 * 建场景并**拿回新场景/新镜头的 id**(POST /scenes 本来就回 `{sceneId, shotId}`,
 * 只是 hook 上的 `createScene` 为了别的调用方一直只回布尔)。
 *
 * 为什么不直接改 `DirectorBoardApi.createScene` 的返回值:示例壳
 * (`director-example-shell.tsx`)里那份 `lockedBoardApi()` 是**逐成员写死**的
 * stub,改成员签名或加成员都会当场把那边打红 —— 所以做成一个独立导出的函数。
 *
 * 调用方拿到 shotId 后自己决定往上落什么(Add Blank Scene 那行的
 * 「choose from Creations」就是建完场景直接把选中的媒体落成第一镜的版本),
 * 落完记得 `board.reload()`。
 */
export async function createDirectorSceneReturningIds(
  storyId: string,
  afterSceneId?: string
): Promise<{ sceneId: string; shotId: string | null } | null> {
  return call<{ sceneId: string; shotId: string | null }>(
    `/api/director/stories/${storyId}/scenes`,
    json(afterSceneId ? { afterSceneId } : {})
  );
}

export function useDirectorBoard(storyId: string, enabled: boolean) {
  const [board, setBoard] = useState<DirectorBoard | null>(null);
  const [failed, setFailed] = useState(false);
  const aliveRef = useRef(true);
  /** 闭包里读 state 会钉死在首渲染值(P2 审查发现),存在性判断走 ref。 */
  const hasBoardRef = useRef(false);

  const reload = useCallback(async () => {
    // 首载重试;已有板时的刷新失败单发不重试、静默保留旧板 —— 编辑器
    // 不为一次网络抖动清屏。
    const retries = hasBoardRef.current ? 0 : FIRST_LOAD_RETRIES;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt > 0) await sleep(RETRY_BASE_MS * 2 ** (attempt - 1));
      if (!aliveRef.current) return;
      const data = await call<DirectorBoard>(
        `/api/director/stories/${storyId}/board`
      );
      if (!aliveRef.current) return;
      if (data) {
        hasBoardRef.current = true;
        setBoard(data);
        setFailed(false);
        return;
      }
    }
    if (!hasBoardRef.current) setFailed(true);
  }, [storyId]);

  useEffect(() => {
    aliveRef.current = true;
    if (enabled) void reload();
    return () => {
      aliveRef.current = false;
    };
  }, [enabled, reload]);

  /**
   * 建项连点闸:两个并发 create 会读到同一兄弟快照、算出相等的排序键
   * (服务端对此已降级不 500,但顺序仍会含糊)——串行化最省事。
   */
  const creatingRef = useRef(false);

  const createScene = useCallback(
    async (afterSceneId?: string) => {
      if (creatingRef.current) return false;
      creatingRef.current = true;
      try {
        const created = await call(
          `/api/director/stories/${storyId}/scenes`,
          json(afterSceneId ? { afterSceneId } : {})
        );
        if (created) await reload();
        return created != null;
      } finally {
        creatingRef.current = false;
      }
    },
    [storyId, reload]
  );

  const patchScene = useCallback(
    async (sceneId: string, patch: DirectorScenePatchInput) => {
      const ok = await call(`/api/director/scenes/${sceneId}`, {
        ...json(patch),
        method: 'PATCH',
      });
      if (ok) await reload();
      return ok != null;
    },
    [reload]
  );

  const deleteScene = useCallback(
    async (sceneId: string) => {
      const ok = await call(`/api/director/scenes/${sceneId}`, {
        method: 'DELETE',
      });
      if (ok) await reload();
      return ok != null;
    },
    [reload]
  );

  const createShot = useCallback(
    async (sceneId: string, input: DirectorShotCreateInput = {}) => {
      if (creatingRef.current) return null;
      creatingRef.current = true;
      try {
        const created = await call<{ shotId: string }>(
          `/api/director/scenes/${sceneId}/shots`,
          json(input)
        );
        if (created) await reload();
        return created?.shotId ?? null;
      } finally {
        creatingRef.current = false;
      }
    },
    [reload]
  );

  const patchShot = useCallback(
    async (shotId: string, patch: DirectorShotPatchInput) => {
      const ok = await call(`/api/director/shots/${shotId}`, {
        ...json(patch),
        method: 'PATCH',
      });
      if (ok) await reload();
      return ok != null;
    },
    [reload]
  );

  const duplicateScene = useCallback(
    async (sceneId: string) => {
      const created = await call<{ sceneId: string }>(
        `/api/director/scenes/${sceneId}/duplicate`,
        { method: 'POST' }
      );
      if (created) await reload();
      return created?.sceneId ?? null;
    },
    [reload]
  );

  const duplicateShot = useCallback(
    async (shotId: string) => {
      const created = await call<{ shotId: string }>(
        `/api/director/shots/${shotId}/duplicate`,
        { method: 'POST' }
      );
      if (created) await reload();
      return created?.shotId ?? null;
    },
    [reload]
  );

  const deleteShot = useCallback(
    async (shotId: string) => {
      const ok = await call(`/api/director/shots/${shotId}`, {
        method: 'DELETE',
      });
      if (ok) await reload();
      return ok != null;
    },
    [reload]
  );

  const deleteVersion = useCallback(
    async (versionId: string) => {
      const ok = await call(`/api/director/versions/${versionId}`, {
        method: 'DELETE',
      });
      if (ok) await reload();
      return ok != null;
    },
    [reload]
  );

  /** 已有可访问 URL 的媒体直接落版本(Grab Frame 的帧出口)。 */
  const addVersionFromUrl = useCallback(
    async (
      shotId: string,
      input: {
        type: 'image' | 'video';
        resourceUrl: string;
        resourceMetadata?: Record<string, unknown>;
      }
    ) => {
      const created = await call(
        `/api/director/shots/${shotId}/versions`,
        json(input)
      );
      if (created) await reload();
      return created != null;
    },
    [reload]
  );

  /**
   * 上传媒体作新版本:先走资产库上传口(入库、去重、可复用),再把返回
   * URL 写成版本。两步失败都报 null,由调用方吐 toast。
   */
  const uploadVersion = useCallback(
    async (shotId: string, file: File) => {
      const form = new FormData();
      /* 视频时长随表单带上(浏览器探);下面那次补探仍保留,给宽高用。 */
      await appendUploadFiles(form, [file]);
      const uploaded = await call<{
        items: {
          url: string;
          thumbUrl?: string | null;
          width?: number | null;
          height?: number | null;
          durationMs?: number | null;
        }[];
      }>('/api/assets/upload', { method: 'POST', body: form });
      const item = uploaded?.items?.[0];
      if (!item?.url) return false;

      const isImage = file.type.startsWith('image/');
      // 上传口对视频不回 width/height/durationMs,浏览器侧补探。
      const probed =
        !isImage && (!item.durationMs || !item.width || !item.height)
          ? await probeVideoMetadata(file)
          : null;
      const width = item.width ?? probed?.width;
      const height = item.height ?? probed?.height;
      const durationMs = item.durationMs ?? probed?.durationMs;
      const created = await call(
        `/api/director/shots/${shotId}/versions`,
        json({
          type: isImage ? 'image' : 'video',
          resourceUrl: item.url,
          ...(item.thumbUrl ? { resourceThumbnailUrl: item.thumbUrl } : {}),
          resourceMetadata: {
            mediaType: isImage ? 'image' : 'video',
            ...(width ? { width } : {}),
            ...(height ? { height } : {}),
            ...(durationMs ? { duration: durationMs / 1000 } : {}),
          },
        })
      );
      if (created) await reload();
      return created != null;
    },
    [reload]
  );

  return {
    board,
    failed,
    reload,
    createScene,
    patchScene,
    duplicateScene,
    deleteScene,
    createShot,
    patchShot,
    duplicateShot,
    deleteShot,
    deleteVersion,
    addVersionFromUrl,
    uploadVersion,
  };
}

export type DirectorBoardApi = ReturnType<typeof useDirectorBoard>;
