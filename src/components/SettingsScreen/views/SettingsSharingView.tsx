import { META_DOT } from "../../../i18n/direction";
import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Press } from "../../common/Press";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { PageIntro } from "../../common/PageIntro";
import { AppAlert } from "../../common/AppAlert";
import { EmptyState } from "../../common/EmptyState";
import { HelpButton } from "../../common/HelpButton";
import { HelpSheet } from "../../common/HelpSheet";
import { SEND_HELP } from "../../common/helpContent";
import { styles } from "../styles";
import { useSentLinksStore } from "../../../state/useSentLinksStore";
import { useSendJobStore } from "../../../state/useSendJobStore";
import { getHierarchyIconName } from "../../../domain/hierarchy";
import { isSentLinkExpired, type SentLink } from "../../../domain/sentLinks";
import { toast } from "../../common/toastStore";
import { colors, text as textTokens } from "../../../design/tokens";
import type { ShareKind } from "../../../types";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { UserText } from "../../../i18n";
import { deleteTransfer } from "../../../services/sendTransfer";

const KIND_ICONS: Record<ShareKind, React.ComponentProps<typeof Ionicons>["name"]> = {
  setlist: "albums-outline",
  playlist: "musical-notes-outline",
  songbook: "book-outline",
  sketch: getHierarchyIconName("song"),
  collection: "folder-outline",
  workspace: "file-tray-stacked-outline",
  clips: "musical-notes-outline",
  library: "library-outline",
};

function statusLabel(link: SentLink, now: number, t: TFunction): string {
  if (isSentLinkExpired(link, now)) return t("sharing.expired");
  const days = Math.max(1, Math.ceil((link.expiresAt - now) / 86400000));
  return t("sharing.daysLeft", { count: days });
}

/**
 * The humble outbox: every Songnook Send link this device created, with its
 * countdown. Copy re-shares; the "…" menu removes a link from this list (it
 * keeps working) or deletes it (its files go at once; 2026-11-01, with the
 * upload token kept since then). The list is self-cleaning: expired entries
 * grey out, then prune after a grace window.
 */
export function SettingsSharingView() {
  const { t } = useTranslation();
  const [helpVisible, setHelpVisible] = useState(false);
  const links = useSentLinksStore((s) => s.links);
  const forgetLink = useSentLinksStore((s) => s.forgetLink);

  // Tidy on open so the list mirrors reality without ever needing maintenance.
  useEffect(() => {
    useSentLinksStore.getState().prune();
  }, []);

  const now = Date.now();
  const sorted = links.slice().sort((a, b) => b.createdAt - a.createdAt);

  const copy = async (link: SentLink) => {
    await Clipboard.setStringAsync(link.shareUrl);
    toast(t("sharing.linkCopied"), "link-outline");
  };

  const confirmForget = (link: SentLink) => {
    AppAlert.confirm(
      t("sharing.forgetTitle"),
      t("sharing.forgetBody"),
      () => forgetLink(link.transferId),
      { confirmLabel: t("sharing.forget") }
    );
  };

  const confirmDelete = (link: SentLink, token: string) => {
    AppAlert.destructive(
      t("sharing.deleteTitle"),
      t("sharing.deleteBody"),
      () => {
        void deleteTransfer(link.transferId, token)
          .then(() => {
            forgetLink(link.transferId);
            // The finished-send pill must not keep offering a link that is gone.
            const job = useSendJobStore.getState().job;
            if (job?.link?.transferId === link.transferId) useSendJobStore.getState().dismiss();
            toast(t("sharing.deleted"), "trash-outline");
          })
          .catch(() => AppAlert.error(t("sharing.deleteFailedTitle"), t("sharing.deleteFailedBody")));
      },
      { confirmLabel: t("sharing.deleteLink") }
    );
  };

  // Organise, then destroy (menu order law): a live link with its token can be
  // taken back; any link can leave this list.
  const openMenu = (link: SentLink, expired: boolean) => {
    const token = link.uploadToken;
    AppAlert.menu(
      t("sharing.menuTitle"),
      [
        { key: "forget", label: t("sharing.forgetRow"), icon: "remove-circle-outline", onPress: () => confirmForget(link) },
        ...(token && !expired
          ? [
              {
                key: "delete",
                label: t("sharing.deleteLink"),
                icon: "trash-outline" as const,
                tone: "danger" as const,
                onPress: () => confirmDelete(link, token),
              },
            ]
          : []),
      ],
      link.title
    );
  };

  return (
    <ScrollView
      style={styles.flexFill}
      contentContainerStyle={sharingStyles.content}
      showsVerticalScrollIndicator={false}
    >
      <View style={sharingStyles.introRow}>
        <View style={styles.flexFill}>
          <PageIntro title={t("settings.sentLinks")} />
        </View>
        <HelpButton onPress={() => setHelpVisible(true)} />
      </View>

      <View style={sharingStyles.list}>
        {sorted.map((link) => {
          const expired = isSentLinkExpired(link, now);
          return (
            <View key={link.transferId} style={[sharingStyles.row, expired ? sharingStyles.rowExpired : null]}>
              <Ionicons
                name={KIND_ICONS[link.kind] ?? "link-outline"}
                size={18}
                color={expired ? colors.textMuted : colors.textStrong}
              />
              <View style={sharingStyles.main}>
                <UserText
                  style={[sharingStyles.title, expired ? sharingStyles.titleExpired : null]}
                  numberOfLines={1}
                >
                  {link.title}
                </UserText>
                <Text style={sharingStyles.meta} numberOfLines={1}>
                  {statusLabel(link, now, t)}{META_DOT}{t("sharing.itemCount", { count: link.itemCount })}
                </Text>
              </View>
              {!expired ? (
                <Press
                  feel="glyph"
                  // Haptics vocabulary: `light` — a small confirmation (copied).
                  haptic="light"
                  onPress={() => void copy(link)}
                  hitSlop={10}
                  style={sharingStyles.actionBtn}
                  accessibilityRole="button"
                  accessibilityLabel={t("sharing.copyA11y", { title: link.title })}
                >
                  <Ionicons name="copy-outline" size={17} color={colors.textStrong} />
                </Press>
              ) : null}
              <Press
                feel="glyph"
                onPress={() => openMenu(link, expired)}
                hitSlop={10}
                style={sharingStyles.actionBtn}
                accessibilityRole="button"
                accessibilityLabel={t("sharing.moreA11y", { title: link.title })}
              >
                <Ionicons name="ellipsis-horizontal" size={17} color={colors.textMuted} />
              </Press>
            </View>
          );
        })}
      </View>

      {sorted.length === 0 ? (
        <EmptyState
          icon="link-outline"
          title={t("sharing.emptyTitle")}
          body={t("sharing.emptyBody")}
          compact
          testID="sharing-empty"
        />
      ) : null}
      <HelpSheet
        visible={helpVisible}
        onClose={() => setHelpVisible(false)}
        thesis={SEND_HELP.thesis}
        items={SEND_HELP.items}
      />
    </ScrollView>
  );
}

// Rows on paper (2026-10-21): sent links are structure, not work, so no
// card, no tinted tile, no filled buttons; a bare glyph and hairlines.
const sharingStyles = StyleSheet.create({
  introRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  content: {
    paddingBottom: 120,
  },
  list: {
    gap: 0,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: 60,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderMuted,
  },
  rowExpired: {
    opacity: 0.55,
  },
  main: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 15,
    color: colors.textPrimary,
  },
  titleExpired: {
    color: colors.textSecondary,
  },
  meta: {
    ...textTokens.caption,
    fontSize: 12,
    color: colors.textSecondary,
    fontVariant: ["tabular-nums"],
  },
  actionBtn: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
});
