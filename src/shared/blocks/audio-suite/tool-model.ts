import 'server-only';

/**
 * 五个音频面的服务端取模型 —— 十个 page.tsx(五个裸路由 + 五个 `[model]`)
 * 共用这一条。
 *
 * 为什么工作台不自己取:它是 client 组件,而 registry 投影挂着 drizzle。
 * 为什么不硬编码:**价签必须与内核实扣同源**。data.ts 里那五个 credits 是
 * 走 model_price(1 分 ≈ $0.025)。继续拿那份数字画价签,面上会写着 5 分、
 * 账上扣的是 3 分 —— 两套汇率对同一件事各说各话。
 *
 * 投影查不到 = 那一面这一轮没上架(迁移没跑 / 路由被禁 / 模型下架),
 * 返回 null,工作台据此把 Generate 闸死并如实说一句。**不回落到别的模型**:
 * 回落等于让用户点了必失败。
 */
import {
  AUDIO_CAPABILITIES_BY_TOOL,
  AUDIO_CAPABILITY_BY_TOOL,
} from '@/config/tools/audio-forms';
import {
  fetchAudioToolModel,
  fetchAudioToolModels,
  type AudioToolModel,
} from '@/shared/models/audio-catalog';

export type { AudioToolModel };

/**
 * slug → 该面背后的那条模型(含现行价)。
 *
 * 取不到时**吞掉异常回 null** 而不是把整页打成 500:registry 不可达是运维
 * 问题,但用户这一刻只是想打开一个页面。面还在、表单还能填,只有 Generate
 * 是灰的 —— 这与「上架但供给暂缺」是同一种观感,也是同一句文案。
 */
export async function loadAudioToolModel(
  slug: string
): Promise<AudioToolModel | null> {
  const capability = AUDIO_CAPABILITY_BY_TOOL[slug];
  if (!capability) return null;
  try {
    return await fetchAudioToolModel(capability);
  } catch {
    return null;
  }
}

/**
 * 多档位面的**全部**模型,按 SPECS 声明顺序(主档在前)。
 *
 * 今天只有 Create Music 用得上:Quick Clip 走 `audio.music`(Lyria 3,固定
 * 30s),Full Song 走 `audio.music_long`(Cassette,10–180s)。单档的面拿到的是
 * 长度为 1 的数组。
 *
 * **数组里可以有 null**,而且必须保留位置 —— 某一档没上架(迁移没跑 / 路由被禁)
 * 时,面上要能把那一颗 tab 单独闸死,而不是整面下架。压缩掉 null 会让调用方
 * 分不清「第二档缺席」和「第二档就是第一档」。
 */
export async function loadAudioToolModelVariants(
  slug: string
): Promise<(AudioToolModel | null)[]> {
  const capabilities = AUDIO_CAPABILITIES_BY_TOOL[slug];
  if (!capabilities || capabilities.length === 0) return [];
  try {
    const found = await fetchAudioToolModels(capabilities);
    return capabilities.map((capability) => found.get(capability) ?? null);
  } catch {
    return capabilities.map(() => null);
  }
}
