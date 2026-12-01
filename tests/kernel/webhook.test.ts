import {
  parseOpenRouterEvent,
  parseSignatureHeader,
  signOpenRouterPayload,
  verifyOpenRouterSignature,
} from '@/platform/kernel/webhook';
import { describe, expect, it } from 'vitest';

const SECRET = 'whsec_testsecret';
const BODY = JSON.stringify({
  type: 'video.generation.completed',
  data: { id: 'task-1', status: 'completed' },
});

describe('OpenRouter webhook signature (ADR 0002 S7)', () => {
  it('verifies a correctly signed payload', async () => {
    const ts = Math.floor(Date.now() / 1000);
    const header = await signOpenRouterPayload(BODY, SECRET, ts);
    expect(
      await verifyOpenRouterSignature({ header, rawBody: BODY, secret: SECRET })
    ).toBe(true);
  });

  it('rejects a tampered body', async () => {
    const ts = Math.floor(Date.now() / 1000);
    const header = await signOpenRouterPayload(BODY, SECRET, ts);
    expect(
      await verifyOpenRouterSignature({
        header,
        rawBody: BODY.replace('completed', 'succeeded'),
        secret: SECRET,
      })
    ).toBe(false);
  });

  it('rejects the wrong secret', async () => {
    const ts = Math.floor(Date.now() / 1000);
    const header = await signOpenRouterPayload(BODY, 'whsec_other', ts);
    expect(
      await verifyOpenRouterSignature({ header, rawBody: BODY, secret: SECRET })
    ).toBe(false);
  });

  it('rejects timestamps outside the 5-minute replay window', async () => {
    const stale = Math.floor(Date.now() / 1000) - 6 * 60;
    const header = await signOpenRouterPayload(BODY, SECRET, stale);
    expect(
      await verifyOpenRouterSignature({ header, rawBody: BODY, secret: SECRET })
    ).toBe(false);
  });

  it('rejects malformed headers without throwing', async () => {
    for (const header of [null, '', 'v1=abc', 't=abc,v1=zz', 't=123']) {
      expect(
        await verifyOpenRouterSignature({
          header,
          rawBody: BODY,
          secret: SECRET,
        })
      ).toBe(false);
    }
  });

  it('parses the t/v1 header shape', () => {
    expect(parseSignatureHeader('t=1234567890,v1=a1b2c3')).toEqual({
      timestamp: 1234567890,
      v1: 'a1b2c3',
    });
  });
});

describe('OpenRouter webhook event parsing', () => {
  it('normalizes a completed event and prefers the idempotency header', () => {
    const event = parseOpenRouterEvent(BODY, 'task-1-completed');
    expect(event).toEqual({
      eventType: 'video.generation.completed',
      providerTaskId: 'task-1',
      status: 'completed',
      dedupKey: 'task-1-completed',
    });
  });

  it('derives the dedup key when the header is absent', () => {
    expect(parseOpenRouterEvent(BODY, null)?.dedupKey).toBe('task-1-completed');
  });

  it('returns null for junk payloads instead of throwing', () => {
    expect(parseOpenRouterEvent('not json', null)).toBeNull();
    expect(parseOpenRouterEvent('{"type":"other.event"}', null)).toBeNull();
  });
});
