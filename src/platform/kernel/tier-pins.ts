/**
 * 受理处的档位钉死(LQW-126)。
 *
 * 同一个供应商端点靠请求参数分档、而价按 canonical 收时,档位参数必须由
 * canonical 决定,不能听客户端的。今天只有 Creatify Aurora 一对:迁移
 * 0048:69–79 把 `creatify-aurora` 与 `creatify-aurora-pro`(路由 id 带 `:pro`
 * 后缀)路由到同一个 `fal-ai/creatify/aurora`,适配器只看
 * `toolParams.videoMode === 'pro'` 翻 720p / 480p,而它拿不到 canonical。
 * 不钉的话,按主条价(107/秒)下单、带 videoMode:'pro' 就能拿 720p;影子条
 * 不带 videoMode 则按 Pro 价出 480p。
 *
 * 为什么钉在内核受理:表单总线 /api/forms/creations 与旧端点 /api/jobs 只在
 * acceptJob 汇合,旧端点根本不经过 video-forms.ts 的 resolve —— 翻译在两处
 * 各来一遍,漂移只是时间问题。
 *
 * 语义:只改写、不拒收。表里的 canonical 一律覆盖 `toolParams` 里的档位键,
 * 其它键原样保留;表外的 canonical、非对象 input 原样返回(同一引用)。
 * 纯函数:重放带原始 input 会钉成同一份,requestHash 一致,幂等不受影响。
 *
 * `sync-lipsync-v3` 那一行(LQW-143)不是档位,是同类「由 canonical 决定」的
 * 参数:白牌 lip-sync 按视频秒数计费,而端点的 `sync_mode` 取 loop / bounce /
 * remap 时成片会跟更长的音频走。前端从不送 syncMode、端点默认就是 cut_off,
 * 钉成 cut_off 只堵直打那条路,正常单行为不变。
 */

/** canonical → 必须写进 `input.toolParams` 的档位参数。 */
export const TIER_PINS: Readonly<
  Record<string, Readonly<Record<string, unknown>>>
> = {
  'creatify-aurora': { videoMode: 'standard' },
  'creatify-aurora-pro': { videoMode: 'pro' },
  'sync-lipsync-v3': { syncMode: 'cut_off' },
};

export function pinTierParams(canonicalModelId: string, input: unknown): unknown {
  const pin = TIER_PINS[canonicalModelId];
  if (!pin) return input;
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return input;
  }
  const record = input as Record<string, unknown>;
  const raw = record.toolParams;
  const toolParams =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  return { ...record, toolParams: { ...toolParams, ...pin } };
}
