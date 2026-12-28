import { useEffect, useState } from "react";
import { Image, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useTranslation } from "react-i18next";
import { BottomSheet } from "./BottomSheet";
import { Button } from "./Button";
import { useProLocked } from "./ProMark";
import { colors, radii, spacing, text as textTokens } from "../../design/tokens";
import { durations } from "../../design/motion";
import { UserText } from "../../i18n";
import { choosePhotoForIdea, mayChangePhoto, removePhotoFromIdea } from "../../services/ideaPhotoActions";
import { findIdeaInLibrary, findWorkspaceOfIdea } from "../../state/librarySelectors";
import { useIdeaPhotoStore } from "../../state/useIdeaPhotoStore";
import { useStore } from "../../state/useStore";
import { isIdeaTitleAutoNamed } from "../../utils";
import { isReadOnlyWorkspace } from "../../domain/workspaceVisibility";

/** Root-mounted: the one photo sheet, for whichever idea was asked for. */
export function IdeaPhotoHost() {
  const ideaId = useIdeaPhotoStore((s) => s.ideaId);
  const seq = useIdeaPhotoStore((s) => s.seq);
  if (!ideaId) return null;
  return <IdeaPhotoSheet key={seq} ideaId={ideaId} />;
}

/** An idea's photo, whole, with the two things to do to it. In a parcel or an archive
 *  it can only be looked at. */
function IdeaPhotoSheet({ ideaId }: { ideaId: string }) {
  const { t } = useTranslation();
  const { height } = useWindowDimensions();
  const close = useIdeaPhotoStore((s) => s.close);
  const idea = useStore((s) => findIdeaInLibrary(s.workspaces, ideaId));
  const readOnly = useStore((s) => {
    const workspace = findWorkspaceOfIdea(s.workspaces, ideaId);
    return !workspace || isReadOnlyWorkspace(workspace);
  });
  const changeIsPro = useProLocked("idea-photo");
  const [visible, setVisible] = useState(true);
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState<string | null>(null);
  // Held while the sheet leaves, so Remove doesn't empty it on the way out.
  const [photo, setPhoto] = useState(idea?.photo);
  if (idea?.photo && idea.photo !== photo) setPhoto(idea.photo);

  // The host unmounts once the sheet is off the screen.
  useEffect(() => {
    if (visible) return;
    const timer = setTimeout(close, durations.sheetExit);
    return () => clearTimeout(timer);
  }, [close, visible]);

  return (
    <BottomSheet visible={visible} onClose={() => setVisible(false)}>
      <View style={s.content}>
        <UserText value={idea?.title ?? ""} style={idea && isIdeaTitleAutoNamed(idea) ? s.titleAuto : s.title} numberOfLines={1}>
          {idea?.title ?? ""}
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
              accessibilityLabel={t("ideaPhoto.photo")}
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
                removePhotoFromIdea(ideaId);
              }}
            />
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
                void choosePhotoForIdea(ideaId).finally(() => setBusy(false));
              }}
            />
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
