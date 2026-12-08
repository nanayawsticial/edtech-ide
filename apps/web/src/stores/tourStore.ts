"use client";

import { useEffect } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/** The guided tours, one per workspace. */
export type TourId = "blocks" | "text" | "circuit";

interface TourStoreState {
  /** The welcome card on the home page was answered or closed. */
  welcomeDone: boolean;
  /** Tours already finished or skipped; each runs on its own only the first time. */
  seen: Partial<Record<TourId, true>>;
  /** The tour on screen now (not saved). */
  active: TourId | null;
  hasHydrated: boolean;
}

interface TourStoreActions {
  finishWelcome: () => void;
  startTour: (id: TourId) => void;
  /** Ends the tour on screen and marks it seen, whether it was finished or skipped. */
  endTour: () => void;
}

export const useTourStore = create<TourStoreState & TourStoreActions>()(
  persist(
    (set, get) => ({
      welcomeDone: false,
      seen: {},
      active: null,
      hasHydrated: false,
      finishWelcome: () => set({ welcomeDone: true }),
      startTour: (id) => set({ active: id }),
      endTour: () => {
        const { active, seen } = get();
        set({ active: null, seen: active ? { ...seen, [active]: true } : seen });
      },
    }),
    {
      name: "edtech:tour",
      storage: createJSONStorage(() => window.localStorage),
      // Loaded after the first render (useTourHydration), so the page matches the server's.
      skipHydration: true,
      partialize: (state) => ({ welcomeDone: state.welcomeDone, seen: state.seen }),
      onRehydrateStorage: () => () => {
        useTourStore.setState({ hasHydrated: true });
      },
    },
  ),
);

/** Loads the saved tour state once the page is on screen. */
export function useTourHydration() {
  useEffect(() => {
    if (!useTourStore.persist.hasHydrated()) void useTourStore.persist.rehydrate();
  }, []);
}
