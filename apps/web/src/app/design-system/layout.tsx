import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/** The browser tab's title for this page ("Design system · Sticial Studio"). */
export const metadata: Metadata = { title: 'Design system' };

/**
 * A reference for developers: shown while developing, not in the released app (desktop or web).
 * A plain message rather than notFound(), which the desktop app's static build would have to render.
 */
export default function Layout({ children }: { children: ReactNode }) {
  if (process.env.NODE_ENV === 'production') {
    return (
      <main style={{ display: 'grid', minHeight: '100vh', placeItems: 'center', padding: 24, textAlign: 'center' }}>
        <p>This page is only available while developing Sticial Studio.</p>
      </main>
    );
  }
  return children;
}
