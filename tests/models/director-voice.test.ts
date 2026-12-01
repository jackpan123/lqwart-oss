/**
 * Director 角色声音层(director-voice.ts)。
 *
 * 纯函数半边(家族路由 / 中文默认池 / voiceover 路由)不碰库;写回决策那一支
 * 靠 PGlite 真迁移链背书:自动指派必须真落进 creative_entity.voice_id,第二句
 * 起走「实体绑定」分支不再重派。
 *
 * 加载期纪律同 director-media-tools.test.ts:`db()` 单例 + schema 按 postgres
 * mock。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createKernelTestDb, seedUser, type KernelTestDb } from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const {
  CJK_VOICE_POOLS,
  isCjk,
  pickChineseVoice,
  resolveDialogueVoice,
  routeVoiceover,
  stableVoicePick,
  ttsModelFamily,
  voiceFamilyOf,
} = await import('@/shared/models/director-voice');
const { createCreativeEntity, getCreativeEntity } = await import(
  '@/shared/models/creative-entity'
);
const { ELEVEN_LIBRARY_VOICES, MINIMAX_LIBRARY_VOICES } = await import(
  '@/shared/blocks/audio-suite/voice-data'
);

const ELEVEN_ID = ELEVEN_LIBRARY_VOICES[0].id;
const MINIMAX_ID = MINIMAX_LIBRARY_VOICES[0].id;

const POOL = [
  { slug: 'eleven-tts-multilingual-v2' },
  { slug: 'eleven-v3' },
  { slug: 'minimax-speech-2-8-hd' },
  { slug: 'minimax-speech-2-8-turbo' },
];

let userId: string;

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  userId = await seedUser(testDb);
});

describe('家族路由', () => {
  it('库音色各回各家;库外 id 只在 minimax 家族当 My Voice 收', () => {
    expect(voiceFamilyOf(ELEVEN_ID)).toBe('eleven');
    expect(voiceFamilyOf(MINIMAX_ID)).toBe('minimax');
    expect(voiceFamilyOf('user-cloned-custom-voice-id')).toBe('minimax');
  });

  it('canonical 模型 → 家族;未知 slug 回 null', () => {
    expect(ttsModelFamily('eleven-tts-multilingual-v2')).toBe('eleven');
    expect(ttsModelFamily('eleven-v3')).toBe('eleven');
    expect(ttsModelFamily('minimax-speech-2-8-hd')).toBe('minimax');
    expect(ttsModelFamily('minimax-speech-2-8-turbo')).toBe('minimax');
    expect(ttsModelFamily('lyria2')).toBeNull();
  });
});

describe('isCjk', () => {
  it('中文句判真,英文句判假,混排有句中汉字即真', () => {
    expect(isCjk('她说,今天不回家。')).toBe(true);
    expect(isCjk('hello there')).toBe(false);
    expect(isCjk('wait — 等一下')).toBe(true);
  });
});

describe('中文默认池', () => {
  it('性别线索进池:女词人设进女池,其余进男池,旁白恒 News_Anchor', () => {
    const female = pickChineseVoice({
      entityId: 'ent-a',
      description: '林晚 — a young woman, sharp-tongued',
    });
    expect(CJK_VOICE_POOLS.female).toContain(female);
    const male = pickChineseVoice({
      entityId: 'ent-a',
      description: '老马,退休钳工,话少',
    });
    expect(CJK_VOICE_POOLS.male).toContain(male);
    /* 「她」出现在人设里即进女池(中英线索同表)。 */
    const femaleCn = pickChineseVoice({
      entityId: 'ent-a',
      description: '阿珍,她说话很快',
    });
    expect(CJK_VOICE_POOLS.female).toContain(femaleCn);
    expect(pickChineseVoice({ narrator: true })).toBe(CJK_VOICE_POOLS.narrator);
    expect(pickChineseVoice({})).toBe(CJK_VOICE_POOLS.narrator);
  });

  it('说话人画像优先于线索:不写性别的女主进女池,老人进年龄池', () => {
    expect(CJK_VOICE_POOLS.female).toContain(
      pickChineseVoice({
        entityId: 'ent-a',
        description: '22岁,便利店店员,安静倔强',
        speaker: { gender: 'female' },
      })
    );
    expect(
      pickChineseVoice({
        entityId: 'ent-b',
        speaker: { gender: 'male', age: 'senior' },
      })
    ).toBe('Chinese (Mandarin)_Humorous_Elder');
    expect(CJK_VOICE_POOLS.femaleMiddleAged).toContain(
      pickChineseVoice({
        speaker: { name: '王姨', gender: 'female', age: 'middle_aged' },
      })
    );
  });

  it('按 entityId 哈希稳定:同一角色恒同一条,不同角色允许不同', () => {
    const first = stableVoicePick(CJK_VOICE_POOLS.female, 'ent-1');
    expect(stableVoicePick(CJK_VOICE_POOLS.female, 'ent-1')).toBe(first);
    expect(CJK_VOICE_POOLS.female).toContain(first);
    /* 哈希键是 entityId 不是人设:改了描述选音也不漂(绑定前的稳定窗)。 */
    expect(
      pickChineseVoice({ entityId: 'ent-1', description: 'a woman' })
    ).toBe(first);
  });
});

describe('routeVoiceover(generate_voiceover 的路由决策)', () => {
  it('老调用兼容:英文不指定音色 → 池首主档,不落 voice 键', () => {
    const route = routeVoiceover({ text: 'A calm narration.' }, POOL);
    expect(route).toEqual({
      ok: true,
      modelSlug: 'eleven-tts-multilingual-v2',
      voiceId: null,
      autoAssigned: false,
    });
  });

  it('中文角色台词给了说话人 → 角色音,不是旁白播音腔', () => {
    const route = routeVoiceover(
      {
        text: '晚丫头,又在等啊?',
        speaker: { name: '老陈', gender: 'male', age: 'senior' },
      },
      POOL
    );
    expect(route).toMatchObject({
      ok: true,
      modelSlug: 'minimax-speech-2-8-hd',
      voiceId: 'Chinese (Mandarin)_Humorous_Elder',
      autoAssigned: true,
    });
  });

  it('中文未指定 → 旁白 News_Anchor 走 minimax 主档', () => {
    const route = routeVoiceover({ text: '夜色降临。' }, POOL);
    expect(route).toMatchObject({
      ok: true,
      modelSlug: 'minimax-speech-2-8-hd',
      voiceId: 'Chinese (Mandarin)_News_Anchor',
      autoAssigned: true,
    });
  });

  it('显式音色定家族;eleven 音色遇中文句附 languageCode zh', () => {
    const zh = routeVoiceover({ text: '你好', voiceId: ELEVEN_ID }, POOL);
    expect(zh).toMatchObject({
      ok: true,
      modelSlug: 'eleven-tts-multilingual-v2',
      voiceId: ELEVEN_ID,
      languageCode: 'zh',
    });
    const en = routeVoiceover({ text: 'hello', voiceId: ELEVEN_ID }, POOL);
    expect(en).toMatchObject({ ok: true, modelSlug: 'eleven-tts-multilingual-v2' });
    expect((en as { languageCode?: string }).languageCode).toBeUndefined();
    /* 库外 id(My Voice)路由到 minimax 主档。 */
    expect(
      routeVoiceover({ text: 'hi', voiceId: 'custom-voice-123' }, POOL)
    ).toMatchObject({ ok: true, modelSlug: 'minimax-speech-2-8-hd' });
  });

  it('音色家族与指名档位冲突直接拒;主档缺池时按家族回落', () => {
    const clash = routeVoiceover(
      { text: 'hi', voiceId: ELEVEN_ID, modelSlug: 'minimax-speech-2-8-hd' },
      POOL
    );
    expect(clash.ok).toBe(false);

    /* hd 不在池里时,中文缺省回落到 turbo(同家族)。 */
    const noHd = POOL.filter((m) => m.slug !== 'minimax-speech-2-8-hd');
    expect(routeVoiceover({ text: '夜色。' }, noHd)).toMatchObject({
      ok: true,
      modelSlug: 'minimax-speech-2-8-turbo',
      voiceId: 'Chinese (Mandarin)_News_Anchor',
    });
    /* 家族整族缺席就如实报缺。 */
    expect(routeVoiceover({ text: '夜色。' }, [POOL[0]]).ok).toBe(false);
    expect(routeVoiceover({ text: 'hi' }, []).ok).toBe(false);
  });
});

describe('resolveDialogueVoice(对白行的写回决策,PGlite)', () => {
  async function seedEntity(over: {
    description?: string;
    voiceId?: string;
    voiceName?: string;
  }) {
    const entity = await createCreativeEntity(userId, {
      kind: 'character',
      name: '林晚',
      refs: [],
      ...(over.description ? { description: over.description } : {}),
      ...(over.voiceId ? { voiceId: over.voiceId } : {}),
      ...(over.voiceName ? { voiceName: over.voiceName } : {}),
    });
    return entity!;
  }

  it('中文行未指定音色:按人设进池自动指派并写回,第二句起走实体绑定', async () => {
    const entity = await seedEntity({
      description: 'a young woman, sharp-tongued',
    });
    const first = await resolveDialogueVoice({
      userId,
      text: '你终于来了。',
      entity,
    });
    expect(first.assigned).toBe(true);
    expect(first.modelSlug).toBe('minimax-speech-2-8-hd');
    expect(CJK_VOICE_POOLS.female).toContain(first.voiceId);
    expect(first.languageCode).toBeUndefined();

    /* 真写回了 creative_entity。 */
    const stored = await getCreativeEntity(userId, entity.id);
    expect(stored!.voiceId).toBe(first.voiceId);
    expect(stored!.voiceName).toBe(first.voiceName);

    /* 第二句:实体已有绑定 → 不再重派,音色同一条。 */
    const second = await resolveDialogueVoice({
      userId,
      text: '别站着。',
      entity: { ...entity, voiceId: stored!.voiceId, voiceName: stored!.voiceName },
    });
    expect(second.assigned).toBe(false);
    expect(second.voiceId).toBe(first.voiceId);
  });

  it('行内 voiceId 优先且不写回;eleven 音色配中文句附 languageCode', async () => {
    const entity = await seedEntity({ description: 'a young woman' });
    const inline = await resolveDialogueVoice({
      userId,
      text: '你好。',
      voiceId: ELEVEN_ID,
      entity,
    });
    expect(inline).toMatchObject({
      voiceId: ELEVEN_ID,
      family: 'eleven',
      modelSlug: 'eleven-tts-multilingual-v2',
      languageCode: 'zh',
      assigned: false,
    });
    /* 行内覆盖是一次性的,实体绑定列不被顺手改掉。 */
    expect((await getCreativeEntity(userId, entity.id))!.voiceId).toBeNull();
  });

  it('非中文且从未指定:保持老行为(不落 voice 键,eleven 主档)', async () => {
    const entity = await seedEntity({ description: 'a young woman' });
    const decision = await resolveDialogueVoice({
      userId,
      text: 'So you came back.',
      entity,
    });
    expect(decision).toEqual({
      voiceId: null,
      voiceName: null,
      family: null,
      modelSlug: 'eleven-tts-multilingual-v2',
      assigned: false,
    });
    expect((await getCreativeEntity(userId, entity.id))!.voiceId).toBeNull();
  });

  it('实体已绑定的音色优先于语种缺省(中文句也沿用绑定)', async () => {
    const entity = await seedEntity({
      description: 'a young woman',
      voiceId: ELEVEN_ID,
      voiceName: 'Some Voice',
    });
    const decision = await resolveDialogueVoice({
      userId,
      text: '我回来了。',
      entity,
    });
    expect(decision.assigned).toBe(false);
    expect(decision.voiceId).toBe(ELEVEN_ID);
    expect(decision.languageCode).toBe('zh');
  });
});
