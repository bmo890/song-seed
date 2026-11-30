import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

/**
 * The recorder opens a sketch's lyrics by default (founder, 2026-11-30: a tester
 * never found the folded row). Folding them is remembered for that sketch, so a
 * writer who records it without the words is not asked twice. A convenience of
 * this phone, never carried by a backup.
 */
const MAX_REMEMBERED = 400;

type RecorderLyricsPrefs = {
  /** Sketches whose lyrics were folded in the recorder, newest last. */
  foldedIdeaIds: string[];
  setFolded: (ideaId: string, folded: boolean) => void;
};

export const useRecorderLyricsPrefsStore = create<RecorderLyricsPrefs>()(
  persist(
    (set) => ({
      foldedIdeaIds: [],
      setFolded: (ideaId, folded) =>
        set((state) => {
          const rest = state.foldedIdeaIds.filter((id) => id !== ideaId);
          if (!folded) return rest.length === state.foldedIdeaIds.length ? state : { foldedIdeaIds: rest };
          return { foldedIdeaIds: [...rest, ideaId].slice(-MAX_REMEMBERED) };
        }),
    }),
    {
      name: "songnook-recorder-lyrics-prefs",
      version: 1,
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({ foldedIdeaIds: state.foldedIdeaIds }),
      merge: (persisted, current) => {
        const saved = persisted as Partial<RecorderLyricsPrefs> | undefined;
        const ids = Array.isArray(saved?.foldedIdeaIds)
          ? saved!.foldedIdeaIds.filter((id): id is string => typeof id === "string")
          : [];
        return { ...current, foldedIdeaIds: ids.slice(-MAX_REMEMBERED) };
      },
    }
  )
);
