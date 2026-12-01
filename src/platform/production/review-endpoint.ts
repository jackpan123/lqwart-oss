import { z } from 'zod';

/**
 * Validated OpenRouter endpoint pricing used by every durable model review.
 *
 * A review may not guess a flat dollar reservation or let OpenRouter pick a
 * fallback provider: the reservation must cover the worst case from the
 * catalog, and the request must be pinned to the validated provider with a
 * matching `max_price` ceiling. Production review and reference recasting share
 * this module so the two review paths cannot drift apart.
 */

export const REVIEW_PROVIDER_TAGS = {
  primary: 'alibaba',
  secondary: 'google-ai-studio',
} as const;
export type ReviewProviderPhase = keyof typeof REVIEW_PROVIDER_TAGS;

const base = () =>
  (process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').replace(
    /\/$/,
    ''
  );

export async function fetchReviewModelEntry(
  model: string
): Promise<Record<string, any>> {
  const catalog = await fetch(`${base()}/models`, {
    signal: AbortSignal.timeout(15000),
  }).then((response) => response.json());
  const entry = catalog.data?.find((value: any) => value.id === model);
  if (!entry)
    throw new Error('The review model is not in the validated catalog');
  return entry;
}

export async function fetchReviewEndpoints(
  model: string
): Promise<Array<Record<string, any>>> {
  const body = await fetch(`${base()}/models/${model}/endpoints`, {
    signal: AbortSignal.timeout(15000),
  }).then((response) => response.json());
  const endpoints = body.data?.endpoints;
  if (!Array.isArray(endpoints) || endpoints.length === 0)
    throw new Error('The validated native review endpoint is unavailable');
  return endpoints;
}

export function pinnedReviewEndpoint(
  endpoints: Array<Record<string, any>>,
  phase: ReviewProviderPhase
) {
  const tag = REVIEW_PROVIDER_TAGS[phase];
  const endpoint = endpoints.find((value) => value.tag === tag);
  if (!endpoint)
    throw new Error('The validated native review endpoint is unavailable');
  return { tag, endpoint };
}

export function assertReviewMediaSupport(
  entry: Record<string, any>,
  required: string[]
) {
  if (
    !required.every((modality) =>
      entry.architecture?.input_modalities?.includes(modality)
    )
  )
    throw new Error('The review model lacks required native media inputs');
}

/** Reserve the entire possible input context plus the requested output ceiling.
 * Unsupported/unknown positive pricing components fail closed before charging. */
export function maximumReviewCost(model: any, maxTokens: number): number {
  const allowed = new Set([
    'prompt',
    'completion',
    'image',
    'audio',
    'internal_reasoning',
    'input_cache_read',
    'input_cache_write',
    'input_audio_cache',
    'discount',
    'web_search',
    'audio_output',
    'request',
  ]);
  if (!Number.isFinite(model?.context_length) || model.context_length <= 0)
    throw new Error('Missing model context limit');
  for (const [key, value] of Object.entries(model.pricing ?? {})) {
    if (
      !Number.isFinite(Number(value)) ||
      Number(value) < 0 ||
      (!allowed.has(key) && Number(value) > 0)
    )
      throw new Error('Unsupported model pricing');
  }
  const p = model.pricing;
  if (!(Number(p?.prompt) > 0) || !(Number(p?.completion) > 0))
    throw new Error('Missing model token prices');
  const inputRate = Math.max(
    ...[
      'prompt',
      'image',
      'audio',
      'input_cache_read',
      'input_cache_write',
      'input_audio_cache',
    ].map((k) => Number(p[k] ?? 0))
  );
  const outputRate = Math.max(
    Number(p.completion),
    Number(p.internal_reasoning ?? 0)
  );
  return (
    Math.ceil(
      (model.context_length * inputRate +
        maxTokens * outputRate +
        Number(p.request ?? 0)) *
        1e6
    ) / 1e6
  );
}

/** Endpoints observed to echo a strict `json_schema` back as content instead of
 * producing observations. They keep native media, the pinned provider and the
 * price ceiling, but use the explicit validated JSON-object mode; the full
 * strict report is still validated locally from the receipt. */
const JSON_OBJECT_REVIEW_TAGS = new Set(['google-ai-studio', 'alibaba']);

export function reviewResponseFormatFor(
  endpoint: { supported_parameters?: string[]; tag?: string },
  name: string,
  schema: z.ZodType
) {
  if (endpoint.tag && JSON_OBJECT_REVIEW_TAGS.has(endpoint.tag)) {
    if (!endpoint.supported_parameters?.includes('response_format'))
      throw new Error('The pinned review endpoint lacks JSON output support');
    return { type: 'json_object' as const };
  }
  if (
    !['response_format', 'structured_outputs'].every((parameter) =>
      endpoint.supported_parameters?.includes(parameter)
    )
  )
    throw new Error(
      'The pinned review endpoint lacks structured output support'
    );
  const jsonSchema = z.toJSONSchema(schema) as Record<string, unknown>;
  delete jsonSchema.$schema;
  return {
    type: 'json_schema' as const,
    json_schema: { name, strict: true, schema: jsonSchema },
  };
}

/** Pinned provider: no fallbacks, required parameters, and a hard price ceiling
 * derived from the same validated endpoint the reservation was computed from. */
export function reviewProviderPinning(
  endpoint: Record<string, any>,
  tag: string
) {
  return {
    only: [tag],
    order: [tag],
    allow_fallbacks: false as const,
    require_parameters: true as const,
    max_price: {
      prompt: Number(endpoint.pricing.prompt) * 1e6,
      completion: Number(endpoint.pricing.completion) * 1e6,
      request: Number(endpoint.pricing.request ?? 0),
      image: Number(endpoint.pricing.image ?? 0),
    },
  };
}
