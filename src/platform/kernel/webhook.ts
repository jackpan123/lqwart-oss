/**
 * OpenRouter webhook verification + event normalization (ADR 0002 §2.2 S7).
 *
 * Header: `X-OpenRouter-Signature: t=<unix_ts>,v1=<hex hmac>`
 * Signed payload: `"{timestamp},{raw_request_body}"`, HMAC-SHA256 keyed by
 * the workspace signing secret (whsec_…). Verification uses
 * crypto.subtle.verify (constant-time); timestamps older than the tolerance
 * are rejected (replay window). Dedup key: `X-OpenRouter-Idempotency-Key`
 * = `<job_id>-<status>` -> webhook_inbox UNIQUE(provider, provider_event_id).
 */
import { z } from 'zod';

const SIGNATURE_TOLERANCE_MS = 5 * 60_000;

export interface ParsedSignatureHeader {
  timestamp: number;
  v1: string;
}

export function parseSignatureHeader(
  header: string | null
): ParsedSignatureHeader | null {
  if (!header) return null;
  const parts = new Map(
    header.split(',').map((piece) => {
      const idx = piece.indexOf('=');
      return [piece.slice(0, idx).trim(), piece.slice(idx + 1).trim()] as const;
    })
  );
  const t = Number(parts.get('t'));
  const v1 = parts.get('v1');
  if (!Number.isFinite(t) || !v1 || !/^[0-9a-f]+$/i.test(v1)) return null;
  return { timestamp: t, v1 };
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  // Explicit ArrayBuffer backing: crypto.subtle.verify's BufferSource type
  // rejects Uint8Array<ArrayBufferLike> under the DOM lib.
  const bytes = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export async function verifyOpenRouterSignature(opts: {
  header: string | null;
  rawBody: string;
  secret: string;
  nowMs?: number;
  toleranceMs?: number;
}): Promise<boolean> {
  const parsed = parseSignatureHeader(opts.header);
  if (!parsed || parsed.v1.length % 2 !== 0) return false;

  const nowMs = opts.nowMs ?? Date.now();
  const ageMs = Math.abs(nowMs - parsed.timestamp * 1000);
  if (ageMs > (opts.toleranceMs ?? SIGNATURE_TOLERANCE_MS)) return false;

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(opts.secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify']
  );
  const signedPayload = `${parsed.timestamp},${opts.rawBody}`;
  return crypto.subtle.verify(
    'HMAC',
    key,
    hexToBytes(parsed.v1),
    encoder.encode(signedPayload)
  );
}

/** Test/tooling helper: produce a valid header for a body + secret. */
export async function signOpenRouterPayload(
  rawBody: string,
  secret: string,
  timestampSeconds: number
): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(`${timestampSeconds},${rawBody}`)
  );
  const hex = Array.from(new Uint8Array(mac))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `t=${timestampSeconds},v1=${hex}`;
}

const eventSchema = z.object({
  type: z.enum([
    'video.generation.completed',
    'video.generation.failed',
    'video.generation.cancelled',
    'video.generation.expired',
  ]),
  created_at: z.string().optional(),
  data: z.object({
    id: z.string(),
    status: z.string(),
    error: z.unknown().optional(),
  }),
});

export interface NormalizedWebhookEvent {
  eventType: string;
  providerTaskId: string;
  status: string;
  /** `<job_id>-<status>` fallback when the idempotency header is absent. */
  dedupKey: string;
}

export function parseOpenRouterEvent(
  rawBody: string,
  idempotencyHeader: string | null
): NormalizedWebhookEvent | null {
  let json: unknown;
  try {
    json = JSON.parse(rawBody);
  } catch {
    return null;
  }
  const parsed = eventSchema.safeParse(json);
  if (!parsed.success) return null;
  return {
    eventType: parsed.data.type,
    providerTaskId: parsed.data.data.id,
    status: parsed.data.data.status,
    dedupKey:
      idempotencyHeader ?? `${parsed.data.data.id}-${parsed.data.data.status}`,
  };
}
