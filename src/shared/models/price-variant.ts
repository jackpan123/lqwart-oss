/**
 * 按档取价的**唯一一份规则**(迁移 0074)。
 *
 * ## 为什么要抽出来
 *
 *   - `platform/kernel/accept.ts` 的 `resolveModel` —— 决定**实扣多少**;
 *   - 目录投影 / 工作台价签 —— 决定**面上显示多少**。
 *
 * 两边各写一份的下场是「面上写 A、扣的是 B」—— 那比毛利问题更糟:用户会觉得
 * 被偷了钱,而且不会有任何一层报错。所以规则只有这一份,谁都不许再抄第二遍。
 *
 * ## 规则
 *
 * 1. 只看 `effectiveAt <= now` 的行(与现行价闸同一条:写未来 = 还没生效);
 * 2. 每个档(`variant`,NULL 记作「不分档」这一组)各取 `effectiveAt` 最新的
 *    一行 —— 价表是**只增不改**的历史表,同档多版本是常态;
 * 3. 请求的档命中某一行(**不分大小写**:端点枚举里 `2K` / `768P` 这类大写是
 * 4. **没命中、或请求没给档 → 该模型若有任何分档行,取其中 credits 最高的一行**;
 *    一行分档价都没有,才回落到不分档的那一行。
 *
 * 第 3 条的「命中」对三个附加维度各有细则:音轨(`AUDIO_VARIANT_SUFFIX`)、
 * 帧率(`FRAME_RATE_VARIANT_RE`,LQW-45)与 quality(`QUALITY_VARIANT_RE`,
 * LQW-220),见各自的注。
 *
 * 第 4 条是 fail-closed,与内核 `billableSeconds`「缺失/非法取上限」同一条哲学:
 * 绕过表单直打 /rpc 的请求宁可多收,不可少收 —— 反过来会让人用一个空
 * `resolution` 换到最低档的价、拿到端点默认档的货。价签侧同样按这条显示,
 * 于是「面上写的」永远 ≥「实扣的」不会反过来。
 */

export interface VariantPricedRow {
  credits: number;
  /** `null` / 缺省 = 不分档,适用于该模型的所有请求。 */
  variant?: string | null;
  effectiveAt: Date;
}

/** NULL 那一组在 Map 里的键(空串;真档位不可能是空串,`pickVariantPrice` 会 trim)。 */
const BASE_KEY = '';

const keyOf = (variant: string | null | undefined): string =>
  variant?.trim().toLowerCase() ?? BASE_KEY;

/**
 * 音轨维度(迁移 0082,owner 2026-09-08 拍板「音轨开关要影响价」):
 *
 * 供应商按音轨开关分价的模型(今天只有 kling o3:std $0.084/0.112、pro
 * $0.112/0.168 音轨关/开)在 `model_price.variant` 里写成 `'<分辨率>+audio'`
 * 这一档;不带后缀的档是音轨关的价。请求侧由 `composeVariant` 拼键:
 *
 *   resolution '720p' + generateAudio true  → '720p+audio'
 *   resolution '720p' + generateAudio false → '720p'
 *   没给 resolution + generateAudio true    → '+audio'(只会落到 fail-closed)
 *
 * 选行时 **`'x+audio'` 命不中就退到 `'x'`**:没按音轨分价的模型(绝大多数,
 * 反过来(请求音轨关、表里只有 +audio 行)不退 —— 那会少收,交给 fail-closed。
 */
export const AUDIO_VARIANT_SUFFIX = '+audio';

/**
 * 帧率维度(LQW-45,迁移 0104 BytePlus vCube 超分):供应商按「分辨率 × 帧率」
 * 分价(fal `bytedance-upscaler`:30fps 下 1080p / 2K / 4K 每秒 $0.0072 /
 * $0.0144 / $0.0288,60fps 翻倍)。价表里写成 `'<分辨率>@<帧率>fps'` 这一档
 * (`'2k@30fps'`),请求侧同样由 `composeVariant` 拼键:
 *
 *   resolution '2k' + frameRate 60          → '2k@60fps'
 *   resolution '2k' + frameRate 缺失/非法   → '2k'
 *   再叠音轨                               → '2k@60fps+audio'
 *
 * 选行时按**该模型价表里有没有帧率档**分两种口径(`lookupKeys`):
 *   - 有帧率档:只认精确命中。请求缺帧率、或帧率不在表里 → 一个键都不试,
 *     直接落 fail-closed 的最贵档 —— **绝不退到不带帧率的键**(那会少收);
 *   - 没有帧率档(今天除 vCube 外的全部模型):先把请求键里的帧率段剥掉再走
 */
export const FRAME_RATE_VARIANT_RE = /@\d+fps/;

/** 帧率 → 键段:正整数(数字或数字串)才拼 `@<n>fps`,其余一律视为「没给」。 */
const frameRateSuffix = (frameRate: unknown): string => {
  const n =
    typeof frameRate === 'number'
      ? frameRate
      : typeof frameRate === 'string' && frameRate.trim().length > 0
        ? Number(frameRate)
        : Number.NaN;
  if (!Number.isInteger(n) || n <= 0) return '';
  return `@${n}fps`;
};

/**
 * Quality 维度(LQW-220,迁移 0105 GPT Image 2):供应商按「quality × 尺寸」分价
 * (fal `openai/gpt-image-2`:1024² Low / Medium / High $0.006 / $0.053 / $0.211)。
 * 价表里写成 `'~<quality>'`(裸 quality 档,价只随 quality 变)或
 * `'<分辨率>~<quality>'`(将来按尺寸也分价时),请求侧由 `composeVariant` 拼键:
 *
 *   resolutionTier '1k' + quality 'high'   → '1k~high'
 *   没给分辨率 + quality 'low'             → '~low'
 *   再叠帧率 / 音轨                        → '2k@30fps~high+audio'
 *
 * 选行时按**该模型价表里的 quality 档长什么样**分三种口径(`qualityTiering`):
 *   - 没有 quality 档(今天除 gpt-image-2 外全部):把请求键里的 quality 段剥掉
 *   - 只有裸 quality 档(`~low` 这种):只拿请求键里的 quality 段去匹配,分辨率 /
 *     帧率 / 音轨段不参与(gpt-image-2 的 fal 方言只送 ≤1K 的 preset 尺寸,
 *     resolutionTier 根本不落地,按它分价就是按假开关收钱);
 *   - 有带分辨率的 quality 档:只认精确命中。
 * 请求缺 quality、或 quality 不在表里(含 `auto`)→ 一个键都不试,落 fail-closed
 * 的最贵档 —— 与端点默认 quality = high 同向,绝不退到更便宜的档。
 */
export const QUALITY_VARIANT_RE = /~[a-z0-9]+/;

/** quality → 键段:纯字母数字才拼 `~<q>`,其余一律视为「没给」。 */
const qualitySuffix = (quality: unknown): string => {
  if (typeof quality !== 'string') return '';
  const trimmed = quality.trim();
  return /^[a-z0-9]+$/i.test(trimmed) ? `~${trimmed}` : '';
};

type QualityTiering = 'none' | 'bare' | 'qualified';

/** 价表(档键集合)里 quality 档的形态,口径见 `QUALITY_VARIANT_RE` 注。 */
const qualityTiering = (keys: Iterable<string>): QualityTiering => {
  let seen = false;
  for (const key of keys) {
    if (!QUALITY_VARIANT_RE.test(key)) continue;
    if (!key.startsWith('~')) return 'qualified';
    seen = true;
  }
  return seen ? 'bare' : 'none';
};

/**
 * 请求的计价档键。**实扣(内核 billingVariant)、估价(video-forms / image-forms)、
 * 价签(video-form-panel / Director 面板 / 图像面板)共用这一只** —— 各拼一份就是
 * 「面上写 A、扣的是 B」。`frameRate` / `quality` 缺省 = 不拼那一段(与各自引入前
 */
export function composeVariant(
  resolution: string | null | undefined,
  generateAudio: boolean | null | undefined,
  frameRate?: unknown,
  quality?: unknown
): string | null {
  const base = `${resolution?.trim() ?? ''}${frameRateSuffix(frameRate)}${qualitySuffix(quality)}`;
  if (generateAudio === true) return `${base}${AUDIO_VARIANT_SUFFIX}`;
  return base.length > 0 ? base : null;
}

/**
 * 提交体 → 计价档键。**内核实扣(accept.ts billingVariant)与图像面估价 / 价签
 * 共用这一只**,读同一份提交体的同几个字段:
 *
 * - 分辨率:视频提交体的一等字段 `resolution`;没有时读图像提交体的
 *   `resolutionTier`(两个都在时 `resolution` 优先);
 * - 音轨:`generate_audio`(resolve 后)/ `generateAudio`(直打 /rpc 的老形状),
 *   只有**明确为 true** 才拼 `+audio`;
 * - 帧率:`toolParams.frameRate`(`frameRateOf`);
 * - quality:一等字段 `quality`(图像面 Quality 卡)。
 *
 * 只读不改;缺失 / 非法一律当「没给」,由 `pickVariantPrice` 按 fail-closed 处理。
 */
export function billingVariantOf(input: unknown): string | null {
  if (typeof input !== 'object' || input === null) return null;
  const record = input as Record<string, unknown>;
  const textOf = (value: unknown): string | null =>
    typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
  const resolution = textOf(record.resolution) ?? textOf(record.resolutionTier);
  const audio = record.generate_audio ?? record.generateAudio;
  return composeVariant(
    resolution,
    audio === true,
    frameRateOf(record),
    record.quality
  );
}

/**
 * 提交体里的帧率(LQW-45):工具面的帧率是面级参数,落在 `toolParams.frameRate`
 * (中性语义名,fal 适配器翻成 `target_fps`)。内核与服务端估价读同一个位置。
 */
export function frameRateOf(input: unknown): unknown {
  if (typeof input !== 'object' || input === null) return undefined;
  const params = (input as Record<string, unknown>).toolParams;
  if (typeof params !== 'object' || params === null || Array.isArray(params)) {
    return undefined;
  }
  return (params as Record<string, unknown>).frameRate;
}

/** 请求键 → 依次尝试的档键:`'720p+audio'` → `['720p+audio', '720p']`。 */
const candidateKeys = (wanted: string): string[] => {
  if (!wanted.endsWith(AUDIO_VARIANT_SUFFIX)) return [wanted];
  const base = wanted.slice(0, -AUDIO_VARIANT_SUFFIX.length);
  return base.length > 0 ? [wanted, base] : [wanted];
};

/** 价表(档键集合)里有没有帧率档。 */
const hasFrameRateTiers = (keys: Iterable<string>): boolean => {
  for (const key of keys) {
    if (FRAME_RATE_VARIANT_RE.test(key)) return true;
  }
  return false;
};

/**
 * 请求键(已小写去空白)→ 依次尝试的档键。`tableKeys` 是该模型价表的档键集合:
 * 先按 quality 口径(`QUALITY_VARIANT_RE` 注)处理 quality 段,再按帧率口径
 * (`FRAME_RATE_VARIANT_RE` 注)处理帧率段。空数组 = 一个都不试,调用方落 fail-closed。
 */
const lookupKeys = (wanted: string, tableKeys: readonly string[]): string[] => {
  const tiering = qualityTiering(tableKeys);
  let key: string;
  if (tiering === 'none') {
    key = wanted.replace(QUALITY_VARIANT_RE, '');
  } else {
    const segment = wanted.match(QUALITY_VARIANT_RE)?.[0];
    if (!segment) return [];
    key = tiering === 'bare' ? segment : wanted;
  }
  if (hasFrameRateTiers(tableKeys)) {
    if (!FRAME_RATE_VARIANT_RE.test(key)) return [];
    return candidateKeys(key);
  }
  const stripped = key.replace(FRAME_RATE_VARIANT_RE, '');
  return stripped === BASE_KEY ? [] : candidateKeys(stripped);
};

/**
 * 每个档最新的那一行。返回的 Map 以「小写去空白的档名」为键,NULL 组的键是空串。
 * 调用方(目录投影)拿它铺 `creditsByVariant`,不必自己再分组一次。
 */
export function newestPriceByVariant<T extends VariantPricedRow>(
  rows: readonly T[],
  now: Date = new Date()
): Map<string, T> {
  const cutoff = now.getTime();
  const newest = new Map<string, T>();
  for (const row of rows) {
    const at = row.effectiveAt.getTime();
    if (at > cutoff) continue;
    const key = keyOf(row.variant);
    const prev = newest.get(key);
    if (!prev || at > prev.effectiveAt.getTime()) newest.set(key, row);
  }
  return newest;
}

/**
 * 按上面那四条规则选出该请求真正适用的价行。没有任何现行价 → `null`
 * (调用方据此拒单 / 不上架)。
 */
export function pickVariantPrice<T extends VariantPricedRow>(
  rows: readonly T[],
  wantedVariant: string | null | undefined,
  now: Date = new Date()
): T | null {
  const newest = newestPriceByVariant(rows, now);
  if (newest.size === 0) return null;

  const wanted = keyOf(wantedVariant);
  for (const key of lookupKeys(wanted, [...newest.keys()])) {
    const exact = newest.get(key);
    if (exact) return exact;
  }

  const tiered = [...newest.entries()]
    .filter(([key]) => key !== BASE_KEY)
    .map(([, row]) => row);
  if (tiered.length > 0) {
    return tiered.reduce((worst, row) =>
      row.credits > worst.credits ? row : worst
    );
  }

  return newest.get(BASE_KEY) ?? null;
}

/**
 * 价签侧的取价:目录投影已经把「不给档时该收多少」算进了 `credits`
 * (= `pickVariantPrice(rows, null)` 的结果:有分档行就是最贵那档,没有就是
 * 那条不分档的行),分档价铺在 `creditsByVariant` 里(键是小写档名)。
 *
 * 所以显示规则就两句:**命中某档用那一档,否则用 `credits`** —— 与
 */
export function creditsForVariant(
  model: { credits: number; creditsByVariant?: Record<string, number> },
  wantedVariant: string | null | undefined
): number {
  const key = keyOf(wantedVariant);
  if (key === BASE_KEY) return model.credits;
  const table = model.creditsByVariant ?? {};
  for (const candidate of lookupKeys(key, Object.keys(table))) {
    const hit = table[candidate];
    if (hit !== undefined) return hit;
  }
  return model.credits;
}

/**
 * 该模型**不分档**的那一行(`variant IS NULL`)里最新的一条。
 *
 * 给「报告这个模型的价版本」那类观测/管理面用(runtime-catalog 的快照、
 * provider-admin 的价列表)—— 它们要的是这条模型的价**血统**,不是「这一单
 * 会被收多少」。用 `pickVariantPrice` 会让它们在分档价落库后突然改口报某一档
 * 的价,那不是它们的语义。
 *
 * 计价与价签一律用 `pickVariantPrice` / `creditsForVariant`,别用这只。
 */
export function pickBasePrice<T extends VariantPricedRow>(
  rows: readonly T[],
  now: Date = new Date()
): T | null {
  return newestPriceByVariant(rows, now).get(BASE_KEY) ?? null;
}
