import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/** The browser tab's title for this page ("Reset password · Sticial Studio"). */
export const metadata: Metadata = { title: 'Reset password' };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
