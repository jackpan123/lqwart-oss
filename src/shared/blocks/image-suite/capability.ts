/**
 * 工具面 slug → 内核 capability(点形 `{mediaType}.{cap}`)映射。
 *
 * 命名硬纪律(vol-03-01 B.2):运行入参一律点形,mediaType 恒 `image`;
 * 冒号形 requestFormId/capabilityId 只在 BFF 边界与 resource 溯源出现,
 * 永不作为内核运行时键。
 *
 * ⚠️ 现阶段收敛到 `t2i`/`i2i` 两个 cap——内核 S9 会拿 capability 去校验
 * `canonicalModel.capabilities`,而 registry 现有图像模型只声明了
 * `{"t2i":true,"i2i":true}`(0003/0010 迁移)。等 vol-03-01 B.3 的 12 个
 * 后端能力行灌进 registry 后,把本表换成目标 cap(注释里的第二列)即可,
 * 调用方无需改动。
 */

/** 目标 cap(registry 灌行后启用);现阶段作为文档保留。 */
const TARGET_CAPABILITY: Record<string, string> = {
  'create-image': 'image.t2i',
  'image-variations': 'image.i2i',
  'edit-image': 'image.instruct',
  'expand-image': 'image.inpaint',
  'image-upscale': 'image.upscale',
  'change-image-background': 'image.bg',
  'multi-view': 'image.multiview',
  'camera-angle-control': 'image.instruct',
  'face-swap': 'image.instruct',
};

/** 现阶段实际下发的 cap(registry 已支持的子集)。 */
const RUNTIME_CAPABILITY: Record<string, string> = {
  // 视频域唯一一条。它的表单(config/tools/video-forms.ts)自己写死
  // `video.i2v`,不经过本表 —— 登记在这里是为了让「这个工具是什么能力」
  // 只有一处答案,而不是有一个查得到、有一个查不到。
  'animate-video': 'video.i2v',
  'create-image': 'image.t2i',
  'image-variations': 'image.i2i',
  'edit-image': 'image.i2i',
  'expand-image': 'image.i2i',
  'image-upscale': 'image.i2i',
  'change-image-background': 'image.i2i',
  'multi-view': 'image.i2i',
  'camera-angle-control': 'image.i2i',
  'face-swap': 'image.i2i',
};

export function capabilityForTool(slug: string): string {
  return RUNTIME_CAPABILITY[slug] ?? 'image.t2i';
}

export function targetCapabilityForTool(slug: string): string {
  return TARGET_CAPABILITY[slug] ?? 'image.t2i';
}
