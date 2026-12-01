/**
 * FormRoute —— 工具表单 → registry 真模型的路由表。
 *
 * 收编 tool-workbench 的硬编码 `stub-pixel`/`image.t2i`（W2 最小可用选型
 * 的遗留）。那段硬编码的实际故障形态是**最坏的一种**：提交成功、扣掉积分、
 * 后端产出一张占位 PNG，而用户在视频工具页上什么也看不到 —— 表现为「点了
 * 没反应」。所以本表的第一纪律是:
 *
 *   **没接通的工具不进表**。不在表内 → UI 显示「即将开放」并禁用 Generate,
 *   而不是假装能用。宁可少一个入口,不可扣了积分给错东西。
 *
 * 第二纪律:`canonicalModelId` 必须是 registry 已上架(status=live)的行,
 * 否则 accept 会以 model_unavailable/MODEL_NOT_FOUND 拒绝。本表与
 * `src/config/db/migrations_postgres/0003_registry_seed.sql` 是双源,
 * 由 tests/platform/form-route.test.ts 交叉校验防漂移。
 *
 * mediaType 不在本表声明 —— 它由 registry 的 canonical_model 决定,执行器
 * 的车道形状谓词(lanes.ts usesAsyncLane)据此选异步视频车道。本表只管
 * 「哪个工具用哪个模型」。
 */

export interface VideoOutputDefaults {
  durationSeconds: number;
  /** fal 端点方言:'720p' | '1080p' 等字符串,非数字对。 */
  resolution: string;
  generateAudio: boolean;
}

export interface FormRoute {
  capability: string;
  canonicalModelId: string;
  /** 视频域专有;图像工具留空。 */
  video?: VideoOutputDefaults;
}

/**
 * 已接通的工具。当前只有 registry 里 status=live 且有 enabled 路由的模型
 * 能进这张表 —— 视频域三行(veo-3.1-lite / wan-2.7 / grok-imagine-video)
 * 均由 0003 seed 上架、0004 补 fal 主供路由。
 *
 * frame-to-video 选 veo-3.1-lite 的理由:工具卡上印的就是 "Veo 3.1",
 * UI 与实际后端模型必须一致(印 A 跑 B 是对用户撒谎)。wan-2.7 是同域
 * 唯一的开源权重,留给自建对照,不在首刀接线里。
 */
export const FORM_ROUTES: Record<string, FormRoute> = {
  'frame-to-video': {
    capability: 'video.t2v',
    canonicalModelId: 'veo-3.1-lite',
    video: { durationSeconds: 4, resolution: '720p', generateAudio: false },
  },
  // Edit Image 用的也是这个闭源模型,故此行属"买 API"一侧。
  // 自建的 qwen-image-edit-2511 待 Modal 部署后作为同能力备供接入 registry
  // 路由(priority 决定谁主谁备),届时本表不需要改。
  'edit-image': {
    capability: 'image.i2i',
    canonicalModelId: 'gemini-3-pro-image',
  },
};

export const formRouteFor = (slug: string): FormRoute | undefined =>
  FORM_ROUTES[slug];

/**
 * 旧端点 POST /api/jobs 的白名单门(LQW-145):只收本表登记的
 * (capability, canonicalModelId) 对,其余一律指向表单总线。
 */
export const formRouteForPair = (
  capability: string,
  canonicalModelId: string
): FormRoute | undefined =>
  Object.values(FORM_ROUTES).find(
    (r) =>
      r.capability === capability && r.canonicalModelId === canonicalModelId
  );

/** UI 门:表内=可提交,表外=「即将开放」。 */
export const isToolWired = (slug: string): boolean => slug in FORM_ROUTES;
