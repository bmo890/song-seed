import { StyleSheet, Text, View } from "react-native";
import { Press } from "./Press";
import { useNavigation } from "@react-navigation/native";
import { Ionicons } from "@expo/vector-icons";
import { styles } from "../../styles";
import { colors, text as textTokens } from "../../design/tokens";
import { useTranslation } from "react-i18next";
import { dirIcon } from "../../design/directionalIcons";
import { OriginCover } from "./CollectionCover";
import { useOriginLabel } from "../../hooks/useOriginLabel";

type Props = {
    title: string;
    /** "tool" (default): a compact row with the title centred — instruments,
     *  editors and pushed pages. "place": the nav row carries only the glyphs
     *  and the title sits under it as the page's large Lora name, the way the
     *  collection and Settings already read (header rule, 2026-10-15). */
    variant?: "tool" | "place";
    leftIcon?: "hamburger" | "back" | "none";
    onLeftPress?: () => void;
    rightElement?: React.ReactNode;
    /** Where back lands, for a page whose back switches a view inside one
     *  screen (Settings' subpages) rather than popping a route. Routes never
     *  pass it: their label comes from the route beneath (useOriginLabel). */
    backLabel?: string;
    /** Only the chevron, for a page whose keys need the row (the chord sheet while it is
     *  edited): the title is never cut short for the name of the page behind it. */
    bareBack?: boolean;
};

export function ScreenHeader({
    title,
    variant = "tool",
    leftIcon = "hamburger",
    onLeftPress,
    rightElement,
    backLabel,
    bareBack = false,
}: Props) {
    const { t } = useTranslation();
    const navigation = useNavigation();

    function getDrawerNavigation() {
        let currentNavigation: any = navigation;
        while (currentNavigation) {
            if (typeof currentNavigation.openDrawer === "function") {
                return currentNavigation;
            }
            currentNavigation = currentNavigation.getParent?.();
        }
        return null;
    }

    const drawerNavigation = getDrawerNavigation();
    const effectiveLeftIcon =
        leftIcon === "hamburger" && !drawerNavigation && navigation.canGoBack()
            ? "back"
            : leftIcon;
    // Back wears the name of where it lands (navigation law 2026-09-16) — the
    // route beneath this page in its stack. Pages that only switch an internal
    // view (Settings, Compilations) live in the drawer and get the bare chevron.
    const routeOriginLabel = useOriginLabel(effectiveLeftIcon === "back" && !backLabel);
    const originLabel = effectiveLeftIcon === "back" ? backLabel || routeOriginLabel : null;

    function handleLeftPress() {
        if (onLeftPress) {
            onLeftPress();
            return;
        }
        if (effectiveLeftIcon === "hamburger") {
            drawerNavigation?.openDrawer();
        } else if (effectiveLeftIcon === "back") {
            navigation.goBack();
        }
    }

    const place = variant === "place";
    const row = (
        <View style={[headerStyles.row, place ? headerStyles.placeRow : null]}>
            {leftIcon !== "none" ? (
                <Press
                    haptic="none"
                    style={
                        effectiveLeftIcon === "hamburger"
                            ? headerStyles.hamburgerBtn
                            : [headerStyles.backBtn, !title || place ? headerStyles.backBtnWide : null]
                    }
                    onPress={handleLeftPress}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={
                        effectiveLeftIcon === "hamburger"
                            ? t("workspaceBrowse.openMenu")
                            : originLabel
                              ? t("common.backTo", { label: originLabel })
                              : t("common.back")
                    }
                >
                    {effectiveLeftIcon === "hamburger" ? (
                        <Ionicons name="menu-outline" size={22} color={colors.textStrong} />
                    ) : (
                        <>
                            {/* Same grammar as the sketch and visited-collection nav rows:
                                chevron + the origin's name, no pill. */}
                            <Ionicons name={dirIcon("chevron-back")} size={22} color={colors.textStrong} />
                            {originLabel && !backLabel && !bareBack ? <OriginCover /> : null}
                            {originLabel && !bareBack ? (
                                <Text style={headerStyles.backLabel} numberOfLines={1}>
                                    {originLabel}
                                </Text>
                            ) : null}
                        </>
                    )}
                </Press>
            ) : (
                <View style={{ width: 44, height: 44 }} />
            )}

            {place ? (
                <View style={headerStyles.placeSpacer} />
            ) : (
                <Text style={headerStyles.title} numberOfLines={1}>
                    {title}
                </Text>
            )}

            {rightElement ? (
                <View style={{ minWidth: 44, alignItems: "flex-end" }}>{rightElement}</View>
            ) : (
                <View style={{ width: 44, height: 44 }} />
            )}
        </View>
    );
    if (!place) return row;
    return (
        <View>
            {row}
            {title ? (
                <Text style={headerStyles.placeTitle} numberOfLines={2} accessibilityRole="header">
                    {title}
                </Text>
            ) : null}
        </View>
    );
}

const headerStyles = StyleSheet.create({
    row: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        marginBottom: 12,
    },
    hamburgerBtn: {
        width: 44,
        height: 44,
        alignItems: "center",
        justifyContent: "center",
    },
    backBtn: {
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        minHeight: 44,
        minWidth: 44,
        // Room for a name, never for a sentence — the title keeps the row.
        maxWidth: "38%",
        paddingEnd: 4,
    },
    // No centred title shares the row: the name may take most of it.
    backBtnWide: {
        maxWidth: "75%",
    },
    backLabel: {
        fontFamily: "PlusJakartaSans_600SemiBold",
        fontSize: 11,
        lineHeight: 16,
        color: colors.eyebrow,
        letterSpacing: 1.4,
        textTransform: "uppercase",
        flexShrink: 1,
    },
    placeRow: {
        marginBottom: 0,
    },
    placeSpacer: {
        flex: 1,
    },
    // Same name, size and rhythm as PageIntro, the large title Settings and
    // the collection already wear.
    placeTitle: {
        ...textTokens.pageTitle,
        marginTop: 2,
        marginBottom: 14,
    },
    title: {
        ...textTokens.headerTitle,
        // RN Text defaults to flexShrink 0 — a long title otherwise overlaps the back
        // pill instead of truncating.
        flexShrink: 1,
        marginHorizontal: 8,
    },
});
