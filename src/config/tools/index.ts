import { isToolAvailable } from './availability';
/**
 * creation forms 注册表装配 + 查表入口。
 *
 * 命名格式并存、手工合并;这里单一格式 + 装配期不变量,撞键/非法格式当场
 * 投影**(model-catalog)——上/下架模型、改价都是改数据库,注册表跟着
 * 目录缓存(60s TTL)自动换代,零发版。
 *
 * 装配为 async:仅提交总线(server)消费;客户端只用 creationFormId()
 * 纯函数拼键,不拖入 drizzle。
 */
import { fetchAudioToolModels } from '@/shared/models/audio-catalog';
import { fetchImageModelCatalog } from '@/shared/models/model-catalog';
import {
  fetchLipSyncCatalog,
  fetchMotionSyncCatalog,
  fetchEditVideoCatalog,
  fetchExtendVideoCatalog,
  fetchReplaceCharacterCatalog,
  fetchUpscaleCatalog,
  fetchVideoModelCatalog,
  fetchVideoToolModels,
} from '@/shared/models/video-catalog';
import { fetchWorldToolModels } from '@/shared/models/world-catalog';

import {
  AUDIO_TOOL_CAPABILITIES,
  buildAudioToolForms,
} from './audio-forms';
import { buildImageCreationForms } from './image-forms';
import {
  buildEditVideoForms,
  buildExtendVideoForms,
  buildLipSyncForms,
  buildMotionSyncForms,
  buildReplaceCharacterForms,
  buildUpscaleForms,
  buildVideoCreationForms,
  buildVideoToolForms,
  VIDEO_TOOL_CAPABILITIES,
} from './video-forms';
import {
  buildWorldToolForms,
  WORLD_TOOL_CAPABILITIES,
} from './world-forms';
import type { CreationFormDef } from './types';

export type { CreationFormDef, CreationRoute } from './types';

/** `{tool}:{model}`;两段均为小写字母数字加 `-`/`.`(canonicalModelId 含点号)。 */
const FORM_ID_RE = /^[a-z0-9][a-z0-9.-]*:[a-z0-9][a-z0-9.-]*$/;

/** 装配不变量(导出供单测直调 fixture 名录)。 */
export function assembleCreationForms(
  batches: readonly (readonly CreationFormDef[])[]
): ReadonlyMap<string, CreationFormDef> {
  const map = new Map<string, CreationFormDef>();
  for (const batch of batches) {
    for (const form of batch) {
      if (!FORM_ID_RE.test(form.formId)) {
        throw new Error(`[tools] illegal formId: ${form.formId}`);
      }
      if (form.formId !== `${form.tool}:${form.model}`) {
        throw new Error(
          `[tools] formId mismatch: ${form.formId} != ${form.tool}:${form.model}`
        );
      }
      if (map.has(form.formId)) {
        throw new Error(`[tools] duplicate formId: ${form.formId}`);
      }
      map.set(form.formId, form);
    }
  }
  return map;
}

/**
 * 全站 creation forms(图像域 + 视频域 + 音频域)。
 * 目录取自 registry 投影——缓存/降级策略随各自的 fetch*Catalog
 * (60s TTL + stale-on-error),此处不再叠一层缓存。
 *
 * 四个目录并发取:各池都不大,但它们是四次独立查询,串行会给每一次冷查表
 * 凭空加三个 RTT。任一侧抛错整个查表都算失败 —— 提交端点没有「只认一部分
 * 表单」的合理形态。
 */
export async function getCreationForms(): Promise<
  ReadonlyMap<string, CreationFormDef>
> {
  const [
    catalog,
    videoI2vModels,
    videoT2vModels,
    videoToolModels,
    motionSyncModels,
    lipSyncModels,
    replaceCharacterModels,
    editVideoModels,
    extendVideoModels,
    upscaleModels,
    audioToolModels,
    worldToolModels,
  ] =
    await Promise.all([
      fetchImageModelCatalog(),
      // i2v / t2v 两池分叉(0046):三条 i2v-only 模型不能配 t2v 表单。
      fetchVideoModelCatalog('video.i2v'),
      fetchVideoModelCatalog('video.t2v'),
      // 视频工具面(Edit Video / Upscale …)一面一条模型,按能力取。
      fetchVideoToolModels(VIDEO_TOOL_CAPABILITIES),
      // Motion Sync 自 0047 起是模型池面(4 条 + kling 的 pro 影子条)。
      fetchMotionSyncCatalog(),
      // Lip-Sync 自 0048 起是模型池面(5 条 + aurora 的 pro 影子条)。
      fetchLipSyncCatalog(),
      fetchReplaceCharacterCatalog(),
      fetchEditVideoCatalog(),
      // Extend Video 自 0102 起是模型池面(FLUX 3 Video / LTX 2.3 / Grok,LQW-61)。
      fetchExtendVideoCatalog(),
      // Upscale Video 自 0104 起是模型池面(BytePlus vCube + Pro 影子条,LQW-45)。
      fetchUpscaleCatalog(),
      // 音频五面同款形状(2026-08-17 上架)。
      fetchAudioToolModels(AUDIO_TOOL_CAPABILITIES),
      // World 域三面(2026-08-19 上架)。
      fetchWorldToolModels(WORLD_TOOL_CAPABILITIES),
    ]);
  const forms = assembleCreationForms([
    buildImageCreationForms(
      catalog.createModels,
      catalog.editModels,
      catalog.variationModels,
      catalog.upscaleModels
    ),
    buildVideoCreationForms(videoI2vModels, videoT2vModels),
    buildVideoToolForms(videoToolModels),
    buildMotionSyncForms(motionSyncModels),
    buildLipSyncForms(lipSyncModels),
    buildReplaceCharacterForms(replaceCharacterModels),
    buildEditVideoForms(editVideoModels),
    buildExtendVideoForms(extendVideoModels),
    buildUpscaleForms(upscaleModels),
    buildAudioToolForms(audioToolModels),
    buildWorldToolForms(worldToolModels),
  ]);
  return new Map([...forms].filter(([, form]) => isToolAvailable(form.tool)));
}

/** 提交端点的查表入口;未注册返回 null(端点映射为 400)。 */
export async function resolveCreationForm(
  formId: string
): Promise<CreationFormDef | null> {
  const forms = await getCreationForms();
  return forms.get(formId) ?? null;
}

// client 组件拼键走 ./form-id(不经本文件——本文件 import 链挂着 db)。
export { creationFormId } from './form-id';
