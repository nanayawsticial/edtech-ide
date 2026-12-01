import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/** The browser tab's title for this page ("Create account · Sticial Studio"). */
export const metadata: Metadata = { title: 'Create account' };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
