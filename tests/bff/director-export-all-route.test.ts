import { POST } from '@/app/api/director/projects/[id]/export-all/route';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { dispatchDirectorExport } from '@/shared/lib/platform-client';
import { createDirectorExport } from '@/shared/models/director-export';
import { markDirectorExportFailed } from '@/shared/models/director-export-status';

vi.mock('@/shared/models/user', () => ({
  getSignUser: vi.fn(async () => ({ id: 'u1' })),
}));
vi.mock('@/shared/models/director', () => ({
  getDirectorProject: vi.fn(async () => ({ id: 'p1' })),
  listDirectorStories: vi.fn(async () =>
    Array.from({ length: 5 }, (_, i) => ({ id: `e${i + 1}` }))
  ),
}));
vi.mock('@/shared/models/director-export', () => ({
  createDirectorExport: vi.fn(),
  DirectorExportIncompleteError: class DirectorExportIncompleteError extends Error {},
}));
vi.mock('@/shared/models/director-export-status', () => ({
  markDirectorExportFailed: vi.fn(),
}));
vi.mock('@/shared/lib/platform-client', () => ({
  dispatchDirectorExport: vi.fn(),
}));
const request = () =>
  new Request('http://bff.test/api/director/projects/p1/export-all', {
    method: 'POST',
    body: '{}',
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createDirectorExport).mockImplementation(
    async (_u, id) => ({ exportId: `export-${id}` }) as never
  );
  vi.mocked(dispatchDirectorExport).mockResolvedValue(true);
});

describe('series export acceptance', () => {
  it('a failing episode does not abort acceptance of the other episodes', async () => {
    vi.mocked(createDirectorExport).mockImplementationOnce(async () => {
      throw new Error('bad timeline');
    });
    const res = await POST(request(), {
      params: Promise.resolve({ id: 'p1' }),
    });
    const body = await res.json();
    expect(body.data.queued).toEqual(['e2', 'e3', 'e4', 'e5']);
    expect(body.data.skipped).toEqual([
      { storyId: 'e1', reason: 'episode export failed' },
    ]);
  });
  it('busy/empty episodes are skipped and a failed dispatch is made terminal', async () => {
    vi.mocked(createDirectorExport)
      .mockResolvedValueOnce('busy')
      .mockResolvedValueOnce(null);
    vi.mocked(dispatchDirectorExport).mockResolvedValueOnce(false);
    const res = await POST(request(), {
      params: Promise.resolve({ id: 'p1' }),
    });
    const body = await res.json();
    expect(body.data.queued).toEqual(['e4', 'e5']);
    expect(body.data.skipped.map((item: any) => item.reason)).toEqual([
      'export already running',
      'nothing to export yet',
      'dispatch failed',
    ]);
    expect(markDirectorExportFailed).toHaveBeenCalledWith(
      'u1',
      'export-e3',
      'dispatch failed'
    );
  });
});
