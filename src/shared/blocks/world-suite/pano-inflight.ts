'use client';

/**
 * Create World 弹窗「在跑那张全景」的落库记录(LQW-137)。
 *
 * 病根:此前落库分支读的是**落库那一刻**的弹窗状态(entity / prompt /
 * autoBuildRef),关窗 softReset 又把 panoJobId 清空、轮询停表 —— 关窗即丢活;
 * 就算不停表,关窗后从库里点开另一个草稿(resume 改了 entity),在跑那张
 * 全景也会写进被点开的世界。
 *
 * 现在每一单在**提交时**就记下自己的目标(新建草稿 / 已有实体)、命名素材
 * 与是否 autoBuild;落库只认这份记录。关窗 = 标 detached + 清 autoBuild:
 * 轮询照跑、全景照样落进 World Draft,但绝不接着提交 create-3d-world。
 */
import {
  createWorldDraft,
  patchWorld,
  type WorldEntity,
} from './world-entities';

export interface PanoInflight {
  jobId: string;
  /** 目标实体(Edit Pano 以它为底重出);null = 落成一条新草稿。 */
  target: WorldEntity | null;
  /** 新建草稿时的命名素材(提交那一刻的快照)。 */
  name: string;
  description?: string;
  /** Create 3D World 一步直出:落版后接着建 3D。关窗即清。 */
  autoBuild: boolean;
  /** 关窗后不再驱动弹窗 UI,只负责落库。 */
  detached: boolean;
}

/** 全景出图后按记录落库:新建 draft 或 patch 目标实体。返回落成的实体。 */
export async function landPano(
  inflight: PanoInflight,
  key: string,
  url: string
): Promise<WorldEntity | null> {
  if (!inflight.target) {
    return createWorldDraft({
      name: inflight.name,
      description: inflight.description,
      panoUrl: url,
      panoR2Key: key,
      panoJobId: inflight.jobId,
    });
  }
  const patched = await patchWorld(inflight.target.id, {
    refs: [url],
    thumbUrl: url,
    world: { panoR2Key: key, panoJobId: inflight.jobId },
  });
  return patched ?? inflight.target;
}
