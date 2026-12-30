import { useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import { colors, radii } from "../../design/tokens";

/**
 * An idea's photo as a small straight square, cropped to its middle. Every list, the
 * dock and the player use this one. A file that can't be shown leaves plain paper, and
 * `onMissing` lets the caller go back to what it draws without a photo.
 */
export function IdeaPhotoThumb({ uri, size, onMissing }: { uri: string; size: number; onMissing?: () => void }) {
  return (
    <View style={[s.frame, size < 24 ? s.frameSmall : null, { width: size, height: size }]}>
      <Image
        source={{ uri }}
        style={s.image}
        resizeMode="cover"
        // Android fades images in by default; in a scrolling list that reads as a flicker.
        fadeDuration={0}
        onError={onMissing}
        accessibilityIgnoresInvertColors
      />
    </View>
  );
}

/** The photo to show, or null once its file turned out to be missing. Remembers the
 *  file, not a flag, so a changed photo gets its own chance. */
export function useShownPhoto(uri: string | null | undefined): { shown: string | null; onMissing: () => void } {
  const [missing, setMissing] = useState<string | null>(null);
  return {
    shown: uri && uri !== missing ? uri : null,
    onMissing: () => setMissing(uri ?? null),
  };
}

const s = StyleSheet.create({
  frame: {
    borderRadius: radii.lg,
    overflow: "hidden",
    backgroundColor: colors.surfaceContainer,
  },
  frameSmall: {
    borderRadius: radii.sm,
  },
  image: {
    width: "100%",
    height: "100%",
  },
});
