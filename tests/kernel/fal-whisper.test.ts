/**
 * fal-ai/whisper 方言与 get() 分支(0109,Auto captions 供给侧)。
 *
 * 产物链与所有既有端点都不同:**没有媒体 URL**,产物是纯 JSON 转写。
 * 词级 chunks 进 responseMeta.transcript(Director 读面消费),cue 合成的
 * SRT 编成 data: URL 落 unsignedUrls[0](executor 只下载这一位)。
 * 形状照 fal.test.ts(mock fetch 序列,不打真网)。
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { falVideos } from '@/extensions/ai/fal/videos';

const WHISPER_TICKET = {
  request_id: 'req-w1',
  status_url: 'https://queue.fal.run/fal-ai/whisper/requests/req-w1/status',
  response_url: 'https://queue.fal.run/fal-ai/whisper/requests/req-w1',
};

function jsonResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function mockFetchSequence(...responses: Response[]) {
  const spy = vi.fn();
  for (const response of responses) spy.mockResolvedValueOnce(response);
  vi.stubGlobal('fetch', spy);
  return spy;
}

async function submittedWhisperBody(
  request: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const spy = mockFetchSequence(jsonResponse(200, WHISPER_TICKET));
  await falVideos.create(
    { providerModelId: 'fal-ai/whisper', prompt: '', ...request },
    { apiKey: 'k' }
  );
  const [, init] = spy.mock.calls[0] as [string, RequestInit];
  return JSON.parse(init.body as string) as Record<string, unknown>;
}

afterEach(() => vi.unstubAllGlobals());

describe('fal whisper 方言(0109)', () => {
  it('音频源:audio_url + 固定 task/chunk_level/batch_size,不带多余键', async () => {
    const body = await submittedWhisperBody({
      audioUrl: 'https://media.test/vo.mp3',
      seed: 7,
      durationSeconds: 12,
    });
    expect(body).toEqual({
      audio_url: 'https://media.test/vo.mp3',
      task: 'transcribe',
      chunk_level: 'word',
      batch_size: 64,
    });
  });

  it('视频源:videoUrl 落进 audio_url(whisper 收 mp4,不先抽音轨)', async () => {
    const body = await submittedWhisperBody({
      videoUrl: 'https://media.test/shot.mp4',
    });
    expect(body.audio_url).toBe('https://media.test/shot.mp4');
  });

  it('language 直送、nb→no 翻译、auto 不落键;promptHint → prompt', async () => {
    expect(
      await submittedWhisperBody({
        audioUrl: 'https://media.test/a.mp3',
        toolParams: { language: 'zh', promptHint: '角色名:小满' },
      })
    ).toMatchObject({ language: 'zh', prompt: '角色名:小满' });

    expect(
      await submittedWhisperBody({
        audioUrl: 'https://media.test/a.mp3',
        toolParams: { language: 'nb' },
      })
    ).toMatchObject({ language: 'no' });

    const auto = await submittedWhisperBody({
      audioUrl: 'https://media.test/a.mp3',
      toolParams: { language: 'auto' },
    });
    expect(auto).not.toHaveProperty('language');
    expect(auto).not.toHaveProperty('prompt');
  });
});

describe('fal whisper get() 分支(0109)', () => {
  const TASK_ID = 'fal-ai/whisper::req-w1';

  it('COMPLETED:词级归一化进 transcript,SRT 编成 data: URL 落 [0]', async () => {
    mockFetchSequence(
      jsonResponse(200, { status: 'COMPLETED' }),
      jsonResponse(200, {
        text: 'Hello world.',
        inferred_languages: ['en'],
        chunks: [
          { timestamp: [0, 0.4], text: ' Hello' },
          { timestamp: [0.4, 0.8], text: 'world.' },
        ],
      })
    );
    const snapshot = await falVideos.get(TASK_ID, { apiKey: 'k' });
    expect(snapshot.status).toBe('completed');
    expect(snapshot.unsignedUrls).toHaveLength(1);
    expect(snapshot.unsignedUrls[0].startsWith('data:text/plain;base64,')).toBe(
      true
    );
    const srt = Buffer.from(
      snapshot.unsignedUrls[0].slice('data:text/plain;base64,'.length),
      'base64'
    ).toString('utf8');
    expect(srt).toContain('00:00:00,000 --> 00:00:00,800');
    expect(srt).toContain('Hello world.');
    expect(snapshot.responseMeta?.transcript).toEqual({
      text: 'Hello world.',
      language: 'en',
      words: [
        { startMs: 0, endMs: 400, text: 'Hello' },
        { startMs: 400, endMs: 800, text: 'world.' },
      ],
    });
  });

  it('既无 chunks 也无 text = 无产物失败(与零 URL 同语义)', async () => {
    mockFetchSequence(
      jsonResponse(200, { status: 'COMPLETED' }),
      jsonResponse(200, { text: '', chunks: [] })
    );
    const snapshot = await falVideos.get(TASK_ID, { apiKey: 'k' });
    expect(snapshot.status).toBe('failed');
    expect(snapshot.errorMessage).toBe('fal result contained no transcript');
  });

  it('终态失败沿用 falFailureDetail 的供应商原文', async () => {
    mockFetchSequence(
      jsonResponse(200, { status: 'FAILED' }),
      jsonResponse(200, { detail: 'audio_url is not reachable' })
    );
    const snapshot = await falVideos.get(TASK_ID, { apiKey: 'k' });
    expect(snapshot.status).toBe('failed');
    expect(snapshot.errorMessage).toContain('audio_url is not reachable');
  });
});
