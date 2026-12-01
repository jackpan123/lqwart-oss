/**
 * JSON envelope used by the app's API routes: `{ code, message, data }`,
 * where code 0 means success and -1 an error.
 */
type Envelope = { code: number; message: string; data?: unknown };

function reply(body: Envelope): Response {
  return Response.json(body);
}

export function respData(data: unknown): Response {
  return reply({ code: 0, message: 'ok', data: data || [] });
}

export function respOk(): Response {
  return reply({ code: 0, message: 'ok' });
}

export function respErr(message: string): Response {
  return reply({ code: -1, message });
}
