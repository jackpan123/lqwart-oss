/**
 * 镜头媒体取图:活动版本的缩略优先;视频版本没有缩略时走 CF 边缘取帧
 * (videoFrameUrl)—— 绝不在列表里摆 <video> 当封面(2026-08-17 生产实锤,
 * 见 asset-url.ts 头注)。
 *
 * 两处共用一份词表 —— 此前两边各抄了一份,选项都对不上。
 *
 * 2026-09-06 第三批:资源库的**源**从「板上已有版本」换成故事级资源库
 * (`GET /api/director/stories/[id]/resources`)。本文件只做纯投影 + 筛选,
 * 不发请求(取数在 use-director-resources.ts)。
 */
import { videoFrameUrl } from '@/shared/blocks/image-suite/asset-url';
import type {
  DirectorBoard,
  DirectorResourceFailure,
  DirectorResourceMetadata,
  DirectorResourceStatus,
  DirectorResourceUsage,
  DirectorShot,
  DirectorShotVersion,
  DirectorStoryResource,
} from '@/shared/contracts/director';

export function shotThumbUrl(
  shot: DirectorShot,
  width: number
): string | null {
  const active = shot.versions.find((v) => v.id === shot.activeVersionId);
  if (!active) return null;
  if (active.resourceThumbnailUrl) return active.resourceThumbnailUrl;
  if (active.type === 'image') return active.resourceUrl;
  return videoFrameUrl(active.resourceUrl, width);
}

/** 单个版本的缩略(同一套优先级:缩略 → 图直出 → 视频边缘取帧)。 */
export function versionThumbUrl(
  version: DirectorShotVersion,
  width: number
): string | null {
  if (version.resourceThumbnailUrl) return version.resourceThumbnailUrl;
  if (version.type === 'image') return version.resourceUrl;
  return videoFrameUrl(version.resourceUrl, width);
}

/** 故事画幅章:首个视频版本的真实宽高推比例(无内容默认 16:9)。 */
export function boardAspectLabel(
  board: { scenes: Array<{ shots: DirectorShot[] }> } | null
): string {
  for (const scene of board?.scenes ?? []) {
    for (const shot of scene.shots) {
      const active = shot.versions.find((v) => v.id === shot.activeVersionId);
      const meta = active?.resourceMetadata as
        | { width?: number; height?: number }
        | undefined;
      if (active?.type === 'video' && meta?.width && meta?.height) {
        const r = meta.width / meta.height;
        if (Math.abs(r - 16 / 9) < 0.05) return '16:9';
        if (Math.abs(r - 9 / 16) < 0.03) return '9:16';
        if (Math.abs(r - 1) < 0.03) return '1:1';
        return `${meta.width}:${meta.height}`;
      }
    }
  }
  return '16:9';
}

/**
 * (我们之前永远只输出 `Ns`,一条 90 秒的素材会显示成 `90s`。)
 */
export function formatDurationCompact(ms: number): string {
  const total = Math.round(ms / 1000);
  if (total < 60) return `${total}s`;
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** 版本时长(ms);metadata.duration 是秒。 */
export function versionDurationMs(version: DirectorShotVersion): number | null {
  const meta = version.resourceMetadata as { duration?: number } | null;
  return typeof meta?.duration === 'number'
    ? Math.round(meta.duration * 1000)
    : null;
}

export function versionAspectRatio(version: DirectorShotVersion): string {
  const meta = version.resourceMetadata as
    | { width?: number; height?: number }
    | null;
  return meta?.width && meta?.height ? `${meta.width} / ${meta.height}` : '1 / 1';
}

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

export interface NumberedShot {
  shot: DirectorShot;
  /** 1 起的场景序号。 */
  sceneIndex: number;
  /** 1 起的场景内镜头序号。 */
  shotIndex: number;
}

export function numberedShots(board: DirectorBoard | null): NumberedShot[] {
  const out: NumberedShot[] = [];
  (board?.scenes ?? []).forEach((scene, si) => {
    scene.shots.forEach((shot, hi) => {
      out.push({ shot, sceneIndex: si + 1, shotIndex: hi + 1 });
    });
  });
  return out;
}

export function shotDisplayLabel(entry: NumberedShot): string {
  return (
    entry.shot.title?.trim() || `Shot ${entry.sceneIndex}.${entry.shotIndex}`
  );
}

/**
 * 面板里的一格。
 *
 * 第三批换源:此前它是**板上已有版本**的投影,于是「生成了但没挂上镜头」
 * 的素材和失败的单在面板里根本不存在(实锤见 models/director-resources.ts
 * 头注)。现在它是故事级资源库的投影。
 */
export interface PanelMediaItem {
  /** 资源 id(`asset:` / `version:` / `job:` 前缀,由服务端派发)。 */
  resourceId: string;
  resourceType: 'video' | 'image';
  source: 'generated' | 'uploaded';
  status: DirectorResourceStatus;
  /** 未完成 / 失败时为 null —— 不摆一个必然 404 的 <img>。 */
  url: string | null;
  thumbnailUrl: string | null;
  durationMs: number | null;
  createdAtMs: number;
  prompt: string | null;
  modelName: string | null;
  jobId: string | null;
  failure: DirectorResourceFailure | null;
  /**
   * 「挂了多处时优先取激活的那处」的单值归属;没挂就是 null。
   *
   * 如实记一笔:`shotId` / `versionId` / `isActive` 三个字段**今天没有任何
   * 消费方**(全仓 grep 过,卡面只读 thumbnailUrl / status / url / failure /
   * resourceMetadata)。留着是因为「Add to scene」与版本切换将来要拿它回填,
   * 拆掉再加回来的成本大于留着。**不要**因为看见它就拿它做筛选 ——
   * 「这份素材用在哪」的全集是下面的 `shotIds`。
   */
  shotId: string | null;
  versionId: string | null;
  /**
   * 这份素材被**哪些**镜头引用(去重,没挂就是空数组)。
   *
   * 必须是数组:同一条 URL 可以同时挂在好几个镜头上 —— 「Add to scene」是
   * 按 resourceUrl 复制一份版本,服务端 `usageByUrl` 因此会给一条资源攒出
   * 多条 shot usage(见 models/director-resources.ts 的 `pushUsage`)。
   * 此前前端把这一串压成单值 `shotId`,于是 USED IN 选到第二个镜头时那条
   * 素材整条查不到 —— **素材越被复用越查不到**,这与「复用」的初衷正相反。
   */
  shotIds: string[];
  /** 是不是所属镜头的激活版(= 时间线/导出/预览唯一会读的那一版)。 */
  isActive: boolean;
  /** 「Add to scene」复制一份时要带走的元数据。 */
  resourceMetadata: DirectorResourceMetadata | null;
}

/**
 * 一次遍历同时吐两样东西,别拆成两个函数各扫一遍:
 * - `best` 给**展示**(卡上只写得下一处归属,优先激活版);
 * - `shotIds` 给**筛选**(USED IN 要的是全集,理由见 `PanelMediaItem.shotIds`)。
 *
 * 去重用 `includes` 而不是 Set:一条素材撑死挂几个镜头,数组量级极小,
 * 而且这样能保住「服务端给的先后顺序」—— 别顺手改成 Set 再 spread。
 */
function collectShotUsage(usedIn: DirectorResourceUsage[]): {
  best: { shotId: string; versionId: string; isActive: boolean } | null;
  shotIds: string[];
} {
  let best: { shotId: string; versionId: string; isActive: boolean } | null =
    null;
  const shotIds: string[] = [];
  for (const usage of usedIn) {
    if (usage.type !== 'shot') continue;
    if (!shotIds.includes(usage.shotId)) shotIds.push(usage.shotId);
    if (!best || (!best.isActive && usage.isActive)) {
      best = {
        shotId: usage.shotId,
        versionId: usage.versionId,
        isActive: usage.isActive,
      };
    }
  }
  return { best, shotIds };
}

/**
 * 资源库 → 面板格子。只留画面(image/video),音频归 Music/Voiceover 两 tab。
 */
export function panelMediaItems(
  resources: DirectorStoryResource[]
): PanelMediaItem[] {
  const items: PanelMediaItem[] = [];
  for (const resource of resources) {
    if (resource.kind !== 'image' && resource.kind !== 'video') continue;
    const { best: usage, shotIds } = collectShotUsage(resource.usedIn);
    items.push({
      resourceId: resource.id,
      resourceType: resource.kind,
      source: resource.source,
      status: resource.status,
      url: resource.url,
      thumbnailUrl: resource.thumbnailUrl,
      durationMs: resource.durationMs,
      createdAtMs: resource.createdAt,
      prompt: resource.prompt,
      modelName: resource.modelName,
      jobId: resource.jobId,
      failure: resource.failure,
      shotId: usage?.shotId ?? null,
      versionId: usage?.versionId ?? null,
      isActive: usage?.isActive ?? false,
      shotIds,
      resourceMetadata:
        resource.width || resource.height || resource.durationMs
          ? {
              mediaType: resource.kind,
              ...(resource.width ? { width: resource.width } : {}),
              ...(resource.height ? { height: resource.height } : {}),
              ...(resource.durationMs
                ? { duration: resource.durationMs / 1000 }
                : {}),
            }
          : null,
    });
  }
  return items.sort((a, b) => b.createdAtMs - a.createdAtMs);
}

/**
 * 只读示例页(`/suite/director/example/*`)的退路:那些故事是仓里的静态
 * 种子,后端没有对应的 story,资源库端点查不到东西。那里就按**板上已有的
 * 版本**投影 —— 与第三批之前的行为一致,示例页不会因为换源而空掉。
 *
 * 与真资源库的差别写在类型上而不是藏着:`status` 恒 completed、
 * `failure`/`prompt`/`modelName` 恒 null —— 示例种子里本来就没有这些事实。
 */
export function panelMediaItemsFromBoard(
  board: DirectorBoard | null
): PanelMediaItem[] {
  const items: PanelMediaItem[] = [];
  for (const scene of board?.scenes ?? []) {
    for (const shot of scene.shots) {
      for (const version of shot.versions) {
        const meta = version.resourceMetadata;
        items.push({
          resourceId: `version:${version.id}`,
          resourceType: version.type,
          source: version.source,
          status: 'completed',
          url: version.resourceUrl,
          thumbnailUrl: versionThumbUrl(version, 256),
          durationMs: versionDurationMs(version),
          createdAtMs: version.createdAt,
          prompt: null,
          modelName: null,
          jobId: null,
          failure: null,
          shotId: shot.id,
          versionId: version.id,
          isActive: version.id === shot.activeVersionId,
          /*
           * 这条退路是**按版本**铺的(一个版本只属于一个镜头),所以这里
           * 恒是单元素数组 —— 不是「懒得算」,示例种子里本来就没有跨镜头
           * 复用这回事。`shotIds` 与 `shotId` 在这一支必然同源。
           */
          shotIds: [shot.id],
          resourceMetadata: meta ?? null,
        });
      }
    }
  }
  return items.sort((a, b) => b.createdAtMs - a.createdAtMs);
}

export function shotIdFromUsedIn(value: string): string | null {
  return value.startsWith('shot:') ? value.slice(5) : null;
}

export interface PanelFilterState {
  usedIn: string;
  type: string;
  source: string;
}

export const PANEL_TYPE_OPTIONS = [
  { value: 'all', label: 'All', triggerLabel: 'TYPE' },
  { value: 'image', label: 'Image' },
  { value: 'video', label: 'Video' },
] as const;

export const PANEL_SOURCE_OPTIONS = [
  { value: 'all', label: 'All', triggerLabel: 'SOURCE' },
  { value: 'generated', label: 'Generated' },
  { value: 'uploaded', label: 'Uploaded' },
] as const;

/**
 * USED IN 是**动态**词表:`All` / `Unused` 之后是**每一个镜头一条**
 */
export function panelUsedInOptions(
  shots: NumberedShot[]
): Array<{ value: string; label: string; triggerLabel?: string }> {
  return [
    { value: 'all', label: 'All', triggerLabel: 'USED IN' },
    { value: 'unused', label: 'Unused' },
    ...shots.map((entry) => ({
      value: `shot:${entry.shot.id}`,
      label: shotDisplayLabel(entry),
    })),
  ];
}

/**
 * 但没人用」。此前我们没有故事级资源库,只能退而求其次判「不是所属镜头的激活
 * 版」,而那批素材其实全都已经挂在镜头上了。
 *
 * 两条判据都读 `shotIds`(全集),**不许有一条退回读单值 `shotId`**:一份素材
 * 挂在镜头 A、B 两处时,单值只会留住其中一处 —— 若「选中某镜头」读全集而
 * 「unused」读单值,同一格就会既出现在 B 的筛选结果里、又出现在 Unused 里。
 * 所以这两行必须同进同退。
 */
export function filterPanelMediaItems(
  items: PanelMediaItem[],
  filters: PanelFilterState
): PanelMediaItem[] {
  const shotId = shotIdFromUsedIn(filters.usedIn);
  return items.filter((item) => {
    if (shotId && !item.shotIds.includes(shotId)) return false;
    if (filters.usedIn === 'unused' && item.shotIds.length > 0) return false;
    if (filters.type !== 'all' && item.resourceType !== filters.type) {
      return false;
    }
    if (filters.source !== 'all' && item.source !== filters.source) {
      return false;
    }
    return true;
  });
}

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

export interface PanelAudioItem {
  resourceId: string;
  name: string;
  url: string | null;
  durationMs: number;
  createdAtMs: number;
  status: DirectorResourceStatus;
  jobId: string | null;
  failure: DirectorResourceFailure | null;
  inUse: boolean;
}

/**
 * 它自己的 `text` 字段,我们的上传件 prompt 恒空,不插这一档 `foo.wav` 就会
 * 退成 `Audio xxxxxx`,与导入浮层里显示的文件名对不上(2026-09-08 生产验收)。
 */
export function audioResourceName(resource: DirectorStoryResource): string {
  const prompt = resource.prompt?.trim();
  if (prompt) return prompt.slice(0, 40);
  const title = resource.title?.trim();
  if (title) return title.slice(0, 40);
  if (resource.tool) return resource.tool;
  return `Audio ${resource.id.slice(-6)}`;
}

/**
 * 资源库 → 音频行。`category` 为 null 时两类都要。
 *
 * - `paused` 整条不渲染(服务端已滤,这里再兜一道);
 * - `completed` 却没有 URL 的也不渲染 —— 播不出声音的一行是假行。
 *
 * ## `audioCategory === null` 的那一条(2026-09-08 收口)
 *
 * **严格相等,不放宽。** 曾经短暂放宽成「null 两个 tab 都收」,理由是导入件的
 * category 由服务端拿原件 tool slug 猜、猜不出来就两边都不显示。那个根因已经
 * 在服务端修掉了:`{action:'import'}` 现在收一个 `audioCategory`,由**用户当时
 * 站的那个 tab** 决定,读面优先读快照里的它(见 models/director-resources.ts)。
 *
 * 所以放宽必须收回来 —— 它是对**共享 helper** 的语义放宽,受影响的不只导入件:
 * 资源库第 1 段的生成件(story 内 `create-sound-effect` 之类,`audioCategoryOf`
 * 也回 null)会跟着从「两个 tab 都不显示」变成「两个 tab 各出现一次同一行」,
 * 用户无从判断它到底属于谁。
 *
 * 留一条**已知且未修**的:那类生成件今天仍然两个 tab 都看不见(它没有轨标、
 * tool 也猜不出来)。那是 2026-09-08 之前就有的行为,根因在提交面没打 `directorTrack`,
 * 不在这里 —— 别再用放宽这里的办法去盖它。
 */
export function panelAudioItems(
  resources: DirectorStoryResource[],
  category: 'music' | 'voiceover' | null,
  usedUrls: ReadonlySet<string>
): PanelAudioItem[] {
  const items: PanelAudioItem[] = [];
  for (const resource of resources) {
    if (resource.kind !== 'audio') continue;
    if (category && resource.audioCategory !== category) continue;
    if (resource.status === 'paused') continue;
    if (resource.status === 'completed' && !resource.url) continue;
    items.push({
      resourceId: resource.id,
      name: audioResourceName(resource),
      url: resource.url,
      durationMs: resource.durationMs ?? 0,
      createdAtMs: resource.createdAt,
      status: resource.status,
      jobId: resource.jobId,
      failure: resource.failure,
      inUse: Boolean(resource.url && usedUrls.has(resource.url)),
    });
  }
  return items.sort((a, b) => b.createdAtMs - a.createdAtMs);
}

/**
 * 示例页退路(与 `panelMediaItemsFromBoard` 同一原因):没有故事级资源库时
 * 就列时间线上的音频 clip —— 列出来的必然在用,所以 `inUse` 恒真。
 * 名字只能从文件名兜(种子里没有提示词)。
 */
export function panelAudioItemsFromClips(
  clips: Array<{
    id: string;
    kind: string;
    trackId: string;
    resourceUrl: string | null;
    durationMs: number | null;
  }>,
  track: 'bgm' | 'vo'
): PanelAudioItem[] {
  const items: PanelAudioItem[] = [];
  for (const clip of clips) {
    if (clip.kind !== 'resource') continue;
    if (!clip.trackId.endsWith(`:${track}`)) continue;
    const file = clip.resourceUrl?.split('/').pop()?.split('?')[0];
    let name = track === 'bgm' ? 'Music' : 'Voiceover';
    if (file) {
      try {
        name = decodeURIComponent(file);
      } catch {
        name = file;
      }
      name = name.replace(/\.[a-z0-9]+$/i, '').slice(0, 40);
    }
    items.push({
      resourceId: `clip:${clip.id}`,
      name,
      url: clip.resourceUrl,
      durationMs: clip.durationMs ?? 0,
      createdAtMs: 0,
      status: 'completed',
      jobId: null,
      failure: null,
      inUse: true,
    });
  }
  return items;
}

/**
 * 时间线上已经用掉的音频 URL 集合(= `IN USE` 的判据)。
 *
 * 的幂等键本来就是 URL(R2 键全局唯一,见 director-media-tools 的
 * `landTrackClipFromJob` 头注),所以按 URL 收,语义等价。
 */
export function timelineAudioUrls(
  clips: Array<{
    kind: string;
    resourceType: string | null;
    resourceUrl: string | null;
  }>
): Set<string> {
  const urls = new Set<string>();
  for (const clip of clips) {
    if (clip.kind !== 'resource') continue;
    if (clip.resourceType !== 'audio') continue;
    if (clip.resourceUrl) urls.add(clip.resourceUrl);
  }
  return urls;
}
