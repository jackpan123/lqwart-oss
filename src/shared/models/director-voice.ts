/**
 * Director 的角色声音层 —— 对白配音的音色决策(server-only)。
 *
 * 三件事只活在这一个文件里:
 *
 * 1. **音色家族路由**。音色库(voice-data.ts,372 条)分两家:ElevenLabs
 *    40 条(uuid 形 id)与 MiniMax 332 条(`Chinese (Mandarin)_Warm_Girl`
 *    形)。家族决定路由到哪个 canonical 模型 —— ElevenLabs 端点认不得
 *    MiniMax 的音色 id,反过来也一样,跨家族提交是供应商侧 422 终态而那一
 *    单钱已经扣了。库外 id 只在 minimax 家族当 My Voice 收下(用户克隆/
 *    设计出的 custom_voice_id 只有 MiniMax 端点认),先例:
 *    voice-over-form-panel.tsx 的 resolveVoice(:244-260)。
 * 2. **中文默认选音**。CJK 台词且未指定音色时,按角色描述的性别线索进
 *    男/女池,按 entityId 哈希稳定取一条(同一角色跨句、跨回合恒同一条),
 *    并经 updateCreativeEntity 写回 voice_id/voice_name 绑定 —— 写回后第二
 *    句起走的就是「实体绑定」分支,换音色只改一处。
 * 3. **eleven 家族的中文附语言码**。fal/audio.ts:117 已把
 *    toolParams.languageCode 落到端点的 language_code;中文句走 eleven
 *    音色时必须附 'zh'。
 */
import 'server-only';

import {
  ELEVEN_LIBRARY_VOICES,
  libraryVoiceById,
} from '@/shared/blocks/audio-suite/voice-data';
import {
  publicVoiceById,
  publicVoiceRoute,
} from '@/shared/contracts/director-public-voices';
import { md5 } from '@/shared/lib/hash';

import { updateCreativeEntity } from './creative-entity';
import { getSavedUserVoice, UserVoiceAssetError } from './user-voices';

export type VoiceFamily = 'eleven' | 'minimax' | 'seed' | 'eleven-v4';

/**
 * 家族 → 默认路由的 canonical 模型(迁移 0033 / 0042 的 registry 实情)。
 * eleven 主档是 multilingual-v2(v3 的入参是它的子集,连 speed 都没有);
 * minimax 主档是 hd(turbo 是快省档,只有显式指名才上)。
 */
export const VOICE_FAMILY_MODEL: Record<VoiceFamily, string> = {
  seed: 'seed-audio-1.0',
  'eleven-v4': 'eleven-v4',
  eleven: 'eleven-tts-multilingual-v2',
  minimax: 'minimax-speech-2-8-hd',
};

/** canonical 模型 → 音色家族(同两份迁移);查不到 = null,由调用方定回落。 */
const TTS_MODEL_FAMILY: Record<string, VoiceFamily> = {
  'seed-audio-1.0': 'seed',
  'eleven-v4': 'eleven-v4',
  'eleven-tts-multilingual-v2': 'eleven',
  'eleven-v3': 'eleven',
  'minimax-speech-2-8-hd': 'minimax',
  'minimax-speech-2-8-turbo': 'minimax',
};

export function ttsModelFamily(modelSlug: string): VoiceFamily | null {
  return TTS_MODEL_FAMILY[modelSlug] ?? null;
}

const ELEVEN_IDS = new Set(ELEVEN_LIBRARY_VOICES.map((voice) => voice.id));

/**
 * 音色 id → 家族。库外 id **恒收进 minimax**(My Voice 是 MiniMax 的
 * custom_voice_id;eleven 端点认不得它,收下就是必失败的一单)。
 */
export function voiceFamilyOf(voiceId: string): VoiceFamily {
  const catalog = publicVoiceRoute(voiceId);
  if (catalog) return catalog.provider;
  return ELEVEN_IDS.has(voiceId) ? 'eleven' : 'minimax';
}

/** CJK 统一表意文字 + 扩展 A + 兼容表意:台词语言判定的最小充分集合。 */
const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

export function isCjk(text: string): boolean {
  return CJK_RE.test(text);
}

/** 性别线索:人设里出现女性词(中英)即进女池,缺省侧是男池。 */
const FEMALE_CLUE_RE = /she|her|female|girl|woman|女|她/i;

/**
 * 策划中文池(音色库里的 MiniMax 中文条)。旁白独立一条:解说要的是播音腔,
 * 不是角色腔 —— generate_voiceover 的中文缺省也走它。
 */
export const CJK_VOICE_POOLS = {
  female: [
    'Chinese (Mandarin)_Warm_Girl',
    'Chinese (Mandarin)_Warm_Bestie',
    'Chinese (Mandarin)_Sweet_Lady',
  ],
  male: [
    'Chinese (Mandarin)_Gentle_Youth',
    'Chinese (Mandarin)_Stubborn_Friend',
    'Chinese (Mandarin)_Southern_Young_Man',
  ],
  /* 年龄档(音色库 age 标签):调用方说明了说话人时才进这几池。 */
  femaleMiddleAged: [
    'Chinese (Mandarin)_Mature_Woman',
    'Chinese (Mandarin)_Kind-hearted_Antie',
    'Chinese (Mandarin)_Wise_Women',
  ],
  maleMiddleAged: [
    'Chinese (Mandarin)_Reliable_Executive',
    'Chinese (Mandarin)_Sincere_Adult',
  ],
  femaleSenior: [
    'Chinese (Mandarin)_Kind-hearted_Elder',
    'Chinese (Mandarin)_Gentle_Senior',
  ],
  maleSenior: ['Chinese (Mandarin)_Humorous_Elder'],
  narrator: 'Chinese (Mandarin)_News_Anchor',
} as const;

/**
 * 说话人画像:人设文字常常不写性别(「22岁,便利店店员」),只靠线索会把
 * 女主配成男声 —— 由 agent 显式给出,自动指派时优先于线索。name 是没有
 * 角色卡的说话人的稳定取音种子(同一人跨句同一条音色)。
 */
export interface SpeakerProfile {
  name?: string;
  gender: 'female' | 'male';
  age?: 'young' | 'middle_aged' | 'senior';
}

function speakerPool(gender: 'female' | 'male', age?: SpeakerProfile['age']) {
  if (age === 'senior')
    return gender === 'female'
      ? CJK_VOICE_POOLS.femaleSenior
      : CJK_VOICE_POOLS.maleSenior;
  if (age === 'middle_aged')
    return gender === 'female'
      ? CJK_VOICE_POOLS.femaleMiddleAged
      : CJK_VOICE_POOLS.maleMiddleAged;
  return gender === 'female' ? CJK_VOICE_POOLS.female : CJK_VOICE_POOLS.male;
}

/** entityId 哈希稳定取池内一条:同一角色跨句、跨回合拿到的是同一条音色。 */
export function stableVoicePick(
  pool: readonly string[],
  entityId: string
): string {
  const hash = Number.parseInt(md5(entityId).slice(0, 8), 16);
  return pool[hash % pool.length];
}

/**
 * 中文缺省选音:旁白恒 News_Anchor;角色按说话人画像(缺省退回人设性别
 * 线索)进池,再按 entityId / 说话人名哈希取一。
 */
export function pickChineseVoice(opts: {
  entityId?: string;
  description?: string;
  narrator?: boolean;
  speaker?: SpeakerProfile;
}): string {
  const seed = opts.entityId ?? opts.speaker?.name;
  if (opts.narrator || !seed || (!opts.entityId && !opts.speaker))
    return CJK_VOICE_POOLS.narrator;
  const gender =
    opts.speaker?.gender ??
    (FEMALE_CLUE_RE.test(opts.description ?? '') ? 'female' : 'male');
  return stableVoicePick(speakerPool(gender, opts.speaker?.age), seed);
}

export interface DialogueVoiceDecision {
  entityVersionId?: string;
  locale?: string;
  /** 提交进 toolParams.voice 的值;null = 不落键(端点默认音色,老行为)。 */
  voiceId: string | null;
  voiceName: string | null;
  /** 路由目标(canonical model slug);调用方按它在 TTS 池里取模型。 */
  modelSlug: string;
  family: VoiceFamily | null;
  /** eleven 家族遇中文句附 'zh'(fal/audio.ts:117 的 language_code)。 */
  languageCode?: 'zh';
  /** true = 本次是自动指派并写回绑定;false = 沿用行内/实体既有决定。 */
  assigned: boolean;
}

/**
 * 一句对白的音色解析:行内 voiceId > 实体绑定 > 中文自动指派(写回)。
 *
 * 非中文且从未指定时**不动老行为**:不落 voice 键、走 eleven 主档,端点用
 * 自己的默认音色 —— 英文多角色要区分音色,由模型在行内显式给 voiceId。
 */
export async function resolveDialogueVoice(params: {
  userId: string;
  text: string;
  /** 行内显式音色(优先级最高,不写回 —— 一次性覆盖不是换绑定)。 */
  voiceId?: string;
  frozenVoice?: {
    provider: VoiceFamily;
    modelSlug: string;
    providerVoiceId: string;
    entityVersionId: string;
    locale: string;
  } | null;
  /** 说话角色(绑在本 story 的实体;generate_dialogue 已验过归属)。 */
  entity: {
    id: string;
    name: string;
    description: string | null;
    voiceId: string | null;
    voiceName: string | null;
    voiceAssetId?: string | null;
  } | null;
  /** 自动指派时的说话人画像(见 SpeakerProfile)。 */
  speaker?: SpeakerProfile;
}): Promise<DialogueVoiceDecision> {
  const cjk = isCjk(params.text);
  if (!params.voiceId?.trim() && params.frozenVoice) {
    const voice = params.frozenVoice;
    return {
      voiceId: voice.providerVoiceId,
      voiceName: params.entity?.voiceName ?? voice.providerVoiceId,
      family: voice.provider,
      modelSlug: voice.modelSlug,
      entityVersionId: voice.entityVersionId,
      locale: voice.locale,
      assigned: false,
      ...((voice.provider === 'eleven' || voice.provider === 'eleven-v4') && cjk
        ? { languageCode: 'zh' as const }
        : {}),
    };
  }
  if (!params.voiceId?.trim() && params.entity?.voiceAssetId) {
    const voice = await getSavedUserVoice(
      params.userId,
      params.entity.voiceAssetId
    );
    if (!voice) throw new UserVoiceAssetError();
    const family: VoiceFamily =
      voice.provider === 'minimax'
        ? 'minimax'
        : ['eleven', 'elevenlabs'].includes(voice.provider)
          ? 'eleven'
          : (() => {
              throw new UserVoiceAssetError();
            })();
    return {
      voiceId: voice.providerVoiceId,
      voiceName: voice.name,
      family,
      modelSlug: VOICE_FAMILY_MODEL[family],
      assigned: false,
      ...(family === 'eleven' && cjk ? { languageCode: 'zh' as const } : {}),
    };
  }
  const voiceId = params.voiceId?.trim() || params.entity?.voiceId || null;

  /* 中文、有角色、从未指定:按人设性别线索进池、按 entityId 稳定取音,
     写回绑定。写回失败不掀桌 —— 哈希稳定,下一句自动指派取到的还是同一条。 */
  if (!voiceId && cjk && params.entity) {
    const picked = pickChineseVoice({
      entityId: params.entity.id,
      description: `${params.entity.name} ${params.entity.description ?? ''}`,
      ...(params.speaker ? { speaker: params.speaker } : {}),
    });
    const voiceName = libraryVoiceById(picked)?.name ?? picked;
    await updateCreativeEntity(params.userId, params.entity.id, {
      voiceId: picked,
      voiceName,
    }).catch((err) => {
      console.error('[director-voice] voice bind-back failed', err);
    });
    return {
      voiceId: picked,
      voiceName,
      family: 'minimax',
      modelSlug: VOICE_FAMILY_MODEL.minimax,
      assigned: true,
    };
  }

  if (!voiceId) {
    return {
      voiceId: null,
      voiceName: null,
      family: null,
      modelSlug: VOICE_FAMILY_MODEL.eleven,
      assigned: false,
    };
  }
  const family = voiceFamilyOf(voiceId);
  const catalog = publicVoiceRoute(voiceId);
  return {
    voiceId: catalog?.providerVoiceId ?? voiceId,
    voiceName:
      publicVoiceById(voiceId)?.displayNameI18n.zh ??
      libraryVoiceById(voiceId)?.name ??
      params.entity?.voiceName ??
      voiceId,
    family,
    modelSlug: VOICE_FAMILY_MODEL[family],
    ...((family === 'eleven' || family === 'eleven-v4') && cjk
      ? { languageCode: 'zh' as const }
      : {}),
    assigned: false,
  };
}

/**
 * generate_voiceover 的路由决策(纯函数,不落库):
 * - 显式 voiceId:家族定模型;显式 modelSlug 与音色家族**冲突直接拒** —
 *   那是供应商侧必 422 的组合,不下单比下了再死强;
 * - 中文未指定:给了说话人画像按画像取角色音,否则旁白 News_Anchor(minimax 家族);
 * - 其余:保持老行为(池首 = audio.tts 主档,不落 voice 键)。
 *
 * pool 是 readDirectorProjectState 的 catalog.ttsModels(声明序 = 档位序)。
 */
export function routeVoiceover(
  params: {
    text: string;
    voiceId?: string;
    modelSlug?: string;
    /** 没有角色卡的角色台词:按画像取角色音,而不是旁白播音腔。 */
    speaker?: SpeakerProfile;
  },
  pool: readonly { slug: string }[]
):
  | {
      ok: true;
      modelSlug: string;
      voiceId: string | null;
      languageCode?: 'zh';
      autoAssigned: boolean;
    }
  | { ok: false; message: string } {
  const cjk = isCjk(params.text);
  const inPool = (slug: string) => pool.some((entry) => entry.slug === slug);
  const familyInPool = (family: VoiceFamily) =>
    pool.find((entry) => ttsModelFamily(entry.slug) === family)?.slug ?? null;

  let voiceId = params.voiceId?.trim() || null;
  let autoAssigned = false;
  if (!voiceId && cjk) {
    voiceId = params.speaker
      ? pickChineseVoice({
          speaker: {
            ...params.speaker,
            name: params.speaker.name ?? 'speaker',
          },
        })
      : CJK_VOICE_POOLS.narrator;
    autoAssigned = true;
  }
  const family = voiceId ? voiceFamilyOf(voiceId) : null;

  let slug = params.modelSlug ?? null;
  if (slug && family) {
    const slugFamily = ttsModelFamily(slug);
    if (slugFamily && slugFamily !== family) {
      return {
        ok: false,
        message: `${voiceId} is a ${family} voice but ${slug} is a ${slugFamily} model — the endpoint would reject that pairing; drop modelSlug or pick a ${family} model`,
      };
    }
  }
  if (!slug && family) slug = VOICE_FAMILY_MODEL[family];
  if (slug && !inPool(slug)) {
    /* 指名/默认条不在活池:同家族回落一条;回落也没有就如实报缺。 */
    const fallback = family ? familyInPool(family) : null;
    if (!fallback) {
      return {
        ok: false,
        message: family
          ? `no ${family} TTS model is available in the catalogue`
          : `${slug} is not an available voiceover model`,
      };
    }
    slug = fallback;
  }
  if (!slug) {
    slug = pool[0]?.slug ?? null;
    if (!slug) {
      return { ok: false, message: 'no voiceover model is available' };
    }
  }
  return {
    ok: true,
    modelSlug: slug,
    voiceId: voiceId
      ? (publicVoiceRoute(voiceId)?.providerVoiceId ?? voiceId)
      : null,
    ...((family === 'eleven' || family === 'eleven-v4') && cjk
      ? { languageCode: 'zh' as const }
      : {}),
    autoAssigned,
  };
}
