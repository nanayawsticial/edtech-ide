"use client";

import { useEffect, useState } from 'react';
import { desktopInvoke, isDesktopApp } from './runtime';

/**
 * The app's version, e.g. "0.2.14": the installed desktop app's own version (set from the release
 * tag when it is built), or the web build's NEXT_PUBLIC_APP_VERSION when one is set. Null while
 * unknown, so callers can leave it out.
 */
export function useAppVersion(): string | null {
  const [version, setVersion] = useState<string | null>(process.env.NEXT_PUBLIC_APP_VERSION || null);

  useEffect(() => {
    if (!isDesktopApp()) return;
    let cancelled = false;
    desktopInvoke<string>('app_version')
      .then((value) => {
        if (!cancelled && value) setVersion(value);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  return version;
}
