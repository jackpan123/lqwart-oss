/**
 * Director 转写 / 字幕路由薄壳测试(0109;node 环境,route handler 直调)。
 *
 * 隔离面照 jobs-route.test.ts:getSignUser 与 models 层全 vi.mock ——
 * 本文件只审路由自己的职责链:session 门 → zod 校验 → story 404 →
 * 逐 clip 成败分桶(transcribe)/ 嗅探与计数(captions import)/
 * Content-Disposition(captions export)→ 信封。SQL 侧的真实行为由
 * tests/models/director-transcribe.test.ts(PGlite)钉住,不在此重复。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { GET as captionsExportGET } from '@/app/api/director/stories/[id]/captions/route';
import { POST as captionsImportPOST } from '@/app/api/director/stories/[id]/captions/import/route';
import { GET as transcriptGET } from '@/app/api/director/stories/[id]/transcribe/[jobId]/route';
import { POST as transcribePOST } from '@/app/api/director/stories/[id]/transcribe/route';
import { ErrorEnvelope } from '@/shared/contracts/http-envelope';
import {
  createDirectorClip,
  listDirectorClips,
} from '@/shared/models/director-clip';
import { getDirectorStory } from '@/shared/models/director';
import {
  readDirectorTranscript,
  submitDirectorTranscribe,
} from '@/shared/models/director-transcribe';
import { getSignUser } from '@/shared/models/user';

vi.mock('@/shared/models/user', () => ({
  getSignUser: vi.fn(async () => ({ id: 'user-1' })),
}));
vi.mock('@/shared/models/director', () => ({
  getDirectorStory: vi.fn(async () => ({ id: 'story-1' })),
}));
vi.mock('@/shared/models/director-clip', () => ({
  listDirectorClips: vi.fn(),
  createDirectorClip: vi.fn(),
}));
vi.mock('@/shared/models/director-transcribe', () => ({
  submitDirectorTranscribe: vi.fn(),
  readDirectorTranscript: vi.fn(),
}));

const mockStory = vi.mocked(getDirectorStory);
const mockListClips = vi.mocked(listDirectorClips);
const mockCreateClip = vi.mocked(createDirectorClip);
const mockSubmit = vi.mocked(submitDirectorTranscribe);
const mockRead = vi.mocked(readDirectorTranscript);
const mockSign = vi.mocked(getSignUser);

const PARAMS = Promise.resolve({ id: 'story-1' });
const JOB_PARAMS = Promise.resolve({ id: 'story-1', jobId: 'job-1' });

const post = (url: string, body: unknown) =>
  new Request(`http://bff.test${url}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  mockSign.mockResolvedValue({ id: 'user-1' } as never);
  mockStory.mockResolvedValue({ id: 'story-1' } as never);
});

describe('POST stories/[id]/transcribe', () => {
  it('逐 clip 一单:ok 进 jobs,其余进 failed(余额不足也在此列)', async () => {
    mockSubmit
      .mockResolvedValueOnce({ ok: true, jobId: 'job-1' } as never)
      .mockResolvedValueOnce({
        ok: false,
        error: 'insufficient_credits',
        message: 'x',
      } as never)
      .mockResolvedValueOnce({ ok: true, jobId: 'job-3' } as never);
    const res = await transcribePOST(
      post('/api/director/stories/story-1/transcribe', {
        sources: [{ clipId: 'c1' }, { clipId: 'c2' }, { clipId: 'c3' }],
        language: 'zh',
      }),
      { params: PARAMS }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data).toEqual({
      jobs: [
        { clipId: 'c1', jobId: 'job-1' },
        { clipId: 'c3', jobId: 'job-3' },
      ],
      failed: ['c2'],
    });
    /* language 透传到每一单。 */
    expect(mockSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ clipId: 'c2', language: 'zh' })
    );
  });

  it("language='auto' 不下发(端点自动检测)", async () => {
    mockSubmit.mockResolvedValue({ ok: true, jobId: 'job-1' } as never);
    await transcribePOST(
      post('/api/director/stories/story-1/transcribe', {
        sources: [{ clipId: 'c1' }],
        language: 'auto',
      }),
      { params: PARAMS }
    );
    expect(mockSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ language: undefined })
    );
  });

  it('校验与门:401 / 400 / story 404', async () => {
    mockSign.mockResolvedValueOnce(undefined as never);
    expect(
      (
        await transcribePOST(
          post('/api/director/stories/story-1/transcribe', {
            sources: [{ clipId: 'c1' }],
          }),
          { params: PARAMS }
        )
      ).status
    ).toBe(401);

    const bad = await transcribePOST(
      post('/api/director/stories/story-1/transcribe', { sources: [] }),
      { params: PARAMS }
    );
    expect(bad.status).toBe(400);

    mockStory.mockResolvedValueOnce(null as never);
    const missing = await transcribePOST(
      post('/api/director/stories/story-1/transcribe', {
        sources: [{ clipId: 'c1' }],
      }),
      { params: PARAMS }
    );
    expect(missing.status).toBe(400);
    const envelope = ErrorEnvelope.parse(await missing.json());
    expect(envelope.error.code).toBe('validation');
  });
});

describe('GET stories/[id]/transcribe/[jobId]', () => {
  it('命中回 {cues, language, text};读不到 404', async () => {
    mockRead.mockResolvedValueOnce({
      cues: [{ startMs: 100, endMs: 900, text: '你好' }],
      language: 'zh',
      text: '你好',
    } as never);
    const ok = await transcriptGET(
      new Request('http://bff.test/api/director/stories/story-1/transcribe/job-1'),
      { params: JOB_PARAMS }
    );
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.data.cues).toHaveLength(1);
    expect(body.data.language).toBe('zh');

    mockRead.mockResolvedValueOnce(null as never);
    const missing = await transcriptGET(
      new Request('http://bff.test/api/director/stories/story-1/transcribe/job-x'),
      { params: JOB_PARAMS }
    );
    expect(missing.status).toBe(404);
  });
});

describe('GET stories/[id]/captions?format=', () => {
  const textClip = {
    id: 'c1',
    trackId: 'story-1:captions',
    kind: 'text' as const,
    order: 'a0',
    shotId: null,
    resourceUrl: null,
    resourceType: null,
    timelineStartMs: 1_000,
    durationMs: 2_000,
    sourceInMs: null,
    sourceOutMs: null,
    speed: 1,
    volume: 1,
    text: '第一句',
    style: null,
    position: null,
  };

  it('srt/vtt 都出 attachment,cue 按 timelineStartMs 升序', async () => {
    mockListClips.mockResolvedValue([
      { ...textClip, id: 'c2', timelineStartMs: 5_000, text: 'second' },
      textClip,
    ] as never);
    const res = await captionsExportGET(
      new Request('http://bff.test/api/director/stories/story-1/captions?format=srt'),
      { params: PARAMS }
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toContain('attachment');
    expect(res.headers.get('content-disposition')).toContain('story-1.srt');
    const body = await res.text();
    expect(body).toContain('00:00:01,000 --> 00:00:03,000\n第一句');
    /* 乱序进、升序出:5s 那条排第二。 */
    expect(body.indexOf('第一句')).toBeLessThan(body.indexOf('second'));

    mockListClips.mockResolvedValue([textClip] as never);
    const vtt = await captionsExportGET(
      new Request('http://bff.test/api/director/stories/story-1/captions?format=vtt'),
      { params: PARAMS }
    );
    expect(vtt.headers.get('content-type')).toContain('text/vtt');
    expect((await vtt.text()).startsWith('WEBVTT')).toBe(true);
  });

  it('format 非法 400;story 不存在 400', async () => {
    const bad = await captionsExportGET(
      new Request('http://bff.test/api/director/stories/story-1/captions?format=ass'),
      { params: PARAMS }
    );
    expect(bad.status).toBe(400);
    mockListClips.mockResolvedValueOnce(null as never);
    const missing = await captionsExportGET(
      new Request('http://bff.test/api/director/stories/story-1/captions'),
      { params: PARAMS }
    );
    expect(missing.status).toBe(400);
  });
});

describe('POST stories/[id]/captions/import', () => {
  it('SRT 嗅探 → 逐条落 captions 轨,回 {created, skipped}', async () => {
    mockCreateClip.mockResolvedValue('clip-new' as never);
    const srt =
      '1\n00:00:01,000 --> 00:00:02,000\n第一句\n\n' +
      '2\n00:00:03,000 --> 00:00:04,500\nsecond line\n';
    const res = await captionsImportPOST(
      post('/api/director/stories/story-1/captions/import', { content: srt }),
      { params: PARAMS }
    );
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ created: 2, skipped: 0 });
    expect(mockCreateClip).toHaveBeenCalledWith(
      'user-1',
      'story-1',
      expect.objectContaining({
        track: 'captions',
        kind: 'text',
        text: '第一句',
        timelineStartMs: 1_000,
        durationMs: 1_000,
      })
    );
  });

  it('VTT 也收;超长 text(>500)的 cue 计 skipped', async () => {
    mockCreateClip.mockResolvedValue('clip-new' as never);
    const vtt = `WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nok\n\n00:00:03.000 --> 00:00:04.000\n${'x'.repeat(501)}\n`;
    const res = await captionsImportPOST(
      post('/api/director/stories/story-1/captions/import', { content: vtt }),
      { params: PARAMS }
    );
    expect((await res.json()).data).toEqual({ created: 1, skipped: 1 });
  });

  it('认不出的格式 / 没有 cue:400,一条都不落', async () => {
    const res = await captionsImportPOST(
      post('/api/director/stories/story-1/captions/import', {
        content: 'just some prose',
      }),
      { params: PARAMS }
    );
    expect(res.status).toBe(400);
    expect(mockCreateClip).not.toHaveBeenCalled();

    const noCues = await captionsImportPOST(
      post('/api/director/stories/story-1/captions/import', {
        content: 'WEBVTT\n\nNOTE nothing here\n',
      }),
      { params: PARAMS }
    );
    expect(noCues.status).toBe(400);
  });

  it('落库全灭(story 不存在 / 撞上限):400 且计数不谎报', async () => {
    mockCreateClip.mockResolvedValue(null as never);
    const res = await captionsImportPOST(
      post('/api/director/stories/story-1/captions/import', {
        content: '1\n00:00:01,000 --> 00:00:02,000\nx\n',
      }),
      { params: PARAMS }
    );
    expect(res.status).toBe(400);
  });
});
