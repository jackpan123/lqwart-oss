'use client';

import { createContext, useContext, type ReactNode } from 'react';

import { useStudioCopy } from './studio-copy';

const SharedFormCopyContext = createContext<(text: string) => string>(
  (text) => text
);
/** Director supplies its display language; tool IDs, saved values and other Suite pages are unchanged. */
export function DirectorFormCopyProvider({
  children,
}: {
  children: ReactNode;
}) {
  const copy = useStudioCopy();
  return (
    <SharedFormCopyContext.Provider value={copy}>
      {children}
    </SharedFormCopyContext.Provider>
  );
}
export function useSharedFormCopy() {
  const copy = useContext(SharedFormCopyContext);
  return <T,>(value: T): T =>
    typeof value === 'string' ? (copy(value) as T) : value;
}
