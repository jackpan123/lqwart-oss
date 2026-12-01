/**
 * 资产库写面契约(纯 schema,不碰数据库)。
 *
 * 这一层钉的是「wire 上什么算合法」:判别联合的四个分支、200 条硬上限、
 * JSON 布尔与查询串布尔的分家。写入在库里的真实行为(幂等、部分失败、
 * 越权同形)由 tests/models/asset-user-state.test.ts 在 PGlite 上钉。
 *
 * 契约先于端点落地:batch/labels/folders 三组路由还没写,但它们的入参形状
 * 已经在这里被冻住 —— 端点作者照着 safeParse 的结果写分支即可,不需要也
 * 不许再补一层「顺手」的字段校验。
 */
import { describe, expect, it } from 'vitest';

import {
  ASSET_BATCH_CLIENT_CHUNK,
  ASSET_BATCH_MAX_IDS,
  ASSET_TAXON_NAME_MAX,
  AssetBatchRequest,
  AssetBatchResult,
  AssetDetail,
  AssetReference,
  AssetSettings,
  chunkAssetIds,
  TaxonName,
  taxonNameKey,
} from '@/shared/contracts/asset-mutations';

const IDS = ['lib_7b232009907a34f9'];

describe('POST /api/assets/batch 的判别式请求体', () => {
  it.each([
    ['收藏', { action: 'favorite', assetIds: IDS, value: true }],
    ['取消收藏', { action: 'favorite', assetIds: IDS, value: false }],
    ['软隐藏(UI 上的 Delete)', { action: 'hide', assetIds: IDS, value: true }],
    ['撤销删除', { action: 'hide', assetIds: IDS, value: false }],
    ['打标', { action: 'label', assetIds: IDS, labelId: 'lbl_1', value: true }],
    [
      '去标',
      { action: 'label', assetIds: IDS, labelId: 'lbl_1', value: false },
    ],
    ['移入文件夹', { action: 'folder', assetIds: IDS, folderId: 'fld_1' }],
    [
      '移出文件夹(回 Unsorted)',
      { action: 'folder', assetIds: IDS, folderId: null },
    ],
  ])('八个 UI 动作各有一条合法 wire:%s', (_label, body) => {
    expect(AssetBatchRequest.safeParse(body).success).toBe(true);
  });

  it.each([
    ['action 不在词表里', { action: 'delete', assetIds: IDS, value: true }],
    ['没有 action', { assetIds: IDS, value: true }],
    ['label 少了 labelId', { action: 'label', assetIds: IDS, value: true }],
    [
      'label 的 labelId 是空串',
      {
        action: 'label',
        assetIds: IDS,
        labelId: '',
        value: true,
      },
    ],
    /*
     * folderId 是 `.nullable()` 而不是 `.optional()`:漏写这个 key 必须是 400,
     * 不能被静默当成「移出文件夹」—— 那会把一次拼错的请求变成一次真实的移动。
     */
    ['folder 漏了 folderId', { action: 'folder', assetIds: IDS }],
    ['favorite 少了 value', { action: 'favorite', assetIds: IDS }],
  ])('坏 body 一律不过:%s', (_label, body) => {
    expect(AssetBatchRequest.safeParse(body).success).toBe(false);
  });

  /*
   * 读面的 `QueryBool` 收的是 URL 里的 'true'/'false' 字符串,写面收的是 JSON
   * 里的真布尔。两边共用一份 schema 的后果是双向的:QueryBool 搬过来会让
   * {value:true} 直接校验失败,z.boolean() 搬过去会让 ?favorite=false 被当成
   * 「只看收藏」。这条钉住写面这一侧不吃字符串。
   */
  it.each([['true'], ['false'], [1], [0], [null]])(
    'value 只吃真布尔,不吃 QueryBool 那套字符串(%s)',
    (value) => {
      const body = { action: 'favorite', assetIds: IDS, value };
      expect(AssetBatchRequest.safeParse(body).success).toBe(false);
    }
  );

  it('空数组不是「什么都不做」,是调用方拼错了 → 400', () => {
    const body = { action: 'favorite', assetIds: [], value: true };
    expect(AssetBatchRequest.safeParse(body).success).toBe(false);
  });

  it('空串 id 进不来(它在 SQL 里是一次必然的空命中)', () => {
    const body = { action: 'favorite', assetIds: ['a', ''], value: true };
    expect(AssetBatchRequest.safeParse(body).success).toBe(false);
  });

  /*
   * 服务端 200 硬上限(api-M7)。客户端按 100 分片,所以正常流量永远够不着
   * 这条线;够着了说明有人绕开了分片队列,回 400 比让一条 IN 列表顶到语句
   * 体积上限好 —— 后者的表现是 500,而且是偶发的。
   */
  it('恰好 200 条通过,201 条 → validation', () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `a${i}`);
    const body = (n: number) => ({
      action: 'favorite' as const,
      assetIds: ids(n),
      value: true,
    });

    expect(AssetBatchRequest.safeParse(body(ASSET_BATCH_MAX_IDS)).success).toBe(
      true
    );
    expect(
      AssetBatchRequest.safeParse(body(ASSET_BATCH_MAX_IDS + 1)).success
    ).toBe(false);
  });

  /*
   * 客户端分片必须严格小于服务端上限:相等的话「刚好一整片」会踩线,
   * 而踩线的表现是整批 400,不是少做一片。
   */
  it('客户端分片粒度严格小于服务端上限', () => {
    expect(ASSET_BATCH_CLIENT_CHUNK).toBeLessThan(ASSET_BATCH_MAX_IDS);
  });

  /*
   * zod 默认 strip 未知键。这条钉住的是「路由拿到的 body 里没有任何客户端
   * 塞进来的额外字段」——下游写入方直接展开 parsed.data 时不会捎带上它们。
   */
  it('未知字段被剥掉,不会流进写入方', () => {
    const parsed = AssetBatchRequest.parse({
      action: 'favorite',
      assetIds: IDS,
      value: true,
      userId: 'somebody-else',
    });
    expect(parsed).toEqual({ action: 'favorite', assetIds: IDS, value: true });
  });
});

describe('动作词表从判别联合派生', () => {

  /*
   * 幂等重放时一行都没改,id 照样在 applied 里(dm-M1)——「applied」说的是
   * 「已处于目标态」,不是「本次真的改了一行」。这条同时钉住 skipped 的
   * reason 只有 not_found 一个值:多一个值就多一条存在性探针。
   */
  it('结果信封:applied 与 skipped 并存,reason 只有 not_found', () => {
    const result = AssetBatchResult.parse({
      action: 'hide',
      applied: ['a', 'b'],
      skipped: [{ id: 'c', reason: 'not_found' }],
    });
    expect(result.skipped[0].reason).toBe('not_found');

    expect(
      AssetBatchResult.safeParse({
        action: 'hide',
        applied: [],
        skipped: [{ id: 'c', reason: 'forbidden' }],
      }).success
    ).toBe(false);
  });
});

describe('客户端分片', () => {
  it('保序、末片可短、不产空片', () => {
    const ids = Array.from({ length: 250 }, (_, i) => `a${i}`);
    const chunks = chunkAssetIds(ids);

    expect(chunks.map((chunk) => chunk.length)).toEqual([100, 100, 50]);
    expect(chunks.flat()).toEqual(ids);
  });

  it('空输入 → 空数组(调用方据此整次跳过,而不是发一条注定 400 的空 batch)', () => {
    expect(chunkAssetIds([])).toEqual([]);
  });

  it('片长为 0 也不死循环', () => {
    expect(chunkAssetIds(['a', 'b'], 0)).toEqual([['a'], ['b']]);
  });
});

describe('标签 / 文件夹的名字面', () => {
  it('先修剪再量长度:两侧空白不占额度,纯空白名不合法', () => {
    expect(TaxonName.parse('  Studio  ')).toBe('Studio');
    expect(
      TaxonName.parse(` ${'a'.repeat(ASSET_TAXON_NAME_MAX)} `)
    ).toHaveLength(ASSET_TAXON_NAME_MAX);
    expect(TaxonName.safeParse('   ').success).toBe(false);
  });

  it('100 字通过,101 字 → validation(设计稿弹窗右下角那个 0/100)', () => {
    expect(TaxonName.safeParse('a'.repeat(ASSET_TAXON_NAME_MAX)).success).toBe(
      true
    );
    expect(
      TaxonName.safeParse('a'.repeat(ASSET_TAXON_NAME_MAX + 1)).success
    ).toBe(false);
  });

  /*
   * 判重键在 TS 里算,不靠 lower(name) 表达式索引:PG 的 lower() 吃 locale、
   * SQLite 的只认 ASCII,两条 e2e 车道恰好一 pg 一 sqlite,判重结果会分叉。
   */
  it('判重键 = trim + 小写,大小写与首尾空白不同的名字撞成同一个键', () => {
    expect(taxonNameKey('  Studio ')).toBe('studio');
    expect(taxonNameKey('STUDIO')).toBe(taxonNameKey('studio'));
  });

  /*
   * toLocaleLowerCase() 在土耳其语 locale 下把 'I' 变成 'ı',同一个名字在开发机
   * 和 Worker 上会算出两个 key —— 落库之后就是两个看起来一模一样的标签。
   */
  it('大写 I 归一成 ASCII 小写 i,不吃运行环境 locale', () => {
    expect(taxonNameKey('IMAGES')).toBe('images');
  });
});
