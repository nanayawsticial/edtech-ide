import { create } from 'zustand';

/** Bumped when the saved sketches change outside a save (a file moved into a sketch of its own). */
interface SketchListStore {
  revision: number;
  bump: () => void;
}

export const useSketchListStore = create<SketchListStore>((set) => ({
  revision: 0,
  bump: () => set((state) => ({ revision: state.revision + 1 })),
}));
