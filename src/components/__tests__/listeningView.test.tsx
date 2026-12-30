jest.mock("@react-native-async-storage/async-storage", () =>
    require("@react-native-async-storage/async-storage/jest/async-storage-mock")
);
const mockControls = {
    playPlayer: jest.fn(async () => undefined),
    pausePlayer: jest.fn(async () => undefined),
    closePlayer: jest.fn(async () => undefined),
    seekTo: jest.fn(async () => undefined),
};
jest.mock("../../hooks/FullPlayerProvider", () => ({ useFullPlayerControls: () => mockControls }));
jest.mock("../../hooks/PlayerSheetPositionProvider", () => ({
    usePlayerSheetPosition: () => ({ dragY: { value: 0 }, screenHeight: 844, sheetTopInset: 55 }),
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) }));
jest.mock("react-i18next", () => ({
    ...jest.requireActual("react-i18next"),
    useTranslation: () => ({ t: (key: string) => key }),
}));
jest.mock("../../i18n", () => ({ ...jest.requireActual("../../i18n"), UserText: "UserText" }));
// The real player slice, without the library's storage under it.
jest.mock("../../state/useStore", () => {
    const { create } = require("zustand");
    const { createPlayerSlice } = require("../../state/playerSlice");
    return { useStore: create((...args: unknown[]) => ({ ...createPlayerSlice(...args), workspaces: [] })) };
});
jest.mock("../common/ProMark", () => ({ ProMarkText: "ProMarkText" }));
jest.mock("../common/SegmentedControl", () => ({ SegmentedControl: "SegmentedControl" }));
jest.mock("../../navigation", () => ({ openIdeaInCollection: jest.fn(), openWhatIsPlaying: jest.fn() }));
jest.mock("../QueuePanel", () => ({ QueuePanel: "QueuePanel", QUEUE_SHEET_COLLAPSED_HEIGHT: 470 }));
jest.mock("../common/BottomSheet", () => ({ BottomSheet: "BottomSheet" }));
jest.mock("../common/Slider", () => ({ Slider: "Slider" }));
jest.mock("../common/WorkspaceArt", () => ({ WorkspaceArt: "WorkspaceArt" }));
jest.mock("../../design/haptics", () => ({
    haptic: new Proxy({}, { get: () => () => undefined }),
    setHapticsEnabled: () => undefined,
}));
jest.mock("react-native-reanimated", () => {
    const fade = { duration: () => undefined };
    const { View } = require("react-native");
    return {
        __esModule: true,
        default: { View },
        FadeIn: fade,
        FadeOut: fade,
        Easing: { out: () => undefined, cubic: undefined },
        runOnJS: (fn: unknown) => fn,
        withTiming: (value: unknown) => value,
    };
});
jest.mock("react-native-gesture-handler", () => {
    const pan: Record<string, unknown> = {};
    for (const step of ["activeOffsetY", "failOffsetY", "failOffsetX", "onUpdate", "onEnd"]) pan[step] = () => pan;
    return { Gesture: { Pan: () => pan }, GestureDetector: ({ children }: { children: React.ReactNode }) => children };
});

import React from "react";
import { ListeningView } from "../ListeningView";
import { openWhatIsPlaying } from "../../navigation";
import { useStore } from "../../state/useStore";
import { usePlayerViewPrefsStore } from "../../state/usePlayerViewPrefsStore";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const TestRenderer = require("react-test-renderer") as {
    create(element: React.ReactElement): any;
    act(run: () => unknown): any;
};

const photo = (name: string) => ({ uri: `file:///${name}.jpg`, thumbUri: `file:///${name}-s.jpg`, addedAt: 1 });
const idea = (n: number, extra: object = {}) => ({
    id: `i${n}`,
    kind: "clip",
    title: `Song ${n}`,
    collectionId: "c1",
    createdAt: 1,
    clips: [{ id: `k${n}`, title: `Song ${n}`, createdAt: 1, durationMs: 60_000, isPrimary: true }],
    ...extra,
});

let mounted: any = null;

function mount() {
    let tree: any;
    const navigation = { goBack: jest.fn(), canGoBack: () => true, navigate: jest.fn() };
    TestRenderer.act(() => {
        tree = TestRenderer.create(<ListeningView navigation={navigation} isActive live />);
    });
    mounted = tree;
    const area = tree.root.findAll((node: any) => node.type === "View" && node.props.onLayout)[0];
    TestRenderer.act(() => area.props.onLayout({ nativeEvent: { layout: { width: 340, height: 300 } } }));
    const press = (testID: string) =>
        TestRenderer.act(() => tree.root.findAll((n: any) => n.props.testID === testID && n.props.onPress)[0].props.onPress({}));
    const words = () => tree.root.findAllByType("UserText").map((n: any) => n.props.children);
    const picture = () => tree.root.findAll((n: any) => n.type === "Image")[0]?.props.source.uri ?? null;
    return { tree, press, words, picture, navigation };
}

describe("the listening page", () => {
    afterEach(() => {
        TestRenderer.act(() => mounted?.unmount());
        mounted = null;
    });

    beforeEach(() => {
        jest.clearAllMocks();
        usePlayerViewPrefsStore.setState({ lastView: "listening" });
        useStore.setState({
            workspaces: [
                {
                    id: "w1",
                    title: "W",
                    collections: [{ id: "c1", title: "Album", workspaceId: "w1", photo: photo("cover") }],
                    ideas: [idea(1), idea(2, { kind: "project", photo: photo("own") }), idea(3)],
                },
            ],
        } as never);
        useStore.getState().setPlayerQueueForScreen(
            [1, 2, 3].map((n) => ({ ideaId: `i${n}`, clipId: `k${n}` })),
            0,
            true,
            "listening"
        );
    });

    it("shows the album's cover, the title, its place and what comes next, and follows the queue", () => {
        const { words, picture } = mount();
        expect(picture()).toBe("file:///cover.jpg");
        expect(words()).toEqual(["Song 1", "Album", "Song 2", "Song 3"]);

        TestRenderer.act(() => {
            useStore.getState().advancePlayerQueue("next", true);
        });
        expect(picture()).toBe("file:///own.jpg");
        expect(words()).toEqual(["Song 2", "Song 2 · Album", "Song 3"]);
    });

    it("plays and pauses through the dock's own controls", () => {
        const { press } = mount();
        press("transport-play");
        expect(mockControls.playPlayer).toHaveBeenCalledTimes(1);
        TestRenderer.act(() => useStore.setState({ playerIsPlaying: true }));
        press("transport-play");
        expect(mockControls.pausePlayer).toHaveBeenCalledTimes(1);
    });

    it("hands over to the tools without touching the queue, and remembers it", () => {
        const { tree } = mount();
        const { playerQueue, playerTarget } = useStore.getState();
        TestRenderer.act(() => {
            tree.root.findByType("SegmentedControl").props.onSelect("tools");
        });
        expect(useStore.getState()).toMatchObject({
            isListeningOpen: false,
            isPlayerScreenMounted: true,
            playerQueue,
            playerTarget,
        });
        expect(usePlayerViewPrefsStore.getState().lastView).toBe("tools");
    });

    it("goes from the title to where the clip lives, and puts the page down", () => {
        const { press, navigation } = mount();
        press("playing-place");
        expect(navigation.goBack).toHaveBeenCalledTimes(1);
        expect(openWhatIsPlaying).toHaveBeenCalledWith(navigation, "i1");
    });

    it("seeks where the line is let go, and keeps the last page while a closed session slides away", async () => {
        const { tree, press, words } = mount();
        const slider = tree.root.findByType("Slider");
        await TestRenderer.act(async () => {
            slider.props.onSlidingComplete(30_000);
        });
        expect(mockControls.seekTo).toHaveBeenCalledWith(30_000);

        press("transport-close");
        expect(mockControls.closePlayer).toHaveBeenCalledTimes(1);
        expect(useStore.getState().playerQueue).toEqual([]);
        expect(words()).toEqual(["Song 1", "Album"]);
    });
});
