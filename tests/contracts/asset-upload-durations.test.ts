/**
 * `/api/assets/upload` 的 `durations` 字段(客户端上传前探的音频/视频时长)。
 *
 * 钉三件事:形状不对整个字段作废而不是抛(时长是附带品,不许拖垮上传);
 * 逐元素闸(非有限数 / ≤0 / 超 24h → null,其余四舍五入成整数毫秒);
 * 长度必须与 files 对齐 —— 错位比缺失更糟(会把 A 的时长写到 B 上)。
 */
import { describe, expect, it } from 'vitest';

import {
  ASSET_UPLOAD_MAX_DURATION_MS,
  parseUploadDurations,
} from '@/shared/contracts/asset-uploads';

describe('parseUploadDurations', () => {
  it('对齐的数组:数字四舍五入、null 原样', () => {
    expect(
      parseUploadDurations(JSON.stringify([6000.4, null, 31_400]), 3)
    ).toEqual([6000, null, 31_400]);
  });

  it('逐元素闸:非有限数 / 0 / 负数 / 超 24h / 非数字 → null', () => {
    const raw = JSON.stringify([
      0,
      -5,
      ASSET_UPLOAD_MAX_DURATION_MS + 1,
      '6000',
      true,
      ASSET_UPLOAD_MAX_DURATION_MS,
    ]);
    expect(parseUploadDurations(raw, 6)).toEqual([
      null,
      null,
      null,
      null,
      null,
      ASSET_UPLOAD_MAX_DURATION_MS,
    ]);
  });

  it('长度不等 / 不是数组 / 坏 JSON / 缺字段 / 非字符串 → 整个字段作废(null),不抛', () => {
    expect(parseUploadDurations(JSON.stringify([1000, 2000]), 3)).toBeNull();
    expect(parseUploadDurations(JSON.stringify({ a: 1 }), 1)).toBeNull();
    expect(parseUploadDurations('[1000,', 1)).toBeNull();
    expect(parseUploadDurations(null, 1)).toBeNull();
    expect(parseUploadDurations(undefined, 1)).toBeNull();
    expect(parseUploadDurations(new Blob(['x']), 1)).toBeNull();
    expect(parseUploadDurations('', 0)).toBeNull();
  });
});
