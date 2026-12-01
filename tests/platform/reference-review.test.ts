import {
  parseRecastReviewReceipt,
  prepareRecastReview,
  recastReviewReceiptCostUsd,
  sendRecastReview,
} from '@/platform/production/reference-review';
import { reviewResponseFormatFor } from '@/platform/production/review-endpoint';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  RecastReviewReport,
  type RecastReviewReport as RecastReviewReportValue,
} from '@/shared/contracts/director-reference-recast';

import qualityFixture from '../fixtures/recast-costume-quality-fixture.json';
import echoReceipt from '../fixtures/recast-schema-echo-receipt.json';

process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';

const report: RecastReviewReportValue = {
  accessedMedia: true,
  checks: {
    age: { result: 'pass', notes: 'adult' },
    referenceStyle: { result: 'pass', notes: 'matches' },
    presence: { result: 'pass', notes: 'strong' },
    identity: { result: 'pass', notes: 'coherent' },
    multiView: { result: 'pass', notes: 'consistent' },
    physique: { result: 'pass', notes: 'natural' },
    wardrobe: { result: 'pass', notes: 'correct' },
  },
  score: 8,
  summary: 'good',
};

const input = {
  phase: 'primary' as const,
  candidateUrl: 'https://media.test/candidate.png',
  referenceUrls: ['https://media.test/reference.png'],
  styleBrief: 'cinematic adult lead',
  character: {
    name: 'Lead',
    description: '28-year-old adult lead',
    appearanceDescription: 'Formal coat',
  },
};

const model = 'qwen/qwen3.8-omni-flash';
const catalog = {
  data: [
    {
      id: model,
      architecture: { input_modalities: ['text', 'image'] },
      context_length: 128000,
      pricing: { prompt: '0.000001', completion: '0.000002' },
    },
  ],
};
const endpoints = {
  data: {
    endpoints: [
      {
        tag: 'alibaba',
        context_length: 128000,
        pricing: {
          prompt: '0.000001',
          completion: '0.000002',
          request: '0',
          image: '0',
        },
        supported_parameters: [
          'response_format',
          'structured_outputs',
          'reasoning',
        ],
      },
    ],
  },
};
const okHead = () =>
  new Response(null, { status: 200, headers: { 'content-type': 'image/png' } });
const chatResponse = (body: unknown, cost = 0.03) =>
  Response.json({
    id: 'gen-review-1',
    choices: [{ message: { content: JSON.stringify(body) } }],
    usage: { cost },
  });

function fetcher(
  overrides: {
    catalog?: unknown;
    endpoints?: unknown;
    chat?: () => Response;
  } = {}
) {
  return vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
    const value = String(url);
    if (value.endsWith('/models'))
      return Response.json(overrides.catalog ?? catalog);
    if (value.includes('/endpoints'))
      return Response.json(overrides.endpoints ?? endpoints);
    if (value.includes('/chat/completions'))
      return (overrides.chat ?? (() => chatResponse(report)))();
    return okHead();
  });
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_MEDIA_BASE_URL = 'https://media.test';
  process.env.OPENROUTER_API_KEY = 'test-key';
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it('reserves the validated worst case and pins the provider with max_price', async () => {
  const fetchMock = fetcher();
  vi.stubGlobal('fetch', fetchMock);
  const request = await prepareRecastReview(input);
  expect(request).toMatchObject({
    model,
    providerTag: 'alibaba',
    provider: {
      only: ['alibaba'],
      order: ['alibaba'],
      allow_fallbacks: false,
      require_parameters: true,
      max_price: { prompt: 1, completion: 2, request: 0, image: 0 },
    },
  });
  // context 128k * $1/M + 2400 output tokens * $2/M
  expect(request.reservedUsd).toBeCloseTo(0.1328, 6);
  expect(request.responseFormat).toEqual({ type: 'json_object' });
  expect(request.prompt).toContain('candidate character design sheet');

  const receipt = await sendRecastReview(request);
  const result = parseRecastReviewReceipt(request, receipt);
  expect(result).toMatchObject({
    requestId: 'gen-review-1',
    costUsd: 0.03,
    costExceeded: false,
    report: { score: 8 },
  });
});

it('marks new costume reviews with the per-view rubric and parses their evidence', async () => {
  const fetchMock = fetcher();
  vi.stubGlobal('fetch', fetchMock);
  const request = await prepareRecastReview({
    ...input,
    purpose: 'costume',
  });
  expect(request).toMatchObject({
    purpose: 'costume',
    rubricVersion: 2,
  });
  expect(request.prompt).toContain('LAST image is the only candidate');
  expect(request.prompt).toContain('threeQuarter');
  expect(request.prompt).toContain('dryCheeks');
  const receipt = {
    httpStatus: 200,
    body: {
      id: 'costume-review-1',
      choices: [
        {
          message: {
            content: JSON.stringify(qualityFixture.highScoreMissedTearsReport),
          },
        },
      ],
      usage: { cost: 0.03 },
    },
    at: '2026-10-21T00:00:00.000Z',
  };
  const result = parseRecastReviewReceipt(request, receipt);
  expect(result.report.views?.threeQuarter.dryCheeks.result).toBe('fail');
});

it('flags actual provider cost above the worst-case reservation', async () => {
  const fetchMock = fetcher({ chat: () => chatResponse(report, 0.5) });
  vi.stubGlobal('fetch', fetchMock);
  const request = await prepareRecastReview(input);
  const receipt = await sendRecastReview(request);
  const result = parseRecastReviewReceipt(request, receipt);
  expect(result.costUsd).toBe(0.5);
  expect(result.costExceeded).toBe(true);
});

it('fails closed when the endpoint has no usable price evidence', async () => {
  const fetchMock = fetcher({
    endpoints: {
      data: {
        endpoints: [
          {
            tag: 'alibaba',
            context_length: 128000,
            pricing: { prompt: '0.000001' },
            supported_parameters: [
              'response_format',
              'structured_outputs',
              'reasoning',
            ],
          },
        ],
      },
    },
  });
  vi.stubGlobal('fetch', fetchMock);
  await expect(prepareRecastReview(input)).rejects.toThrow(
    'Missing model token prices'
  );
  expect(
    fetchMock.mock.calls.some(([url]) =>
      String(url).includes('/chat/completions')
    )
  ).toBe(false);
});

it('recovers a saved receipt without touching the provider again', async () => {
  const fetchMock = fetcher();
  vi.stubGlobal('fetch', fetchMock);
  const request = await prepareRecastReview(input);
  const receipt = await sendRecastReview(request);
  fetchMock.mockClear();
  const first = parseRecastReviewReceipt(request, receipt);
  const second = parseRecastReviewReceipt(request, receipt);
  expect(second).toEqual(first);
  expect(fetchMock).not.toHaveBeenCalled();
});

it('rejects unreadable media before any catalog or inference request', async () => {
  const fetchMock = vi.fn(
    async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(null, { status: 404 })
  );
  vi.stubGlobal('fetch', fetchMock);
  await expect(prepareRecastReview(input)).rejects.toMatchObject({
    unknown: false,
  });
  expect(
    fetchMock.mock.calls.some(([url]) => String(url).endsWith('/models'))
  ).toBe(false);
});

it('does not call a provider without a server key', async () => {
  delete process.env.OPENROUTER_API_KEY;
  const fetchMock = fetcher();
  vi.stubGlobal('fetch', fetchMock);
  await expect(prepareRecastReview(input)).rejects.toMatchObject({
    unknown: false,
  });
  expect(fetchMock).not.toHaveBeenCalled();
});

it('keeps the actual provider schema echo invalid and classifies it as unusable', async () => {
  const fetchMock = fetcher();
  vi.stubGlobal('fetch', fetchMock);
  const request = await prepareRecastReview(input);
  const receipt = echoReceipt as {
    httpStatus: number;
    body: unknown;
    at: string;
  };
  expect(recastReviewReceiptCostUsd(receipt)).toBeCloseTo(0.00139125, 10);
  expect(() => parseRecastReviewReceipt(request, receipt)).toThrowError(
    expect.objectContaining({ kind: 'unusable_report', unknown: true })
  );
  // The echo is an array containing the report schema, not observations.
  const content = (
    receipt.body as {
      choices: Array<{ message: { content: string } }>;
    }
  ).choices[0].message.content;
  expect(Array.isArray(JSON.parse(content))).toBe(true);
  expect(() => RecastReviewReport.parse(JSON.parse(content))).toThrow();
});

it('keeps provider errors and inaccessible media outside the retryable class', async () => {
  const fetchMock = fetcher();
  vi.stubGlobal('fetch', fetchMock);
  const request = await prepareRecastReview(input);
  expect(() =>
    parseRecastReviewReceipt(request, {
      httpStatus: 500,
      body: { error: 'provider failed' },
      at: '2026-10-20T00:00:00.000Z',
    })
  ).toThrowError(expect.objectContaining({ kind: 'provider_error' }));
  expect(() =>
    parseRecastReviewReceipt(request, {
      httpStatus: 200,
      body: {
        id: 'gen-no-media',
        choices: [
          {
            message: {
              content: JSON.stringify({ ...report, accessedMedia: false }),
            },
          },
        ],
        usage: { cost: 0.004 },
      },
      at: '2026-10-20T00:00:00.000Z',
    })
  ).toThrowError(expect.objectContaining({ kind: 'media_inaccessible' }));
});

it('requires JSON output support from both validated reviewers', () => {
  const schema = RecastReviewReport;
  expect(
    reviewResponseFormatFor(
      {
        tag: 'alibaba',
        supported_parameters: ['response_format', 'structured_outputs'],
      },
      'director_reference_review',
      schema
    )
  ).toEqual({ type: 'json_object' });
  expect(
    reviewResponseFormatFor(
      {
        tag: 'google-ai-studio',
        supported_parameters: ['response_format', 'structured_outputs'],
      },
      'director_reference_review',
      schema
    )
  ).toEqual({ type: 'json_object' });
  expect(() =>
    reviewResponseFormatFor(
      { tag: 'alibaba', supported_parameters: ['structured_outputs'] },
      'director_reference_review',
      schema
    )
  ).toThrow('JSON output support');
});

it('fails closed before inference when the pinned reviewer lacks JSON mode', async () => {
  const fetchMock = fetcher({
    endpoints: {
      data: {
        endpoints: [
          {
            tag: 'alibaba',
            context_length: 128000,
            pricing: {
              prompt: '0.000001',
              completion: '0.000002',
              request: '0',
              image: '0',
            },
            supported_parameters: ['structured_outputs'],
          },
        ],
      },
    },
  });
  vi.stubGlobal('fetch', fetchMock);
  await expect(prepareRecastReview(input)).rejects.toThrow(
    'JSON output support'
  );
  expect(
    fetchMock.mock.calls.some(([url]) =>
      String(url).includes('/chat/completions')
    )
  ).toBe(false);
});

it('reports no cost for an invalid receipt price instead of guessing', () => {
  const price = (cost: unknown) =>
    recastReviewReceiptCostUsd({
      httpStatus: 200,
      body: { id: 'x', usage: { cost } },
      at: '2026-10-20T00:00:00.000Z',
    });
  for (const invalid of [
    false,
    true,
    [],
    [0.001],
    {},
    { amount: 1 },
    '',
    '   ',
    'not-a-number',
    '1,000',
    null,
    undefined,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    -1,
    -0.001,
  ])
    expect(
      price(invalid),
      `expected ${JSON.stringify(invalid)} to be invalid`
    ).toBeNull();
  expect(price(0)).toBe(0);
  expect(price(0.00139125)).toBeCloseTo(0.00139125, 10);
  expect(price('0')).toBe(0);
  expect(price(' 0.5 ')).toBeCloseTo(0.5, 10);
  expect(price('1e-3')).toBeCloseTo(0.001, 10);
});
