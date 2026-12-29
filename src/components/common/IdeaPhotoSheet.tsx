import { useEffect, useState } from "react";
import { Image, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useTranslation } from "react-i18next";
import { useShallow } from "zustand/react/shallow";
import { BottomSheet } from "./BottomSheet";
import { Button } from "./Button";
import { useProLocked } from "./ProMark";
import { colors, radii, spacing, text as textTokens } from "../../design/tokens";
import { durations } from "../../design/motion";
import { UserText } from "../../i18n";
import { canWearPhoto, choosePhoto, mayChangePhoto, removePhoto } from "../../services/ideaPhotoActions";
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
          workspace: findWorkspaceOfIdea(s.workspaces, target.id),
        };
      }
      const found = locateCollection(s.workspaces, target.id);
      return {
        title: found?.collection.title ?? "",
        autoNamed: false,
        photo: found?.collection.photo,
        workspace: found?.workspace ?? null,
      };
    })
  );
}

/** An idea's photo or a collection's cover, whole, with the two things to do to it. In
 *  a parcel or an archive it can only be looked at. */
function IdeaPhotoSheet({ target }: { target: PhotoTarget }) {
  const { t } = useTranslation();
  const { height } = useWindowDimensions();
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
        <View style={[s.stage, { height: Math.round(height * 0.5) }]}>
          {photo && photo.uri !== missing ? (
            <Image
              source={{ uri: photo.uri }}
              style={s.photo}
              resizeMode="contain"
              onError={() => setMissing(photo.uri)}
              accessible
              accessibilityRole="image"
              accessibilityLabel={photoLabel}
              accessibilityIgnoresInvertColors
            />
          ) : (
            <Text style={s.missing}>{t("ideaPhoto.missing")}</Text>
          )}
        </View>
        {readOnly ? null : (
          <View style={s.keys}>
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
            {canChange ? (
            <Button
              variant="secondary"
              label={t("ideaPhoto.change")}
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

const s = StyleSheet.create({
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
