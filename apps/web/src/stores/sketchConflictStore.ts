import { create } from 'zustand';
import type { EntryPointConflict } from '@/lib/projects/sketchEntryPoints';

/** Two files in the open sketch that both define setup()/loop(): shown by SketchConflictDialog. */
export interface SketchConflict {
  conflicts: EntryPointConflict[];
  /** The sketch's main file. */
  entryPath: string | null;
  /** The other files that hold a whole program, to move into sketches of their own. */
  extraPaths: string[];
}

interface SketchConflictStore {
  conflict: SketchConflict | null;
  show: (conflict: SketchConflict) => void;
  close: () => void;
}

export const useSketchConflictStore = create<SketchConflictStore>((set) => ({
  conflict: null,
  show: (conflict) => set({ conflict }),
  close: () => set({ conflict: null }),
}));
