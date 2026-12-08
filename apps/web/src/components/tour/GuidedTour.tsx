"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowRight, Check, X } from "lucide-react";
import { useTourHydration, useTourStore, type TourId } from "@/stores/tourStore";
import { TOURS, type TourStep } from "./tours";

type Rect = { top: number; left: number; width: number; height: number };

const EDGE = 12;
const GAP = 14;
const PAD = 6;
/** Waits for the workspace to settle before the tour starts on its own. */
const AUTO_START_DELAY_MS = 1200;

/** The first visible element named `data-tour="<name>"`, trying each comma-separated name in turn. */
function findTarget(names: string): HTMLElement | null {
  const elements = names
    .split(",")
    .flatMap((name) => [...document.querySelectorAll<HTMLElement>(`[data-tour="${name.trim()}"]`)]);
  for (const element of elements) {
    const rect = element.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) continue;
    if (rect.bottom < 0 || rect.right < 0 || rect.top > window.innerHeight || rect.left > window.innerWidth) continue;
    const style = getComputedStyle(element);
    if (style.visibility === "hidden" || style.opacity === "0") continue;
    return element;
  }
  return null;
}

function targetRect(step: TourStep | undefined): Rect | null {
  if (!step?.target) return null;
  const element = findTarget(step.target);
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  // Keep the ring on screen for big targets such as the canvas.
  const top = Math.max(EDGE / 2, rect.top - PAD);
  const left = Math.max(EDGE / 2, rect.left - PAD);
  const bottom = Math.min(window.innerHeight - EDGE / 2, rect.bottom + PAD);
  const right = Math.min(window.innerWidth - EDGE / 2, rect.right + PAD);
  return { top, left, width: right - left, height: bottom - top };
}

function sameRect(a: Rect | null, b: Rect | null) {
  if (!a || !b) return a === b;
  return Math.abs(a.top - b.top) < 0.5 && Math.abs(a.left - b.left) < 0.5 && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;
}

/** Where the card goes: under the target, else above, else beside it, else at the bottom of the screen. */
function placeCard(rect: Rect | null, card: { width: number; height: number }) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const clampX = (x: number) => Math.min(Math.max(EDGE, x), vw - card.width - EDGE);
  const clampY = (y: number) => Math.min(Math.max(EDGE, y), vh - card.height - EDGE);
  if (!rect) return { top: clampY((vh - card.height) / 2), left: clampX((vw - card.width) / 2) };

  const centerX = rect.left + rect.width / 2 - card.width / 2;
  const centerY = rect.top + rect.height / 2 - card.height / 2;
  if (rect.top + rect.height + GAP + card.height <= vh - EDGE) return { top: rect.top + rect.height + GAP, left: clampX(centerX) };
  if (rect.top - GAP - card.height >= EDGE) return { top: rect.top - GAP - card.height, left: clampX(centerX) };
  if (rect.left + rect.width + GAP + card.width <= vw - EDGE) return { top: clampY(centerY), left: rect.left + rect.width + GAP };
  if (rect.left - GAP - card.width >= EDGE) return { top: clampY(centerY), left: rect.left - GAP - card.width };
  // A target that fills the screen (the canvas): the card sits over it, near the bottom.
  return { top: vh - card.height - EDGE * 2, left: clampX((vw - card.width) / 2) };
}

interface GuidedTourProps {
  tourId: TourId;
  /** Start by itself the first time this workspace opens. */
  autoStart?: boolean;
}

/**
 * A short step-by-step tour: it rings one control at a time with a card that says what it does.
 * Steps whose control isn't on screen are left out.
 */
export default function GuidedTour({ tourId, autoStart = true }: GuidedTourProps) {
  useTourHydration();
  const active = useTourStore((state) => state.active);
  const seen = useTourStore((state) => Boolean(state.seen[tourId]));
  const hasHydrated = useTourStore((state) => state.hasHydrated);
  const startTour = useTourStore((state) => state.startTour);
  const endTour = useTourStore((state) => state.endTour);

  const isOpen = active === tourId;
  const [steps, setSteps] = useState<TourStep[]>([]);
  const [index, setIndex] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const [cardSize, setCardSize] = useState({ width: 360, height: 220 });
  const cardRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!autoStart || !hasHydrated || seen || active) return;
    const timer = window.setTimeout(() => {
      if (!useTourStore.getState().active) startTour(tourId);
    }, AUTO_START_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [active, autoStart, hasHydrated, seen, startTour, tourId]);

  // Picks the steps whose controls are on screen when the tour starts.
  useEffect(() => {
    if (!isOpen) return;
    const available = TOURS[tourId].filter((step) => !step.target || findTarget(step.target));
    setSteps(available);
    setIndex(0);
  }, [isOpen, tourId]);

  const step = steps[index] as TourStep | undefined;

  // Follows the target as panels open, the window resizes or the page scrolls.
  useEffect(() => {
    if (!isOpen) return;
    let frame = 0;
    const tick = () => {
      const next = targetRect(step);
      setRect((previous) => (sameRect(previous, next) ? previous : next));
      frame = window.requestAnimationFrame(tick);
    };
    tick();
    return () => window.cancelAnimationFrame(frame);
  }, [isOpen, step]);

  useLayoutEffect(() => {
    const card = cardRef.current;
    if (!card) return;
    const { width, height } = card.getBoundingClientRect();
    setCardSize((previous) => (Math.abs(previous.width - width) < 1 && Math.abs(previous.height - height) < 1 ? previous : { width, height }));
  });

  useEffect(() => {
    if (isOpen) nextRef.current?.focus({ preventScroll: true });
  }, [isOpen, index]);

  const isLast = index >= steps.length - 1;
  // Steps whose control has gone since the tour started (a drawer closed) are passed over.
  const isShown = useCallback((candidate: TourStep) => !candidate.target || Boolean(findTarget(candidate.target)), []);
  const goNext = useCallback(() => {
    let next = index + 1;
    while (next < steps.length && !isShown(steps[next])) next += 1;
    if (next >= steps.length) endTour();
    else setIndex(next);
  }, [endTour, index, isShown, steps]);
  const goBack = useCallback(() => {
    let previous = index - 1;
    while (previous > 0 && !isShown(steps[previous])) previous -= 1;
    setIndex(Math.max(0, previous));
  }, [index, isShown, steps]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        endTour();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        goNext();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        goBack();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [endTour, goBack, goNext, isOpen]);

  if (!isOpen || !step || typeof document === "undefined") return null;

  const position = placeCard(rect, cardSize);
  const titleId = `tour-${tourId}-title`;

  return createPortal(
    <div className="fixed inset-0 z-[1000]" data-guided-tour={tourId}>
      {/* Blocks clicks on the app while the tour is open. */}
      <div className={`absolute inset-0 ${rect ? "" : "bg-slate-950/60"}`} aria-hidden="true" />
      {rect ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute rounded-[12px] ring-2 ring-[color:var(--ui-color-primary)] transition-all duration-200 ease-out"
          style={{ ...rect, boxShadow: "0 0 0 9999px rgba(2, 6, 23, 0.6)" }}
        />
      ) : null}

      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="absolute w-[min(360px,calc(100vw-24px))] rounded-[18px] border border-[color:var(--ui-border-strong)] bg-[color:var(--ui-color-surface)] p-5 text-[var(--ui-color-text)] shadow-[0_28px_70px_-30px_rgba(0,0,0,0.85)] transition-[top,left] duration-200 ease-out"
        style={position}
      >
        <div className="flex items-start justify-between gap-3">
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[var(--ui-color-primary)]">
            Step {index + 1} of {steps.length}
          </p>
          <button
            type="button"
            onClick={endTour}
            aria-label="Close the tour"
            className="-m-1 rounded-[8px] p-1 text-[var(--ui-color-text-soft)] hover:text-[var(--ui-color-text)]"
          >
            <X size={16} />
          </button>
        </div>
        <h2 id={titleId} className="mt-2 text-lg font-bold tracking-[-0.02em]">
          {step.title}
        </h2>
        <p className="mt-1.5 text-[15px] leading-6 text-[var(--ui-color-text-muted)]">{step.body}</p>

        <div className="mt-4 flex items-center gap-1.5" aria-hidden="true">
          {steps.map((_, dot) => (
            <span
              key={dot}
              className={`h-1.5 rounded-full transition-all ${dot === index ? "w-5 bg-[var(--ui-color-primary)]" : "w-1.5 bg-[color:var(--ui-border-strong)]"}`}
            />
          ))}
        </div>

        <div className="mt-4 flex items-center justify-between gap-2">
          {isLast ? (
            <span />
          ) : (
            <button
              type="button"
              onClick={endTour}
              className="rounded-[10px] px-2 py-2 text-sm font-medium text-[var(--ui-color-text-muted)] hover:text-[var(--ui-color-text)]"
            >
              Skip tour
            </button>
          )}
          <div className="flex items-center gap-2">
            {index > 0 ? (
              <button
                type="button"
                onClick={goBack}
                className="flex h-10 items-center gap-1.5 rounded-[10px] border border-[color:var(--ui-border-soft)] px-3 text-sm font-semibold hover:bg-[color:var(--ui-surface-elevated)]"
              >
                <ArrowLeft size={15} /> Back
              </button>
            ) : null}
            <button
              ref={nextRef}
              type="button"
              onClick={goNext}
              className="flex h-10 items-center gap-1.5 rounded-[10px] bg-[color:var(--ui-color-primary-fill)] px-4 text-sm font-semibold text-white hover:opacity-90"
            >
              {isLast ? (
                <>
                  <Check size={15} /> Done
                </>
              ) : (
                <>
                  Next <ArrowRight size={15} />
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
