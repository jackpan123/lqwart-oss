import type { ReactNode } from 'react';

/** Bare centred shell for the sign-in popup pages. */
export default function OAuthLayout({ children }: { children: ReactNode }) {
  return <main className="grid h-dvh w-full place-items-center">{children}</main>;
}
