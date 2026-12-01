/**
 * 音频资产的波形装饰 —— 资产卡与详情弹层共用。
 *
 * ## 为什么画它
 *
 * 我们原来的卡只有「渐变底 + 两行字」,在一格图片墙里几乎看不出是段声音 ——
 * 而这一栏的全部信息量,本来就该由那团波形承担。
 *
 * ## 为什么不解真实波形
 *
 * 解真波形要把整段音频下载到浏览器再过 AudioContext.decodeAudioData:一格
 * 177px 的缩略卡为此拉一整个 mp3,网格里 25 张卡就是 25 次全量下载 ——
 * 缩略图基建刚把首屏从 7.7MB 压到 80KB,不能在这里原样还回去。
 *
 * 所以按 **asset id 派生**:同一个资产在网格、详情、两次会话之间波形恒定,
 * 不同资产各不相同。这与音色头像「按 id 派生渐变」是同一套做法 —— 看起来
 * 是这段声音自己的样子,而不是一张所有卡共用的贴图。
 *
 * ⚠️ 它是**装饰**,不是数据。别让任何人以为这根柱子的高低代表那一刻的响度:
 * 真要显示真实波形,该在生成时把峰值包络算好存进 meta,而不是在这里假装。
 */

/** FNV-1a:同一个 id 恒得同一个序列(跨会话、跨端一致)。 */
function hash(seed: string): () => number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return () => {
    // xorshift32
    h ^= h << 13;
    h ^= h >>> 17;
    h ^= h << 5;
    return ((h >>> 0) % 10_000) / 10_000;
  };
}

export function AudioWaveform({
  seed,
  bars = 28,
  className = '',
}: {
  /** 取 asset id —— 同资产恒同形。 */
  seed: string;
  bars?: number;
  className?: string;
}) {
  const rand = hash(seed || 'audio');
  const heights = Array.from({ length: bars }, (_, i) => {
    /*
     * 中间高、两端低的包络:一段人声或音效的整体形状就是这样,平铺的随机
     * 高度看着像均衡器而不像波形。0.28 是两端的地板 —— 归零会让边缘的柱子
     * 细成一根线,在 177px 的卡上直接消失。
     */
    const t = bars === 1 ? 0 : (i / (bars - 1)) * 2 - 1; // -1..1
    const envelope = 0.28 + 0.72 * Math.cos((t * Math.PI) / 2) ** 1.6;
    return Math.max(0.06, Math.min(1, envelope * (0.45 + 0.55 * rand())));
  });

  return (
    <div
      aria-hidden
      className={`pointer-events-none relative flex items-center justify-center gap-[2px] ${className}`}
    >
      <div className="absolute inset-0 flex items-center justify-center gap-[2px] opacity-60 blur-[6px]">
        {heights.map((h, i) => (
          <span
            key={i}
            style={{ height: `${h * 100}%` }}
            className="w-[3px] shrink-0 rounded-full bg-[#fb23c2]"
          />
        ))}
      </div>
      {heights.map((h, i) => (
        <span
          key={i}
          style={{ height: `${h * 100}%` }}
          className="w-[3px] shrink-0 rounded-full bg-[linear-gradient(180deg,#f9a8f0_0%,#fb23c2_55%,#8b3ad6_100%)]"
        />
      ))}
    </div>
  );
}
