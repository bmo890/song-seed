import { META_DOT_WIDE, metaLine } from "../../../i18n/direction";
import { usePickingSongLabel } from "../../common/pickingSongLabel";
import { useMemo, useState } from "react";
import ReAnimated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
} from "react-native-reanimated";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { dirIcon } from "../../../design/directionalIcons";
import { IdeaListHeaderSection } from "../components/IdeaListHeaderSection";
import { WorkspaceAvatar } from "../../common/WorkspaceAvatar";
import { IconButton } from "../../common/IconButton";
import { SideMenuButton } from "../../common/SideMenuButton";
import { PickerEyebrow } from "../../common/PickerEyebrow";
import { getLibraryCollectorIcon } from "../../../domain/libraryCollectorPresentation";
import { InkLink } from "../../common/InkLink";
import { SortDoors } from "../../common/SortDoors";
import { ideasToSort } from "../../../domain/sortByEar";
import { useShelfStore } from "../../../state/useShelfStore";
import { ReadOnlyLine } from "../../common/ReadOnlyLine";
import { ReceivedPackageMoveModal } from "../../common/ReceivedPackageMoveModal";
import { SentLinkChip } from "../../common/SentLinkChip";
import { visitCollection } from "../../../navigation";
import { styles } from "../../../styles";
import { useCollectionScreen } from "../provider/CollectionScreenProvider";
import { appActions } from "../../../state/actions";
import { useStore } from "../../../state/useStore";
import { colors, spacing } from "../../../design/tokens";
import { formatLastEdited } from "../../../utils";
import { getCollectionLastWorkedAt } from "../../../domain/libraryNavigation";
import { UserText } from "../../../i18n";
import { useTranslation } from "react-i18next";
import { Press } from "../../common/Press";
import { CollectionCover, CollectionCoverById, NAV_COVER_SIZE, OriginCover } from "../../common/CollectionCover";
import { openCollectionCover } from "../../../services/ideaPhotoActions";

/**
 * Fixed nav row: back/hamburger, compact workspace identity (fades in as the
 * large identity block slides away beneath it), overflow menu.
 */
export function CollectionHeaderSection() {
  const { t } = useTranslation();
  const { screen } = useCollectionScreen();

  const workspace = screen.activeWorkspace;

  // Compact identity fades in across the last stretch of the identity block's
  // slide-out, so one title is always readable — never both, never neither.
  // Locals only: capturing `screen` would serialize the whole context into the worklet.
  const scrollY = screen.scrollY;
  const collapsibleHeaderHeight = screen.collapsibleHeaderHeight;
  const compactTitleStyle = useAnimatedStyle(() => {
    const h = collapsibleHeaderHeight.value;
    if (h <= 0) return { opacity: 0 };
    return {
      opacity: interpolate(
        scrollY.value,
        [h * 0.45, h * 0.95],
        [0, 1],
        Extrapolation.CLAMP
      ),
    };
  });
  // The WHERE · WHAT eyebrow owns the same slot and yields it to the compact
  // title over the same window.
  const eyebrowStyle = useAnimatedStyle(() => {
    const h = collapsibleHeaderHeight.value;
    if (h <= 0) return { opacity: 1 };
    return {
      opacity: interpolate(
        scrollY.value,
        [h * 0.45, h * 0.95],
        [1, 0],
        Extrapolation.CLAMP
      ),
    };
  });
  // The container this collection sits in — the workspace's own mark + name, no
  // type word (the page's type is the page you are on) and no chevron next to the
  // hamburger. The avatar is the affordance: the same mark the hub and the drawer
  // wear, so it reads as "inside My Songs" and taps through to it.
  const upLink = screen.upLink;
  const eyebrowText = upLink?.label ?? "";

  const compactTitle = (
    <ReAnimated.View
      style={[collStyles.navCompact, collStyles.navSlotOverlay, screen.isVisit ? collStyles.navVisitSlot : null, compactTitleStyle]}
      pointerEvents="none"
    >
      {workspace ? (
        <WorkspaceAvatar
          color={workspace.color}
          name={workspace.title}
          size={16}
          avatarKey={workspace.avatarKey}
        />
      ) : null}
      <Text style={collStyles.navCompactTitle} numberOfLines={1}>
        {screen.pageTitle}
      </Text>
    </ReAnimated.View>
  );

  // Hidden while selecting AND while the page is a picker — a picker has
  // exactly one chrome (the footer), so the overflow never flickers in
  // and out as the first card is picked.
  const overflowButton =
    !screen.listSelectionMode && !screen.pickerMode ? (
      <IconButton
        testID="collection-overflow"
        icon="ellipsis-horizontal"
        tone="muted"
        size={20}
        onPress={() => (screen.headerMenuOpen ? screen.closeHeaderMenu() : screen.openHeaderMenu())}
        accessibilityLabel={t("collection.options")}
      />
    ) : (
      <View style={styles.ideasHeaderMenuBtnPlaceholder} />
    );

  if (screen.isVisit) {
    // A visit (pushed from Activity / Search / Shelf / Revisit): the whole lead is
    // ONE back button labelled with where back actually lands — the sketch page's
    // "‹ IDEAS" grammar. No hamburger here: the side menu opens from the
    // workspace mark beside the overflow.
    const originLabel = screen.originLabel ?? "";
    return (
      <View style={collStyles.navRow}>
        <Pressable
          testID="header-back"
          accessibilityRole="button"
          accessibilityLabel={originLabel ? t("common.backTo", { label: originLabel }) : t("common.back")}
          style={({ pressed }) => [collStyles.navLead, pressed ? styles.pressDown : null]}
          onPress={screen.onBack}
          hitSlop={8}
        >
          <Ionicons name={dirIcon("chevron-back")} size={22} color={colors.textStrong} />
          <View style={collStyles.navSlot}>
            <ReAnimated.View style={[collStyles.navEyebrowRow, collStyles.navVisitSlot, eyebrowStyle]} pointerEvents="none">
              <OriginCover />
              <Text style={collStyles.navEyebrow} numberOfLines={1}>{originLabel}</Text>
            </ReAnimated.View>
            {compactTitle}
          </View>
        </Pressable>
        <View style={collStyles.navTrail}>
          {/* The side menu's door on a pushed page — hidden while selecting or
              picking, when leaving would abandon the task. */}
          {!screen.listSelectionMode && !screen.pickerMode ? <SideMenuButton /> : null}
          {overflowButton}
        </View>
      </View>
    );
  }

  return (
    <View style={collStyles.navRow}>
      {screen.pickerMode && upLink ? (
        // A picker is a task, not a place (side-menu law): no hamburger. The
        // lead is an honest back chevron up to the hub, where the next
        // collection to pick from is chosen.
        <Pressable
          testID="header-back"
          style={({ pressed }) => [collStyles.navBtn, pressed ? styles.pressDown : null]}
          onPress={upLink.onPress}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t("common.backTo", { label: upLink.label })}
        >
          <Ionicons name={dirIcon("chevron-back")} size={22} color={colors.textStrong} />
        </Pressable>
      ) : (
        <Pressable
          testID="header-menu"
          style={({ pressed }) => [collStyles.navBtn, pressed ? styles.pressDown : null]}
          onPress={screen.openDrawer}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={t("workspaceBrowse.openMenu")}
        >
          <Ionicons name="menu-outline" size={22} color={colors.textSecondary} />
        </Pressable>
      )}

      {/* One slot, two occupants: the "◐ MY SONGS" up-link while the identity
          block is on screen; the compact title once it has scrolled away. */}
      <View style={collStyles.navSlot}>
        <ReAnimated.View style={[collStyles.navEyebrowRow, eyebrowStyle]}>
          <Pressable
            testID="collection-up-link"
            accessibilityRole="button"
            accessibilityLabel={upLink ? t("common.backTo", { label: upLink.label }) : eyebrowText}
            disabled={!upLink}
            onPress={upLink?.onPress}
            hitSlop={8}
            style={({ pressed }) => [collStyles.navEyebrowPress, pressed ? styles.pressDown : null]}
          >
            {upLink?.collectionId ? (
              <CollectionCoverById id={upLink.collectionId} size={NAV_COVER_SIZE} />
            ) : workspace ? (
              <WorkspaceAvatar
                color={workspace.color}
                name={workspace.title}
                size={16}
                avatarKey={workspace.avatarKey}
              />
            ) : null}
            <Text style={collStyles.navEyebrow} numberOfLines={1}>{eyebrowText}</Text>
          </Pressable>
        </ReAnimated.View>
        {compactTitle}
      </View>

      {overflowButton}
    </View>
  );
}

/**
 * The collapsible identity block (workspace eyebrow, large collection title,
 * seeds/edited meta, description). Rendered inside CollapsingHeaderOverlay so
 * it slides up and clips away under the nav on scroll.
 */
export function CollectionCollapsibleIdentity() {
  const { t } = useTranslation();
  const { screen } = useCollectionScreen();
  const collection = screen.currentCollection;
  const workspace = screen.activeWorkspace;
  const libraryCollector = useStore((s) => s.libraryCollector);
  const pickingSongTarget = useStore((s) => s.songTargetPicker != null);
  const pickingSongLabel = usePickingSongLabel();
  // "Edited" means the newest work anywhere in the collection's scope — saving a
  // clip doesn't touch the collection object itself, so its own updatedAt alone
  // goes stale the moment recording is the only activity (2026-08-26 audit B12).
  // Memoized on the workspace object: the scope walk over every idea's clips ran
  // on every render of this header (every store write reaching the screen).
  const lastEditedMeta = useMemo(() => {
    if (!collection) return "";
    return formatLastEdited(
      workspace
        ? Math.max(collection.updatedAt, getCollectionLastWorkedAt(workspace, collection.id))
        : collection.updatedAt
    );
  }, [workspace, collection]);
  const [keepOpen, setKeepOpen] = useState(false);
  const shelved = useShelfStore((s) => s.entries);
  // Something here still lies where it landed: the doors to sorting stand in the open.
  const hasToSort = useMemo(
    () =>
      collection != null &&
      !screen.isReadOnly &&
      ideasToSort(workspace, collection.id, new Set(shelved.map((entry) => entry.id))).length > 0,
    [collection, screen.isReadOnly, shelved, workspace]
  );
  if (screen.isAllIdeas) {
    return (
      <View style={collStyles.identityBlock} pointerEvents="none">
        <Text style={collStyles.collectionTitle} numberOfLines={2}>{screen.pageTitle}</Text>
        <Text style={collStyles.meta}>{screen.ideasHeaderMeta}</Text>
      </View>
    );
  }
  if (!collection) return null;

  const ideaMeta = screen.ideasHeaderMeta;
  const meta = metaLine([ideaMeta, lastEditedMeta].filter(Boolean), META_DOT_WIDE);

  return (
    // Non-interactive (box-none): drags on the title fall through to the list
    // beneath; only the "Keep this…" link on a received package takes touches.
    <View style={collStyles.identityBlock} pointerEvents="box-none">
      {/* The WHERE eyebrow rides in the nav row as the up-link (2026-09-07). The
          picker eyebrow (2026-09-11) sits here, above the title: this page is
          the place you are picking FROM, and the line says what for. */}
      {libraryCollector ? (
        <PickerEyebrow
          testID="picker-eyebrow"
          icon={getLibraryCollectorIcon(libraryCollector.kind)}
          label={t("selection.addingTo", { title: libraryCollector.targetTitle })}
          userValue={libraryCollector.targetTitle}
        />
      ) : pickingSongTarget ? (
        <PickerEyebrow testID="picker-eyebrow" icon="document-text-outline" label={pickingSongLabel} />
      ) : null}
      {/* The cover sits beside the title and its meta line, like an album's art beside
          its name (founder, 2026-12-29); a tap opens it whole, to look or to change. */}
      <View style={coverStyles.row} pointerEvents="box-none">
        <View style={coverStyles.words} pointerEvents="none">
          <UserText value={collection.title} style={collStyles.collectionTitle} numberOfLines={2}>
            {collection.title}
          </UserText>
          <Text style={collStyles.meta}>{meta}</Text>
        </View>
        <Press
          onPress={() => openCollectionCover(collection.id)}
          accessibilityRole="imagebutton"
          accessibilityLabel={t("ideaPhoto.cover")}
          testID="collection-cover"
        >
          <CollectionCover collection={collection} size={COVER_SIZE} />
        </Press>
      </View>
      {/* An archive reads only; a parcel says the same through its Keep link below. */}
      {screen.readOnlyReason === "archived" ? <ReadOnlyLine reason="archived" style={collStyles.meta} /> : null}
      {collection.description ? (
        <UserText value={collection.description} style={collStyles.description} numberOfLines={2}>
          {collection.description}
        </UserText>
      ) : null}
      {/* A link this device made for this collection: "Link active · N days
          left · Copy" (the same chip a setlist wears). Renders nothing otherwise. */}
      <View style={collStyles.linkRow} pointerEvents="box-none">
        <SentLinkChip entityId={collection.id} />
      </View>
      {hasToSort && workspace && !libraryCollector && !pickingSongTarget ? (
        <SortDoors
          navigation={screen.navigation}
          workspaceId={workspace.id}
          collectionId={collection.id}
          testID="collection-sort"
        />
      ) : null}
      {/* A received package's one real decision, in the open: where it lives
          (founder, 2026-10-11 — not behind the ⋯). */}
      {screen.isReceivedWorkspace && workspace ? (
        <>
          <View style={collStyles.keepRow}>
            <InkLink icon="arrow-forward-outline" label={t("received.movePackage")} onPress={() => setKeepOpen(true)} testID="collection-keep" />
          </View>
          <ReceivedPackageMoveModal
            packageIds={[workspace.id]}
            visible={keepOpen}
            onClose={() => setKeepOpen(false)}
            onDone={(result) => {
              if (result.kind === "moved" && result.collectionIds[0]) {
                // The collection kept its id; it now lives in the destination —
                // open it there, so the next thing you see is where it went.
                visitCollection(screen.navigation, {
                  collectionId: result.collectionIds[0],
                  workspaceId: result.workspaceId,
                });
              }
            }}
          />
        </>
      ) : null}
    </View>
  );
}

/** Search field + clipboard/duplicate banners — pinned under the nav. */
export function CollectionSearchSection() {
  const { screen } = useCollectionScreen();
  const cancelClipboard = () => useStore.getState().setClipClipboard(null);

  return (
    <IdeaListHeaderSection
      hasActivityRangeFilter={screen.hasActivityRangeFilter}
      activityLabel={screen.activityLabel}
      collectionId={screen.collectionId ?? ""}
      // Nothing is pasted into a parcel, an archive or All ideas: no Paste banner there.
      clipClipboard={screen.isReadOnly || screen.isAllIdeas ? null : screen.clipClipboard}
      duplicateWarningText={screen.duplicateWarningText}
      onClearActivityRange={() => {
        (screen.navigation as any).setParams({
          activityRangeStartTs: undefined,
          activityRangeEndTs: undefined,
          activityMetricFilter: undefined,
          activityLabel: undefined,
        });
      }}
      onPasteClipboard={() => {
        void appActions.pasteClipboardToCollection(screen.collectionId!);
      }}
      onCancelClipboard={cancelClipboard}
    />
  );
}

const collStyles = StyleSheet.create({
  // The received package's Keep link, under the identity text.
  keepRow: {
    marginTop: 10,
    alignSelf: "flex-start",
  },
  linkRow: {
    marginTop: 8,
    alignSelf: "flex-start",
  },
  navRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 8,
    marginBottom: 12,
  },
  navBtn: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  navSlot: {
    flex: 1,
    minWidth: 0,
    minHeight: 36,
    justifyContent: "center",
  },
  navSlotOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
  },
  navEyebrowRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minWidth: 0,
  },
  navEyebrowPress: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 36,
    minWidth: 0,
    flexShrink: 1,
    paddingHorizontal: 4,
  },
  navEyebrow: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 11,
    lineHeight: 16,
    color: colors.eyebrow,
    letterSpacing: 1.4,
    textTransform: "uppercase",
    flexShrink: 1,
  },
  navCompact: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 8,
    overflow: "hidden",
  },
  // A visit's lead: chevron + origin label as ONE back button, mirroring the
  // sketch page's nav lead so sibling pushed pages share a grammar.
  navTrail: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  navLead: {
    flex: 1,
    minWidth: 0,
    minHeight: 36,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  // On a visit the label hugs the chevron exactly as the sketch page's does, and
  // the compact title that crossfades over it shares the same left edge.
  navVisitSlot: {
    paddingHorizontal: 2,
  },
  navCompactTitle: {
    flex: 1,
    fontFamily: "Lora_500Medium",
    fontSize: 17,
    color: "#1C1C19",
  },
  identityBlock: {
    paddingHorizontal: 14,
    paddingBottom: 20,
    gap: 4,
    backgroundColor: "#FDFBF7",
  },
  collectionTitle: {
    fontFamily: "Lora_500Medium",
    fontSize: 36,
    lineHeight: 44,
    color: "#1C1C19",
  },
  meta: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
    lineHeight: 18,
    color: "#84736f",
    marginTop: 2,
  },
  description: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 13,
    lineHeight: 20,
    color: "#524440",
    marginTop: 2,
  },
});

/** Beside a two-line Lora title and its meta line: present, never a hero. */
const COVER_SIZE = 72;

const coverStyles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
  },
  words: {
    flex: 1,
    minWidth: 0,
  },
});
