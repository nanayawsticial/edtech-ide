/**
 * Whole-app zoom in the desktop app, like Arduino IDE: Ctrl + / Ctrl − / Ctrl 0 and Ctrl + mouse
 * wheel scale everything (buttons, panels, code). The level is remembered on this computer.
 *
 * In a browser nothing is needed: the browser's own page zoom already does this (and remembers
 * it per site), so these keys are left to it.
 *
 * A pinch or Ctrl + wheel over the block or circuit canvas zooms only that canvas: those canvases
 * handle the wheel first and mark it handled (preventDefault), and it is then ignored here.
 */
import { isDesktopApp } from './runtime';

export const APP_ZOOM_STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const STORAGE_KEY = 'edtech:app-zoom';
/** Touchpad pinches send many small wheel steps; this much movement makes one zoom step. */
const WHEEL_STEP = 60;

type WebviewApi = { setZoom?: (scale: number) => Promise<void> };
type TauriWithWebview = {
  webview?: { getCurrentWebview?: () => WebviewApi };
  core?: { invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
};

function readSavedZoom() {
  try {
    const saved = Number(window.localStorage.getItem(STORAGE_KEY));
    return APP_ZOOM_STEPS.includes(saved) ? saved : 1;
  } catch {
    return 1;
  }
}

async function setWebviewZoom(level: number) {
  const tauri = (window as unknown as { __TAURI__?: TauriWithWebview }).__TAURI__;
  const webview = tauri?.webview?.getCurrentWebview?.();
  if (webview?.setZoom) {
    await webview.setZoom(level);
    return;
  }
  await tauri?.core?.invoke('plugin:webview|set_webview_zoom', { label: 'main', value: level });
}

/**
 * Starts whole-app zoom (desktop app only). `onChange` is told the new level so it can be shown.
 * Returns a function that stops it.
 */
export function installDesktopZoom(onChange: (level: number) => void) {
  if (typeof window === 'undefined' || !isDesktopApp()) return () => undefined;

  let level = readSavedZoom();
  if (level !== 1) void setWebviewZoom(level).catch(() => undefined);

  const apply = (next: number) => {
    if (next === level) return;
    level = next;
    try {
      window.localStorage.setItem(STORAGE_KEY, String(level));
    } catch {
      // Not remembered this time; the zoom still changes.
    }
    void setWebviewZoom(level).catch(() => undefined);
    onChange(level);
  };
  const step = (direction: 1 | -1) => {
    const index = APP_ZOOM_STEPS.indexOf(level);
    const nextIndex = Math.min(APP_ZOOM_STEPS.length - 1, Math.max(0, (index < 0 ? APP_ZOOM_STEPS.indexOf(1) : index) + direction));
    apply(APP_ZOOM_STEPS[nextIndex]);
  };

  const handleKey = (event: KeyboardEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    if (event.key === '+' || event.key === '=' || event.code === 'NumpadAdd') step(1);
    else if (event.key === '-' || event.key === '_' || event.code === 'NumpadSubtract') step(-1);
    else if (event.key === '0' || event.code === 'Numpad0') apply(1);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  let wheelTotal = 0;
  const handleWheel = (event: WheelEvent) => {
    if (!(event.ctrlKey || event.metaKey) || event.defaultPrevented) return;
    event.preventDefault();
    wheelTotal += event.deltaY;
    if (Math.abs(wheelTotal) < WHEEL_STEP) return;
    step(wheelTotal < 0 ? 1 : -1);
    wheelTotal = 0;
  };

  window.addEventListener('keydown', handleKey, { capture: true });
  // Bubble phase on the window: a canvas under the pointer gets the wheel first.
  window.addEventListener('wheel', handleWheel, { passive: false });
  return () => {
    window.removeEventListener('keydown', handleKey, { capture: true });
    window.removeEventListener('wheel', handleWheel);
  };
}
