"use client";

import { create } from "zustand";

/** Why the Pico install dialog opened, so it can say the right first sentence. */
export type PicoInstallReason =
  /** The learner clicked Install MicroPython. */
  | "manual"
  /** The desktop app found the Pico waiting in install mode. */
  | "install-mode"
  /** The browser's port list was closed without a board: a new Pico is not in it. */
  | "not-listed"
  /** Upload got no answer: the Pico has no MicroPython (or a broken one). */
  | "no-answer";

interface PicoInstallState {
  open: boolean;
  reason: PicoInstallReason;
  openDialog: (reason: PicoInstallReason) => void;
  closeDialog: () => void;
}

export const usePicoInstallStore = create<PicoInstallState>((set) => ({
  open: false,
  reason: "manual",
  openDialog: (reason) => set({ open: true, reason }),
  closeDialog: () => set({ open: false }),
}));
