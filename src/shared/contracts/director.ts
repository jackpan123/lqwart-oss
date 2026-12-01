/**
 * Director 域契约(P1):project = 多 story 容器,story 是一次创作会话。
 *
 * 入口页列 project 卡;聊天框提交 → 建 story(必要时先建 project)→ 进
 * 编辑器 `/suite/director/{storyId}?projectId={pid}`。scene/shot 等编辑器
 * 实体的契约随 P2 批落地。
 */
import { z } from 'zod';

import {
  AgentAskBlock,
  AgentAskQuestionsBlock,
  AgentChoiceBlock,
  AgentEvent,
  AgentFilmSettingsBlock,
  AgentFinalVideoBlock,
  AgentSessionBase,
  AgentSpendConfirmGateBlock,
  AgentStoryboardPlanBlock,
  askQuestionsFromLegacyAsk,
} from './agent-chat';
import { DirectorEpisodeSeconds } from './director-episode-duration';
import { DirectorFilter } from './director-filter';
import { DirectorProductionSettings } from './director-production';
import { DirectorResultPlacement } from './director-result-placement';
import {
  DirectorScenePlan,
  DirectorStoryboardPlan,
} from './director-scene-plan';
import { DIRECTOR_SERIES_EPISODES_MAX } from './director-series-limits';
import { DirectorVisualTransform } from './director-visual';

export const DirectorProject = z.object({
  id: z.string(),
  name: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
  latestStoryId: z.string().nullable(),
  /**
   * 封面 = 最新 story 里第一个有画面的镜头缩略(批④,项目切换器要它)。
   * 没有任何版本的空项目为 null —— 调用方画占位块,不摆 404 的 <img>。
   */
  coverUrl: z.string().nullable().default(null),
  /** 整部剧的设定圣经(0107,ADR 0008);单体项目为 null。 */
  seriesBible: z.string().nullable().default(null),
  /** 存活且带集号的 story 数(只由聚列表格填入);非聚合读面为 null。 */
  episodeCount: z.number().int().nullable().default(null),
});
export type DirectorProject = z.infer<typeof DirectorProject>;

/**
 * 画幅 / 渲染档(0064)。两者都是**故事级的锁**:agent 在拍第一条片之前
 * 就要定下来,而此前它们无处安放 —— 顶栏那个 `16:9` 章是拿第一个视频版本
 * 的宽高反推的(shot-media.ts boardAspectLabel),板上没画面时无据可推。
 * null = 未锁(继续走推断显示)。
 */
export const DIRECTOR_ASPECT_RATIOS = [
  '16:9',
  '21:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4',
] as const;
export const DirectorAspectRatio = z.enum(DIRECTOR_ASPECT_RATIOS);
export type DirectorAspectRatio = z.infer<typeof DirectorAspectRatio>;

/** 渲染档:与导出分辨率同一词表(`exportResolution` 的档位入参)。 */
export const DIRECTOR_RENDER_TIERS = ['480p', '720p', '768p', '1080p'] as const;
export const DirectorRenderTier = z.enum(DIRECTOR_RENDER_TIERS);
export type DirectorRenderTier = z.infer<typeof DirectorRenderTier>;

export const DirectorStory = z.object({
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
  brief: z.string(),
  /** 画幅锁(0064);null = 未锁。 */
  aspectRatio: DirectorAspectRatio.nullable().default(null),
  /** 渲染档锁(0064);null = 未锁。 */
  renderTier: DirectorRenderTier.nullable().default(null),
  dialogueLanguage: z.string().max(20).nullable().default(null),
  /** 选定风格(0144,风格库 id,见 director-styles.ts);null = 不限风格。 */
  styleId: z.string().max(40).nullable().default(null),
  /**
   * 分镜方案(0148,LQW-326:分镜方案卡的答复);null/缺省 = 未选,按逐镜处理。
   * 可选键:只读样例等手写 story 不必补这一位。
   */
  storyboardPlan: DirectorStoryboardPlan.nullable().optional(),
  /** 多集连载(0107,ADR 0008):null = 单体片;非 null = 剧集的一集。 */
  seasonNo: z.number().int().nullable().default(null),
  episodeNo: z.number().int().nullable().default(null),
  /** 本集剧情摘要,建下一集时拼进集级 brief 的 Story so far。 */
  recapText: z.string().nullable().default(null),
  /** 本集结尾钩子,建下一集时拼进 Previously。 */
  cliffhangerText: z.string().nullable().default(null),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type DirectorStory = z.infer<typeof DirectorStory>;

export const DIRECTOR_EPISODE_NOTE_MAX = 4000;
export const DirectorEpisodeNotes = z.object({
  recapText: z.string().max(DIRECTOR_EPISODE_NOTE_MAX).nullable(),
  cliffhangerText: z.string().max(DIRECTOR_EPISODE_NOTE_MAX).nullable(),
});
/** Optional compare-and-set baseline for human edits while the director runs. */
export const DirectorEpisodeNotesPatchInput =
  DirectorEpisodeNotes.partial().extend({
    expectedNotes: DirectorEpisodeNotes.optional(),
  });
export type DirectorEpisodeNotesPatchInput = z.infer<
  typeof DirectorEpisodeNotesPatchInput
>;

/** 锁画幅/渲染档:两键都可选,只写给出的那一列(全缺 = 空补丁,拒)。 */
export const DirectorStoryRenderLockInput = z
  .object({
    aspectRatio: DirectorAspectRatio.optional(),
    renderTier: DirectorRenderTier.optional(),
    dialogueLanguage: z.string().min(1).max(20).optional(),
    styleId: z.string().max(40).nullable().optional(),
  })
  .refine(
    (v) =>
      v.aspectRatio !== undefined ||
      v.renderTier !== undefined ||
      v.dialogueLanguage !== undefined ||
      v.styleId !== undefined,
    { message: 'empty patch' }
  );
export type DirectorStoryRenderLockInput = z.infer<
  typeof DirectorStoryRenderLockInput
>;

export const DIRECTOR_BRIEF_MAX = 10_000;

/**
 * 入口聊天框提交:brief 必填;不带 projectId 时服务端新建 project。
 *
 * 直接建一条空 story 再跳编辑器(顶栏名就叫 `Untitled`)。空 brief **只**
 * 在这个标记显式为 true 时放行;不设这道闸的话,聊天框把空串发上来会
 * 静默建出一堆 `Untitled` 垃圾项目,而用户以为什么也没发生。
 */
export const DirectorStoryCreateInput = z
  .object({
    /*
     * 点这两条再按发送必然 validation 拒单,而前端只会显示一句「出错了」,
     */
    brief: z.string().trim().max(DIRECTOR_BRIEF_MAX),
    projectId: z.string().optional(),
    /** Saved character assets selected at entry; retain their identity and voice. */
    entityIds: z.array(z.string().trim().min(1).max(100)).max(16).optional(),
    /**
     * 落地页的模式选择(`Review each step` = false / `Run to the end` = true)。
     * 建 story 时随手把 agent 会话按这个模式种下去 —— 不带就是默认
     * Review each step。此前这个选择只写进 localStorage,谁也没读,于是点了
     * 「Run to the end」进去仍然是 Review each step,agent 照样一步一问(保真审查实锤)。
     */
    autoMode: z.boolean().optional(),
    /** 空项目直建(`/suite/director/new`);见上面的头注。 */
    empty: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.empty === true || value.brief.length > 0) return;
    ctx.addIssue({
      code: 'custom',
      path: ['brief'],
      message: 'brief is required unless empty is true',
    });
  });
export type DirectorStoryCreateInput = z.infer<typeof DirectorStoryCreateInput>;

export const DirectorProjectPatchInput = z.object({
  name: z.string().trim().min(1).max(100),
});
export type DirectorProjectPatchInput = z.infer<
  typeof DirectorProjectPatchInput
>;

/* ------------------------------------------------------------------ */
/* Series 多集连载(0107,ADR 0008):Episode = director_story 加编号。  */
/* ------------------------------------------------------------------ */

/** 剧集页一集的卡片:story 本体 + 镜头进度 + 最新导出状态 + 封面。 */
export const DirectorEpisodeSummary = z.object({
  story: DirectorStory,
  /** 存活镜头数(软删不计)。 */
  shotCount: z.number().int(),
  /** 已拍视频镜头数:激活版本必须是存活视频,起始帧不计。 */
  renderedShotCount: z.number().int(),
  /** 最新一次导出的状态(director_export.status);没导过 = null。 */
  latestExportStatus: z.string().nullable().default(null),
  latestExportId: z.string().nullable().default(null),
  /** 导出受理后分镜或时间线已修改;旧文件仍可下载。 */
  latestExportStale: z.boolean().optional(),
  /** 与项目封面同口径:第一个有画面的镜头缩略;空集为 null。 */
  coverUrl: z.string().nullable().default(null),
});
export type DirectorEpisodeSummary = z.infer<typeof DirectorEpisodeSummary>;

/**
 * 建下一集:三键全可选。brief 缺省 = "continue the story"(由模型层拼进
 * 集级 brief 模板);title 缺省 = `Episode {N}`;autoMode 缺省 = 不种
 * agent 会话模式(沿用会话懒建的默认)。
 */
export const DirectorEpisodeCreateInput = z.object({
  brief: z.string().trim().max(DIRECTOR_BRIEF_MAX).optional(),
  title: z.string().trim().min(1).max(120).optional(),
  autoMode: z.boolean().optional(),
});
export type DirectorEpisodeCreateInput = z.infer<
  typeof DirectorEpisodeCreateInput
>;

export const DirectorEpisodeList = z.object({
  items: z.array(DirectorEpisodeSummary),
  project: DirectorProject.nullable().default(null),
  plan: z
    .object({
      episodeCount: z
        .number()
        .int()
        .min(1)
        .max(DIRECTOR_SERIES_EPISODES_MAX)
        .nullable(),
      episodeSeconds: DirectorEpisodeSeconds.nullable(),
      outline: z.string(),
      episodes: z.array(
        z.object({
          index: z.number().int().min(1),
          title: z.string(),
          synopsis: z.string(),
          sceneBeats: z.array(z.string()),
        })
      ),
    })
    .nullable()
    .default(null),
});
export type DirectorEpisodeList = z.infer<typeof DirectorEpisodeList>;

/* ------------------------------------------------------------------ */
/* P2 编辑器批:scene / shot / shot_version。                          */
/* order 是分数索引字符串(fractional-indexing),排序 = 字典序;      */
/* ------------------------------------------------------------------ */

export const DirectorResourceMetadata = z
  .object({
    mediaType: z.string().optional(),
    width: z.number().optional(),
    height: z.number().optional(),
    duration: z.number().optional(),
    fps: z.number().optional(),
    hasAudio: z.boolean().optional(),
  })
  .passthrough();
export type DirectorResourceMetadata = z.infer<typeof DirectorResourceMetadata>;

export const DirectorShotVersion = z.object({
  id: z.string(),
  shotId: z.string(),
  type: z.enum(['video', 'image']),
  source: z.enum(['generated', 'uploaded']),
  resourceUrl: z.string(),
  resourceThumbnailUrl: z.string().nullable(),
  resourceMetadata: DirectorResourceMetadata.nullable(),
  createdAt: z.number(),
  shotSpecRevisionId: z.string().nullable().optional(),
});
export type DirectorShotVersion = z.infer<typeof DirectorShotVersion>;

export const DirectorColorLabel = z.enum([
  'pink',
  'yellow',
  'red',
  'blue',
  'green',
  'purple',
]);
export const DirectorShot = z.object({
  id: z.string(),
  sceneId: z.string(),
  order: z.string(),
  /** 用户自定义名(0063);null/'' = 走 SCENE.SHOT 自动编号。 */
  title: z.string().nullable(),
  activeVersionId: z.string().nullable(),
  currentSpecRevisionId: z.string().nullable().optional(),
  colorLabel: DirectorColorLabel.nullable().optional(),
  versions: z.array(DirectorShotVersion),
});
export type DirectorShot = z.infer<typeof DirectorShot>;

export const DirectorScene = z.object({
  id: z.string(),
  order: z.string(),
  description: z.string(),
  productionPlan: DirectorScenePlan.nullable().optional(),
  shots: z.array(DirectorShot),
});
export type DirectorScene = z.infer<typeof DirectorScene>;

/** GET /api/director/stories/[id]/board 一次取整个故事板。 */
export const DirectorBoard = z.object({
  story: DirectorStory,
  scenes: z.array(DirectorScene),
});
export type DirectorBoard = z.infer<typeof DirectorBoard>;

/** 建场景:afterSceneId 缺省追加到末尾;withShot 顺带建一个空镜头。 */
export const DirectorSceneCreateInput = z.object({
  description: z.string().trim().max(100_000).optional(),
  afterSceneId: z.string().optional(),
  withShot: z.boolean().optional(),
});
export type DirectorSceneCreateInput = z.infer<typeof DirectorSceneCreateInput>;

export const DirectorScenePatchInput = z
  .object({
    description: z.string().trim().max(100_000).optional(),
    /** 拖拽重排:落点前后场景 id(缺省即端点)。 */
    beforeSceneId: z.string().nullable().optional(),
    afterSceneId: z.string().nullable().optional(),
  })
  .refine(
    (v) =>
      v.description !== undefined ||
      v.beforeSceneId !== undefined ||
      v.afterSceneId !== undefined,
    { message: 'empty patch' }
  );
export type DirectorScenePatchInput = z.infer<typeof DirectorScenePatchInput>;

/** 建镜头:beforeShotId/afterShotId 决定插入位(⋮ 菜单 Insert before/after)。 */
export const DirectorShotCreateInput = z.object({
  beforeShotId: z.string().optional(),
  afterShotId: z.string().optional(),
});
export type DirectorShotCreateInput = z.infer<typeof DirectorShotCreateInput>;

export const DirectorShotPatchInput = z
  .object({
    /** Move to Scene:目标场景(缺省不动)。 */
    sceneId: z.string().optional(),
    /** 场景内落点(拖拽/移动后排序)。 */
    beforeShotId: z.string().nullable().optional(),
    afterShotId: z.string().nullable().optional(),
    /** 切激活版本(右栏 Current Shot 点选)。 */
    activeVersionId: z.string().optional(),
    /** ⋮ 菜单 Rename;空串 = 清掉自定义名回到自动编号。 */
    title: z.string().trim().max(120).optional(),
    colorLabel: DirectorColorLabel.nullable().optional(),
  })
  .refine(
    (v) =>
      v.title !== undefined ||
      v.colorLabel !== undefined ||
      v.sceneId !== undefined ||
      v.beforeShotId !== undefined ||
      v.afterShotId !== undefined ||
      v.activeVersionId !== undefined,
    { message: 'empty patch' }
  );
export type DirectorShotPatchInput = z.infer<typeof DirectorShotPatchInput>;

/** 上传媒体作新版本(P2 只有 uploaded;生成版本 P3 走 job 管道落)。 */
export const DirectorVersionCreateInput = z.object({
  type: z.enum(['video', 'image']).default('video'),
  resourceUrl: z.string().url(),
  resourceThumbnailUrl: z.string().url().optional(),
  resourceMetadata: DirectorResourceMetadata.optional(),
  shotSpecRevisionId: z.string().min(1).optional(),
});
export type DirectorVersionCreateInput = z.infer<
  typeof DirectorVersionCreateInput
>;

/* ------------------------------------------------------------------ */
/* P3 生成接线:reconcile(断线补账 + 产物落版本)。                    */
/* ------------------------------------------------------------------ */

/** 还在跑的打标 job(编辑器挂载时据此还原追单格)。 */
export const DirectorActiveGeneration = z.object({
  jobId: z.string(),
  shotId: z.string(),
  modelName: z.string(),
});
export type DirectorActiveGeneration = z.infer<typeof DirectorActiveGeneration>;

/** 已失败的打标 job(客户端据此把追单格翻成失败格,而不是静默消失)。 */
export const DirectorFailedGeneration = z.object({
  jobId: z.string(),
  shotId: z.string(),
  modelName: z.string(),
  errorCode: z.string().nullable(),
});
export type DirectorFailedGeneration = z.infer<typeof DirectorFailedGeneration>;

/**
 * POST /api/director/stories/[id]/reconcile 的返回:landed = 本次把多少个
 * SUCCEEDED 且未落版本的 job 落成了 generated 版本(>0 时客户端该整刷板);
 * active = 仍在跑的打标 job 清单;failed = 终态失败的打标 job 清单
 * (客户端只对自己还在追的条目消费,不翻旧账)。
 */
export const DirectorReconcileResult = z.object({
  landed: z.number(),
  active: z.array(DirectorActiveGeneration),
  failed: z.array(DirectorFailedGeneration),
  placements: z
    .array(
      DirectorResultPlacement.extend({
        jobId: z.string(),
        shotId: z.string(),
        versionId: z.string(),
      })
    )
    .optional(),
});
export type DirectorReconcileResult = z.infer<typeof DirectorReconcileResult>;

/* ------------------------------------------------------------------ */
/* 故事级资源库(第三批,GET /api/director/stories/[id]/resources)。   */

/* `/api/stories/{id}/resources?resourceType=image,video|audio`,列的是 */
/* 这个故事**生成过的全部资产** —— 包括「生成了但没挂上时间轴 / 没设成 */
/* oa-rightpanel-voiceover.html):两条配音只有第一条挂 `In Use`。      */

/*   1. 打了 `toolParams.directorStoryId` 的 job(+ 它的 media_asset);  */
/*   2. 用户上传的镜头版本(director_shot_version.source='uploaded');  */
/*   3. 用户上传的音频 clip(director_clip 里没有对应 job 的 resource)。 */
/* 因此资源 id 带前缀区分来源,详见 models/director-resources.ts。      */
/* ------------------------------------------------------------------ */

export const DIRECTOR_RESOURCE_KINDS = ['image', 'video', 'audio'] as const;
export const DirectorResourceKind = z.enum(DIRECTOR_RESOURCE_KINDS);
export type DirectorResourceKind = z.infer<typeof DirectorResourceKind>;

/**
 * 映到它,语义一致 —— 隔离待人工审的单,用户既不能用也不该看见它转圈)。
 */
export const DIRECTOR_RESOURCE_STATUSES = [
  'pending',
  'processing',
  'completed',
  'failed',
  'paused',
] as const;
export const DirectorResourceStatus = z.enum(DIRECTOR_RESOURCE_STATUSES);
export type DirectorResourceStatus = z.infer<typeof DirectorResourceStatus>;

/**
 * 一条「这份资源被谁用着」。
 *
 * - `shot`:落成了某个镜头的版本;`isActive` = 它就是那个镜头的激活版本
 *   (时间线 / 预览 / 导出唯一会读的那一版)。挂着但不是激活版 = 备选版。
 * - `clip`:落在时间线的某条 clip 上(音频轨与字幕轨都走这条)。
 */
export const DirectorResourceUsage = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('shot'),
    shotId: z.string(),
    versionId: z.string(),
    isActive: z.boolean(),
    /** `Shot 1.2` 或用户自定义名 —— 服务端算好,前端不重算编号。 */
    label: z.string(),
  }),
  z.object({
    type: z.literal('clip'),
    clipId: z.string(),
    trackId: z.string(),
  }),
]);
export type DirectorResourceUsage = z.infer<typeof DirectorResourceUsage>;

/** 失败资源的三件套数据源(`Generation failed` / `Credits refunded` / `Retry`)。 */
export const DirectorResourceFailure = z.object({
  code: z.string().nullable(),
  message: z.string().nullable(),
  /**
   * 已退回的积分。内核对非成功终态走 HELD→RELEASED(settle.ts
   * `releaseQueries`),预留从没被 CAPTURE,钱一直在用户账上 ——
   * 所以 `RELEASED` 才敢在界面上写「Credits refunded」。
   * null = 这一单没有预留(或还没结算),此时**不显示**那行字。
   */
  refundedCredits: z.number().nullable(),
  /** 能不能一键重投(要有 capability + canonicalModelId + input 才行)。 */
  retryable: z.boolean(),
});
export type DirectorResourceFailure = z.infer<typeof DirectorResourceFailure>;

export const DirectorStoryResource = z.object({
  canvasNodeId: z.string().optional(),
  canvasInputRevision: z.number().int().positive().optional(),
  /**
   * `asset:<mediaAssetId>` / `job:<jobId>`(在途/失败) / `version:<id>` /
   * `clip:<id>` / `import:<directorStoryResourceId>`(0080 从库里导入的)。
   *
   * 导入件**不能**复用 `asset:` 前缀:那一段的 id 空间是 media_asset.id,
   * 而同一份原件既可能被某个 story 生成、又可能被另一个 story 导入,两条
   * 是不同的资源行,撞了 id 前端的 key 会互相顶掉。
   */
  id: z.string(),
  kind: DirectorResourceKind,
  status: DirectorResourceStatus,
  source: z.enum(['generated', 'uploaded']),
  /** 未完成 / 失败时为 null。 */
  url: z.string().nullable(),
  thumbnailUrl: z.string().nullable(),
  durationMs: z.number().nullable(),
  width: z.number().nullable(),
  height: z.number().nullable(),
  prompt: z.string().nullable(),
  /**
   * 库里那条资产的标题 —— **只有导入件有**(上传件 = 文件名,资产库
   * `media_asset_meta.title`);生成件恒 null。音频行取名时它排在 prompt 之后、
   * tool 之前:没有它,上传进来的 `foo.wav` 在右栏会退成 `Audio xxxxxx`,
   * 而同一条在导入浮层里明明显示的是文件名(2026-09-08 生产验收抓到)。
   */
  title: z.string().nullable(),
  /** 提交时的 tool slug(`create-video` / `create-music` …)。 */
  tool: z.string().nullable(),
  /** 模型展示名(canonical_model.display_name,查不到回落 id)。 */
  modelName: z.string().nullable(),
  audioCategory: z.enum(['music', 'voiceover']).nullable(),
  createdAt: z.number(),
  jobId: z.string().nullable(),
  failure: DirectorResourceFailure.nullable(),
  usedIn: z.array(DirectorResourceUsage),
});
export type DirectorStoryResource = z.infer<typeof DirectorStoryResource>;

/** GET 返回体。 */
export const DirectorStoryResourceList = z.object({
  items: z.array(DirectorStoryResource),
});
export type DirectorStoryResourceList = z.infer<
  typeof DirectorStoryResourceList
>;

/** POST 体之一:失败行的 `Retry`(带原参数重投一单)。 */
export const DirectorResourceRetryInput = z.object({
  action: z.literal('retry'),
  jobId: z.string().min(1).max(100),
});
export type DirectorResourceRetryInput = z.infer<
  typeof DirectorResourceRetryInput
>;

/**
 * 一次导入最多几条(0080)。
 *
 * `Add {n} {n===1?'item':'items'}` —— 上限是产品参数,不是协议参数。这里的 24
 * 是**服务端自保**:每个 id 要走一次 `getLibraryAsset()`(它自带两条水合查询),
 * 24 条 = 一次点击 72 条查询,再多就该先写一个批量读面了。
 * 前端要放开多选上限时,先把那个批量读面补上,别只改这个数。
 */
export const DIRECTOR_RESOURCE_IMPORT_MAX = 24;

/**
 * POST 体之二:从全局资产库**导入**到故事素材池(0080)。
 *
 * 与 `batchCopyResources` —— **拷贝**语义:原件留在库里,story 池落一条新行。
 * 走的是版本面(`addVersionFromUrl`),不经过这里。
 */
export const DirectorResourceImportInput = z.object({
  action: z.literal('import'),
  assetIds: z
    .array(z.string().min(1).max(100))
    .min(1)
    .max(DIRECTOR_RESOURCE_IMPORT_MAX),
  /**
   * 音频导入时**用户当时站在哪个 tab**(2026-09-08)。只有音频浮层传。
   *
   * ## 为什么不能让服务端猜
   *
   * 读面第 4 段原本用 `audioCategoryOfTool(meta.tool)` 从原件的 tool slug 猜:
   * 含 `music` → Music,含 `voice`/`speech` → Voiceover,**其余一律 null**。
   * 而面板按 `audioCategory` 严格筛,于是两种真实场景都坏:
   *   - 在 **Voiceover** tab 导一条 `create-music` 的素材 → 猜成 music →
   *     它落进了 Music tab,用户在 Voiceover 里看着「什么都没发生」;
   *   - 导一条 `create-sound-effect`(猜不出来)→ null → **两个 tab 都不显示**。
   * 两种都是「点了、成了、看不见」,而用户的意图本来就写在他站的那个 tab 上 ——
   * 让他自己说,比服务端猜准得多。
   *
   * 落在快照的 `resource_metadata.audioCategory` 上,读面**优先读它**、读不到
   * 才退回猜 tool(老行没有这一项,要能继续工作)。落 metadata 不落新列是有意的:
   * 这是纯展示分类、不进任何谓词,加一列要发迁移、还要多一条部署面。
   */
  audioCategory: z.enum(['music', 'voiceover']).optional(),
});
export type DirectorResourceImportInput = z.infer<
  typeof DirectorResourceImportInput
>;

/**
 * POST 体之三:把导入件**移出**故事素材池(0080 的软删侧)。
 *
 * 没有它,`director_story_resource.deleted_at` 与那条只对活行生效的部分唯一
 * 索引就是**没有写入方的设计** —— 而误导入是一次点击 24 条的事:选错了、
 * 选到别的故事去了,池子里就永久留着,列表越用越脏。
 *
 * 只收**导入件**的资源 id(读面给的是 `import:<dsr_…>`,带不带前缀都收,
 * 服务端剥掉再比)。前三段那些(生成件 / 镜头版本 / 时间轴 clip)不归这里管:
 * 它们的「移出」语义分别是删版本、删 clip、或者根本不该删(生成过就是生成过),
 * 各有各的入口,混进来只会让一个钮做四件事。
 */
export const DirectorResourceRemoveInput = z.object({
  action: z.literal('remove'),
  resourceIds: z
    .array(z.string().min(1).max(120))
    .min(1)
    .max(DIRECTOR_RESOURCE_IMPORT_MAX),
});
export type DirectorResourceRemoveInput = z.infer<
  typeof DirectorResourceRemoveInput
>;

/**
 * POST 体全集。用判别联合而不是各自 safeParse:action 是唯一的分叉位,
 * 加新 action 时 tsc 会在路由的 switch 处失配报错,不会静默漏一支。
 */
export const DirectorResourcePostInput = z.discriminatedUnion('action', [
  DirectorResourceRetryInput,
  DirectorResourceImportInput,
  DirectorResourceRemoveInput,
]);
export type DirectorResourcePostInput = z.infer<
  typeof DirectorResourcePostInput
>;

/**
 * 导入的返回体。
 *
 * **回的是 asset id,不是资源对象** —— 面板的权威数据源是
 * `GET .../resources`(它还要重算 usedIn / Unused 档 / 排序),写面回一份
 * 半成品资源只会让前端手工合并,合出来的 `usedIn` 迟早是错的。前端拿这两个
 * 数组提示「N 条已加入 / M 条不可用」,然后重拉列表。
 *
 * `imported` 里**包含本来就在池子里的那些**:幂等重放对用户是同一件事
 * (「现在这个故事里有它」),照 rowCount 判「新落了几条」会让第二次导入
 * 报「一条都没加」,而池子里明明有。
 */
export const DirectorResourceImportResult = z.object({
  action: z.literal('import'),
  /** 现在确实在这个故事素材池里的原件 id,保持请求顺序、已去重。 */
  imported: z.array(z.string()),
  /**
   * 没进池子的原件 id:取不到(不是你的 / 已下架 / 已归档 / id 不存在,对用户
   * 同义)。
   *
   * 措辞订正(2026-09-07):模型层的实现里还有一支「超出单次上限被裁掉的那
   * 一截」,但**走 HTTP 到不了那里** —— 上面 `DirectorResourceImportInput`
   * 的 `.max(DIRECTOR_RESOURCE_IMPORT_MAX)` 让超限在路由层就整单 400。那一支
   * 只对绕开本契约的直连调用方(agent 工具)生效。前端不要为「有几条超限」
   * 写分支,那个分支永远不会亮。
   *
   * 也不要依赖这个数组的顺序:两种 skipped 由不同来源拼接,请求序不保证。
   */
  skipped: z.array(z.string()),
});
export type DirectorResourceImportResult = z.infer<
  typeof DirectorResourceImportResult
>;

/**
 * 移出的返回体。`removed` = 这次真的从活行变成软删的那些(按传入的
 * 资源 id 回,不带 `import:` 前缀)。
 *
 * 幂等:重放同一批 id 第二次回空数组 —— 与 import 那边「已在池子里也算
 * imported」的取舍相反,是有意的:移出的用户意图是「让它不在」,第二次点
 * 本来就该无事发生;而导入的用户意图是「让它在」,所以已经在也算成功。
 */
export const DirectorResourceRemoveResult = z.object({
  action: z.literal('remove'),
  removed: z.array(z.string()),
});
export type DirectorResourceRemoveResult = z.infer<
  typeof DirectorResourceRemoveResult
>;

/* ------------------------------------------------------------------ */
/* P5a 时间线:clip(0058)。四固定轨,轨 id = `{storyId}:{name}`。      */
/* ------------------------------------------------------------------ */

export const DIRECTOR_TRACK_NAMES = [
  'video',
  'bgm',
  'vo',
  'captions',
  'filters',
] as const;
export const DirectorTrackName = z.enum(DIRECTOR_TRACK_NAMES);
export type DirectorTrackName = z.infer<typeof DirectorTrackName>;

export function directorTrackId(
  storyId: string,
  track: DirectorTrackName
): string {
  return `${storyId}:${track}`;
}

/**
 * 轨道开关(0077):gutter 上那颗按钮的落库形态。音频/视频轨用 `muted`
 * (🔊),字幕轨用 `hidden`(👁)—— 两件事语义不同,不合并成一位。
 * 库里的行是**懒建**的:没有该轨的行 = 全默认(开着),读面自己补齐四条。
 */
export const DirectorTimelineTrackState = z.object({
  track: DirectorTrackName,
  trackId: z.string(),
  muted: z.boolean(),
  hidden: z.boolean(),
});
export type DirectorTimelineTrackState = z.infer<
  typeof DirectorTimelineTrackState
>;

export const DirectorTimelineTrackPatchInput = z
  .object({
    muted: z.boolean().optional(),
    hidden: z.boolean().optional(),
  })
  .refine((v) => v.muted !== undefined || v.hidden !== undefined, {
    message: 'empty patch',
  });
export type DirectorTimelineTrackPatchInput = z.infer<
  typeof DirectorTimelineTrackPatchInput
>;

export const DirectorCaptionStyle = z
  .object({
    visual: DirectorVisualTransform.optional(),
    filter: DirectorFilter.optional(),
    fontFamily: z.string().optional(),
    fontSize: z.number().optional(),
    color: z.string().optional(),
    fontWeight: z.union([z.string(), z.number()]).optional(),
    strokeColor: z.string().optional(),
    strokeWidth: z.number().optional(),
    backgroundEnabled: z.boolean().optional(),
    backgroundColor: z.string().optional(),
    textAlign: z.string().optional(),
    verticalAlign: z.string().optional(),
    lineHeight: z.number().optional(),
    letterSpacing: z.number().optional(),
  })
  .passthrough();
export type DirectorCaptionStyle = z.infer<typeof DirectorCaptionStyle>;

export const DirectorClipPosition = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
});
export type DirectorClipPosition = z.infer<typeof DirectorClipPosition>;

export const DirectorClip = z.object({
  id: z.string(),
  trackId: z.string(),
  kind: z.enum(['shot', 'resource', 'text', 'filter']),
  order: z.string(),
  shotId: z.string().nullable(),
  resourceUrl: z.string().nullable(),
  resourceType: z.string().nullable(),
  timelineStartMs: z.number(),
  durationMs: z.number().nullable(),
  sourceInMs: z.number().nullable(),
  sourceOutMs: z.number().nullable(),
  speed: z.number(),
  volume: z.number(),
  text: z.string().nullable(),
  style: DirectorCaptionStyle.nullable(),
  position: DirectorClipPosition.nullable(),
});
export type DirectorClip = z.infer<typeof DirectorClip>;

/** ms 字段统一上限 = 24h:再长不是时间线是事故;顺带挡 int4 溢出 22003→500。 */
const MS_MAX = 86_400_000;

/**
 * 建 clip:track 决定合法 kind(video→shot/image-or-video resource;bgm/vo→resource;
 * captions→text),路由层校验。afterClipId 缺省追加轨尾。
 */
export const DirectorClipCreateInput = z
  .object({
    track: DirectorTrackName,
    kind: z.enum(['shot', 'resource', 'text', 'filter']),
    afterClipId: z.string().optional(),
    shotId: z.string().optional(),
    resourceUrl: z.string().url().optional(),
    resourceType: z.enum(['audio', 'video', 'image']).optional(),
    timelineStartMs: z.number().int().min(0).max(MS_MAX).default(0),
    durationMs: z.number().int().positive().max(MS_MAX).optional(),
    sourceInMs: z.number().int().min(0).max(MS_MAX).optional(),
    sourceOutMs: z.number().int().positive().max(MS_MAX).optional(),
    speed: z.number().positive().max(4).default(1),
    volume: z.number().min(0).max(1).default(1),
    text: z.string().max(500).optional(),
    style: DirectorCaptionStyle.optional(),
    position: DirectorClipPosition.optional(),
  })
  .refine(
    (v) =>
      (v.kind === 'shot' && v.track === 'video' && Boolean(v.shotId)) ||
      (v.kind === 'resource' &&
        (v.track === 'bgm' ||
          v.track === 'vo' ||
          (v.track === 'video' &&
            (v.resourceType === 'image' || v.resourceType === 'video'))) &&
        Boolean(v.resourceUrl)) ||
      (v.kind === 'filter' &&
        v.track === 'filters' &&
        !!v.style?.filter &&
        v.durationMs !== undefined &&
        v.sourceInMs === undefined &&
        v.sourceOutMs === undefined &&
        v.speed === 1) ||
      (v.kind === 'text' &&
        v.track === 'captions' &&
        typeof v.text === 'string' &&
        typeof v.durationMs === 'number'),
    { message: 'kind/track mismatch or missing kind-specific fields' }
  )
  .refine(
    (v) =>
      v.resourceType !== 'image' ||
      (v.kind === 'resource' &&
        v.track === 'video' &&
        v.durationMs !== undefined &&
        v.sourceInMs === undefined &&
        v.sourceOutMs === undefined &&
        v.speed === 1),
    {
      message:
        'image holds require durationMs and cannot use source windows or speed',
    }
  )
  .refine(
    (v) =>
      v.sourceInMs === undefined ||
      v.sourceOutMs === undefined ||
      v.sourceInMs < v.sourceOutMs,
    { message: 'sourceInMs must be < sourceOutMs' }
  );
export type DirectorClipCreateInput = z.infer<typeof DirectorClipCreateInput>;

/** 改 clip:移动/裁剪/变速/文本样式;beforeClipId/afterClipId 重排。 */
export const DirectorClipPatchInput = z
  .object({
    timelineStartMs: z.number().int().min(0).max(MS_MAX).optional(),
    durationMs: z.number().int().positive().max(MS_MAX).optional(),
    sourceInMs: z.number().int().min(0).max(MS_MAX).optional(),
    sourceOutMs: z.number().int().positive().max(MS_MAX).optional(),
    speed: z.number().positive().max(4).optional(),
    volume: z.number().min(0).max(1).optional(),
    text: z.string().max(500).optional(),
    style: DirectorCaptionStyle.optional(),
    position: DirectorClipPosition.optional(),
    beforeClipId: z.string().nullable().optional(),
    afterClipId: z.string().nullable().optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'empty patch',
  })
  .refine(
    (v) =>
      v.sourceInMs === undefined ||
      v.sourceOutMs === undefined ||
      v.sourceInMs < v.sourceOutMs,
    { message: 'sourceInMs must be < sourceOutMs' }
  );
export type DirectorClipPatchInput = z.infer<typeof DirectorClipPatchInput>;

/* ------------------------------------------------------------------ */
/* P6 导出(0060):不走 kernel,快照反规范化 + platform-render 渲染。   */
/* 两档帧率 × MP4(MOV 后补);画幅 v1 恒 16:9。                        */
/* ------------------------------------------------------------------ */

/**
 * 导出画布尺寸 = **画幅 × 档位**,不是一张写死的横版表。
 *
 * 此前这里是 `{480p:854×480, 720p:1280×720, 1080p:1920×1080}` 三行常量 ——
 * 于是一条 9:16 的竖屏故事**照样导成 1920×1080 横版**:成片左右各一条黑边、
 * 主体被压扁,用户花了钱拿到一条发不了社交平台的片子。画幅早就在
 * `story.aspectRatio` 上锁着了,导出这一步却没读。
 *
 * 档位给的是**短边**预算(480 / 720 / 1080),长边按画幅比例算:
 * - 横(w>h):`height = tier`,`width = tier × ratio`
 * - 竖(w<h):`width = tier`,`height = tier ÷ ratio`
 * - 方:两边都是 tier
 *
 * 两边一律**取到最近的偶数**:H.264 的 4:2:0 色度抽样要求宽高都是偶数,
 * 奇数尺寸在编码器上不是报错就是被悄悄裁一像素(16:9@480 的 853.33 就是
 * 这么变成 854 的)。
 */
const ASPECT_RATIO_VALUE: Record<DirectorAspectRatio, number> = {
  '16:9': 16 / 9,
  '21:9': 21 / 9,
  '9:16': 9 / 16,
  '1:1': 1,
  '4:3': 4 / 3,
  '3:4': 3 / 4,
};

const RENDER_TIER_SHORT_SIDE: Record<DirectorRenderTier, number> = {
  '480p': 480,
  '720p': 720,
  // Native MiniMax-H3 short edge; deliberately distinct from 720.
  '768p': 768,
  '1080p': 1080,
};

/** 取到最近的偶数(至少 2)。 */
function toEven(value: number): number {
  return Math.max(2, Math.round(value / 2) * 2);
}

export function exportResolution(
  aspect: DirectorAspectRatio,
  tier: DirectorRenderTier
): { width: number; height: number } {
  const ratio = ASPECT_RATIO_VALUE[aspect];
  const short = RENDER_TIER_SHORT_SIDE[tier];
  if (ratio > 1) return { width: toEven(short * ratio), height: short };
  if (ratio < 1) return { width: short, height: toEven(short / ratio) };
  return { width: short, height: short };
}

export const DirectorExportInput = z.object({
  /** Omitted legacy requests remain review previews. Only final is release-gated. */
  purpose: z.enum(['preview', 'final']).optional(),
  requestKey: z.string().trim().min(1).max(200).optional(),
  resolution: DirectorRenderTier.default('720p'),
  fps: z.union([z.literal(30), z.literal(60)]).default(30),
  fileFormat: z.literal('mp4').default('mp4'),
  /**
   * 顶栏画幅。缺省时 build 侧退到 `story.aspectRatio`,再缺退 16:9 ——
   * 故事上锁过的画幅是更强的真相源,客户端这一份只是"用户此刻在顶栏选的"。
   */
  aspectRatio: DirectorAspectRatio.optional(),
  /** 片尾卡(S5):成片末端追加 2.5s 黑底白字 'Made with lqwart'。 */
  endCard: z.boolean().default(true),
  /**
   * 下集预告(S5):末端接下一集第一镜 3s + 顶部 'Next episode' 字幕;
   * 同 project 无下一集或预告素材过不了媒体域白名单时静默跳过。
   */
  nextEpisodeTeaser: z.boolean().default(false),
  /** 封面抽帧位置(秒);缺省抽成片 10% 处。 */
  posterAtSec: z.number().min(0).optional(),
});
export type DirectorExportInput = z.infer<typeof DirectorExportInput>;

export const DirectorExport = z.object({
  id: z.string(),
  storyId: z.string(),
  status: z.enum(['queued', 'running', 'done', 'failed']),
  purpose: z.enum(['preview', 'final']).optional(),
  inputFingerprint: z.string().nullable().optional(),
  qualityReviewId: z.string().nullable().optional(),
  /** Deliberate still holds are a rough cut; separate human playback review is required. */
  isRoughCut: z.boolean().optional(),
  resolution: z.string(),
  fps: z.number(),
  /** done 时可下载(走同源转发端点,不直链)。 */
  downloadReady: z.boolean(),
  error: z.string().nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type DirectorExport = z.infer<typeof DirectorExport>;

/* ------------------------------------------------------------------ */
/* P4a agent 数据层:会话 + 事件日志(0057)。                          */

/* 域无关的那部分已搬到 contracts/agent-chat.ts(Director 与 Agent Ori */
/* 共用)。这里只留 Director 特有的 storyId 维度,以及给旧 import 的    */
/* re-export 别名 —— 名字不变,行为不变。                              */
/* ------------------------------------------------------------------ */

export {
  AgentGatePolicy as DirectorAgentGatePolicy,
  AgentAutoMode as DirectorAgentAutoMode,
  AGENT_BRAIN_MODELS as DIRECTOR_AGENT_MODELS,
  AgentBrainModelId as DirectorAgentModelId,
  AGENT_CONTINUE_TEXT as DIRECTOR_AGENT_CONTINUE_TEXT,
  AGENT_MAX_AUTO_HOPS as DIRECTOR_AGENT_MAX_AUTO_HOPS,
  AgentChatReference as DirectorChatReference,
  AgentChatAttachment as DirectorChatAttachment,
  AGENT_EVENT_KINDS as DIRECTOR_AGENT_EVENT_KINDS,
  AgentEventKind as DirectorAgentEventKind,
  AgentAskOption as DirectorAskOption,
  AgentAskQuestion as DirectorAskQuestion,
  AgentAskQuestionsBlock as DirectorAskQuestionsBlock,
  AgentAskAnswer as DirectorAskAnswer,
  AgentUiBlockSubmission as DirectorUiBlockSubmission,
  AgentFinalVideoBlock as DirectorFinalVideoBlock,
  AgentEvent as DirectorAgentEvent,
  AgentSpendConfirmGateBlock as DirectorSpendConfirmGateBlock,
  AgentSpendConfirmItem as DirectorSpendConfirmItem,
  AgentStatusPayload as DirectorAgentStatusPayload,
  AgentProgressPayload as DirectorAgentProgressPayload,
  AGENT_PIPELINE_STAGES,
  AgentPipelineStage as PipelineStage,
} from './agent-chat';

/** 评审卡里的一条锚点(角色定妆表 / 场地板 / 产品板)。 */
export const DirectorCastMember = z.object({
  /*
   * 上限对齐**上游** `creative_entity` 的写入契约(name 100 / description 500,
   * 见 contracts/creative-entities.ts)。评审卡列的是 story 上绑的全部实体 ——
   * 包括用户自己从角色库挂进来的那些,它们可以比 agent 自建的更长。卡一旦
   * safeParse 失败,`director-chat.tsx` 会整条跳过,**整张评审卡凭空消失**
   * 而回合已经停在等审批状态(审查实锤 F5)。
   */
  name: z.string().max(100),
  description: z.string().max(500),
  /** 锚点图;没出来是 null(卡上要如实显示"这张没出来")。 */
  refUrl: z.string().nullable(),
});
export type DirectorCastMember = z.infer<typeof DirectorCastMember>;

/**
 * 「Meet The Cast & Locations」评审卡(锚点批)。
 *
 * 与提问卡共用 `ui_block` 事件,靠 `blockType` 分流 —— 依旧**不新增
 * 出现,是用户在还便宜的时候纠正一张脸的唯一机会
 */
const DirectorCastReviewBlockShape = z.object({
  blockType: z.literal('cast_review'),
  askId: z.string(),
  headline: z.string().max(120),
  note: z.string().max(400).optional(),
  characters: z.array(DirectorCastMember).default([]),
  locations: z.array(DirectorCastMember).default([]),
  props: z.array(DirectorCastMember).default([]),
  answered: z.boolean().optional(),
});

/**
 * 收下老形状,**也收新的 `asset_review`**(映射回三个桶)。
 *
 * 2026-09-06 起回合引擎落的是通用 groups 的 `asset_review`;还没换到新卡片
 * 的渲染件继续 `DirectorCastReviewBlock.safeParse(payload)` 也能拿到东西,
 * 不会静默少一张评审卡。信息不丢 —— 今天只有 character / location / prop
 * 三类锚点。新卡片一律走 `parseDirectorUiBlock`,拿到的是通用 groups。
 */
export const DirectorCastReviewBlock = z.preprocess((value) => {
  if (!value || typeof value !== 'object') return value;
  if ((value as { blockType?: unknown }).blockType !== 'asset_review') {
    return value;
  }
  const parsed = DirectorAssetReviewBlock.safeParse(value);
  if (!parsed.success) return value;
  const bucket = (...ids: string[]): DirectorCastMember[] => {
    const group = parsed.data.groups.find((entry) => ids.includes(entry.id));
    return (group?.items ?? []).map((item) => ({
      name: item.name,
      description: item.description,
      refUrl: item.url,
    }));
  };
  return {
    blockType: 'cast_review',
    askId: parsed.data.askId,
    headline: parsed.data.title,
    ...(parsed.data.note ? { note: parsed.data.note } : {}),
    characters: bucket('characters', 'character'),
    locations: bucket('locations', 'location'),
    props: bucket('props', 'prop'),
    ...(parsed.data.answered !== undefined
      ? { answered: parsed.data.answered }
      : {}),
  };
}, DirectorCastReviewBlockShape);
export type DirectorCastReviewBlock = z.infer<typeof DirectorCastReviewBlock>;

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */

/**
 * `{id, kind, url}`,`kind` 决定画 `<video>` 还是 `<img>`;`id` 是站内
 * 资源 id,卡片拿它去查模型标。我们多带 name/description —— 锚点卡上
 */
export const DirectorAssetReviewItem = z.object({
  id: z.string().max(64),
  kind: z.enum(['image', 'video']).default('image'),
  /** 锚点还没渲染出来时为 null —— 卡上如实显示"这张没出来",不要藏起来。 */
  url: z.string().nullable(),
  name: z.string().max(100),
  description: z.string().max(500).default(''),
});
export type DirectorAssetReviewItem = z.infer<typeof DirectorAssetReviewItem>;

/**
 * 加第四类锚点(服装、载具…)只是多一组,契约与卡片一行都不用改。
 */
export const DirectorAssetReviewGroup = z.object({
  id: z.string().max(64),
  /** 人话组名:`Characters` / `Locations` / `Props` / …(直接显示,别再翻译)。 */
  label: z.string().max(60),
  items: z.array(DirectorAssetReviewItem).max(60),
});
export type DirectorAssetReviewGroup = z.infer<typeof DirectorAssetReviewGroup>;

/**
 * 素材审阅卡(`asset_review`)—— 替代写死三桶的 `cast_review`。
 *
 * 全空就整张卡不渲染;摘要行按 `${label} × ${n}` 生成,最多列 3 条,
 * 其余折成 `+N more`。
 */
export const DirectorAssetReviewBlock = z.object({
  blockType: z.literal('asset_review'),
  /** 与老 `cast_review` 同名同义:回答时随 `answersAskId` 回带。 */
  askId: z.string(),
  title: z.string().max(120),
  note: z.string().max(400).optional(),
  groups: z.array(DirectorAssetReviewGroup).max(12).default([]),
  answered: z.boolean().optional(),
});
export type DirectorAssetReviewBlock = z.infer<typeof DirectorAssetReviewBlock>;

export function formatAssetReviewGroupSummary(
  group: DirectorAssetReviewGroup
): string {
  return `${group.label} × ${group.items.length}`;
}

export const ASSET_REVIEW_PREVIEW_MAX = 3;

/**
 * 老的 `cast_review`(三个写死的桶)→ 通用 `asset_review`。
 *
 * 生产库里已经有这个形状的事件,而渲染端只该认一种形状。空桶不进数组
 */
export function assetReviewFromCastReview(
  block: DirectorCastReviewBlock
): DirectorAssetReviewBlock {
  const bucket = (
    id: string,
    label: string,
    members: DirectorCastMember[]
  ): DirectorAssetReviewGroup[] =>
    members.length === 0
      ? []
      : [
          {
            id,
            label,
            items: members.map((member, index) => ({
              id: `${id}-${index}`,
              kind: 'image' as const,
              url: member.refUrl,
              name: member.name,
              description: member.description,
            })),
          },
        ];
  return {
    blockType: 'asset_review',
    askId: block.askId,
    title: block.headline,
    ...(block.note ? { note: block.note } : {}),
    groups: [
      ...bucket('characters', 'Characters', block.characters),
      ...bucket('locations', 'Locations', block.locations),
      ...bucket('props', 'Props', block.props),
    ],
    ...(block.answered !== undefined ? { answered: block.answered } : {}),
  };
}

/**
 * Director 侧 `ui_block` 的全部块型。
 *
 * **分发注册表**:渲染端按 `blockType` 从一张「块型 → 组件」表里取件,
 * 新增一种块 = 这里加一行 + 那里加一行,分发处一个字都不动
 * (此前是 `director-chat.tsx` 里两次 `safeParse` 串着试,加一种改两处)。
 */
export const DirectorUiBlock = z.discriminatedUnion('blockType', [
  AgentAskQuestionsBlock,
  DirectorAssetReviewBlock,
  AgentFinalVideoBlock,
  /* 扣费确认门(ADR 0010 §7):答案走现有 answersAskId 通道,渲染件在
     director-chat.tsx 的 DIRECTOR_UI_BLOCKS 由 M6 接入。 */
  AgentSpendConfirmGateBlock,
  AgentChoiceBlock,
  AgentFilmSettingsBlock,
  AgentStoryboardPlanBlock,
]);
export type DirectorUiBlock = z.infer<typeof DirectorUiBlock>;

/** `DirectorUiBlock` 的判别字面量(渲染端建注册表时用它当键集)。 */
export type DirectorUiBlockType = DirectorUiBlock['blockType'];

/* ------------------------------------------------------------------ */
/* 向后兼容层:老渲染件还没换过来的那一段时间                            */
/* ------------------------------------------------------------------ */

/**
 * 老提问卡的形状(`blockType:'ask'`,一卡一问)。
 *
 * 2026-09-06 之后 Director 的回合引擎落的是 `ask_questions`,但
 * **Ori 那一域仍在写 `ask`**,而且生产库里躺着大量老事件。这里在原样收下
 * 老形状之外,再收一种:**只有一个问题的** `ask_questions` —— 于是还没换到
 * 新卡片的渲染件对单问题的卡照常工作,不会静默少一张卡。
 *
 * 多问题的卡**故意不降级**:硬塞进一问一卡的形状只能显示第一题,用户答完
 * 一题、agent 拿着三个不知道的答案往下跑 —— 那比"卡片暂时不显示"糟得多。
 * 新卡片一律走 `parseDirectorUiBlock`。
 */
export const DirectorAskBlock = z.preprocess((value) => {
  if (!value || typeof value !== 'object') return value;
  const raw = value as Record<string, unknown>;
  if (raw.blockType !== 'ask_questions') return value;
  const parsed = AgentAskQuestionsBlock.safeParse(value);
  if (!parsed.success || parsed.data.questions.length !== 1) return value;
  const [question] = parsed.data.questions;
  return {
    blockType: 'ask',
    askId: parsed.data.askId,
    question: question.question,
    options: question.options.map((label) => ({ label })),
    allowCustom: question.allowCustom,
    allowSkip: parsed.data.allowSkip,
    ...(parsed.data.answered !== undefined
      ? { answered: parsed.data.answered }
      : {}),
  };
}, AgentAskBlock);
export type DirectorAskBlock = z.infer<typeof DirectorAskBlock>;

/**
 * 一条 `ui_block` 事件的 payload → 归一化后的块;认不出就 null
 * (**不要抛**:事件日志是历史,一条脏 payload 不该让整条会话渲染不出来)。
 *
 * 归一化在这里做完,渲染端只面对一种形状:
 * - `ask`(旧,Ori 仍在写)→ `ask_questions`
 * - `cast_review`(旧)→ `asset_review`
 */
export function parseDirectorUiBlock(payload: unknown): DirectorUiBlock | null {
  const blockType =
    payload && typeof payload === 'object'
      ? (payload as { blockType?: unknown }).blockType
      : undefined;

  if (blockType === 'ask') {
    const legacy = AgentAskBlock.safeParse(payload);
    return legacy.success ? askQuestionsFromLegacyAsk(legacy.data) : null;
  }
  if (blockType === 'cast_review') {
    const legacy = DirectorCastReviewBlock.safeParse(payload);
    return legacy.success ? assetReviewFromCastReview(legacy.data) : null;
  }
  const parsed = DirectorUiBlock.safeParse(payload);
  return parsed.success ? parsed.data : null;
}

/* ------------------------------------------------------------------ */
/* 多 Agent 规划层:角色名册(2026-10-17,ADR 0010 / 设计稿 §2、§8)      */
/* ------------------------------------------------------------------ */

/**
 * supervisor + specialist 的 id 词表。
 *
 * 图状态(`graph-state.ts` 的 currentAgent / invitedAgents)、
 * `status` 事件的 `agent_joined` payload、subagent_* 事件的 subagentName
 * 全部从这张表取值 —— 新增/改名角色只动这里。
 *
 * 官方「动画师」职责:逐镜视频提示词 + 生成)。`editor` 保留在词表里但
 * 见 AGENT_ROLES 头注,它不进图 specialist 名册。
 */
export const AGENT_ROLE_IDS = [
  'supervisor',
  'art_director',
  'screenwriter',
  'character_designer',
  'scene_designer',
  'storyboard_artist',
  'editor',
  'sound_designer',
] as const;
export const AgentRoleId = z.enum(AGENT_ROLE_IDS);
export type AgentRoleId = z.infer<typeof AgentRoleId>;

/** 一个角色的展示资料(群聊 UI 与系统提示共用同一份,不两头维护)。 */
export interface AgentRoleInfo {
  id: AgentRoleId;
  /**
   * 品牌词定稿后只改这里,布局骨架不动。
   */
  name: string;
  /**
   * 头像资源位:约定路径 `/imgs/agents/<id>.png`,真实资源随 M6 落地;
   * 资源未就位时 UI 回落到名字首字母头像,不算布局差异。
   */
  avatar: string;
  /** 职责一句话(UI 简介与 specialist 系统提示的事实源)。 */
  description: string;
}

/**
 * 角色名册(ADR 0010 §2:supervisor 中心辐射,specialist 只提议不付费)。
 *
 * supervisor 领衔:路由决策、汇总计划、出制作确认卡。对话 specialist 的
 * 艺术总监/编剧/角色设计师/场景设计师/分镜师/音效总监。
 *
 *   **分镜师**承担 —— 名册 id 相应为 `storyboard_artist`;
 *   全屏编辑器,纯 UI)。`editor` 名册项保留:既有 timeline/export 工具
 *   的归属展示与历史事件渲染仍靠它取名,但它的对齐目标是**编辑器 UI
 *   增强而非对话 agent** —— 因此它不在 SPECIALIST_TOOL_GRANTS
 *   (coordination-tools.ts)里,图不挂剪辑师节点,supervisor 也路由不到它。
 */
export const AGENT_ROLES: readonly AgentRoleInfo[] = [
  {
    id: 'supervisor',
    name: '总导演',
    avatar: '/imgs/agents/supervisor.png',
    description:
      '规划层调度:理解意图、决定下一棒交给谁、汇总制作计划并出确认卡。',
  },
  {
    id: 'art_director',
    name: '艺术总监',
    avatar: '/imgs/agents/art_director.png',
    description: '风格、画幅、渲染档与模型选择,首开项目设定。',
  },
  {
    id: 'screenwriter',
    name: '编剧',
    avatar: '/imgs/agents/screenwriter.png',
    description: '剧本解析、分集计划与整剧档案维护。',
  },
  {
    id: 'character_designer',
    name: '角色设计师',
    avatar: '/imgs/agents/character_designer.png',
    description:
      '角色提取、定妆主图与 FaceID 头像两个版本视角、音色绑定,主持定妆审片。',
  },
  {
    id: 'scene_designer',
    name: '场景设计师',
    avatar: '/imgs/agents/scene_designer.png',
    description: '场景主图与多视角锚点的建立与版本选定,道具为可选询问。',
  },
  {
    id: 'storyboard_artist',
    name: '分镜师',
    avatar: '/imgs/agents/storyboard_artist.png',
    description:
      '分镜方案与宫格图、逐镜视频提示词(含 @图N 参考引用)与逐镜生成提议。',
  },
  {
    id: 'editor',
    name: '剪辑师',
    avatar: '/imgs/agents/editor.png',
    description:
      '时间线编排与导出。实测对齐目标是编辑器 UI 增强,不是对话 agent(见名册头注)。',
  },
  {
    id: 'sound_designer',
    name: '音效总监',
    avatar: '/imgs/agents/sound_designer.png',
    description: '对白、旁白、配乐与口型(实测名称为「音效总监」)。',
  },
];

/** 按 id 查名册项;查不到(未来角色/脏数据)返回 undefined,调用方回落。 */
export function agentRoleById(id: string): AgentRoleInfo | undefined {
  return AGENT_ROLES.find((role) => role.id === id);
}

/**
 * Director 域的「邀请入群」status payload:`agent` / `invitedBy` 收窄到
 * 名册 id(域无关的 wire 形状在 agent-chat.ts 的 `AgentJoinedStatusPayload`)。
 * 渲染「@总导演 邀请 @角色设计师 加入了群聊」时据 id 查 AGENT_ROLES 取名。
 */
export const DirectorAgentJoinedStatusPayload = z
  .object({
    system: z.literal('agent_joined'),
    agent: AgentRoleId,
    /** 开场自动在群的 supervisor 没有邀请者,为 null。 */
    invitedBy: AgentRoleId.nullable(),
  })
  .passthrough();
export type DirectorAgentJoinedStatusPayload = z.infer<
  typeof DirectorAgentJoinedStatusPayload
>;

/** 会话:域无关字段来自 AgentSessionBase,Director 只多一个 storyId。 */
export const DirectorAgentSession = AgentSessionBase.extend({
  title: z.string().nullable().optional(),
  isPrimary: z.boolean().optional(),
  productionSettings: DirectorProductionSettings.nullable().optional(),
  storyId: z.string(),
});
export type DirectorAgentSession = z.infer<typeof DirectorAgentSession>;

/**
 * GET /api/director/stories/[id]/agent —— ensure 会话 + 按 seq 重放。
 * configured = OpenRouter key 是否已配(未配时客户端输入框保持禁用带提示,
 * 不装假功能)。
 */
export const DirectorAgentSnapshot = z.object({
  session: DirectorAgentSession,
  events: z.array(AgentEvent),
  configured: z.boolean(),
});
export type DirectorAgentSnapshot = z.infer<typeof DirectorAgentSnapshot>;
