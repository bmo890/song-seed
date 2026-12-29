jest.mock("@react-native-async-storage/async-storage", () =>
    require("@react-native-async-storage/async-storage/jest/async-storage-mock")
);

import { createStore } from "zustand/vanilla";
import { createPlayerSlice, type PlayerSlice } from "../playerSlice";
import { usePlayerViewPrefsStore } from "../usePlayerViewPrefsStore";

const q = (n: number) => ({ ideaId: `idea-${n}`, clipId: `clip-${n}` });

describe("the player sheet's two faces", () => {
    beforeEach(() => usePlayerViewPrefsStore.setState({ lastView: "tools" }));

    it("only ever has one of them open", () => {
        const store = createStore<PlayerSlice>()(createPlayerSlice);
        store.getState().setListeningOpen(true);
        expect(store.getState()).toMatchObject({ isListeningOpen: true, isPlayerScreenMounted: false });

        store.getState().setPlayerScreenMounted(true);
        expect(store.getState()).toMatchObject({ isListeningOpen: false, isPlayerScreenMounted: true });

        store.getState().setListeningOpen(true);
        expect(store.getState()).toMatchObject({ isListeningOpen: true, isPlayerScreenMounted: false });

        // The full player closing says nothing about the listening page.
        store.getState().setPlayerScreenMounted(false);
        expect(store.getState().isListeningOpen).toBe(true);
    });

    it("opens a new queue in the tools unless the caller asks for the listening page", () => {
        const store = createStore<PlayerSlice>()(createPlayerSlice);
        store.getState().setPlayerQueueForScreen([q(1), q(2)], 0, true, "listening");
        expect(store.getState()).toMatchObject({ isListeningOpen: true, isPlayerScreenMounted: false });

        store.getState().setPlayerQueueForScreen([q(1)], 0, true);
        expect(store.getState()).toMatchObject({ isListeningOpen: false, isPlayerScreenMounted: true });
    });

    it("falls back to the tools when what was saved makes no sense", () => {
        const merge = usePlayerViewPrefsStore.persist.getOptions().merge!;
        const current = usePlayerViewPrefsStore.getState();
        expect(merge({ lastView: "x" }, current).lastView).toBe("tools");
        expect(merge(undefined, current).lastView).toBe("tools");
        expect(merge({ lastView: "listening" }, current).lastView).toBe("listening");
    });
});
