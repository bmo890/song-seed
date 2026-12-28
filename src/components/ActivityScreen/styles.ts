import { StyleSheet } from "react-native";
import { styles as base } from "../../styles";
import { spacing } from "../../design/tokens";

const PAPER = "#fbf9f5";

export const styles = {
  ...base,
  ...StyleSheet.create({
    // The list runs edge to edge inside the page's gutter, so a card's shadow is
    // never cut off in a straight line.
    pageScroll: { flex: 1, marginHorizontal: -spacing.lg },
    pageScrollContent: { paddingHorizontal: spacing.lg },
    screen: { ...base.screen, backgroundColor: PAPER },
    // A bare ink glyph: the header's right slot never wears a fill.
    customizeBtn: {
      width: 44,
      height: 44,
      alignItems: "center",
      justifyContent: "center",
    },
    footLinks: { flexDirection: "row", flexWrap: "wrap", columnGap: spacing.lg },
  }),
};
