/**
 * The pages visited in this window, for the Back button.
 *
 * The browser cannot tell us where an in-app navigation came from (document.referrer stays empty
 * for client-side routing, and in the desktop app always), so Back used to fall back to the
 * Dashboard. This keeps our own trail in sessionStorage instead: one entry per page, with its
 * query string.
 */

const STORAGE_KEY = 'sticial:nav-trail';
const MAX_ENTRIES = 50;

/** Pages that only redirect, or that make no sense to go back to once signed in. */
const SKIPPED_PREFIXES = ['/projects/select-board', '/projects/start', '/login', '/register', '/auth', '/forgot-password', '/reset-password'];

function readTrail(): string[] {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : [];
  } catch {
    return [];
  }
}

function writeTrail(trail: string[]) {
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(trail.slice(-MAX_ENTRIES)));
  } catch {
    // Storage can be blocked; Back then falls back to its default page.
  }
}

function pathOf(entry: string) {
  return entry.split('?')[0];
}

/** Called on every page change. */
export function recordVisit(entry: string) {
  if (SKIPPED_PREFIXES.some((prefix) => pathOf(entry) === prefix || pathOf(entry).startsWith(`${prefix}/`))) {
    return;
  }
  const trail = readTrail();
  const last = trail[trail.length - 1];
  if (last !== undefined && pathOf(last) === pathOf(entry)) {
    trail[trail.length - 1] = entry;
  } else {
    trail.push(entry);
  }
  writeTrail(trail);
}

/**
 * Forgets the current page and returns the one before it, or null when there is none (the app was
 * opened on this page). The caller navigates there; `recordVisit` then sees it is already last.
 */
export function popToPreviousPage(currentPath: string): string | null {
  const trail = readTrail();
  while (trail.length > 0 && pathOf(trail[trail.length - 1]) === currentPath) {
    trail.pop();
  }
  const previous = trail[trail.length - 1] ?? null;
  writeTrail(trail);
  return previous;
}
