/**
 * World 域 creation forms —— 三个能力面的提交契约。
 *
 * 与 audio-forms 同款分工:这里只定 capability、把必填闸在服务端兜住、
 * 面级参数以中性语义名透传;端点方言(hunyuan pano 的 image_url 单数、
 * image-to-world 的 labels_fg1/fg2/classes 三必填)活在 fal 适配器里。
 *
 *   create-pano      文/图 → 360° 等距柱状全景(✦50,~1min)。文本路径由
 *                    fal 图像适配器先生成一张 z-image 底图再全景化(链在
 *                    适配器内,一单一价)。也承担 Edit Pano 语义:带上一张
 *                    pano 作 imageUrls[0] + 修改指令即是迭代。
 *   create-3d-world  pano → 可漫游 3D 世界文件(✦500,分钟级,异步车道)。
 *   take-photo       世界视口取景截帧(imageUrls[0])+ 场景描述 + 角色参考图
 *                    → AI 重绘成片(✦30)。产物是普通图像,进资产网格 ——
 */
import { z } from 'zod';

import type { WorldToolModel } from '@/shared/models/world-catalog';

import type { CreationFormDef } from './types';

/**
 *   0(免费)  enhance 关 且 无描述 且 只有截帧一张参考 —— 纯截帧,不走 AI。
 *             这一档**由前端兑现**:world-cam 直接把截帧上传进资产库,
 *   1×        enhance 开(无额外参考),或 enhance 关但写了描述/带了额外参考
 *             —— 正常 seedream edit 单,按 world.shot 基准价。
 *   2×        enhance 开 且 参考图 >1(截帧自身是第 1 份,再加任何角色/摆位
 *             合成图即 >1)—— 走 `world.shot_cast` 影子 canonical
 *             (world-shot-seedream-cast,迁移 0070,价 = 基准 ×2,同一 fal
 *             端点)。价签与实扣同源:两边都读 model_price 投影,不在前端乘。
 *
 *   t = visualReferences.length > 1; a = !!prompt.trim(); i = !!autoEnhance;
 *   r = t || (a && !i);  i&&r → 60 ; (i||r) → 30 ; 否则 0。
 */
export function worldShotTier(input: {
  autoEnhance: boolean;
  hasPrompt: boolean;
  referenceCount: number;
}): 0 | 1 | 2 {
  const multi = input.referenceCount > 1;
  const extra = multi || (input.hasPrompt && !input.autoEnhance);
  if (input.autoEnhance && extra) return 2;
  if (input.autoEnhance || extra) return 1;
  return 0;
}

/** 提交体 → 档位(resolve / estimateCredits 与前端价签共用同一读法)。 */
function worldShotTierFromInput(input: Record<string, unknown>): 0 | 1 | 2 {
  return worldShotTier({
    /*
     * autoEnhance 缺席按「开」算(fail-closed):绕过表单的裸提交拿不到
     * 免费/低档 —— 宁可对畸形请求按高档走,不可少收(billableSeconds 同哲学)。
     */
    autoEnhance: input.autoEnhance !== false,
    hasPrompt:
      typeof input.prompt === 'string' && input.prompt.trim().length > 0,
    referenceCount: Array.isArray(input.imageUrls) ? input.imageUrls.length : 0,
  });
}

/**
 * 2× 档的影子 canonical 所在能力位(wan-3.0-prime 的 Mode 卡同款做法:
 * 档位切换 = 换 registry 行,不在代码里乘系数)。registry 缺这行(迁移未跑)
 * 时 2× 档自动退回基准档 —— 前端价签读的是同一份投影,显示与实扣一起退,
 * 不会出现「标 2× 收 1×」的假价。
 */
export const WORLD_SHOT_CAST_CAPABILITY = 'world.shot_cast';

export const WORLD_TOOL_SPECS: readonly {
  tool: string;
  capability: string;
  /** 主输入必须至少有其一:prompt / imageUrls。 */
  needsPromptOrImage?: boolean;
  /** imageUrls 必填(take-photo 没有截帧就没有取景语义;create-3d-world 没有 pano 就没有世界)。 */
  needsImage?: boolean;
  /**
   * job deadline 覆盖(毫秒)。create-3d-world 是分钟级 GPU 任务,10 分钟的
   * 全局缺省可能把一单还在跑的世界判成 EXPIRED(钱已扣、产物随后到而无人
   * 收)。放宽到 20 分钟;其余面走缺省。
   */
  deadlineMs?: number;
}[] = [
  {
    tool: 'create-pano',
    capability: 'world.pano',
    needsPromptOrImage: true,
    /*
     * pano 也是分钟级(0045 迁异步车道的同一实测:fal hunyuan_world 排队+
     * 推理常态 5min+,冷启更久)。10 分钟缺省贴着极限,放到 15。
     */
    deadlineMs: 15 * 60_000,
  },
  {
    tool: 'create-3d-world',
    capability: 'world.scene',
    needsImage: true,
    deadlineMs: 20 * 60_000,
  },
  {
    tool: 'take-photo',
    capability: 'world.shot',
    needsImage: true,
  },
];

export const WORLD_TOOL_CAPABILITIES: readonly string[] = [
  ...new Set(WORLD_TOOL_SPECS.map((spec) => spec.capability)),
  // take-photo 2× 档的影子位:让 registry 装配与 load-models 一并投影它。
  WORLD_SHOT_CAST_CAPABILITY,
];

/** tool slug → capability(服务端组件按 slug 取自己那条模型)。 */
export const WORLD_CAPABILITY_BY_TOOL: Readonly<Record<string, string>> =
  Object.fromEntries(WORLD_TOOL_SPECS.map((s) => [s.tool, s.capability]));

function worldToolInputSchema(spec: (typeof WORLD_TOOL_SPECS)[number]) {
  return z
    .looseObject({
      tool: z.literal(spec.tool),
      /**
       * create-pano 是场景描述 / 编辑指令;take-photo 是镜头描述。
       * create-3d-world 不需要(世界由 pano 定义),给了也无害 —— 方言层
       * 不落它。
       */
      prompt: z.string().max(5_000).default(''),
      /**
       * 主输入图。create-pano:参考图(≤4,适配器取首图 —— fal 端点单数);
       * create-3d-world:imageUrls[0] = pano;take-photo:首图 = 视口截帧,
       * 其余 = 角色参考图(seedream v5 pro edit 收 ≤10,适配器已有上限闸)。
       */
      imageUrls: z.array(z.string()).max(10).optional(),
      aspectRatio: z.string().optional(),
      /**
       * 只参与三态计价的档位判定(worldShotTier),不进供应商方言 ——
       * executor 白名单没有它,提示词强弱由前端拼进 prompt。缺席按开算
       * (worldShotTierFromInput 的 fail-closed 注)。
       */
      autoEnhance: z.boolean().optional(),
      /**
       * 提交体的同名字段,默认开;弹框在图片宽高比互不相同时会强制关)。
       * 随 input 原样进 job 落库;当前 fal hunyuan_world 端点收单图、没有
       * 这个方言位,适配器不下发 —— 字段先把用户意图记进单据,后端换到
       * 支持多图拼接的引擎时在适配器透传即可,UI 不用再动。
       */
      autoLayout: z.boolean().optional(),
      /**
       * 面级参数(中性语义名):worldId / worldName(实体溯源)、classes /
       * labelsFg1 / labelsFg2(3D 分层标签)、lensMm(取景焦距,只进提示词)。
       */
      toolParams: z.record(z.string(), z.unknown()).optional(),
    })
    .superRefine((input, ctx) => {
      const hasImage =
        Array.isArray(input.imageUrls) && input.imageUrls.length > 0;
      const hasPrompt =
        typeof input.prompt === 'string' && input.prompt.trim().length > 0;
      if (spec.needsImage && !hasImage) {
        ctx.addIssue({
          code: 'custom',
          path: ['imageUrls'],
          message: `imageUrls is required for ${spec.tool}`,
        });
      }
      if (spec.needsPromptOrImage && !hasImage && !hasPrompt) {
        ctx.addIssue({
          code: 'custom',
          path: ['prompt'],
          message: `prompt or imageUrls is required for ${spec.tool}`,
        });
      }
    });
}

function worldToolForm(
  spec: (typeof WORLD_TOOL_SPECS)[number],
  model: WorldToolModel,
  /** take-photo 专用:2× 档的影子模型(world.shot_cast);其余面恒 null。 */
  castModel: WorldToolModel | null
): CreationFormDef {
  /**
   * take-photo 的档位路由:tier 2(enhance 开 + 多参考)切影子 canonical,
   * 其余走绑定模型。tier 0 不该出现在提交面(前端免 AI 直存资产),真被
   * 裸打进来就按基准档收 —— 与 estimateCredits 一致,资金 fail-closed。
   */
  const routeModel = (input: Record<string, unknown>): WorldToolModel =>
    spec.tool === 'take-photo' &&
    castModel &&
    worldShotTierFromInput(input) === 2
      ? castModel
      : model;
  return {
    formId: `${spec.tool}:${model.slug}`,
    tool: spec.tool,
    model: model.slug,
    inputSchema: worldToolInputSchema(spec),
    resolve: (input) => {
      const chosen = routeModel(input);
      return {
        capability:
          chosen === model ? spec.capability : WORLD_SHOT_CAST_CAPABILITY,
        canonicalModelId: chosen.slug,
        /*
         * 异步车道(create-3d-world 的 media_type='world')的输入解析是
         * parseVideoInput,它只认**单数** image_url/imageUrl —— 表单侧统一用
         * imageUrls 数组,这里把首图落成单数键,否则 pano 到不了适配器:
         * 要么 pre-dispatch 判 INVALID_INPUT,要么 fal 422 而钱已扣。
         * 图像车道(pano/shot)读的是 imageUrls,两个键并存互不干扰。
         */
        input: {
          ...input,
          ...(Array.isArray(input.imageUrls) && input.imageUrls[0]
            ? { imageUrl: input.imageUrls[0] }
            : {}),
        },
      };
    },
    // 与 resolve 同一 routeModel:估价 = 实扣那条 registry 行的现行价。
    estimateCredits: (input) => routeModel(input).credits,
    ...(spec.deadlineMs ? { deadlineMs: spec.deadlineMs } : {}),
  };
}

/** World 域全量表单。某面缺模型 = 那一面不上架,连表单都不注册。 */
export function buildWorldToolForms(
  models: ReadonlyMap<string, WorldToolModel>
): CreationFormDef[] {
  const castModel = models.get(WORLD_SHOT_CAST_CAPABILITY) ?? null;
  return WORLD_TOOL_SPECS.flatMap((spec) => {
    const model = models.get(spec.capability);
    return model
      ? [
          worldToolForm(
            spec,
            model,
            spec.tool === 'take-photo' ? castModel : null
          ),
        ]
      : [];
  });
}
