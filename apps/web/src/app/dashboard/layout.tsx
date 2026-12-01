import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/** The browser tab's title for this page ("Dashboard · Sticial Studio"). */
export const metadata: Metadata = { title: 'Dashboard' };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
