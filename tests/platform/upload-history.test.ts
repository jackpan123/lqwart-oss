/**
 * 上传历史读面契约的纯函数半边(SQL 半边在 tests/models/asset-upload.test.ts)。
 */
import { describe, expect, it } from 'vitest';

import {
  parseUploadHistoryQuery,
  UPLOAD_PAGE_SIZE_DEFAULT,
  UPLOAD_PAGE_SIZE_MAX,
  UploadHistoryItem,
} from '@/shared/contracts/upload-history';

function parse(query: string) {
  return parseUploadHistoryQuery(new URLSearchParams(query));
}

describe('parseUploadHistoryQuery', () => {
  it('applies defaults with no params', () => {
    const parsed = parse('');
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({ limit: UPLOAD_PAGE_SIZE_DEFAULT });
    }
  });

  it('treats empty strings as absent (clear 态自然产出 ?cursor=)', () => {
    const parsed = parse('cursor=&limit=');
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.cursor).toBeUndefined();
      expect(parsed.data.limit).toBe(UPLOAD_PAGE_SIZE_DEFAULT);
    }
  });

  it('rejects limits beyond the cap instead of clamping silently', () => {
    expect(parse(`limit=${UPLOAD_PAGE_SIZE_MAX}`).success).toBe(true);
    expect(parse(`limit=${UPLOAD_PAGE_SIZE_MAX + 1}`).success).toBe(false);
    expect(parse('limit=0').success).toBe(false);
  });
});

describe('UploadHistoryItem', () => {
  it('requires an absolute url (相对路径喂不进供应商)', () => {
    const base = {
      id: 'upl_1',
      createdAt: 1786752200000,
      contentType: 'image/png',
    };
    expect(
      UploadHistoryItem.safeParse({ ...base, url: 'https://media.test/a.png' })
        .success
    ).toBe(true);
    expect(
      UploadHistoryItem.safeParse({ ...base, url: '/a.png' }).success
    ).toBe(false);
  });
});
