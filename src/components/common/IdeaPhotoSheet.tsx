import { useEffect, useState } from "react";
import { Image, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { BottomSheet } from "./BottomSheet";
import { Button } from "./Button";
import { IdeaPhotoThumb } from "./IdeaPhotoThumb";
import { Press } from "./Press";
import { coverUris } from "../../design/covers";
import { COLLECTION_COVERS, coverNameOf } from "../../domain/collectionCovers";
import { useProLocked } from "./ProMark";
import { colors, radii, spacing, text as textTokens } from "../../design/tokens";
import { durations } from "../../design/motion";
import { UserText } from "../../i18n";
import { canWearPhoto, chooseCover, choosePhoto, mayChangePhoto, removePhoto } from "../../services/ideaPhotoActions";
import { findIdeaInLibrary, findWorkspaceOfIdea } from "../../state/librarySelectors";
import { useIdeaPhotoStore, type PhotoTarget } from "../../state/useIdeaPhotoStore";
import { locateCollection } from "../../domain/itemLocator";
import { useStore } from "../../state/useStore";
import { isIdeaTitleAutoNamed } from "../../utils";
import { isReadOnlyWorkspace } from "../../domain/workspaceVisibility";

/** Root-mounted: the one photo sheet, for whichever idea or collection was asked for. */
export function IdeaPhotoHost() {
  const target = useIdeaPhotoStore((s) => s.target);
  const seq = useIdeaPhotoStore((s) => s.seq);
  if (!target) return null;
  return <IdeaPhotoSheet key={seq} target={target} />;
}

/** What the sheet shows for its target: the name, whether it was typed, the photo,
 *  and the workspace it lives in. */
function usePhotoHolder(target: PhotoTarget) {
  return useStore(
    useShallow((s) => {
      if (target.kind === "idea") {
        const idea = findIdeaInLibrary(s.workspaces, target.id);
        return {
          title: idea?.title ?? "",
          autoNamed: !!idea && isIdeaTitleAutoNamed(idea),
          photo: idea?.photo,
          cover: undefined,
          workspace: findWorkspaceOfIdea(s.workspaces, target.id),
        };
      }
      const found = locateCollection(s.workspaces, target.id);
      return {
        title: found?.collection.title ?? "",
        autoNamed: false,
        photo: found?.collection.photo,
        cover: found ? coverNameOf(found.collection) : undefined,
        workspace: found?.workspace ?? null,
      };
    })
  );
}

/** An idea's photo or a collection's cover, whole, with what can be done to it. A
 *  collection always has one: beneath it are the built-in covers and the way to your own
 *  photos. In a parcel or an archive it can only be looked at. */
function IdeaPhotoSheet({ target }: { target: PhotoTarget }) {
  const { t } = useTranslation();
  const { height, width } = useWindowDimensions();
  // Every cover at once, nothing to scroll.
  const coverSize = Math.min(
    56,
    Math.floor((width - SHEET_SIDES - spacing.xs * (COVERS_PER_ROW - 1)) / COVERS_PER_ROW) - COVER_FRAME * 2
  );
  const close = useIdeaPhotoStore((s) => s.close);
  const holder = usePhotoHolder(target);
  const readOnly = !holder.workspace || isReadOnlyWorkspace(holder.workspace);
  const changeIsPro = useProLocked("idea-photo");
  const [canChange] = useState(() => canWearPhoto(target));
  const [visible, setVisible] = useState(true);
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState<string | null>(null);
  // Held while the sheet leaves, so Remove doesn't empty it on the way out.
  const [photo, setPhoto] = useState(holder.photo);
  if (holder.photo && holder.photo !== photo) setPhoto(holder.photo);
  const cover = holder.cover;
  const picksCover = cover != null && !readOnly;
  const stageHeight = Math.round(height * (picksCover ? 0.3 : 0.5));
  const ownPhoto = photo && photo.uri !== missing ? photo.uri : null;
  const shown = ownPhoto ?? (cover ? coverUris(cover).uri : null);
  const photoLabel = t(target.kind === "idea" ? "ideaPhoto.photo" : "ideaPhoto.cover");

  // The host unmounts once the sheet is off the screen.
  useEffect(() => {
    if (visible) return;
    const timer = setTimeout(close, durations.sheetExit);
    return () => clearTimeout(timer);
  }, [close, visible]);

  return (
    <BottomSheet visible={visible} onClose={() => setVisible(false)}>
      <View style={s.content}>
        <UserText value={holder.title} style={holder.autoNamed ? s.titleAuto : s.title} numberOfLines={1}>
          {holder.title}
        </UserText>
        <View style={[s.stage, { height: stageHeight }, ownPhoto || !cover ? null : [s.stageSquare, { width: stageHeight }]]}>
          {shown ? (
            <Image
              source={{ uri: shown }}
              style={s.photo}
              resizeMode="contain"
              onError={() => setMissing(ownPhoto)}
              accessible
              accessibilityRole="image"
              accessibilityLabel={photoLabel}
              accessibilityIgnoresInvertColors
            />
          ) : (
            <Text style={s.missing}>{t("ideaPhoto.missing")}</Text>
          )}
        </View>
        {picksCover ? (
          <View style={s.covers}>
            {COLLECTION_COVERS.map((name, index) => {
              const chosen = !holder.photo && name === cover;
              return (
                // haptics.ts: tap → a control acted (a cover chosen).
                <Press
                  key={name}
                  style={[s.cover, { width: coverSize + COVER_FRAME * 2 }, chosen ? s.coverChosen : null]}
                  disabled={busy}
                  onPress={() => {
                    // Over one's own photo: the sheet leaves, so the toast's Undo is in reach.
                    if (holder.photo) setVisible(false);
                    chooseCover(target.id, name);
                  }}
                  accessibilityRole="imagebutton"
                  accessibilityState={{ selected: chosen }}
                  accessibilityLabel={t("ideaPhoto.coverNumber", { number: index + 1 })}
                  testID={`cover-${name}`}
                >
                  <IdeaPhotoThumb uri={coverUris(name).thumbUri} size={coverSize} />
                </Press>
              );
            })}
          </View>
        ) : null}
        {readOnly ? null : (
          <View style={s.keys}>
            {holder.photo || !cover ? (
            <Button
              variant="destructive-soft"
              label={t("ideaPhoto.remove")}
              style={s.key}
              disabled={busy}
              onPress={() => {
                setVisible(false);
                removePhoto(target);
              }}
            />
            ) : null}
            {canChange ? (
            <Button
              variant="secondary"
              label={t(cover ? "ideaPhoto.yourPhotos" : "ideaPhoto.change")}
              pro={changeIsPro}
              style={s.key}
              disabled={busy}
              onPress={() => {
                if (!mayChangePhoto()) {
                  setVisible(false);
                  return;
                }
                setBusy(true);
                void choosePhoto(target).finally(() => setBusy(false));
              }}
            />
            ) : null}
          </View>
        )}
      </View>
    </BottomSheet>
  );
}

const COVERS_PER_ROW = 6;
const COVER_RING = 2;
/** The ring and the paper between it and the cover, so it shows on any colour. */
const COVER_FRAME = COVER_RING + 2;
/** The sheet's own padding, both sides (styles.bottomSheetCard). */
const SHEET_SIDES = 32;

const s = StyleSheet.create({
  covers: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    rowGap: spacing.xs,
    columnGap: spacing.xs,
  },
  cover: {
    alignItems: "center",
    borderRadius: radii.xl,
    borderWidth: COVER_RING,
    padding: COVER_FRAME - COVER_RING,
    borderColor: "transparent",
  },
  coverChosen: {
    borderColor: colors.primary,
  },
  content: {
    gap: spacing.md,
  },
  title: {
    ...textTokens.headerTitle,
  },
  // Earned serif: a timestamp or a recorder's filename stays in quiet Jakarta.
  titleAuto: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 18,
    color: colors.textPrimary,
    fontVariant: ["tabular-nums"],
  },
  stage: {
    borderRadius: radii.xl,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.surfaceContainer,
  },
  // A built-in cover is a square: no paper beside it.
  stageSquare: {
    alignSelf: "center",
    maxWidth: "100%",
  },
  photo: {
    width: "100%",
    height: "100%",
  },
  missing: {
    ...textTokens.supporting,
  },
  keys: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  key: {
    flex: 1,
  },
});
