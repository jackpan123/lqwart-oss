import { describe, expect, it } from 'vitest';

import {
  AssetLibraryPage,
  AssetLibraryQuery,
  assetLibraryQueryString,
  EMPTY_FILTER,
  parseAssetLibraryQuery,
  type AssetLibraryQueryInput,
} from '@/shared/contracts/asset-library';
import { itemEnvelope } from '@/shared/contracts/http-envelope';
import { decodeCursor, encodeCursor } from '@/shared/lib/cursor';
import {
  escapeLikePattern,
  groupKeyOf,
  resolutionLabelOf,
} from '@/shared/models/media-asset';

describe('list cursor', () => {
  it('round-trips through the opaque wire form', () => {
    const cursor = { createdAt: 1786247765797, id: 'lib_7b232009907a34f9' };
    const token = encodeCursor(cursor);

    // wire 上必须是 opaque 的 —— 客户端不该能一眼读出内容并自己拼。
    expect(token).not.toContain('lib_');
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeCursor(token)).toEqual(cursor);
  });

  /*
   * 坏 token 要能被识别成"客户端输入问题"(路由据此回 validation),
   * 而不是抛出去变成 500。
   */
  it.each([
    ['not base64url at all', '!!!'],
    ['valid base64url but not JSON', 'aGVsbG8'],
    ['JSON but wrong shape', encodeCursorLike({ foo: 'bar' })],
    ['missing id', encodeCursorLike({ createdAt: 1 })],
    ['empty id', encodeCursorLike({ createdAt: 1, id: '' })],
  ])('returns null for %s', (_label, token) => {
    expect(decodeCursor(token)).toBeNull();
  });
});

function encodeCursorLike(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'binary')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

describe('asset derivations', () => {
  it.each([
    [1024, 1024, '1K'],
    [1344, 768, '1K'],
    [1440, 810, '1K'], // 1.17MP:长边制曾标 2K,面积上就是 1K 级
    [2048, 2048, '2K'],
    [2720, 1536, '2K'], // 生成方言 2K 16:9 的实际出图,长边制会错标 3K
    [2560, 1440, '2K'], // 3.7MP
    [3072, 3072, '3K'],
    [4608, 2304, '3K'], // 10.6MP:介于 3K(9MP)与 4K(16MP),面积上属 3K
    [4096, 4096, '4K'],
  ])('labels %ix%i as %s by area', (width, height, expected) => {
    expect(resolutionLabelOf(width, height)).toBe(expected);
  });

  it('has no label without dimensions', () => {
    expect(resolutionLabelOf(null, null)).toBeNull();
    expect(resolutionLabelOf(1024, null)).toBeNull();
  });

  /*
   * 分组键必须在服务端按 UTC 定死。让前端从 createdAt 自己分组的话,游标
   * 分页下按客户端时区切分,跨页边界会把同一个月的组头渲染两次。
   */
  it('groups by UTC month regardless of local timezone', () => {
    expect(groupKeyOf(new Date('2026-08-09T03:56:05.797Z'))).toBe('2026-08');
    expect(groupKeyOf(new Date('2026-07-31T23:59:59.999Z'))).toBe('2026-07');
    // 北京时间已是 8 月 1 日,但 UTC 仍是 7 月 —— 以 UTC 为准。
    expect(groupKeyOf(new Date('2026-07-31T16:30:00.000Z'))).toBe('2026-07');
  });
});

describe('asset library query contract', () => {
  it('defaults and clamps the page size', () => {
    expect(AssetLibraryQuery.parse({}).limit).toBe(30);
    expect(AssetLibraryQuery.parse({ limit: '10' }).limit).toBe(10);
    expect(AssetLibraryQuery.safeParse({ limit: '61' }).success).toBe(false);
    expect(AssetLibraryQuery.safeParse({ limit: '0' }).success).toBe(false);
  });

  it('accepts only the four rendered kinds', () => {
    for (const kind of ['image', 'video', 'audio', '3d']) {
      expect(AssetLibraryQuery.safeParse({ kind }).success).toBe(true);
    }
    expect(AssetLibraryQuery.safeParse({ kind: '3d_world' }).success).toBe(
      false
    );
  });

  it('shapes the page envelope the hook parses', () => {
    const envelope = itemEnvelope(AssetLibraryPage);
    const parsed = envelope.safeParse({
      success: true,
      data: {
        items: [
          {
            id: 'lib_7b232009907a34f9',
            createdAt: 1786247765797,
            groupKey: '2026-08',
            kind: 'image',
            contentType: 'image/png',
            url: 'https://media.example.com/library/mirror/2026-08-10/7b232009907a34f9/o.png',
            thumbUrl:
              'https://media.example.com/library/mirror/2026-08-10/7b232009907a34f9/t.webp',
            width: 1344,
            height: 768,
            durationMs: null,
            resolutionLabel: '1K',
            prompt: 'add a small wooden rowboat',
            title: null,
            modelSlug: 'nano-banana',
            toolSlug: 'edit-image',
            favorite: false,
            labelIds: [],
            folderId: null,
            jobId: null,
            source: 'library-mirror',
          },
        ],
        nextCursor: null,
      },
    });

    expect(parsed.success).toBe(true);
  });

  it('rejects an item without a usable group key', () => {
    expect(
      AssetLibraryPage.safeParse({
        items: [{ groupKey: '2026-8' }],
        nextCursor: null,
      }).success
    ).toBe(false);
  });
});

/*
 * 覆盖全部 12 个 wire key 的往返 fixture。它同时是下面「key 表冻结」那条
 * 断言的对照面:加了 key 但没往这里加值,两条都会红。
 */
const FULL_QUERY: AssetLibraryQueryInput = {
  cursor: 'eyJjcmVhdGVkQXQiOjEsImlkIjoibGliXzEifQ',
  limit: 45,
  kind: 'video',
  favorite: 'false',
  scope: 'folder',
  folderId: 'fld_1',
  labelId: 'lbl_1',
  tool: 'edit-image',
  model: 'nano-banana',
  dateFrom: '2026-07-01',
  dateTo: '2026-08-10',
  q: '100%',
};

describe('asset library query string round-trip', () => {
  it('parses back to exactly what the schema would parse', () => {
    const round = parseAssetLibraryQuery(
      new URLSearchParams(assetLibraryQueryString(FULL_QUERY))
    );

    expect(round.success).toBe(true);
    expect(round.data).toEqual(AssetLibraryQuery.parse(FULL_QUERY));
  });

  /*
   * 搜索框清空产出的是 `?q=`,不是「没有 q」。空串当成缺省,否则
   * z.string().min(1) 会把「清空搜索」判成 400,用户看到整个库报错。
   */
  it('treats an empty value as absent', () => {
    const parsed = parseAssetLibraryQuery(
      new URLSearchParams('q=&tool=&limit=')
    );

    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual({ limit: 30, scope: 'all' });
  });

  it('keeps the key order stable so it can be a single dependency key', () => {
    expect(assetLibraryQueryString({ q: 'boat', kind: 'image' })).toBe(
      'kind=image&q=boat'
    );
    expect(assetLibraryQueryString({ kind: 'image', q: 'boat' })).toBe(
      'kind=image&q=boat'
    );
  });

  /*
   * favorite=false 必须活着穿过序列化:丢掉它就分不清「星标关掉」与
   * 「从没设过」,往返一致性也就断了。
   */
  it('serializes an explicit false instead of dropping it', () => {
    expect(assetLibraryQueryString({ favorite: false })).toBe('favorite=false');
    expect(assetLibraryQueryString({ favorite: undefined })).toBe('');
  });
});

describe('asset library query semantics', () => {
  /*
   * api-m9 / 方案 §9-⑥。z.coerce.boolean() 走 JS 真值语义,实跑
   * parse('false') === true —— 正好是用户意图的反面。这条断言把「以后有人
   * 顺手把 QueryBool 换成 coerce」拦在合并之前。
   */
  it('reads favorite=false as false, not as truthy string', () => {
    expect(AssetLibraryQuery.parse({ favorite: 'false' }).favorite).toBe(false);
    expect(AssetLibraryQuery.parse({ favorite: 'true' }).favorite).toBe(true);
    expect(AssetLibraryQuery.safeParse({ favorite: '0' }).success).toBe(false);
    expect(AssetLibraryQuery.safeParse({ favorite: 'yes' }).success).toBe(
      false
    );
  });

  /*
   * dm-m6:默认 all 而不是 unsorted。ImageHistoryDialog 这类既有消费方压根
   * 不传 scope,默认成 unsorted 会让它们在用户归档过资产之后突然少一批。
   */
  it('defaults scope to all so existing callers keep seeing everything', () => {
    expect(AssetLibraryQuery.parse({}).scope).toBe('all');
    expect(EMPTY_FILTER.scope).toBe('all');
  });

  it('binds scope=folder and folderId as a pair', () => {
    expect(
      AssetLibraryQuery.safeParse({ scope: 'folder', folderId: 'fld_1' })
        .success
    ).toBe(true);
    // 少了 folderId 的 folder 视图会退化成全库。
    expect(AssetLibraryQuery.safeParse({ scope: 'folder' }).success).toBe(
      false
    );
    // 多了 folderId 的 all 视图则是调用方自以为在筛而其实没筛。
    expect(
      AssetLibraryQuery.safeParse({ scope: 'all', folderId: 'fld_1' }).success
    ).toBe(false);
  });

  it('rejects a reversed date range instead of returning an empty page', () => {
    expect(
      AssetLibraryQuery.safeParse({
        dateFrom: '2026-08-10',
        dateTo: '2026-07-01',
      }).success
    ).toBe(false);
    // 同一天是合法区间(dateTo 含当天)。
    expect(
      AssetLibraryQuery.safeParse({
        dateFrom: '2026-08-10',
        dateTo: '2026-08-10',
      }).success
    ).toBe(true);
    expect(AssetLibraryQuery.safeParse({ dateFrom: '2026-8-10' }).success).toBe(
      false
    );
  });

  it('starts from a filter that serializes to the defaults', () => {
    expect(assetLibraryQueryString(EMPTY_FILTER)).toBe('limit=30&scope=all');
  });
});

describe('like pattern escaping', () => {
  /*
   * api-M6 的 TS 半边:不转义的话搜索框里一个 `%` 就匹配全库,`a_b` 会连
   * `axb` 一起命中。反斜杠必须**先**转义,否则第二步补进去的反斜杠会被
   * 再转义一次。SQL 半边(显式 ESCAPE '\' 子句)由 PGlite 测试钉。
   */
  it('escapes wildcards with the backslash first', () => {
    expect(escapeLikePattern('100%')).toBe('100\\%');
    expect(escapeLikePattern('a_b')).toBe('a\\_b');
    expect(escapeLikePattern('C:\\x')).toBe('C:\\\\x');
    expect(escapeLikePattern('%_\\')).toBe('\\%\\_\\\\');
    expect(escapeLikePattern('a small wooden rowboat')).toBe(
      'a small wooden rowboat'
    );
  });
});
