'use client';

import { useEffect, useRef } from 'react';

export type StudioFormDraft = {
  formId: string;
  values: Record<string, unknown>;
};

/** Optional shared-form output. Ordinary Suite hosts do not subscribe. */
export function useFormDraftPublisher(
  draft: StudioFormDraft | null,
  onDraftChange?: (draft: StudioFormDraft) => void
) {
  const callback = useRef(onDraftChange);
  callback.current = onDraftChange;
  const serialized = onDraftChange && draft ? JSON.stringify(draft) : null;
  useEffect(() => {
    if (serialized)
      callback.current?.(JSON.parse(serialized) as StudioFormDraft);
  }, [serialized]);
}
