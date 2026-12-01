/** Retry only pre-provider transient holds; completed model/tool work is never replayed. */
function retryDelay(response: Response, body: unknown): number | null {
  if (response.status !== 402 || !body || typeof body !== 'object') return null;
  const error = (
    body as {
      error?: {
        metadata?: {
          reason?: string;
          limit_source?: string;
          headers?: Record<string, string>;
        };
      };
    }
  ).error;
  if (
    error?.metadata?.limit_source !== 'openrouter_in_flight_budget' ||
    error.metadata.reason !== 'in_flight_budget_exhausted'
  )
    return null;
  const hint =
    response.headers.get('retry-after') ??
    error.metadata.headers?.['Retry-After'];
  if (!hint) return null;
  const seconds = Number(hint);
  const delay = Number.isFinite(seconds)
    ? seconds * 1000
    : Date.parse(hint) - Date.now();
  return Number.isFinite(delay) && delay > 0 && delay <= 180_000 ? delay : null;
}

export function waitForDirectorUpstream(
  ms: number,
  signal: AbortSignal
): Promise<void> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const finish = () => {
      signal.removeEventListener('abort', cancel);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    const cancel = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      reject(signal.reason ?? new Error('aborted'));
    };
    signal.addEventListener('abort', cancel, { once: true });
  });
}

export function directorUpstreamFetch(options: {
  signal: AbortSignal;
  deadline: number;
  onWaiting: (seconds: number) => Promise<void>;
  fetchImpl?: typeof fetch;
  wait?: typeof waitForDirectorUpstream;
}): typeof fetch {
  const fetchImpl = options.fetchImpl ?? fetch;
  const wait = options.wait ?? waitForDirectorUpstream;
  return async (input, init) => {
    const original = new Request(input, init);
    const signal = AbortSignal.any([options.signal, original.signal]);
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted();
      const response = await fetchImpl(original.clone(), { signal });
      if (response.status !== 402 || attempt >= 2) return response;
      let body: unknown;
      try {
        body = await response.clone().json();
      } catch {
        return response;
      }
      const delay = retryDelay(response, body);
      if (delay === null || Date.now() + delay + 30_000 >= options.deadline)
        return response;
      await options.onWaiting(Math.ceil(delay / 1000));
      signal.throwIfAborted();
      await wait(delay, signal);
    }
  };
}
