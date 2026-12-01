import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/** The browser tab's title for this page ("Opening workspace · Sticial Studio"). */
export const metadata: Metadata = { title: 'Opening workspace' };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
