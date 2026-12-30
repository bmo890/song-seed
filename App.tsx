import { GestureHandlerRootView, type PanGesture } from "react-native-gesture-handler";
import type { Workspace } from "./src/types";
import Constants from "expo-constants";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { ActivityIndicator, BackHandler, Platform, View } from "react-native";
import { Drawer as DrawerLayout } from "react-native-drawer-layout";
import { useSideMenuStore } from "./src/components/common/sideMenuStore";
import { colors } from "./src/design/tokens";
import { useFonts } from "expo-font";
import {
  Lora_500Medium,
  Lora_500Medium_Italic,
  Lora_600SemiBold,
  Lora_700Bold,
} from "@expo-google-fonts/lora";
import {
  PlusJakartaSans_400Regular,
  PlusJakartaSans_500Medium,
  PlusJakartaSans_600SemiBold,
  PlusJakartaSans_700Bold,
} from "@expo-google-fonts/plus-jakarta-sans";
import {
  Heebo_400Regular,
  Heebo_500Medium,
  Heebo_600SemiBold,
  Heebo_700Bold,
} from "@expo-google-fonts/heebo";
import {
  FrankRuhlLibre_400Regular,
  FrankRuhlLibre_600SemiBold,
  FrankRuhlLibre_700Bold,
} from "@expo-google-fonts/frank-ruhl-libre";
import {
  type InitialState,
  NavigationContainer,
  createNavigationContainerRef,
  type LinkingOptions,
  type NavigatorScreenParams,
  StackActions,
  getStateFromPath as getNavigationStateFromPath,
} from "@react-navigation/native";
import * as Linking from "expo-linking";
import { useEffect, useMemo, useRef, useState } from "react";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import {
  createDrawerNavigator,
  getDrawerStatusFromState,
  DrawerContentComponentProps,
} from "@react-navigation/drawer";
import { AudioRecorderProvider } from "@siteed/audio-studio";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ShareIntentModule, ShareIntentProvider, getScheme, getShareExtensionKey } from "expo-share-intent";
import { IdeaDetailScreen } from "./src/components/IdeaDetailScreen";
import { IdeaListScreen } from "./src/components/IdeaListScreen";
import { PlayerSheet } from "./src/components/PlayerSheet";
import { PlayerSheetPositionProvider } from "./src/hooks/PlayerSheetPositionProvider";
import { RecordingScreen } from "./src/components/RecordingScreen";
import { WorkspaceListScreen } from "./src/components/WorkspaceListScreen";
import { WorkspaceBrowseScreen } from "./src/components/WorkspaceBrowseScreen";
import { SideNav } from "./src/components/SideNav";
import { EditorScreen } from "./src/components/EditorScreen";
import { LyricsVersionScreen } from "./src/components/LyricsVersionScreen";
import { ChordSheetScreen } from "./src/components/ChordSheetScreen";
import { SongbookReaderScreen } from "./src/components/SongbookReaderScreen";
import { SetlistSongScreen } from "./src/components/SetlistSongScreen";
import { RecentlyDeletedScreen } from "./src/components/RecentlyDeletedScreen";
import { SortByEarScreen } from "./src/components/SortByEarScreen";
import { TableScreen } from "./src/components/TableScreen";
import { ReceivedScreen } from "./src/components/ReceivedScreen";
import { TransferReceiveScreen } from "./src/components/TransferReceiveScreen";
import { ActivityScreen } from "./src/components/ActivityScreen";
import { HowYouWriteScreen } from "./src/components/HowYouWriteScreen";
import { PlaceIdeasScreen, PlacesScreen } from "./src/components/PlacesScreen";
import { GlobalMediaDock } from "./src/components/GlobalMediaDock";
import { ImportProgressBanner } from "./src/components/ImportProgressBanner";
import { PersistFailureBanner } from "./src/components/PersistFailureBanner";
import { LibraryProcessHost } from "./src/components/LibraryProcessHost";
import { DuplicateReviewSheet } from "./src/components/DuplicateReviewSheet";
import { LibraryScreen } from "./src/components/LibraryScreen";
import { SettingsScreen } from "./src/components/SettingsScreen";
import { RevisitScreen } from "./src/components/RevisitScreen";
import { ShelfScreen } from "./src/components/ShelfScreen";
import { TunerScreen } from "./src/components/TunerScreen";
import { NotepadScreen } from "./src/components/NotepadScreen";
import { WordLadderScreen } from "./src/components/WordLadderScreen";
import { CutUpScreen } from "./src/components/CutUpScreen";
import { MagpieScreen } from "./src/components/MagpieScreen";
import { MetronomeScreen } from "./src/components/MetronomeScreen";
import { ShareImportScreen } from "./src/components/ShareImportScreen";
import { SearchScreen } from "./src/components/SearchScreen";
import { installWordLookupCache } from "./src/services/wordLookupCache";
import { BluetoothCalibrationScreen } from "./src/components/BluetoothCalibrationScreen";
import { getCollectionAncestors, getCollectionById } from "./src/utils";
import {
  getRecentCollectionsForWorkspace,
  resolveStartupWorkspaceId,
} from "./src/domain/libraryNavigation";
import type {
  HomeDrawerParamList,
  RootStackParamList,
  WorkspaceStackParamList,
} from "./src/navigation";
import { homeEdgeSwipe, openIdeaInCollection, registerRootNavigation } from "./src/navigation";
import { beginUiActivity, endUiActivity } from "./src/services/interactionGate";
import { countReceivedPackages, unopenedReceivedCount } from "./src/domain/workspaceVisibility";
import { cleanupStaleShareTempFiles, purgeExpiredTrash, restoreReferencedFilesFromTrash } from "./src/services/managedMedia";
import { purgeExpiredRecentlyDeleted } from "./src/state/recentlyDeletedActions";
import {
  holdSafetyCopy,
  readSafetyCopy,
  releaseHeldSafetyCopy,
  type SafetyCopy,
} from "./src/services/manifestSync";
import { tellIfLibraryBusy } from "./src/services/libraryOperationGate";
import { currentFormatLocale } from "./src/i18n/formatLocale";
import { appActions } from "./src/state/actions";
import {
  buildBackupReminderPromptMessage,
  shouldPromptForBackupReminder,
} from "./src/services/backupStatus";
import { hasPendingWorkspaceArchiveOperations, resumePendingWorkspaceArchiveOperations } from "./src/services/workspaceArchiveRecovery";
import { sweepPickerCache } from "./src/services/pickedCopies";
import { sweepSharedInCopies } from "./src/services/sharedInCopies";
import { enqueueMissingMetadataBackfill } from "./src/services/backgroundWaveformHydration";
import { recoverPendingRecordingSession } from "./src/services/recordingRecovery";
import { useLaunchSequence } from "./src/hooks/useLaunchSequence";
import { cleanupStaleDisasterRecoveryBackupFiles } from "./src/services/disasterRecoveryBackup";
import { startHeardTracker } from "./src/services/heardTracker";
import { startPlaceNaming } from "./src/services/recordedPlaces";
import { useAutomaticBackupScheduler } from "./src/hooks/useAutomaticBackupScheduler";
import { cleanupInterruptedDisasterRecoveryRestores } from "./src/services/disasterRecoveryTemp";


const navigationRef = createNavigationContainerRef<RootStackParamList>();
// Root helpers given a navigation with no parent (the player sheet's shim) fall
// back to this container.
registerRootNavigation(navigationRef);
import { onHydrationResult, useStore } from "./src/state/useStore";
import { openLastPlayerView } from "./src/state/playerView";
import {
  getHydrationDegradedWorkspaceIds,
  getHydrationReadOutcome,
  isHydrationReadAuthoritative,
  isPersistBlocked,
} from "./src/state/persistRuntime";
import { authorizeIntentionalEmptyStateWrite } from "./src/services/stateIntegrity";
import { EmptyState } from "./src/components/common/EmptyState";
import { useTranslation } from "react-i18next";
import { AppAlert } from "./src/components/common/AppAlert";
import { toast } from "./src/components/common/toastStore";
import { haptic } from "./src/design/haptics";
import { AppDialogHost } from "./src/components/common/AppDialog";
import { ActionMenuHost } from "./src/components/common/SelectionActionSheet";
import { AppErrorBoundary } from "./src/components/common/AppErrorBoundary";
import { ToastHost } from "./src/components/common/ToastHost";
import { SendJobHost, SendLinkHost } from "./src/components/common/SendLinkSheet";
import { IdeaPhotoHost } from "./src/components/common/IdeaPhotoSheet";
import { ReceivedParcelHost } from "./src/components/common/ReceivedParcelSheet";
import { ProUpsellHost } from "./src/components/common/ProUpsellSheet";
import { FeedbackHost } from "./src/components/common/FeedbackSheet";
import { FreeMonthNotices } from "./src/components/common/FreeMonthNotices";
import { initBilling } from "./src/services/billing";
import { loadPageTries } from "./src/services/pageTries";
import { loadSparkTries } from "./src/services/sparkTries";
import { loadProUse } from "./src/services/proUse";
import { WelcomeBack, WelcomeFlow } from "./src/components/common/WelcomeFlow";
import { AutomaticBackupAsk } from "./src/components/common/AutomaticBackupAsk";
import { readReturnNote } from "./src/services/returnNote";
import { shouldWelcomeBack, type ReturnNote } from "./src/domain/returnNote";
import { restoreReturningPro } from "./src/services/billing";
import { useLibraryBackupFlow } from "./src/components/SettingsScreen/hooks/useLibraryBackupFlow";
import { installGlobalCrashHandler } from "./src/services/crashLog";
import { startupHasSetAside, startupSetAsideWorkspaceId } from "./src/services/crashSetAside";
import { describeError, persistLog } from "./src/services/persistLog";
import { detectNewerManifest } from "./src/services/manifestFreshness";
import { RestoreRestartGate } from "./src/components/common/RestoreRestartGate";
import { FullPlayerProvider } from "./src/hooks/FullPlayerProvider";
import { i18n, LocaleProvider, useLocale, useLocaleBootstrap } from "./src/i18n";

// Dev-only measurement; required lazily so the module never enters a release bundle.
if (__DEV__) {
  (require("./src/dev/jsStallMonitor") as typeof import("./src/dev/jsStallMonitor")).startJsStallMonitor();
}
// Dev-only render-cost meter (React.Profiler at the root); a passthrough in release.
const RootCommitProfiler: React.ComponentType<{ children: React.ReactNode; currentRoute: () => string }> = __DEV__
  ? (require("./src/dev/commitProfiler") as typeof import("./src/dev/commitProfiler")).CommitProfiler
  : ({ children }) => <>{children}</>;
const currentRouteName = () => navigationRef.isReady() ? navigationRef.getCurrentRoute()?.name ?? "?" : "boot";

// Hold the native splash until fonts + store hydration + navigation restore are ready, so
// the app opens in one continuous motion instead of flashing a bare spinner. Hidden in
// AppContent once every gate passes; the fade is a cosmetic polish.
void SplashScreen.preventAutoHideAsync().catch(() => {});
SplashScreen.setOptions({ fade: true, duration: 250 });

// Durable Word Finder cache (SQLite) — registered once; touched lazily on first lookup.
installWordLookupCache();

// Record fatal JS errors to the on-device diagnostic log (Settings → About → share).
installGlobalCrashHandler();
persistLog("boot", `v${Constants.expoConfig?.version ?? "?"} ${Platform.OS}`);

// Mirror the drawer navigator's own defaults so both menus move identically.
const SIDE_MENU_DRAWER_TYPE = Platform.select({ ios: "slide", default: "front" } as const);
const sideMenuDrawerStyle = [
  { backgroundColor: colors.surface },
  Platform.OS === "ios" ? null : { borderTopRightRadius: 16, borderBottomRightRadius: 16 },
];

const EMPTY_WORKSPACES: Workspace[] = [];
// Hoisted so a root render never hands the navigators fresh option objects.
// Every page stands upright; the Table alone turns with the phone.
const ROOT_STACK_SCREEN_OPTIONS = { headerShown: false, orientation: "portrait_up" } as const;
// Drawer pages are destinations you teleport between and every visited one stays
// mounted. `freezeOnBlur` stops the hidden ones from rendering (and from re-running
// their library-sized derivations) on every store write; a page catches up with
// one render when it is shown again. Effects that must run on blur still get one
// render after the blur (react-native-screens delays the freeze by a frame).
//
// The menu's edge swipe forgives a tilted thumb (iOS, 2026-11-13). The drawer
// gives up once a finger has drifted 5 pt up or down, and a quick swipe drifts
// further than that in its first frame; iOS's own swipe-back forgives it, which
// is how the two traded places on a collection. The swipe may now drift as far
// as the strip it starts in is wide. Android's drawer is left as it was.
const MENU_SWIPE_DRIFT = 32;
const forgiveMenuSwipeDrift = (pan: PanGesture) => pan.failOffsetY([-MENU_SWIPE_DRIFT, MENU_SWIPE_DRIFT]);
const DRAWER_SCREEN_OPTIONS = {
  headerShown: false,
  freezeOnBlur: true,
  ...(Platform.OS === "ios" ? { configureGestureHandler: forgiveMenuSwipeDrift } : null),
} as const;
// While a compilation is collecting, the drawer's edge swipe is off too: a
// picker carries no menu, and leaving mid-pick would end the session unseen.
const DRAWER_SCREEN_OPTIONS_PICKING = { ...DRAWER_SCREEN_OPTIONS, swipeEnabled: false } as const;
// One edge, one owner (`homeEdgeSwipe`): a collection leads with the hamburger,
// so its edge swipe is the menu's and iOS's swipe-back is off. Only a picking
// collection, which leads with a back chevron, swipes back.
const COLLECTION_SCREEN_OPTIONS = { gestureEnabled: false } as const;
const COLLECTION_SCREEN_OPTIONS_PICKING = { gestureEnabled: true } as const;
/** The only pages a compilation's picking session may rest on. */
const LIBRARY_COLLECTOR_ROUTES = new Set(["Browse", "CollectionDetail"]);
const renderDrawerContent = (props: DrawerContentComponentProps) => <DrawerContent {...props} />;
// Root-level handlers for the dock and the player sheet. Module-level on purpose:
// they only touch the module-level navigationRef and the store, and a fresh arrow
// per root render used to hand the (memoized) player a new navigation object on
// every route change and drawer toggle, re-running all of its hooks while docked.
const openPlayerSheet = () => {
  // Expanding is a state change, not navigation: the PlayerSheet mounts over
  // whatever screen is showing.
  openLastPlayerView();
};
const openRecordingFromDock = () => {
  if (!navigationRef.isReady()) return;
  navigationRef.navigate("Recording");
};
const openIdeaFromDock = (ideaId: string) => {
  if (!navigationRef.isReady()) return;
  // The queue arrow jumps to the clip's home collection and highlights its
  // card — the same "view in collection" treatment as Search.
  openIdeaInCollection(navigationRef, ideaId);
};
const navigateRoot = (routeName: string, params?: object) => {
  if (!navigationRef.isReady()) return;
  (navigationRef.navigate as (route: string, params?: object) => void)(routeName, params);
};
// Screen transitions close the idle gate (persist, manifest, hydration flushes).
const TRANSITION_LISTENERS = {
  transitionStart: () => beginUiActivity("nav-transition"),
  transitionEnd: () => endUiActivity("nav-transition"),
} as const;
const EMPTY_PRIMARY_COLLECTIONS: Record<string, string> = {};
const Stack = createNativeStackNavigator<RootStackParamList>();
const Drawer = createDrawerNavigator<HomeDrawerParamList>();
const WorkspaceStack = createNativeStackNavigator<WorkspaceStackParamList>();
const HOME_DRAWER_ROUTE_NAMES: Array<keyof HomeDrawerParamList> = [
  "Workspaces",
  "WorkspaceStack",
  "SearchHome",
  "RevisitHome",
  "ShelfHome",
  "ReceivedHome",
  "ActivityHome",
  "TunerHome",
  "MetronomeHome",
  "LibraryHome",
  "SettingsHome",
  "NotepadHome",
  "SparkHome",
  "WordLadderHome",
  "CutUpHome",
  "MagpieHome",
];
const WORKSPACE_STACK_ROUTE_NAMES: Array<keyof WorkspaceStackParamList> = [
  "Browse",
  "CollectionDetail",
];
const ROOT_STACK_ROUTE_NAMES: Array<keyof RootStackParamList> = [
  "Home",
  "Activity",
  "IdeaDetail",
  "CollectionVisit",
  "AllIdeas",
  "Recording",
  "BluetoothCalibration",
  "RecentlyDeleted",
  "ShareImport",
  "Editor",
  "LyricsVersion",
  "ChordSheet",
  "SongbookReader",
  "SetlistSong",
  "TransferReceive",
];

function createHomeRoute(
  screen: keyof HomeDrawerParamList = "Workspaces",
  params?: HomeDrawerParamList[keyof HomeDrawerParamList]
): any {
  const routes = HOME_DRAWER_ROUTE_NAMES.map((routeName) => {
    if (routeName === "WorkspaceStack") {
      if (screen === "WorkspaceStack") {
        return createWorkspaceStackDrawerRoute(
          (params as NavigatorScreenParams<WorkspaceStackParamList> | undefined)?.screen ?? "Browse",
          (params as NavigatorScreenParams<WorkspaceStackParamList> | undefined)?.params
        );
      }
      return createWorkspaceStackDrawerRoute();
    }

    return routeName === screen && params !== undefined ? { name: routeName, params } : { name: routeName };
  });

  return {
    name: "Home" as const,
    state: {
      type: "drawer" as const,
      index: Math.max(0, HOME_DRAWER_ROUTE_NAMES.indexOf(screen)),
      routeNames: HOME_DRAWER_ROUTE_NAMES,
      routes,
    },
  };
}

function createWorkspaceStackDrawerRoute(
  screen: keyof WorkspaceStackParamList = "Browse",
  params?: WorkspaceStackParamList[keyof WorkspaceStackParamList]
): any {
  // Build a VALID stack: only the routes from the bottom (Browse) up to and
  // including the target, with index at the top. Including every route name
  // unconditionally (with index below the last) produces a malformed stack whose
  // top is a param-less CollectionDetail — which renders the "collection could not
  // be found" dead-end when we only meant to open Browse.
  const targetIndex = Math.max(0, WORKSPACE_STACK_ROUTE_NAMES.indexOf(screen));
  const routes = WORKSPACE_STACK_ROUTE_NAMES.slice(0, targetIndex + 1).map((routeName) =>
    routeName === screen && params !== undefined ? { name: routeName, params } : { name: routeName }
  );

  return {
    name: "WorkspaceStack" as const,
    state: {
      type: "stack" as const,
      index: routes.length - 1,
      routeNames: WORKSPACE_STACK_ROUTE_NAMES,
      routes,
    },
  };
}

function normalizeWorkspaceStackRoute(route: any): any {
  if (!route) {
    return createWorkspaceStackDrawerRoute("Browse");
  }

  if (route.name === "Browse" || route.name === "CollectionDetail") {
    return createWorkspaceStackDrawerRoute(route.name, route.params);
  }

  if (route.params?.screen && typeof route.params.screen === "string") {
    const targetScreen = route.params.screen as keyof WorkspaceStackParamList;
    const targetParams = route.params.params;
    if (WORKSPACE_STACK_ROUTE_NAMES.includes(targetScreen)) {
      return createWorkspaceStackDrawerRoute(targetScreen, targetParams);
    }
  }

  const state = route.state;
  if (!state?.routes?.length) {
    return createWorkspaceStackDrawerRoute("Browse");
  }

  const currentRoute = state.routes[state.index ?? 0];
  const currentRouteName = WORKSPACE_STACK_ROUTE_NAMES.includes(currentRoute?.name)
    ? currentRoute.name
    : "Browse";
  // Only keep the routes up to the focused one (see createWorkspaceStackDrawerRoute):
  // padding the stack with a trailing param-less CollectionDetail strands the app on
  // the "collection could not be found" dead-end.
  const targetIndex = Math.max(0, WORKSPACE_STACK_ROUTE_NAMES.indexOf(currentRouteName));
  const normalizedRoutes = WORKSPACE_STACK_ROUTE_NAMES.slice(0, targetIndex + 1).map((routeName) => {
    const existingRoute = state.routes.find((candidate: any) => candidate?.name === routeName);
    return existingRoute ? { ...existingRoute } : { name: routeName };
  });

  return {
    name: "WorkspaceStack" as const,
    state: {
      ...state,
      stale: false,
      type: "stack",
      routeNames: WORKSPACE_STACK_ROUTE_NAMES,
      routes: normalizedRoutes,
      index: normalizedRoutes.length - 1,
    },
  };
}

function isValidRestorableRootRoute(route: any) {
  if (!route || typeof route.name !== "string") return false;

  switch (route.name) {
    case "Home":
    case "Activity":
    case "Recording":
    case "BluetoothCalibration":
    case "RecentlyDeleted":
      return true;
    case "IdeaDetail":
      return typeof route.params?.ideaId === "string" && route.params.ideaId.length > 0;
    case "CollectionVisit":
      return typeof route.params?.collectionId === "string" && route.params.collectionId.length > 0;
    case "AllIdeas":
      return typeof route.params?.workspaceId === "string" && route.params.workspaceId.length > 0;
    case "Editor":
      return (
        typeof route.params?.ideaId === "string" &&
        route.params.ideaId.length > 0 &&
        typeof route.params?.clipId === "string" &&
        route.params.clipId.length > 0
      );
    case "LyricsVersion":
      return typeof route.params?.ideaId === "string" && route.params.ideaId.length > 0;
    case "SongbookReader":
      return typeof route.params?.songbookId === "string" && route.params.songbookId.length > 0;
    case "SetlistSong":
      return (
        typeof route.params?.setlistId === "string" &&
        route.params.setlistId.length > 0 &&
        typeof route.params?.entryId === "string" &&
        route.params.entryId.length > 0
      );
    default:
      return false;
  }
}

function normalizeHomeDrawerRoute(route: any): any {
  if (!route || route.name !== "Home") {
    return route;
  }

  if (route.params?.screen && typeof route.params.screen === "string") {
    const targetScreen = route.params.screen as string;
    const targetParams = route.params.params;

    if (targetScreen === "Browse" || targetScreen === "CollectionDetail") {
      return createHomeRoute("WorkspaceStack", {
        screen: targetScreen,
        params: targetParams,
      });
    }

    if (HOME_DRAWER_ROUTE_NAMES.includes(targetScreen as keyof HomeDrawerParamList)) {
      return createHomeRoute(targetScreen as keyof HomeDrawerParamList, targetParams);
    }
  }

  const state = route.state;
  if (!state?.routes?.length) {
    return createHomeRoute("Workspaces");
  }

  const existingByName = new Map<string, any>();
  state.routes.forEach((childRoute: any) => {
    if (childRoute?.name) {
      existingByName.set(childRoute.name, childRoute);
    }
  });
  const currentRoute = state.routes[state.index ?? 0];
  const currentRouteName =
    currentRoute?.name === "Browse" || currentRoute?.name === "CollectionDetail"
      ? "WorkspaceStack"
      : HOME_DRAWER_ROUTE_NAMES.includes(currentRoute?.name)
        ? currentRoute.name
        : "Workspaces";
  const normalizedRoutes = HOME_DRAWER_ROUTE_NAMES.map((routeName) => {
    if (routeName === "WorkspaceStack") {
      return normalizeWorkspaceStackRoute(
        existingByName.get("WorkspaceStack") ??
          existingByName.get("CollectionDetail") ??
          existingByName.get("Browse")
      );
    }

    const existingRoute = existingByName.get(routeName);
    return existingRoute ? { ...existingRoute } : { name: routeName };
  });

  return {
    ...route,
    state: {
      ...state,
      stale: false,
      type: "drawer",
      routeNames: HOME_DRAWER_ROUTE_NAMES,
      routes: normalizedRoutes,
      index: Math.max(0, HOME_DRAWER_ROUTE_NAMES.indexOf(currentRouteName)),
    },
  };
}

function sanitizeNavigationState(state: InitialState | undefined): InitialState | undefined {
  if (!state?.routes?.length) return state;

  const normalizedRoutes = state.routes
    .map((route) => {
      if (route.name === "Tuner") {
        return createHomeRoute("TunerHome");
      }

      if (route.name === "Metronome") {
        return createHomeRoute("MetronomeHome");
      }

      if (route.name === "Home") {
        return normalizeHomeDrawerRoute(route);
      }

      return route;
    })
    .filter(Boolean);

  const homeRouteIndexes = normalizedRoutes
    .map((route, index) => (route.name === "Home" ? index : -1))
    .filter((index) => index >= 0);
  const lastHomeIndex = homeRouteIndexes[homeRouteIndexes.length - 1] ?? -1;
  const lastHomeRoute =
    (lastHomeIndex >= 0 ? normalizedRoutes[lastHomeIndex] : null) ?? createHomeRoute("Workspaces");
  const trailingRoutes =
    lastHomeIndex >= 0
      ? normalizedRoutes
          .slice(lastHomeIndex + 1)
          .filter((route) => route.name !== "Home" && isValidRestorableRootRoute(route))
      : [];
  const routes = [lastHomeRoute, ...trailingRoutes];

  return {
    ...state,
    type: "stack",
    routeNames: ROOT_STACK_ROUTE_NAMES,
    routes,
    index: routes.length - 1,
  };
}

function getActiveWorkspaceRouteContext(args: {
  deepestRouteName: string;
  deepestParams: Record<string, unknown>;
  workspaces: ReturnType<typeof useStore.getState>["workspaces"];
  activeWorkspaceId: string | null;
  selectedIdeaId: string | null;
}) {
  const routeCollectionId = args.deepestParams.collectionId as string | undefined;
  const routeWorkspaceId = args.deepestParams.workspaceId as string | undefined;
  const routeWorkspace =
    (routeWorkspaceId
      ? args.workspaces.find((workspace) => workspace.id === routeWorkspaceId) ?? null
      : routeCollectionId
        ? args.workspaces.find((workspace) =>
            workspace.collections.some((collection) => collection.id === routeCollectionId)
          ) ?? null
        : null);
  const activeWorkspace = routeWorkspace ??
    args.workspaces.find((workspace) => workspace.id === args.activeWorkspaceId) ?? null;
  const routeIdeaId =
    args.deepestRouteName === "IdeaDetail" ||
    args.deepestRouteName === "Editor" ||
    args.deepestRouteName === "LyricsVersion"
      ? (args.deepestParams.ideaId as string | undefined) ?? args.selectedIdeaId
      : args.selectedIdeaId;
  const routeIdea =
    routeIdeaId && activeWorkspace
      ? activeWorkspace.ideas.find((idea) => idea.id === routeIdeaId) ?? null
      : null;
  const currentCollectionId =
    (args.deepestParams.collectionId as string | undefined) ?? routeIdea?.collectionId ?? null;
  const currentCollection =
    currentCollectionId && activeWorkspace
      ? getCollectionById(activeWorkspace, currentCollectionId)
      : null;
  const currentCollectionRootId =
    activeWorkspace && currentCollection
      ? getCollectionAncestors(activeWorkspace, currentCollection.id)[0]?.id ?? currentCollection.id
      : null;

  return {
    activeWorkspace,
    currentCollection,
    currentCollectionId,
    currentCollectionRootId,
  };
}

/**
 * The side menu's content + wiring, hosted twice with one behaviour: inside
 * Home's drawer (top-level pages) and in the app-level menu layer that pushed
 * pages open through the workspace mark. `go` lands on a drawer destination;
 * `close` shuts whichever host is showing it.
 */
function SideNavHost({
  getRootState,
  close,
  go,
}: {
  getRootState: () => any;
  close: () => void;
  go: (screen: keyof HomeDrawerParamList, params?: object) => void;
}) {
  const workspaces = useStore((s) => s.workspaces);
  const activeWorkspaceId = useStore((s) => s.activeWorkspaceId);
  const collectionLastOpenedAt = useStore((s) => s.collectionLastOpenedAt);
  const receivedCount = useStore((s) => countReceivedPackages(s.workspaces));
  const unopenedCount = useStore((s) => unopenedReceivedCount(s.workspaces));
  const selectedIdeaId = useStore((s) => s.selectedIdeaId);
  const deepestRoute = getDeepestRoute(getRootState());
  const deepestRouteName = deepestRoute.name;
  const deepestParams = deepestRoute.params ?? {};
  const { activeWorkspace, currentCollectionRootId } = getActiveWorkspaceRouteContext({
    deepestRouteName,
    deepestParams,
    workspaces,
    activeWorkspaceId,
    selectedIdeaId,
  });
  const currentRoute =
    deepestRouteName === "Workspaces"
      ? "home"
      : deepestRouteName === "Browse" ||
          deepestRouteName === "CollectionDetail" ||
          deepestRouteName === "CollectionVisit" ||
          deepestRouteName === "AllIdeas"
        ? "browse"
      : deepestRouteName === "SearchHome"
        ? "search"
      : deepestRouteName === "RevisitHome"
        ? "revisit"
      : deepestRouteName === "ShelfHome"
        ? "shelf"
      : deepestRouteName === "Activity" ||
          deepestRouteName === "ActivityHome" ||
          deepestRouteName === "HowYouWrite" ||
          deepestRouteName === "Places" ||
          deepestRouteName === "PlaceIdeas"
        ? "activity"
      : deepestRouteName === "TunerHome"
        ? "tuner"
      : deepestRouteName === "MetronomeHome"
        ? "metronome"
      : deepestRouteName === "LibraryHome"
          ? "library"
      : deepestRouteName === "ReceivedHome"
          ? "received"
          : deepestRouteName === "SettingsHome"
            ? "settings"
            : deepestRouteName === "NotepadHome"
              ? "notepad"
              : deepestRouteName === "SparkHome" ||
                  deepestRouteName === "WordLadderHome" ||
                  deepestRouteName === "CutUpHome" ||
                  deepestRouteName === "MagpieHome"
                ? "sparks"
                : null;

  const recentCollections = activeWorkspace
    ? getRecentCollectionsForWorkspace(activeWorkspace, collectionLastOpenedAt, 2).map((entry) => ({
        id: entry.collection.id,
        title: entry.collection.title,
        level: entry.level,
        meta: entry.pathLabel ?? undefined,
        active: entry.collection.id === currentCollectionRootId,
      }))
    : [];

  const leave = (screen: keyof HomeDrawerParamList, params?: object) => {
    close();
    go(screen, params);
  };

  return (
    <SideNav
      currentRoute={currentRoute}
      workspaceTitle={activeWorkspace?.title ?? null}
      workspaceColor={activeWorkspace?.color}
      workspaceAvatarKey={activeWorkspace?.avatarKey}
      collectionsCount={activeWorkspace?.collections.length ?? 0}
      recentCollections={recentCollections}
      onGoHome={() => leave("Workspaces")}
      onGoWorkspace={() =>
        leave("WorkspaceStack", {
          screen: "Browse",
          params: activeWorkspace?.id ? { workspaceId: activeWorkspace.id } : undefined,
          // Pops to the Browse beneath instead of pushing a second one (navigation law).
          pop: true,
        })
      }
      onGoRevisit={() => leave("RevisitHome")}
      onGoShelf={() => leave("ShelfHome")}
      receivedCount={receivedCount}
      unopenedReceivedCount={unopenedCount}
      onGoReceived={() => leave("ReceivedHome", { openToken: Date.now() })}
      onGoSearch={() => leave("SearchHome")}
      onGoActivity={() => leave("ActivityHome")}
      onGoTuner={() => leave("TunerHome")}
      onGoMetronome={() => leave("MetronomeHome")}
      onGoLibrary={() => leave("LibraryHome")}
      // Settings is a single drawer screen with internal view state, so without
      // an explicit target it re-opens on whatever subview it was left on. The
      // sidebar row always means "take me to Settings", i.e. the overview.
      onGoSettings={() => leave("SettingsHome", { initialView: "overview", openToken: Date.now() })}
      onGoNotepad={() => leave("NotepadHome", { openToken: Date.now() })}
      onGoSparks={() => leave("SparkHome", { openToken: Date.now() })}
      onOpenCollection={(collectionId) =>
        leave("WorkspaceStack", {
          screen: "CollectionDetail",
          params: { collectionId, workspaceId: activeWorkspace?.id },
        })
      }
    />
  );
}

/** Home's own drawer: the menu for top-level pages. */
function DrawerContent({ navigation, state }: DrawerContentComponentProps) {
  const rootNavigation = (navigation as any).getParent?.();
  return (
    <SideNavHost
      getRootState={() => (rootNavigation ?? navigation).getState?.() ?? state}
      close={() => navigation.closeDrawer()}
      go={(screen, params) => (navigation as any).navigate(screen, params)}
    />
  );
}

/**
 * The app-level menu layer's content: the same SideNav, opened from a pushed page
 * through the workspace mark. Choosing a destination pops to the one Home and
 * goes there (navigation law); closing it leaves the page beneath untouched.
 */
function OverlaySideNav() {
  const closeMenu = useSideMenuStore((s) => s.closeMenu);
  return (
    <SideNavHost
      getRootState={() => (navigationRef.isReady() ? navigationRef.getRootState() : undefined)}
      close={closeMenu}
      go={(screen, params) => {
        if (!navigationRef.isReady()) return;
        navigationRef.dispatch(StackActions.popTo("Home", { screen, params }));
      }}
    />
  );
}

function DrawerRoutes() {
  const [startupApplied, setStartupApplied] = useState(false);
  // The library is needed once, to pick the startup workspace. Subscribing to it
  // for the whole session re-rendered the drawer navigator (16 descriptors) on
  // every library write (2026-09-29).
  const workspaces = useStore((s) => (startupApplied ? EMPTY_WORKSPACES : s.workspaces));
  const activeWorkspaceId = useStore((s) => s.activeWorkspaceId);
  const primaryWorkspaceId = useStore((s) => (startupApplied ? null : s.primaryWorkspaceId));
  const lastUsedWorkspaceId = useStore((s) => (startupApplied ? null : s.lastUsedWorkspaceId));
  const workspaceStartupPreference = useStore((s) => s.workspaceStartupPreference);
  const setActiveWorkspaceId = useStore((s) => s.setActiveWorkspaceId);
  const menuSwipe = useStore(
    (s) => homeEdgeSwipe({ collecting: s.libraryCollector != null, pickingSong: s.songTargetPicker != null }).menu
  );
  const startupWorkspaceId = useMemo(
    () =>
      resolveStartupWorkspaceId({
        workspaces,
        primaryWorkspaceId,
        lastUsedWorkspaceId,
        preference: workspaceStartupPreference,
        setAside: startupHasSetAside() ? { workspaceId: startupSetAsideWorkspaceId() } : null,
      }),
    [lastUsedWorkspaceId, primaryWorkspaceId, workspaceStartupPreference, workspaces]
  );
  // Frozen once applied: the memo above would otherwise recompute a null id after
  // the subscriptions release the library, and the initial route must not change.
  const startupWorkspaceIdRef = useRef<string | null>(null);
  if (!startupApplied) startupWorkspaceIdRef.current = startupWorkspaceId;

  useEffect(() => {
    if (startupApplied) return;
    if (startupWorkspaceId && activeWorkspaceId !== startupWorkspaceId) {
      setActiveWorkspaceId(startupWorkspaceId);
    }
    setStartupApplied(true);
  }, [activeWorkspaceId, setActiveWorkspaceId, startupApplied, startupWorkspaceId]);

  if (!startupApplied && startupWorkspaceId && activeWorkspaceId !== startupWorkspaceId) {
    return null;
  }

  return (
    <Drawer.Navigator
      screenOptions={menuSwipe ? DRAWER_SCREEN_OPTIONS : DRAWER_SCREEN_OPTIONS_PICKING}
      drawerContent={renderDrawerContent}
      initialRouteName={startupWorkspaceIdRef.current ? "WorkspaceStack" : "Workspaces"}
      // Hub-and-spoke: drawer pages are DESTINATIONS you teleport between, not a
      // stack — so back from any of them returns to the hub (the open collection),
      // and back from the hub backgrounds the app. The previous "history" behavior
      // replayed the user's wandering in reverse (Notepad ↔ Metronome ↔ …), which
      // read as an endless loop with no final destination.
      backBehavior="initialRoute"
    >
      <Drawer.Screen name="Workspaces" component={WorkspaceListScreen} />
      <Drawer.Screen name="WorkspaceStack" component={WorkspaceRoutes} />
      <Drawer.Screen name="SearchHome" component={SearchScreen} />
      <Drawer.Screen name="RevisitHome" component={RevisitScreen} />
      <Drawer.Screen name="ShelfHome" component={ShelfScreen} />
      <Drawer.Screen name="ReceivedHome" component={ReceivedScreen} />
      <Drawer.Screen name="ActivityHome" component={ActivityScreen} />
      <Drawer.Screen name="TunerHome" component={TunerScreen} />
      <Drawer.Screen name="MetronomeHome" component={MetronomeScreen} />
      <Drawer.Screen name="LibraryHome" component={LibraryScreen} />
      <Drawer.Screen name="SettingsHome" component={SettingsScreen} />
      <Drawer.Screen name="NotepadHome" component={NotepadScreen} />
      {/* Same component, fixed to sparks mode by its route name. */}
      <Drawer.Screen name="SparkHome" component={NotepadScreen} />
      <Drawer.Screen name="WordLadderHome" component={WordLadderScreen} />
      <Drawer.Screen name="CutUpHome" component={CutUpScreen} />
      <Drawer.Screen name="MagpieHome" component={MagpieScreen} />
    </Drawer.Navigator>
  );
}

function WorkspaceRoutes() {
  const collectionBack = useStore(
    (s) => homeEdgeSwipe({ collecting: s.libraryCollector != null, pickingSong: s.songTargetPicker != null }).collectionBack
  );
  return (
    <WorkspaceStack.Navigator screenOptions={ROOT_STACK_SCREEN_OPTIONS} screenListeners={TRANSITION_LISTENERS} initialRouteName="Browse">
      <WorkspaceStack.Screen name="Browse" component={WorkspaceBrowseScreen} />
      <WorkspaceStack.Screen
        name="CollectionDetail"
        component={IdeaListScreen}
        options={collectionBack ? COLLECTION_SCREEN_OPTIONS_PICKING : COLLECTION_SCREEN_OPTIONS}
      />
    </WorkspaceStack.Navigator>
  );
}

function buildStartupNavigationState(args: {
  workspaces: ReturnType<typeof useStore.getState>["workspaces"];
  startupWorkspaceId: string | null;
  primaryCollectionIdByWorkspace: Record<string, string | null>;
}): InitialState | undefined {
  const startupWorkspace = args.workspaces.find((workspace) => workspace.id === args.startupWorkspaceId) ?? null;
  const rawStartupCollectionId =
    startupWorkspace && !startupWorkspace.isArchived
      ? args.primaryCollectionIdByWorkspace[startupWorkspace.id] ?? null
      : null;
  // The stored primary-collection id can point at a since-deleted collection.
  // Only open it if it still exists, otherwise fall back to Browse.
  const startupCollectionId =
    rawStartupCollectionId != null &&
    startupWorkspace?.collections.some((collection) => collection.id === rawStartupCollectionId)
      ? rawStartupCollectionId
      : null;

  const homeRoute = startupCollectionId
    ? createHomeRoute("WorkspaceStack", {
        screen: "CollectionDetail",
        params: {
          collectionId: startupCollectionId,
          workspaceId: startupWorkspace?.id,
        },
      })
    : startupWorkspace
      ? createHomeRoute("WorkspaceStack", {
          screen: "Browse",
          params: {
            workspaceId: startupWorkspace.id,
          },
        })
      : createHomeRoute("Workspaces");

  return sanitizeNavigationState({
    stale: false,
    type: "stack",
    routeNames: ROOT_STACK_ROUTE_NAMES,
    routes: [homeRoute],
    index: 0,
  } as InitialState);
}

function getDeepestRoute(state: any): { name: string; params?: Record<string, unknown> } {
  if (!state?.routes?.length) return { name: "Home" };
  const route = state.routes[state.index ?? 0];
  if (route?.state) {
    return getDeepestRoute(route.state);
  }
  return { name: route?.name ?? "Home", params: route?.params };
}



/** Renders the first-run intro over the app until it's been seen once. Separate
 *  component so only it re-renders on the hasSeenWelcome flip, not all of AppContent. */
function WelcomeGate() {
  const hasSeenWelcome = useStore((s) => s.hasSeenWelcome);
  const setHasSeenWelcome = useStore((s) => s.setHasSeenWelcome);
  if (hasSeenWelcome) return null;
  return <WelcomeWithRestore onDone={() => setHasSeenWelcome(true)} />;
}

/** The intro with its door back for a new phone (audit G6): "Restore backup" leaves the
 *  intro and opens the same Restore as Settings → Library (a .zip or the backup folder).
 *  Someone coming back after an uninstall (the return note knows their last backup)
 *  sees "Welcome back" instead of the intro (founder, 2026-11-25). */
function WelcomeWithRestore({ onDone }: { onDone: () => void }) {
  const backupFlow = useLibraryBackupFlow();
  // undefined while the note is read (a few ms; nothing shows rather than the intro
  // flashing past), then the note or null.
  const [note, setNote] = useState<ReturnNote | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void readReturnNote()
      .catch(() => null)
      .then((read) => {
        if (!live) return;
        setNote(read);
        // Android asks the store account without a sign-in sheet, so a bought Pro comes
        // back at once; on iPhone it waits for the person's own tap (Restore below).
        if (read?.pro && Platform.OS === "android") void restoreReturningPro();
      });
    return () => {
      live = false;
    };
  }, []);
  const ideaCount = useStore((s) => s.workspaces.reduce((sum, ws) => sum + ws.ideas.length, 0));
  if (note === undefined) return null;
  if (shouldWelcomeBack(note, { hasSeenWelcome: false, ideaCount })) {
    return (
      <WelcomeBack
        backupAt={note.backup.at}
        ideaCount={note.backup.ideaCount}
        onRestore={() => {
          onDone();
          if (note.pro && Platform.OS === "ios") void restoreReturningPro();
          void backupFlow.handleRestoreFrom(note.backup.kind);
        }}
        onFresh={onDone}
      />
    );
  }
  return (
    <WelcomeFlow
      onDone={onDone}
      onRestore={() => {
        onDone();
        void backupFlow.handleRestore();
      }}
    />
  );
}

function AppContent() {
  const { direction } = useLocale();
  const [fontsLoaded] = useFonts({
    Lora_500Medium: direction === "rtl" ? FrankRuhlLibre_400Regular : Lora_500Medium,
    // Version notes (margin scribbles) — FrankRuhl has no italic, so RTL keeps roman.
    Lora_500Medium_Italic: direction === "rtl" ? FrankRuhlLibre_400Regular : Lora_500Medium_Italic,
    Lora_600SemiBold: direction === "rtl" ? FrankRuhlLibre_600SemiBold : Lora_600SemiBold,
    Lora_700Bold: direction === "rtl" ? FrankRuhlLibre_700Bold : Lora_700Bold,
    PlusJakartaSans_400Regular: direction === "rtl" ? Heebo_400Regular : PlusJakartaSans_400Regular,
    PlusJakartaSans_500Medium: direction === "rtl" ? Heebo_500Medium : PlusJakartaSans_500Medium,
    PlusJakartaSans_600SemiBold: direction === "rtl" ? Heebo_600SemiBold : PlusJakartaSans_600SemiBold,
    PlusJakartaSans_700Bold: direction === "rtl" ? Heebo_700Bold : PlusJakartaSans_700Bold,
    SongNookLatinSansRegular: PlusJakartaSans_400Regular,
    SongNookLatinSansMedium: PlusJakartaSans_500Medium,
    SongNookLatinSansSemiBold: PlusJakartaSans_600SemiBold,
    SongNookLatinSansBold: PlusJakartaSans_700Bold,
    SongNookLatinSerifRegular: Lora_500Medium,
    SongNookLatinSerifSemiBold: Lora_600SemiBold,
    SongNookLatinSerifBold: Lora_700Bold,
    SongNookHebrewSansRegular: Heebo_400Regular,
    SongNookHebrewSansMedium: Heebo_500Medium,
    SongNookHebrewSansSemiBold: Heebo_600SemiBold,
    SongNookHebrewSansBold: Heebo_700Bold,
    SongNookHebrewSerifRegular: FrankRuhlLibre_400Regular,
    SongNookHebrewSerifSemiBold: FrankRuhlLibre_600SemiBold,
    SongNookHebrewSerifBold: FrankRuhlLibre_700Bold,
    Heebo_400Regular,
    Heebo_500Medium,
    Heebo_600SemiBold,
    Heebo_700Bold,
    FrankRuhlLibre_400Regular,
    FrankRuhlLibre_600SemiBold,
    FrankRuhlLibre_700Bold,
  });

  const [activeRouteName, setActiveRouteName] = useState<string>("Home");
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  // The app-level menu layer (pushed pages). Its content mounts on first open.
  const sideMenuOpen = useSideMenuStore((s) => s.open);
  const openSideMenu = useSideMenuStore((s) => s.openMenu);
  const closeSideMenu = useSideMenuStore((s) => s.closeMenu);
  const [sideMenuEverOpened, setSideMenuEverOpened] = useState(false);
  useEffect(() => {
    if (sideMenuOpen) setSideMenuEverOpened(true);
  }, [sideMenuOpen]);
  // Android back closes the menu first. Registered last, so it wins over the
  // page beneath while the menu is open.
  useEffect(() => {
    if (!sideMenuOpen) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      closeSideMenu();
      return true;
    });
    return () => sub.remove();
  }, [closeSideMenu, sideMenuOpen]);
  const anyMenuOpen = isDrawerOpen || sideMenuOpen;
  const [lastCollectionContextId, setLastCollectionContextId] = useState<string | null>(null);
  const [initialNavigationState, setInitialNavigationState] = useState<InitialState | undefined>(undefined);
  const [navigationStateReady, setNavigationStateReady] = useState(false);

  const appShellReady = fontsLoaded && navigationStateReady;
  useEffect(() => {
    // App already gates on store hydration before mounting AppContent, so once fonts and
    // the restored navigation state are ready the first real screen can paint — hide the
    // native splash exactly then, no spinner flash in between.
    if (appShellReady) {
      void SplashScreen.hideAsync().catch(() => {});
    }
  }, [appShellReady]);
  // The app root subscribed to the whole library (and the selected idea, and the
  // player target) only to compute the startup navigation state once and to feed a
  // navigation-change callback. Every library write and every card tap re-rendered the
  // entire root tree for that (2026-09-24). Startup inputs are subscribed only until
  // navigation is ready; the callback reads the store at call time.
  const workspaces = useStore((s) => (navigationStateReady ? EMPTY_WORKSPACES : s.workspaces));
  const primaryWorkspaceId = useStore((s) => (navigationStateReady ? null : s.primaryWorkspaceId));
  const lastUsedWorkspaceId = useStore((s) => (navigationStateReady ? null : s.lastUsedWorkspaceId));
  const workspaceStartupPreference = useStore((s) => s.workspaceStartupPreference);
  const primaryCollectionIdByWorkspace = useStore((s) =>
    navigationStateReady ? EMPTY_PRIMARY_COLLECTIONS : s.primaryCollectionIdByWorkspace
  );
  const appScheme = getScheme() ?? Constants.expoConfig?.scheme ?? "songnook";
  const shareExtensionKey = getShareExtensionKey();
  const packageName =
    Constants.expoConfig?.android?.package ?? Constants.expoConfig?.ios?.bundleIdentifier ?? null;
  const prefix = Linking.createURL("/");
  const shareImportUrl = `${appScheme}://share-import`;
  const startupWorkspaceId = useMemo(
    () =>
      resolveStartupWorkspaceId({
        workspaces,
        primaryWorkspaceId,
        lastUsedWorkspaceId,
        preference: workspaceStartupPreference,
        setAside: startupHasSetAside() ? { workspaceId: startupSetAsideWorkspaceId() } : null,
      }),
    [lastUsedWorkspaceId, primaryWorkspaceId, workspaceStartupPreference, workspaces]
  );
  // Startup state is consumed once, at mount (the store is already hydrated by then).
  // Rebuilding it on every library write re-ran the effect below — a native
  // getInitialURL call plus a second render of the whole app root per write (2026-09-21).
  const startupNavigationState = useMemo(
    () =>
      navigationStateReady
        ? undefined
        : buildStartupNavigationState({
            workspaces,
            startupWorkspaceId,
            primaryCollectionIdByWorkspace,
          }),
    [navigationStateReady, primaryCollectionIdByWorkspace, startupWorkspaceId, workspaces]
  );

  const linking = useMemo<LinkingOptions<RootStackParamList>>(
    () => ({
      prefixes: [
        `${appScheme}://`,
        ...(packageName ? [`${packageName}://`] : []),
        prefix,
        "https://send.songnook.app",
      ],
      config: {
        initialRouteName: "Home",
        screens: {
          Home: "home",
          ShareImport: "share-import",
          // Songnook Send links: songnook://t/<id> and (once entitlements are
          // live) https://send.songnook.app/t/<id> both land here.
          TransferReceive: "t/:transferId",
        },
      },
      getStateFromPath(path, config) {
        // A sealed Send link carries its key after "#k=" (docs/product-plan/
        // send-e2e-encryption.md). Paths don't parse fragments, so the key
        // becomes the receive screen's `key` param.
        const hashAt = path.indexOf("#");
        if (hashAt >= 0) {
          const key = /(?:^|&)k=([A-Za-z0-9_-]{43})(?:&|$)/.exec(path.slice(hashAt + 1))?.[1];
          const base = path.slice(0, hashAt);
          path = key ? `${base}${base.includes("?") ? "&" : "?"}key=${key}` : base;
        }
        if (path.includes(`dataUrl=${shareExtensionKey}`)) {
          return {
            routes: [{ name: "ShareImport" }],
          };
        }

        return getNavigationStateFromPath(path, config);
      },
      subscribe(listener) {
        const onReceiveURL = ({ url }: { url: string }) => {
          if (url.includes(shareExtensionKey)) {
            listener(shareImportUrl);
            return;
          }
          listener(url);
        };

        const shareIntentStateSubscription = ShareIntentModule?.addListener(
          "onStateChange",
          (event) => {
            if (event.value === "pending") {
              listener(shareImportUrl);
            }
          }
        );
        const shareIntentValueSubscription = ShareIntentModule?.addListener(
          "onChange",
          async () => {
            const url = await Linking.getLinkingURL();
            if (url) {
              onReceiveURL({ url });
            }
          }
        );
        const urlEventSubscription = Linking.addEventListener("url", onReceiveURL);

        return () => {
          shareIntentStateSubscription?.remove();
          shareIntentValueSubscription?.remove();
          urlEventSubscription.remove();
        };
      },
      async getInitialURL() {
        const needsShareRedirect = ShareIntentModule?.hasShareIntent(shareExtensionKey);
        if (needsShareRedirect) {
          return shareImportUrl;
        }

        return await Linking.getLinkingURL();
      },
    }),
    [appScheme, packageName, prefix, shareExtensionKey, shareImportUrl]
  );

  useEffect(() => {
    if (navigationStateReady) return;
    let cancelled = false;

    void (async () => {
      try {
        const initialUrl = await linking.getInitialURL?.();
        if (initialUrl) {
          return;
        }
        if (!cancelled) {
          setInitialNavigationState(startupNavigationState);
        }
      } catch (error) {
        console.warn("Navigation restore error", error);
      } finally {
        if (!cancelled) {
          setNavigationStateReady(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [linking, navigationStateReady, startupNavigationState]);

  const syncNavigationState = () => {
    const rootState = navigationRef.getRootState();
    if (!rootState) return;
    const deepestRoute = getDeepestRoute(rootState);
    const nextRoute = deepestRoute.name;
    setActiveRouteName((prev) => (prev === nextRoute ? prev : nextRoute));

    // The side drawer must sit above everything — including the media dock,
    // which renders as a root overlay. Track drawer status so the dock can hide
    // while the drawer is open.
    const homeRoute: any = rootState.routes?.find?.((item: any) => item.name === "Home");
    const drawerOpen =
      homeRoute?.state?.type === "drawer" &&
      getDrawerStatusFromState(homeRoute.state) === "open";
    setIsDrawerOpen((prev) => (prev === drawerOpen ? prev : drawerOpen));

    // A compilation's picking session lives on exactly two pages: the workspace
    // hub and a collection. Land anywhere else (a queue "go to", a deep link, a
    // drawer swipe) and the session is over — it must never outlive the flow
    // and arm the next collection opened hours later (2026-10-11).
    if (useStore.getState().libraryCollector && !LIBRARY_COLLECTOR_ROUTES.has(nextRoute)) {
      useStore.getState().cancelLibraryCollecting();
    }
    if (nextRoute === "ShareImport") return;

    const store = useStore.getState();
    const routeContext = getActiveWorkspaceRouteContext({
      deepestRouteName: deepestRoute.name,
      deepestParams: deepestRoute.params ?? {},
      workspaces: store.workspaces,
      activeWorkspaceId: store.activeWorkspaceId,
      selectedIdeaId: store.selectedIdeaId,
    });
    setLastCollectionContextId((prev) =>
      prev === routeContext.currentCollectionId ? prev : routeContext.currentCollectionId
    );
  };

  return (
    <ShareIntentProvider
      options={{
        disabled: !ShareIntentModule,
        resetOnBackground: false,
        onResetShareIntent: () => {
          if (!navigationRef.isReady()) return;
          if (navigationRef.getCurrentRoute()?.name === "ShareImport") {
            navigationRef.dispatch(StackActions.popTo("Home"));
          }
        },
      }}
    >
      {!navigationStateReady || !fontsLoaded ? (
        <View
          style={{
            flex: 1,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: "#FDFBF7",
          }}
        >
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : (
      <RootCommitProfiler currentRoute={currentRouteName}>
      <FullPlayerProvider>
      <NavigationContainer
        ref={navigationRef}
        direction={direction}
        linking={linking}
        initialState={initialNavigationState}
        onReady={syncNavigationState}
        onStateChange={syncNavigationState}
      >
        {/* App-level menu layer: the side menu for PUSHED pages (sketch, visited
            collection, scoped Activity), opened by their workspace mark. No edge
            swipe while closed — iOS back owns that edge — but it swipes shut. */}
        <DrawerLayout
          open={sideMenuOpen}
          onOpen={openSideMenu}
          onClose={closeSideMenu}
          swipeEnabled={sideMenuOpen}
          drawerType={SIDE_MENU_DRAWER_TYPE}
          direction={direction}
          drawerPosition={direction === "rtl" ? "right" : "left"}
          drawerStyle={sideMenuDrawerStyle}
          renderDrawerContent={() => (sideMenuEverOpened ? <OverlaySideNav /> : null)}
        >
        <Stack.Navigator screenOptions={ROOT_STACK_SCREEN_OPTIONS} screenListeners={TRANSITION_LISTENERS} initialRouteName="Home">
          <Stack.Screen name="Home" component={DrawerRoutes} />
          <Stack.Screen name="Activity" component={ActivityScreen} />
          <Stack.Screen name="IdeaDetail" component={IdeaDetailScreen} />
          {/* A collection opened as a visit from Activity/Search/Shelf/Revisit — same
              screen as CollectionDetail, pushed here so back returns to the origin. */}
          <Stack.Screen name="CollectionVisit" component={IdeaListScreen} />
          {/* Every idea in one workspace, whichever collection it lives in. */}
          <Stack.Screen name="AllIdeas" component={IdeaListScreen} />
          <Stack.Screen name="SortByEar" component={SortByEarScreen} />
          {/* A finger from the edge moves the paper; back is its key. */}
          <Stack.Screen name="Table" component={TableScreen} options={{ gestureEnabled: false }} />
          <Stack.Screen name="HowYouWrite" component={HowYouWriteScreen} />
          <Stack.Screen name="Places" component={PlacesScreen} />
          <Stack.Screen name="PlaceIdeas" component={PlaceIdeasScreen} />
          <Stack.Screen name="Recording" component={RecordingScreen} />
          <Stack.Screen name="BluetoothCalibration" component={BluetoothCalibrationScreen} />
          <Stack.Screen name="RecentlyDeleted" component={RecentlyDeletedScreen} />
          {/* The full player is NOT a route — it's the PlayerSheet overlay below,
              a sibling of the media dock (per docs/audio-architecture-plan.md). */}
          <Stack.Screen name="ShareImport">
            {() => <ShareImportScreen fallbackCollectionId={lastCollectionContextId} />}
          </Stack.Screen>
          <Stack.Screen name="Editor" component={EditorScreen} />
          <Stack.Screen name="LyricsVersion" component={LyricsVersionScreen} />
          <Stack.Screen name="ChordSheet" component={ChordSheetScreen} />
          <Stack.Screen name="SongbookReader" component={SongbookReaderScreen} />
          <Stack.Screen name="SetlistSong" component={SetlistSongScreen} />
          <Stack.Screen name="TransferReceive" component={TransferReceiveScreen} />
        </Stack.Navigator>
        </DrawerLayout>
        <PlayerSheetPositionProvider>
        <GlobalMediaDock
          activeRouteName={activeRouteName}
          hidden={anyMenuOpen}
          onOpenPlayer={openPlayerSheet}
          onOpenRecording={openRecordingFromDock}
          onOpenIdea={openIdeaFromDock}
        />
        <PlayerSheet
          activeRouteName={activeRouteName}
          isDrawerOpen={anyMenuOpen}
          navigateRoot={navigateRoot}
        />
        </PlayerSheetPositionProvider>
        <ImportProgressBanner hidden={anyMenuOpen} />
        <PersistFailureBanner hidden={anyMenuOpen} />
        <DuplicateReviewSheet />
        <LibraryProcessHost drawerOpen={anyMenuOpen} />
        {/* A SongNook Send seal running behind the app: its pill, or its sheet. */}
        <SendJobHost drawerOpen={anyMenuOpen} />
        {/* Quiet confirmations — above the dock, below AppDialogHost (which mounts
            at the root, outside the navigator). */}
        <ToastHost />
        {/* The SongNook Send sheet — one host, every "SongNook Send" row opens it. */}
        <SendLinkHost />
        {/* A received parcel's front door — every road into a package opens it. */}
        <ReceivedParcelHost />
        {/* An idea's photo, whole: the player, a sketch's page and its menu open it. */}
        <IdeaPhotoHost />
      </NavigationContainer>
      <RestoreRestartGate />
      <WelcomeGate />
      <AutomaticBackupAsk />
      </FullPlayerProvider>
      </RootCommitProfiler>
      )}
    </ShareIntentProvider>
  );
}

/**
 * The question asked over a held safety copy (audit 2026-11-02, root cause 7). It waits
 * for its answer: a later dialog queues behind it instead of dropping it (12g G-M3).
 * Not now, Android back and a scrim tap all keep the copy held for the next launch.
 */
function askAboutSafetyCopy(copy: SafetyCopy, title: string, countLiveIdeas: () => number) {
  const date = new Date(copy.savedAt).toLocaleDateString(currentFormatLocale(), {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const restore = () => {
    void appActions.restoreLibraryFromSafetyCopy().then(
      (count) => {
        if (count === 0) return;
        // haptics vocabulary `success`: the library came back.
        haptic.success();
        toast(i18n.t("safetyCopy.restored"), "checkmark-outline");
      },
      (error) => {
        if (tellIfLibraryBusy(error)) return;
        persistLog("flush.failed", `safety copy restore: ${describeError(error)}`);
        AppAlert.error(i18n.t("safetyCopy.restoreFailedTitle"), i18n.t("safetyCopy.restoreFailedBody"));
      }
    );
  };
  const startFresh = () => {
    AppAlert.destructive(
      i18n.t("safetyCopy.startFreshTitle"),
      i18n.t("safetyCopy.startFreshBody", { date }),
      () => {
        // The one door that lets the copy go. An empty library may now reach the mirror.
        if (countLiveIdeas() === 0) authorizeIntentionalEmptyStateWrite();
        void releaseHeldSafetyCopy().catch(() => {});
      },
      { confirmLabel: i18n.t("safetyCopy.startFresh") }
    );
  };
  AppAlert.custom(
    title,
    i18n.t("safetyCopy.body", { count: copy.ideaCount, date }),
    [
      { label: i18n.t("recovery.restoreLibraryNotNow"), style: "cancel" },
      { label: i18n.t("recovery.restoreLibraryRestore"), style: "default", icon: "refresh-outline", onPress: restore },
      { label: i18n.t("safetyCopy.startFresh"), style: "default", onPress: startFresh },
    ],
    { waitsForAnswer: true }
  );
}

export default function App() {
  const locale = useLocaleBootstrap();
  // RevenueCat: once per launch. Inert on builds without its native side.
  useEffect(() => {
    void initBilling();
    // The word games' free tries live beside the free month (services/sparkTries.ts).
    void loadSparkTries();
    void loadPageTries();
    void loadProUse();
  }, []);
  const { t } = useTranslation();
  const [hasHydrated, setHasHydrated] = useState(() => useStore.persist.hasHydrated());
  // A clip played for a few seconds is no longer unheard (Revisit).
  useEffect(() => startHeardTracker(), []);
  useEffect(() => startPlaceNaming(), []);
  // Automatic backup (decision C): runs when due while the app is open and idle.
  useAutomaticBackupScheduler(hasHydrated);
  // Hydration can FAIL (disk unreadable — transient during dev reloads, rare in
  // production). Retry with backoff; after that, show a retry screen. Never present a
  // writable empty library over an unread disk (2026-07-28 empty-boot incident).
  const [hydrationFailed, setHydrationFailed] = useState(false);
  const hydrationRetries = useRef(0);

  useEffect(() => {
    const unsubscribeStartHydration = useStore.persist.onHydrate(() => {
      setHasHydrated(false);
    });
    const unsubscribeFinishHydration = useStore.persist.onFinishHydration(() => {
      setHasHydrated(true);
    });
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribeHydrationResult = onHydrationResult((error) => {
      if (!error) {
        hydrationRetries.current = 0;
        setHydrationFailed(false);
        return;
      }
      if (hydrationRetries.current < 3) {
        hydrationRetries.current += 1;
        retryTimer = setTimeout(() => {
          void useStore.persist.rehydrate();
        }, 300 * hydrationRetries.current);
        return;
      }
      setHydrationFailed(true);
    });

    // No catch-up rehydrate here: the store auto-hydrates at module import, and
    // onHydrationResult replays a pre-mount failure to this subscriber, so the retry
    // path above covers every case. A second rehydrate while the first is in flight
    // let two disk reads race — a transient empty read finishing first presented a
    // false "empty library" boot over a healthy disk (2026-07-31 false restore prompt).

    return () => {
      unsubscribeStartHydration();
      unsubscribeFinishHydration();
      unsubscribeHydrationResult();
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, []);

  // The launch sequence runs ONCE PER JS PROCESS, the first time the store is hydrated.
  // An Android activity rebuild (fold, font or display size, language) remounts App in
  // the live process with the store already hydrated; keyed on the mount, this reran
  // take recovery and the temp sweeps mid-take and deleted the file the recorder was
  // writing (audit 2026-11-02, 10-H1). "again" lets a later hydration retry only when
  // the disk read was not yet authoritative.
  useLaunchSequence(hasHydrated, "app.launch", async () => {
    // Sweep stale share/export temp files after hydration so the app does not keep growing
    // storage usage from artifacts that were never part of persisted user state.
    {
      await cleanupStaleShareTempFiles();
      // Nothing is mid-backup at launch: any backup zip left in temp goes now, so a
      // manual backup never keeps a copy on the phone after its share sheet.
      await cleanupStaleDisasterRecoveryBackupFiles(0);
      const hydratedState = useStore.getState();
      // Whatever decides "nothing points at this file" needs the whole library. A boot
      // that couldn't read it (a damaged meta row) or set a workspace aside would call
      // that workspace's restored or trashed audio garbage (audit 2026-11-02, 03 #8).
      const libraryReadWhole =
        isHydrationReadAuthoritative() && getHydrationDegradedWorkspaceIds().length === 0;
      if (libraryReadWhole) await cleanupInterruptedDisasterRecoveryRestores(hydratedState.workspaces);
      // The trash safety net: any file the library still points at that a mistaken
      // delete sent to the trash comes back BEFORE the purge can make it permanent.
      await restoreReferencedFilesFromTrash(useStore.getState().workspaces);
      // Recently deleted: records past their 30 days go, with their files (decision A).
      await purgeExpiredRecentlyDeleted().catch((error) =>
        console.warn("[RecentlyDeleted] Purge skipped", error)
      );
      // Permanently purge quarantined (deleted) audio past its retention window.
      if (libraryReadWhole) await purgeExpiredTrash();
      await resumePendingWorkspaceArchiveOperations();
      // Picker copies left by an import (or a backup file picked for a restore) that a
      // kill interrupted: nothing is mid-import at launch, so they go. Never the
      // originals, which live outside the app; held back while an unarchive may still
      // need a package it picked.
      if (!(await hasPendingWorkspaceArchiveOperations())) await sweepPickerCache();
      // Share-intake copies a day old (App Group on iOS, share-intake on Android): a
      // share cancelled, killed or skipped (06-3). A fresh one may be this launch's share.
      await sweepSharedInCopies();

      // Backfill clip durations the import-time hydration queue never finished (it's
      // in-memory and single-shot: app restarts, probe timeouts, and archive restores
      // all leave clips stuck at "0:00" until played). Queued work is paced and
      // yields to foreground audio, so this is safe to fire on every launch.
      enqueueMissingMetadataBackfill(useStore.getState().workspaces);
      // A draft sketch left behind by a kill mid-edit would stay hidden forever.
      appActions.recoverStrandedDrafts();

      // Recovery (audit 2026-11-02, root cause 7). The copy of the library on this phone
      // is offered whenever this boot came up short: empty, a damaged meta row (nothing
      // read), or a workspace set aside. Offering it HOLDS it first, out of reach of any
      // write this session makes; "Not now" leaves it held and the question comes back
      // next launch. Restore merges it in (nothing here is replaced); only a confirmed
      // "Start fresh" lets it go. Nothing is frozen while the question is up.
      const liveIdeaCount = hydratedState.workspaces.reduce(
        (sum, ws) => sum + ws.ideas.length,
        0
      );
      const countLiveIdeas = () =>
        useStore.getState().workspaces.reduce((sum, ws) => sum + ws.ideas.length, 0);
      const damagedRead = getHydrationReadOutcome() === "failed";
      const degradedWorkspaceIds = getHydrationDegradedWorkspaceIds();
      // "The disk held no library" needs an authoritative read; an unsettled one belongs
      // to the retry screen, and this sequence runs again if a later hydration lands.
      if (liveIdeaCount === 0 && !damagedRead && !isHydrationReadAuthoritative()) return "again";
      const bootCameUpShort = damagedRead || degradedWorkspaceIds.length > 0 || liveIdeaCount === 0;
      const copy = await readSafetyCopy().catch(() => null);
      // Re-check an empty library at the last moment: a late hydration may have landed
      // the real one, and a prompt over a healthy library is noise.
      const stillShort =
        damagedRead || degradedWorkspaceIds.length > 0 || countLiveIdeas() === 0;
      if (copy && (copy.held || (bootCameUpShort && stillShort))) {
        // A phone holding a library is not a first launch: no welcome over this question.
        useStore.getState().setHasSeenWelcome(true);
        const held = (await holdSafetyCopy().catch(() => null)) ?? copy;
        askAboutSafetyCopy(
          held,
          degradedWorkspaceIds.length > 0 && !damagedRead
            ? i18n.t("recovery.degradedTitle")
            : i18n.t("recovery.restoreLibraryTitle"),
          countLiveIdeas
        );
        useStore.getState().markFirstLaunch();
        return "done";
      }

      // A hydrate that had to set a workspace aside (corrupt/missing shard row —
      // bytes quarantined by the storage adapter) is a partial data incident the
      // user must hear about; silence here is how libraries shrink unnoticed.
      if (degradedWorkspaceIds.length > 0) {
        AppAlert.info(
          i18n.t("recovery.degradedTitle"),
          i18n.t("recovery.degradedBody", { count: degradedWorkspaceIds.length })
        );
        useStore.getState().markFirstLaunch();
        return "done";
      }
      // Fresh install with no recoverable copy: the starter "My Songs"/"Ideas" library is
      // already in place (createInitialWorkspace), so there's nothing to seed here.

      // Anchor the store-review timing rule on the very first launch. Runs after the
      // recovery check so a pending restore prompt never races a persist write.
      useStore.getState().markFirstLaunch();

      // A shadow manifest NEWER than the store, holding work the store lacks, means the
      // previous session's store writes stopped landing while the mirror kept up
      // (2026-09-07). Offer it — never adopt it silently.
      if (liveIdeaCount > 0 && !isPersistBlocked()) {
        const newer = await detectNewerManifest(useStore.getState().workspaces).catch(() => null);
        if (newer && countLiveIdeas() > 0) {
          persistLog(
            "manifest.newer",
            `manifest ${new Date(newer.manifestAt).toISOString()} vs store ${new Date(newer.storeAt).toISOString()}: ` +
              `${newer.missingIdeas} ideas, ${newer.missingClips} clips missing`
          );
          AppAlert.custom(
            i18n.t("recovery.newerCopyTitle"),
            i18n.t("recovery.newerCopyBody"),
            [
              { label: i18n.t("recovery.newerCopyKeep"), style: "cancel" },
              {
                label: i18n.t("recovery.newerCopyRestore"),
                style: "default",
                icon: "refresh-outline",
                onPress: () => {
                  void appActions.restoreLibraryFromNewerManifest().catch((error) => {
                    persistLog("flush.failed", `manifest restore: ${describeError(error)}`);
                  });
                },
              },
            ]
          );
          return "done";
        }
      }

      const recordingRecovery = await recoverPendingRecordingSession();
      if (recordingRecovery.status === "recovered") {
        AppAlert.info(
          i18n.t("recovery.clipRecoveredTitle"),
          i18n.t("recovery.clipRecoveredBody", { title: recordingRecovery.title })
        );
        return "done";
      } else if (recordingRecovery.status === "empty") {
        AppAlert.info(i18n.t("recovery.clipEmptyTitle"), i18n.t("recovery.clipEmptyBody"));
        return "done";
      } else if (recordingRecovery.status === "failed") {
        AppAlert.info(i18n.t("recovery.clipRecoveryFailedTitle"), i18n.t("recovery.clipRecoveryFailedBody"));
        return "done";
      }

      const state = useStore.getState();
      if (
        !shouldPromptForBackupReminder({
          workspaces: state.workspaces,
          backupReminderFrequency: state.backupReminderFrequency,
          lastSuccessfulBackupAt: state.lastSuccessfulBackupAt,
          automaticBackupLastCompletedAt: state.automaticBackup.lastCompletedAt,
          firstLaunchAt: state.firstLaunchAt,
          backupReminderLastPromptedAt: state.backupReminderLastPromptedAt,
        })
      ) {
        return "done";
      }

      // Showing it IS the event that starts the next interval — whichever button is
      // tapped (or none), it does not come back until a full interval has passed.
      state.setBackupReminderLastPromptedAt(Date.now());
      // Descriptions turn these into RICH rows (icon in a tinted circle + bold label +
      // subtitle) instead of plain centered buttons — every row then shares the same
      // left-aligned layout regardless of icon/label length, which plain centering
      // doesn't (a row with no icon centers differently than one with icon+long label).
      // "Later" stays a plain button below a divider, matching the app's other
      // rich-dialogs (see promptForImportDatePreference): options first, dismiss last.
      AppAlert.custom(
        i18n.t("backupReminder.title"),
        buildBackupReminderPromptMessage({
          backupReminderFrequency: state.backupReminderFrequency,
          lastSuccessfulBackupAt: state.lastSuccessfulBackupAt,
        }),
        [
          {
            label: i18n.t("backupReminder.turnOff"),
            description: i18n.t("backupReminder.turnOffHint"),
            style: "default",
            icon: "notifications-off-outline",
            onPress: () => {
              useStore.getState().setBackupReminderFrequency("off");
            },
          },
          {
            label: i18n.t("backupReminder.settings"),
            // Not "Open Settings" — that phrase is reserved elsewhere for the OS
            // settings app (mic/notification permissions); this stays in-app.
            description: i18n.t("backupReminder.settingsHint"),
            style: "default",
            icon: "settings-outline",
            onPress: () => {
              if (!navigationRef.isReady()) return;
              // Deep-links straight to Library & Backups (not just the Settings
              // overview) so the button does exactly what its subtitle promises.
              navigationRef.dispatch(
                StackActions.popTo("Home", {
                  screen: "SettingsHome",
                  params: { initialView: "library", openToken: Date.now() },
                })
              );
            },
          },
          { label: i18n.t("backupReminder.later"), style: "cancel" },
        ]
      );
      return "done";
    }
  });

  if (!locale.language) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: "#FDFBF7" }}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  const direction = locale.language === "he" ? "rtl" : "ltr";

  return (
    <LocaleProvider language={locale.language}>
    <GestureHandlerRootView style={{ flex: 1, direction }}>
      <AppErrorBoundary>
      {/* The whole app is light-on-paper; one root status bar replaces the
          per-screen instances (only ~half the screens had one). */}
      <StatusBar style="dark" />
      <SafeAreaProvider>
        <AudioRecorderProvider>
          <ActionMenuHost />
          <AppDialogHost />
          <ProUpsellHost />
          <FeedbackHost />
          {hasHydrated ? <FreeMonthNotices /> : null}
          {!hasHydrated ? (
            // Hold the app shell until persist rehydrates so no screen can mount against the
            // default store and accidentally serialize an empty snapshot back to AsyncStorage.
            <View
              style={{
                flex: 1,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: "#FDFBF7",
              }}
            >
              {hydrationFailed ? (
                <EmptyState
                  icon="refresh-outline"
                  title={t("bootRecovery.openFailedTitle")}
                  body={t("bootRecovery.openFailedBody")}
                  actionLabel={t("common.retry")}
                  onAction={() => {
                    hydrationRetries.current = 0;
                    setHydrationFailed(false);
                    void useStore.persist.rehydrate();
                  }}
                />
              ) : (
                <ActivityIndicator color={colors.primary} />
              )}
            </View>
          ) : (
            <AppContent />
          )}
        </AudioRecorderProvider>
      </SafeAreaProvider>
      </AppErrorBoundary>
    </GestureHandlerRootView>
    </LocaleProvider>
  );
}
