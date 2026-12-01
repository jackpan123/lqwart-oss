'use server';

import { headers } from 'next/headers';

/** Best-effort client IP from proxy headers (Cloudflare first). */
export async function getClientIp(): Promise<string> {
  const h = await headers();
  const forwarded = h.get('x-forwarded-for')?.split(',')[0]?.trim();
  return h.get('cf-connecting-ip') || h.get('x-real-ip') || forwarded || '127.0.0.1';
}
