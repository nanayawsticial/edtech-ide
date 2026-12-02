"use client";

import { create } from "zustand";

/**
 * Connects the block editor and the Arduino Uno simulator so the running block lights up
 * (see lib/blockly/blockTrace.ts).
 */
interface BlockTraceState {
  /** The program the blocks made, as shown and saved. */
  sourceCode: string | null;
  /** The same program with block numbers written to GPIOR0/GPIOR1, for the simulator only. */
  tracedCode: string | null;
  blockIds: string[];
  /** Block ids of the program that is running in the simulator (set when it starts). */
  runningBlockIds: string[];
  /** The block running now, or null. */
  runningBlockId: string | null;
  setProgram: (sourceCode: string, tracedCode: string, blockIds: string[]) => void;
  clearProgram: () => void;
  /** Called when a simulation starts with the traced program. */
  startRun: (blockIds: string[]) => void;
  /** Called with the number the simulator reported (0 or null: none). */
  setRunningMarker: (marker: number | null) => void;
  stopRun: () => void;
}

export const useBlockTraceStore = create<BlockTraceState>()((set, get) => ({
  sourceCode: null,
  tracedCode: null,
  blockIds: [],
  runningBlockIds: [],
  runningBlockId: null,
  setProgram: (sourceCode, tracedCode, blockIds) => set({ sourceCode, tracedCode, blockIds }),
  clearProgram: () => set({ sourceCode: null, tracedCode: null, blockIds: [] }),
  startRun: (blockIds) => set({ runningBlockIds: blockIds, runningBlockId: null }),
  setRunningMarker: (marker) => {
    const id = marker ? get().runningBlockIds[marker - 1] ?? null : null;
    if (id !== get().runningBlockId) set({ runningBlockId: id });
  },
  stopRun: () => set({ runningBlockIds: [], runningBlockId: null }),
}));
