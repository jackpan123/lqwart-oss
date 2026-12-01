/**
 * 详情供数(`models/asset-detail.ts`)的 SQL 半边 —— PGlite,跑真实
 * migrations_postgres 迁移链。
 *
 * 钉的是方案 §6 T6 验收 8「七个 references 分支」。分支按**实现真实分开的那
 * 七种**列(`decodeInputRefs` × `classifyReferenceUrl` × 反查命中与否收敛后):
 *
 * | # | `input_refs` 的形状 / 单条 URL 的归属 | 读面结果 |
 * |---|---|---|
 * | 1 | `NULL`,或压根没有 meta 行             | `references: null`(无从得知) |
 * | 2 | `'[]'`                                 | `references: []`(已知没用参考图) |
 * | 3 | 媒体域 + 反查命中                      | `kind:'asset'`(点得开) |
 * | 4 | 媒体域 + 反查未命中(不存在/不可见)    | `kind:'upload'`(点不开,但仍是真实输入) |
 * | 5 | 上传域(`R2_DOMAIN` / `S3_DOMAIN`)     | `kind:'upload'` |
 * | 6 | 其它任何 host                          | 整条丢弃 |
 * | 7 | 解不出(坏 JSON / 不是数组)            | `null`;数组内的脏元素逐条丢弃 |
 *
 * 1 与 2 的分辨是本文件最重要的一条:UI 上两者都是整块隐藏,所以肉眼看不出
 * 差别 —— 一旦谁把读面并成一态,将来想给「无从得知」补一句「这条产物早于
 * 参考图留档」就再也分不出来了,而那时数据已经不可逆地混在一起。
 *
 * ## 三条加载期 / 造数纪律
 *
 * 1. `asset-url.ts` 的 `BASE` 是**模块加载期**常量,而详情要经
 *    `getLibraryAsset()` 的 `assertMediaBaseConfigured()`。所以必须先
 *    `vi.stubEnv` 再 top-level `await import()`:写成静态 import 的话模块在
 *    stubEnv 之前就求过值了(仓库根有 .env,那一刻拿到的是真实生产域),
 *    每条断言都对不上。`LIBRARY_OWNER_ID` 也只能走动态 import —— 它所在的
 *    `media-asset.ts` 同样 import 了 `asset-url`。
 * 2. `R2_DOMAIN` / `S3_DOMAIN` 由 `referenceBasesFromEnv()` **每次调用现读**,
 *    所以两条都显式 stub(S3 stub 成空串),否则会吃到 .env 里的真值。
 * 3. 0014 的 19 条镜像资产对**每个**登录用户可见。详情按 id 取,不会被它们
 *    污染;但反查是一条 `r2_key IN (…)`,所以自造资产一律用 `gen/` 前缀,与
 *    降级规则要对生产里真实存在的形状成立,不是对 fixture 成立。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { seedLibraryMirror } from '../fixtures/library-mirror';

import * as schema from '@/config/db/schema.postgres';
import { AssetDetail } from '@/shared/contracts/asset-mutations';
import type { ReferenceHit } from '@/shared/models/asset-detail';

import {
  createKernelTestDb,
  seedUser,
  type KernelTestDb,
} from '../kernel/helpers';

let testDb: KernelTestDb;

vi.mock('@/core/db', () => ({ db: () => testDb }));
vi.mock('@/config/db/schema', () => import('@/config/db/schema.postgres'));

const MEDIA_BASE = 'https://media.test';
const UPLOAD_BASE = 'https://uploads.test';

// 必须在 import 模型层之前:见文件头注纪律 1、2。
vi.stubEnv('NEXT_PUBLIC_MEDIA_BASE_URL', MEDIA_BASE);
vi.stubEnv('R2_DOMAIN', UPLOAD_BASE);
vi.stubEnv('S3_DOMAIN', '');

const { assetSettingsOf, buildAssetReferences, getAssetDetail } = await import(
  '@/shared/models/asset-detail'
);
const { LIBRARY_OWNER_ID } = await import('@/shared/models/media-asset');

/**
 * 0014 里的四条真行(id / 形状取自迁移 SQL 本身)。
 *
 *   1K」的实证素材;
 * - AUDIO 1024×1024 是种子期为 justified 装箱**合成**出来的宽高,不是创作参数;
 * - 3D 是 `meta.kind='3d'` 覆盖出来的形态(对象本身是 image/webp);
 * - IMAGE 1344×768 是 16:9 请求的常见实产尺寸(偏 1.56%,落在 2% 容差内)。
 */
const MIRROR_VIDEO = 'lib_a613b794922fb467';
const MIRROR_AUDIO = 'lib_73b6ee98e2d79ffe';
const MIRROR_3D = 'lib_7ad8f74633978356';
const MIRROR_IMAGE = 'lib_7b232009907a34f9';
const MIRROR_IMAGE_R2KEY = 'library/mirror/2026-08-10/7b232009907a34f9/o.png';
/** 4608×2304 = 精确 2:1,十档里一档都贴不上 —— 库里真有这一行。 */
const MIRROR_ODD_RATIO = 'lib_51d8dc7bf128dfdd';

let userId: string;
let otherUserId: string;
let seedClock = Date.UTC(2026, 8, 1, 0, 0, 0);

beforeEach(async () => {
  ({ db: testDb } = await createKernelTestDb());
  await seedLibraryMirror(testDb);
  userId = await seedUser(testDb);
  otherUserId = await seedUser(testDb);
});

interface SeedOptions {
  ownerId?: string;
  r2Key?: string;
  contentType?: string;
  width?: number | null;
  height?: number | null;
  durationMs?: number | null;
  state?: string;
  /** false = 连 meta 行都不建(与列里存着 NULL 是同一条读面路径)。 */
  meta?: false;
  inputRefs?: string | null;
  thumbR2Key?: string | null;
  metaKind?: string | null;
  modelSlug?: string | null;
  toolSlug?: string | null;
}

async function seedAsset(id: string, opts: SeedOptions = {}): Promise<string> {
  const ownerId = opts.ownerId ?? userId;
  const createdAt = new Date((seedClock += 60_000));

  await testDb.insert(schema.mediaAsset).values({
    id,
    ownerType: ownerId === LIBRARY_OWNER_ID ? 'organization' : 'user',
    ownerId,
    r2Key: opts.r2Key ?? `gen/${id}/o0.png`,
    contentType: opts.contentType ?? 'image/png',
    // `?? 1024` 会把显式传进来的 null 也顶掉,而「宽高为 NULL」正是要测的一档。
    width: opts.width === undefined ? 1024 : opts.width,
    height: opts.height === undefined ? 1024 : opts.height,
    durationMs: opts.durationMs ?? null,
    state: opts.state ?? 'STORED',
    createdAt,
    updatedAt: createdAt,
  });

  if (opts.meta !== false) {
    await testDb.insert(schema.mediaAssetMeta).values({
      assetId: id,
      source: 'kernel',
      kind: opts.metaKind ?? null,
      thumbR2Key: opts.thumbR2Key ?? null,
      modelSlug: opts.modelSlug ?? null,
      toolSlug: opts.toolSlug ?? null,
      inputRefs: opts.inputRefs ?? null,
    });
  }

  return id;
}

async function hide(assetId: string, owner = userId): Promise<void> {
  await testDb
    .insert(schema.mediaAssetHidden)
    .values({ userId: owner, assetId });
}

async function detailOf(assetId: string, owner = userId) {
  const detail = await getAssetDetail(owner, assetId);
  if (!detail) throw new Error(`getAssetDetail returned null for ${assetId}`);
  return detail;
}

async function refsOf(assetId: string, owner = userId) {
  return (await detailOf(assetId, owner)).references;
}

/** 造一条「主资产」,它的 input_refs 就是给定这几条 URL。 */
async function seedWithRefs(id: string, urls: unknown[]): Promise<string> {
  return seedAsset(id, { inputRefs: JSON.stringify(urls) });
}

describe('三态:NULL / [] / 非空(分支 1、2)', () => {
  it('NULL 与 [] 在读面上必须分得出来', async () => {
    await seedAsset('fx_null', { inputRefs: null });
    await seedAsset('fx_nometa', { meta: false });
    await seedAsset('fx_empty', { inputRefs: '[]' });

    expect(await refsOf('fx_null')).toBeNull();
    // 没有 meta 行走的是同一条「无从得知」路径(readInputRefs 的 `?? null`)。
    expect(await refsOf('fx_nometa')).toBeNull();

    const known = await refsOf('fx_empty');
    // toEqual([]) 对 null 也会红;下面那条把意图写死:'[]' 是「已知这次没用
    // 参考图」,不是「无从得知」。两者在 UI 上都整块隐藏,语义不同。
    expect(known).toEqual([]);
    expect(Array.isArray(known)).toBe(true);
  });

  it("带空白的 '  []  ' 照样是「已知没用」,空串/全空白是「无从得知」", async () => {
    await seedAsset('fx_pad', { inputRefs: '  []  ' });
    await seedAsset('fx_blank', { inputRefs: '   ' });
    await seedAsset('fx_zero', { inputRefs: '' });

    expect(await refsOf('fx_pad')).toEqual([]);
    expect(await refsOf('fx_blank')).toBeNull();
    expect(await refsOf('fx_zero')).toBeNull();
  });
});

describe('URL 分流:媒体域 / 上传域 / 外站(分支 3-6)', () => {
  it('三类混在一条数组里:保序、外站丢弃、重复不去重', async () => {
    await seedAsset('fx_hit', {
      r2Key: 'gen/hit/o0.png',
      thumbR2Key: 'gen/hit/t0.webp',
    });
    await seedWithRefs('fx_main', [
      `${MEDIA_BASE}/gen/hit/o0.png`, // 3 命中 → asset
      `${UPLOAD_BASE}/uploads/u1.png`, // 5 上传域 → upload
      'https://evil.example.com/x.png', // 6 外站 → 整条丢弃
      `${MEDIA_BASE}/gen/missing/o0.png`, // 4 媒体域但库里没有 → upload
      `${MEDIA_BASE}/gen/hit/o0.png`,
    ]);

    const hitRef = {
      kind: 'asset',
      assetId: 'fx_hit',
      url: `${MEDIA_BASE}/gen/hit/o0.png`,
      thumbUrl: `${MEDIA_BASE}/gen/hit/t0.webp`,
    };
    // 顺序 = 用户当时挑图的顺序;去重会让「我挑了两次同一张」看起来只挑了一次。
    expect(await refsOf('fx_main')).toEqual([
      hitRef,
      { kind: 'upload', url: `${UPLOAD_BASE}/uploads/u1.png` },
      { kind: 'upload', url: `${MEDIA_BASE}/gen/missing/o0.png` },
      hitRef,
    ]);
  });

  it('命中但没缩略图 ⇒ thumbUrl 为 null,不退回原图(那是前端的事)', async () => {
    await seedAsset('fx_nothumb', { r2Key: 'gen/nothumb/o0.png' });
    await seedWithRefs('fx_main', [`${MEDIA_BASE}/gen/nothumb/o0.png`]);

    expect(await refsOf('fx_main')).toEqual([
      {
        kind: 'asset',
        assetId: 'fx_nothumb',
        url: `${MEDIA_BASE}/gen/nothumb/o0.png`,
        thumbUrl: null,
      },
    ]);
  });

  it('host 大小写不敏感;query/hash 只影响反查,渲染出的 url 仍是原串', async () => {
    await seedAsset('fx_hit', { r2Key: 'gen/hit/o0.png' });
    const upper = `HTTPS://MEDIA.TEST/gen/hit/o0.png`;
    const withQuery = `${MEDIA_BASE}/gen/hit/o0.png?w=320#top`;
    await seedWithRefs('fx_main', [upper, withQuery]);

    expect(await refsOf('fx_main')).toEqual([
      { kind: 'asset', assetId: 'fx_hit', url: upper, thumbUrl: null },
      { kind: 'asset', assetId: 'fx_hit', url: withQuery, thumbUrl: null },
    ]);
  });

  it('URL 正好是域名本身 ⇒ 空 key 不是资产;三条全被丢掉 ⇒ null 而不是 []', async () => {
    await seedWithRefs('fx_main', [
      MEDIA_BASE,
      `${MEDIA_BASE}/`,
      `${MEDIA_BASE}/?x=1`,
    ]);

    // 写面记了三条,我们一条也渲染不了 —— 这不等于「已知这次没用参考图」。
    expect(await refsOf('fx_main')).toBeNull();
  });
});

describe('反查复用唯一可见性判据(分支 4 的三种未命中)', () => {
  it('别人的 / 我隐藏的 / 非 STORED 的资产 ⇒ 退成 upload,不丢条', async () => {
    await seedAsset('fx_theirs', {
      ownerId: otherUserId,
      r2Key: 'gen/theirs/o0.png',
    });
    await seedAsset('fx_hidden', { r2Key: 'gen/hidden/o0.png' });
    await hide('fx_hidden');
    await seedAsset('fx_gone', {
      r2Key: 'gen/gone/o0.png',
      state: 'MODERATED',
    });

    const urls = [
      `${MEDIA_BASE}/gen/theirs/o0.png`,
      `${MEDIA_BASE}/gen/hidden/o0.png`,
      `${MEDIA_BASE}/gen/gone/o0.png`,
    ];
    await seedWithRefs('fx_main', urls);
    // 哨兵:同一份 input_refs 挂在对方名下时,第一条必须是点得开的 asset ——
    // 否则上面那三条 upload 可能只是「解析整个不工作」,这条用例就是空的。
    await seedAsset('fx_theirmain', {
      ownerId: otherUserId,
      inputRefs: JSON.stringify(urls),
    });

    expect(await refsOf('fx_main')).toEqual(
      urls.map((url) => ({ kind: 'upload', url }))
    );
    expect(await refsOf('fx_theirmain', otherUserId)).toEqual([
      { kind: 'asset', assetId: 'fx_theirs', url: urls[0], thumbUrl: null },
      { kind: 'upload', url: urls[1] },
      { kind: 'upload', url: urls[2] },
    ]);
  });
});

describe('脏数据不许掀翻整条详情(分支 7)', () => {
  it.each([
    ['坏 JSON', '{not json'],
    ['是对象不是数组', '{"refs":["https://media.test/gen/x/o0.png"]}'],
    ['是字符串不是数组', '"https://media.test/gen/x/o0.png"'],
    ['是数字不是数组', '42'],
    ['JSON null', 'null'],
  ])('%s ⇒ null(无从得知),不是 []', async (_label, raw) => {
    await seedAsset('fx_dirty', { inputRefs: raw });

    // 「已知这次没用参考图」是一个我们并不掌握的结论:列里出现坏值只说明
    // 写面出了问题,不说明用户没挑过参考图。
    expect(await refsOf('fx_dirty')).toBeNull();
  });

  it('数组里混进非字符串:只丢那几条,整条详情仍通得过契约', async () => {
    await seedAsset('fx_hit', { r2Key: 'gen/hit/o0.png' });
    await seedWithRefs('fx_main', [
      `${MEDIA_BASE}/gen/hit/o0.png`,
      42,
      null,
      { url: `${MEDIA_BASE}/gen/hit/o0.png` },
      [`${MEDIA_BASE}/gen/hit/o0.png`],
      '',
      `${UPLOAD_BASE}/uploads/u1.png`,
    ]);

    const detail = await detailOf('fx_main');
    expect(detail.references).toEqual([
      {
        kind: 'asset',
        assetId: 'fx_hit',
        url: `${MEDIA_BASE}/gen/hit/o0.png`,
        thumbUrl: null,
      },
      { kind: 'upload', url: `${UPLOAD_BASE}/uploads/u1.png` },
    ]);
    // 端点把这个对象直接当成功体发出去 —— 脏数据不许把详情打成一次 500。
    expect(AssetDetail.safeParse(detail).success).toBe(true);
  });

  it('数组里一条合法字符串都没有 ⇒ null,与坏 JSON 同一口径', async () => {
    await seedWithRefs('fx_main', [42, null, { a: 1 }, '']);

    // `[42,null,{}]` 说明写面写进了我们读不懂的东西,和坏 JSON 是同一类故障。
    // 回 [] 等于替写面下一个「这次没用参考图」的结论,而那是我们不掌握的。
    expect(await refsOf('fx_main')).toBeNull();
  });

  it('但原始就是空数组 ⇒ 保持 [],这是我们掌握的结论', async () => {
    await seedWithRefs('fx_empty', []);

    expect(await refsOf('fx_empty')).toEqual([]);
  });
});

describe('buildAssetReferences 纯函数:env 拨不动的那几档', () => {
  const hit = `${MEDIA_BASE}/gen/hit/o0.png`;
  const hits = new Map<string, ReferenceHit>([
    ['gen/hit/o0.png', { assetId: 'fx_hit', thumbUrl: null }],
  ]);

  it('媒体域带尾斜杠照样剥得干净(assetUrl 的逐字逆运算)', () => {
    expect(
      buildAssetReferences(
        JSON.stringify([hit]),
        { media: `${MEDIA_BASE}/`, uploads: [] },
        hits
      )
    ).toEqual([{ kind: 'asset', assetId: 'fx_hit', url: hit, thumbUrl: null }]);
  });

  it('没配上传域 ⇒ 上传件按外站丢弃;唯一一条被丢掉 ⇒ null(要么都配要么都不配)', () => {
    const upload = `${UPLOAD_BASE}/uploads/u1.png`;
    const bases = { media: MEDIA_BASE, uploads: [] as string[] };

    // 漏配 env 是运维故障,不该在 wire 上表现成「这次没用参考图」这句肯定陈述。
    expect(
      buildAssetReferences(JSON.stringify([upload]), bases, hits)
    ).toBeNull();
    // 反面:配上了就是 upload —— 上一条的 null 是漏配所致,不是解析坏了。
    expect(
      buildAssetReferences(
        JSON.stringify([upload]),
        { ...bases, uploads: [UPLOAD_BASE] },
        hits
      )
    ).toEqual([{ kind: 'upload', url: upload }]);
  });

  it('两个域配成同一个时,媒体域先判:查得到仍是 asset,查不到才 upload', () => {
    const miss = `${MEDIA_BASE}/gen/miss/o0.png`;

    expect(
      buildAssetReferences(
        JSON.stringify([hit, miss]),
        { media: MEDIA_BASE, uploads: [MEDIA_BASE] },
        hits
      )
    ).toEqual([
      { kind: 'asset', assetId: 'fx_hit', url: hit, thumbUrl: null },
      { kind: 'upload', url: miss },
    ]);
  });

  it('封在 64 条:input_refs 是一列 text,理论上能塞进任意长的数组', () => {
    const urls = Array.from(
      { length: 100 },
      (_, i) => `${MEDIA_BASE}/gen/bulk/${i}.png`
    );

    const refs = buildAssetReferences(
      JSON.stringify(urls),
      { media: MEDIA_BASE, uploads: [] },
      new Map()
    );
    expect(refs).toHaveLength(64);
    // 截的是尾巴不是头:前 64 条按原序留下。
    expect(refs?.at(-1)).toEqual({ kind: 'upload', url: urls[63] });
  });
});

describe('镜像批(source=library-mirror)', () => {
  it('详情取得到、source 标对、references 为 null(0014 没有 input_refs 写入方)', async () => {
    const detail = await detailOf(MIRROR_IMAGE);

    expect(detail.item).toMatchObject({
      id: MIRROR_IMAGE,
      source: 'library-mirror',
      jobId: null,
    });
    expect(detail.references).toBeNull();
    expect(AssetDetail.safeParse(detail).success).toBe(true);
  });

  it('参考图指向镜像批资产 ⇒ 点得开(它对每个登录用户都可见)', async () => {
    await seedWithRefs('fx_main', [`${MEDIA_BASE}/${MIRROR_IMAGE_R2KEY}`]);

    expect(await refsOf('fx_main')).toEqual([
      {
        kind: 'asset',
        assetId: MIRROR_IMAGE,
        url: `${MEDIA_BASE}/${MIRROR_IMAGE_R2KEY}`,
        thumbUrl: `${MEDIA_BASE}/library/mirror/2026-08-10/7b232009907a34f9/t.webp`,
      },
    ]);
  });

  it('我把镜像资产删掉(按用户软隐藏)之后,详情与反查都不再给它', async () => {
    await hide(MIRROR_IMAGE);
    await seedWithRefs('fx_main', [`${MEDIA_BASE}/${MIRROR_IMAGE_R2KEY}`]);

    expect(await getAssetDetail(userId, MIRROR_IMAGE)).toBeNull();
    // 别人没删,他那边照旧点得开。
    expect(await getAssetDetail(otherUserId, MIRROR_IMAGE)).not.toBeNull();
    expect(await refsOf('fx_main')).toEqual([
      { kind: 'upload', url: `${MEDIA_BASE}/${MIRROR_IMAGE_R2KEY}` },
    ]);
  });
});

describe('SETTINGS 诚实降级', () => {
  it('比例只由真实宽高化简,贴不上十档就不编造', async () => {
    await seedAsset('fx_square', { width: 1024, height: 1022 });
    await seedAsset('fx_43', { width: 1024, height: 768 });
    await seedAsset('fx_odd', { width: 1000, height: 333 });

    // 1024×1022 差 0.2%,落在 2% 容差内 —— 该显示 1:1。
    expect((await detailOf('fx_square')).settings.aspectRatio).toBe('1:1');
    expect((await detailOf('fx_43')).settings.aspectRatio).toBe('4:3');
    // 约分成 1000:333 复现不出来(工具面只有十档),不如不显示。
    expect((await detailOf('fx_odd')).settings.aspectRatio).toBeNull();

    // 真数据:4608×2304 是精确 2:1,同样一档都贴不上。
    // (分辨率角标改按面积:10.6MP 介于 3K 档心 9MP 与 4K 档心 16MP,标 3K。)
    expect((await detailOf(MIRROR_ODD_RATIO)).settings).toMatchObject({
      aspectRatio: null,
      resolutionLabel: '3K',
    });
    // 1344×768 偏 16:9 一点六个百分点 —— 容差存在的理由就是接住这类实产尺寸。
    expect((await detailOf(MIRROR_IMAGE)).settings.aspectRatio).toBe('16:9');
  });

  it('宽或高为 NULL ⇒ 比例与分辨率都不给,不拿另一边凑', async () => {
    await seedAsset('fx_nowh', { width: null, height: null });
    await seedAsset('fx_halfwh', { width: 1024, height: null });

    for (const id of ['fx_nowh', 'fx_halfwh']) {
      expect((await detailOf(id)).settings).toMatchObject({
        aspectRatio: null,
        resolutionLabel: null,
      });
    }
  });

  it('视频不给 p 制分辨率 chip(640×360 会被按长边标成 1K)', async () => {
    const detail = await detailOf(MIRROR_VIDEO);

    expect(detail.item.kind).toBe('video');
    // 卡片角标那个字段照旧(它是列表投影,本轮不动),SETTINGS 这一格必须空。
    expect(detail.item.resolutionLabel).toBe('1K');
    expect(detail.settings).toMatchObject({
      resolutionLabel: null,
      // 比例是从真实宽高来的,视频照给。
      aspectRatio: '16:9',
      durationMs: 1042,
    });
  });

  it('音频既不给分辨率也不给比例(1024×1024 是装箱合成值)', async () => {
    const detail = await detailOf(MIRROR_AUDIO);

    expect(detail.item.kind).toBe('audio');
    // 宽高真的在库里,所以「算得出来」不是理由 —— 它压根不是创作参数。
    expect(detail.item).toMatchObject({ width: 1024, height: 1024 });
    expect(detail.settings).toMatchObject({
      aspectRatio: null,
      resolutionLabel: null,
      durationMs: 1000,
    });
  });

  it('3d 不给分辨率 chip(那是预览图的尺寸,不是模型本身的)', async () => {
    const detail = await detailOf(MIRROR_3D);

    expect(detail.item.kind).toBe('3d');
    expect(detail.item.resolutionLabel).toBe('1K');
    expect(detail.settings).toMatchObject({
      resolutionLabel: null,
      aspectRatio: '3:2',
    });
  });

  it('model / tool / createdAt 原样透传,与列表项同一口径', async () => {
    const detail = await detailOf(MIRROR_IMAGE);

    expect(detail.settings).toEqual({
      modelSlug: 'nano-banana',
      toolSlug: 'edit-image',
      aspectRatio: '16:9',
      resolutionLabel: '1K',
      durationMs: null,
      createdAt: Date.parse('2026-08-09T03:56:05.797Z'),
    });
    expect(detail.settings.createdAt).toBe(detail.item.createdAt);
    expect(assetSettingsOf(detail.item)).toEqual(detail.settings);
  });
});

describe('越权与不存在都是 null(端点据此回同一个 404)', () => {
  it('别人的资产、隐藏掉的资产、压根不存在的 id,三者不可区分', async () => {
    await seedAsset('fx_theirs', { ownerId: otherUserId });
    await seedAsset('fx_hidden');
    await hide('fx_hidden');

    expect(await getAssetDetail(userId, 'fx_theirs')).toBeNull();
    expect(await getAssetDetail(userId, 'fx_hidden')).toBeNull();
    expect(await getAssetDetail(userId, 'fx_never_existed')).toBeNull();
    // 哨兵:属主本人拿得到 —— 上面三条 null 不是因为详情整个不工作。
    expect(await getAssetDetail(otherUserId, 'fx_theirs')).not.toBeNull();
  });
});
