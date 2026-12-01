import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/** The browser tab's title for this page ("Signing in · Sticial Studio"). */
export const metadata: Metadata = { title: 'Signing in' };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
