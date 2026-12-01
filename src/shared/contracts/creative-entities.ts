/**
 * 角色 / 世界(`creative_entity`)的 wire 契约。
 *
 * 这是 create-image 参考图区**第二个来源**背后的数据:选中一个角色,它的
 * 参考图就铺进 `visualReferences` —— 用户不必每次都去翻资产库找那三张
 * 定妆照。
 */
import { z } from 'zod';

import { AssetLibraryItem } from './asset-library';

/**
 * (All / Characters / World shots / Objects / Backgrounds / Styles,
 * `All` 不是一类,是「不过滤」)。
 */
export const CreativeEntityKind = z.enum([
  'character',
  'world',
  'object',
  'background',
  'style',
]);
export type CreativeEntityKind = z.infer<typeof CreativeEntityKind>;

/**
 * World 实体的构建面(kind='world' 才有,0044)。
 *
 * 状态机:draft(pano 已出,3D 未建)→ building(create-3d-world 已提交)
 * → ready(世界文件已落库)。两个 job id 是断线重连的抓手 —— 用户中途关页,
 * 库视图读到 building 就拿 sceneJobId 复查一次 /api/jobs/{id} 补 PATCH。
 * r2Key 存键不存 URL(与资产库同源,前端 assetUrl() 拼)。
 */
export const CreativeEntityWorld = z.object({
  status: z.enum(['draft', 'building', 'ready']),
  panoR2Key: z.string().nullable(),
  sceneR2Key: z.string().nullable(),
  sceneContentType: z.string().nullable(),
  panoJobId: z.string().nullable(),
  sceneJobId: z.string().nullable(),
});
export type CreativeEntityWorld = z.infer<typeof CreativeEntityWorld>;

/**
 * Build/Describe 的来源字段随角色一起保存,后续工具拿稳定角色 id 复用。
 */
export const CharacterCreationSource = z.discriminatedUnion('flowType', [
  z.object({ flowType: z.literal('image') }),
  z.object({
    flowType: z.literal('form'),
    formAttributes: z.record(z.string(), z.string().min(1).max(200)),
  }),
  z.object({
    flowType: z.literal('description'),
    shortDescription: z.string().min(1).max(2000),
    generatedVisuals: z.array(z.string().url()).min(1).max(8),
    selectedVisual: z.string().url(),
  }),
]);
export type CharacterCreationSource = z.infer<typeof CharacterCreationSource>;

export const CreativeEntity = z.object({
  id: z.string(),
  kind: CreativeEntityKind,
  name: z.string(),
  description: z.string().nullable(),
  /** 封面。用户自己选的,不等于 `refs[0]`。 */
  thumbUrl: z.string().nullable(),
  /** 视觉参考图(绝对 URL,顺序即语义)。 */
  refs: z.array(z.string()),
  /**
   * 锚点视图标记(0146):哪一张是多视角 / Face ID。画布第二图位与分镜参考图
   * 认它,不按 refs 顺序猜(重拍主图后「第二张」是旧主图)。
   */
  viewRefs: z
    .object({
      multi_view: z.string().optional(),
      face_id: z.string().optional(),
    })
    .optional(),
  backgroundStory: z.string().nullable(),
  /** 绑定音色。id 指向 TTS 音色目录,name 是录入时的显示名快照。 */
  voiceId: z.string().nullable(),
  voiceName: z.string().nullable(),
  voiceAssetId: z.string().nullable().optional(),
  librarySaved: z.boolean().optional(),
  /** 创建链路来源;非 character 实体及迁移前旧角色为 null。 */
  characterSource: CharacterCreationSource.nullable(),
  /** World 构建面;非 world 实体恒 null。 */
  world: CreativeEntityWorld.nullable(),
  createdAt: z.number().int(),
});
export type CreativeEntity = z.infer<typeof CreativeEntity>;

export const CreativeEntityList = z.object({
  entities: z.array(CreativeEntity),
});

export const CreativeEntityInput = z.object({
  kind: CreativeEntityKind,
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).optional(),
  /**
   * 参考图上限 8:它们最终要铺进生成表单的参考图区,而那里最宽的模型也就
   * 收 10 张。留一个比下游更小的上限,是为了让「选中角色 → 参考图溢出」
   * 这件事在录入时就不可能发生。
   */
  refs: z.array(z.string().url()).min(1).max(8),
  thumbUrl: z.string().url().optional(),
  backgroundStory: z.string().trim().max(2000).optional(),
  voiceId: z.string().trim().max(200).optional(),
  voiceName: z.string().trim().max(200).optional(),
  voiceAssetId: z.string().trim().min(1).max(100).optional(),
  /** Character 创建链路来源(kind='character' 时写入)。 */
  characterSource: CharacterCreationSource.optional(),
  /** World 构建面(kind='world' 时由前端闭环写入;其余 kind 不要带)。 */
  world: z
    .object({
      status: z.enum(['draft', 'building', 'ready']),
      panoR2Key: z.string().max(500).optional(),
      sceneR2Key: z.string().max(500).optional(),
      sceneContentType: z.string().max(200).optional(),
      panoJobId: z.string().max(100).optional(),
      sceneJobId: z.string().max(100).optional(),
    })
    .optional(),
});

/**
 * PATCH 语义:出现的键才改,`null` 显式清空(voice 解绑 / 删故事),
 * 不出现的键保持原样。`refs` 不收 null —— 一个实体至少要有一张参考图,
 * 清到零张等于把它变成空壳,想清就删实体。
 */
export const CreativeEntityPatch = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  refs: z.array(z.string().url()).min(1).max(8).optional(),
  thumbUrl: z.string().url().nullable().optional(),
  backgroundStory: z.string().trim().max(2000).nullable().optional(),
  voiceId: z.string().trim().max(200).nullable().optional(),
  voiceName: z.string().trim().max(200).nullable().optional(),
  voiceAssetId: z.string().trim().min(1).max(100).nullable().optional(),
  /** Retain the same asset in the global library; do not copy or detach it. */
  saveToLibrary: z.literal(true).optional(),
  /** World 构建面的局部更新(出现的键才改;不支持整体清空 —— 世界删就删实体)。 */
  world: z
    .object({
      status: z.enum(['draft', 'building', 'ready']).optional(),
      panoR2Key: z.string().max(500).optional(),
      sceneR2Key: z.string().max(500).optional(),
      sceneContentType: z.string().max(200).optional(),
      panoJobId: z.string().max(100).optional(),
      sceneJobId: z.string().max(100).optional(),
    })
    .optional(),
});
export type CreativeEntityPatch = z.infer<typeof CreativeEntityPatch>;

/**
 * 世界的 shots(`/suite/characters-and-worlds` 世界卡脚注「N shots」+ 头像栈、
 * Worlds 档「Show all World Shots」、「{world} Shots (N)」画廊的数据源)。
 *
 * shot = 3D World Cam 里 Take Shot 的产物(take-photo job)。它本来就是资产库
 * 里的一条资产,这里不另起一套形状 —— 直接复用 AssetLibraryItem,画廊里点开
 * 的就是同一个资产详情弹层;多出来的只有 `worldId`(取自 job.input 的
 * toolParams.worldId,world-cam 拍照时就带上了)。
 */
export const WorldShot = z.object({
  worldId: z.string(),
  asset: AssetLibraryItem,
});
export type WorldShot = z.infer<typeof WorldShot>;

export const WorldShotList = z.object({
  shots: z.array(WorldShot),
});
export type WorldShotList = z.infer<typeof WorldShotList>;
