import { describe, expect, it } from 'vitest';

import {
  directorReceiptJobIds,
  verifiedDirectorNarration,
} from '@/shared/lib/director-narration';

const id = 'e156cc61-f2ed-4b67-800a-5e9d042a3314';
describe('director completion receipts', () => {
  it('extracts structured and inline receipt ids', () => {
    expect(directorReceiptJobIds({ jobId: id })).toEqual([id]);
    expect(directorReceiptJobIds(`jobId: ${id}`)).toEqual([id]);
  });
  it('withholds unexecuted tool imitation and unknown jobs', () => {
    expect(
      verifiedDirectorNarration(`[did] 已完成 {"jobId":"${id}"}`, new Set())
    ).not.toContain(id);
    expect(
      verifiedDirectorNarration(`已完成 jobId: ${id}`, new Set())
    ).not.toContain(id);
  });
  it('keeps verified receipts and ordinary creative prose', () => {
    expect(
      verifiedDirectorNarration(`已完成 jobId: ${id}`, new Set([id]))
    ).toContain(id);
    expect(
      verifiedDirectorNarration('女主推回文件，等待对方回答。', new Set())
    ).toBe('女主推回文件，等待对方回答。');
  });
});
