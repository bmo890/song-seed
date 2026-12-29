/**
 * The photo sheet's one open request: the player, a sketch's page, a collection's page
 * and their menus all open the same sheet (common/IdeaPhotoSheet), for an idea's photo
 * or a collection's cover. Transient, never persisted.
 */
import { create } from "zustand";

/** What wears the photo: an idea, or a collection (its cover). */
export type PhotoTarget = { kind: "idea" | "collection"; id: string };

type IdeaPhotoStore = {
  target: PhotoTarget | null;
  /** Bumps per open so the host mounts a fresh sheet for the same target twice. */
  seq: number;
  open: (target: PhotoTarget) => void;
  close: () => void;
};

export const useIdeaPhotoStore = create<IdeaPhotoStore>((set) => ({
  target: null,
  seq: 0,
  open: (target) => set((state) => ({ target, seq: state.seq + 1 })),
  close: () => set({ target: null }),
}));
