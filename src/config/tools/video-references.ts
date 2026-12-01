/**
 * Verified fal reference-to-video limits; availability is still gated by live registry routes.
 *
 * 2026-09-09:`bytedance/seedance-2.0/reference-to-video` 的
 * resolution 枚举是 480p / 720p / 1080p / 4k(queue OpenAPI),与 t2v 端点同四档;
 * 0081 登记时只写两档是因为当时价表没有分辨率维度,0084 分档价落地后四档各有价。
 */
export interface VideoReferenceSupport {
  maxImages: number;
  resolutions: string[];
  /** Provider-specific reference contract, when the generic counts are not enough. */
  engine?: 'minimax-h3';
  /**
   * 视频 / 音频参考的上限(2026-09-09;两条 seedance-2.0
   * ref2v 端点 OpenAPI):video_urls ≤3(合计 2–15 秒、50 MB)、audio_urls ≤3(合计
   * ≤15 秒、单个 15 MB)、三类合计 ≤12,且**至少一张图或一段视频**。没登记 = 面板
   * 不摆 Video / Audio 页签、表单不收这两个键。
   *
   * MiniMax H3(2026-10-21 官方 OpenAPI):图片 ≤9、视频 ≤3、音频 ≤3;视频/音频
   * 每段 2–15 秒且每类合计 ≤15 秒;没有三类合计上限。
   */
  maxVideos?: number;
  maxAudios?: number;
  maxTotal?: number;
  /**
   * 参考视频 / 音频的时长包络(秒)。目前只有 MiniMax H3 在官方 schema 里写死
   * 2–15s/段、每类合计 15s;表单层拿到媒体元数据时用它做受理前校验。
   */
  mediaSeconds?: { min: number; max: number; total: number };
  /**
   * 带参考图时端点只收的时长(秒)。缺省 = 与 t2v 同档。Veo 3.1 两条
   * cappedParams 带图时都读这一位(LQW-74)。
   */
  durations?: number[];
}

export const VIDEO_REFERENCE_SUPPORT: Record<string, VideoReferenceSupport> = {
  /*
   * Seedance 2.5 走 BytePlus ModelArk 直采(LQW-325,迁移 0147 的 ref2v 路由):
   * 官方 create-video-generation-task-api(2026-10-24 读)omni 参考图 1–30 张,
   * 参考生视频的 ratio / duration 无特殊约束(与 t2v 同 4–30 秒,不登记 durations);
   * 分辨率只登记面上露且有价的 480p / 720p(端点另有 1080p,价表无此档)。
   */
  'seedance-2.5': {
    maxImages: 30,
    resolutions: ['480p', '720p'],
  },
  'seedance-2.0': {
    maxImages: 9,
    resolutions: ['480p', '720p', '1080p', '4k'],
    maxVideos: 3,
    maxAudios: 3,
    maxTotal: 12,
  },
  'seedance-2.0-fast': {
    maxImages: 9,
    resolutions: ['480p', '720p'],
    maxVideos: 3,
    maxAudios: 3,
    maxTotal: 12,
  },
  /*
   * MiniMax-H3 reference-to-video is intentionally NOT registered here yet.
   * The provider adapter validates the official roles/counts, but trusted
   * per-file duration/size/dimension metadata and full upstream input-cost
   * accounting are not complete. The capability therefore fails closed
   * before acceptance and is not advertised in the model/reference UI; the
   * 30s native-768 I2V screening path is unaffected.
   */
  /*
   * Veo 3.1 的 Quality / Fast 两档(LQW-74,0103 路由):fal-ai/veo3.1/reference-to-video 与
   * 示例三张)、duration 只收 8s。Fast 档先不放 4K:fal 价目没写 fast 参考图端点的 4K 价,
   * 若按 Quality 4K 收会击穿毛利地板(owner 决策清单 LQW-185)。Lite 档没有参考图端点 ——
   * 不登记,表单 imagesSchema 恒 max 0。
   */
  'veo-3.1': {
    maxImages: 3,
    resolutions: ['720p', '1080p', '4k'],
    durations: [8],
  },
  'veo-3.1-fast': {
    maxImages: 3,
    resolutions: ['720p', '1080p'],
    durations: [8],
  },
};
