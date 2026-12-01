import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/** The browser tab's title for this page ("Workspace · Sticial Studio"). */
export const metadata: Metadata = { title: 'Workspace' };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
