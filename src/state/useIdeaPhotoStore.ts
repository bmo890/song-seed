/**
 * The photo sheet's one open request: the player, a sketch's page and its menu all
 * open the same sheet (common/IdeaPhotoSheet). Transient, never persisted.
 */
import { create } from "zustand";

type IdeaPhotoStore = {
  ideaId: string | null;
  /** Bumps per open so the host mounts a fresh sheet for the same idea twice. */
  seq: number;
  open: (ideaId: string) => void;
  close: () => void;
};

export const useIdeaPhotoStore = create<IdeaPhotoStore>((set) => ({
  ideaId: null,
  seq: 0,
  open: (ideaId) => set((state) => ({ ideaId, seq: state.seq + 1 })),
  close: () => set({ ideaId: null }),
}));
