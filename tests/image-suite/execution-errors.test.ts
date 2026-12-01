import { describe, expect, it } from 'vitest';

import {
  EXECUTION_ERROR_COPY,
  executionErrorCopy,
  LIKENESS_REFUSAL_COPY,
} from '@/shared/blocks/image-suite/execution-errors';


describe('executionErrorCopy · likeness refusal', () => {
  it('likeness providerMessage → dedicated copy regardless of errorCode', () => {
    const msg = 'fal result 422: likenesses of real people';
    expect(executionErrorCopy('PROVIDER_REFUSED', msg)).toBe(LIKENESS_REFUSAL_COPY);
    expect(executionErrorCopy('PROVIDER_FAILED', msg)).toBe(LIKENESS_REFUSAL_COPY);
  });
  it('other/null providerMessage keeps original copy', () => {
    expect(executionErrorCopy('PROVIDER_REFUSED', 'flagged by moderation')).toBe(
      EXECUTION_ERROR_COPY.PROVIDER_REFUSED
    );
    expect(executionErrorCopy('PROVIDER_REFUSED', null)).toBe(
      EXECUTION_ERROR_COPY.PROVIDER_REFUSED
    );
  });
});
