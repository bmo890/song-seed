import { memo, useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { Canvas, Path, RoundedRect, Skia } from "@shopify/react-native-skia";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { cancelAnimation, runOnJS, useDerivedValue, type SharedValue } from "react-native-reanimated";
import { colors, radii, shadows } from "../../design/tokens";
import { CARD_H, CARD_W, type TableLayout } from "../../domain/table";

const WIDTH = 84;
const PAD = 5;

/** The whole Table, small: where everything lies and which part the page shows. A finger
 *  on it takes the page there. */
export const TableMinimap = memo(function TableMinimap({
  layout,
  vx,
  vy,
  z,
  w,
  h,
  bottom,
  onMoved,
}: {
  layout: TableLayout;
  vx: SharedValue<number>;
  vy: SharedValue<number>;
  z: SharedValue<number>;
  w: SharedValue<number>;
  h: SharedValue<number>;
  bottom: number;
  onMoved: () => void;
}) {
  const { bounds } = layout;
  const height = Math.round(Math.min(116, Math.max(54, (WIDTH * bounds.h) / Math.max(1, bounds.w))));
  const scale = Math.min((WIDTH - 2 * PAD) / Math.max(1, bounds.w), (height - 2 * PAD) / Math.max(1, bounds.h));
  const left = (WIDTH - bounds.w * scale) / 2 - bounds.x * scale;
  const top = (height - bounds.h * scale) / 2 - bounds.y * scale;

  const { grounds, ideas } = useMemo(() => {
    const areas = Skia.Path.Make();
    for (const box of layout.areas) {
      areas.addRect(Skia.XYWHRect(left + box.x * scale, top + box.y * scale, box.w * scale, Math.max(1, box.h * scale)));
    }
    const cards = Skia.Path.Make();
    layout.cards.forEach((card) =>
      cards.addRect(
        Skia.XYWHRect(left + card.x * scale, top + card.y * scale, Math.max(1.5, CARD_W * scale), Math.max(1, CARD_H * scale))
      )
    );
    return { grounds: areas, ideas: cards };
  }, [layout, left, scale, top]);

  const eye = useDerivedValue(() => {
    const x0 = Math.max(1, left + vx.value * scale);
    const y0 = Math.max(1, top + vy.value * scale);
    const x1 = Math.min(WIDTH - 1, left + (vx.value + w.value / z.value) * scale);
    const y1 = Math.min(height - 1, top + (vy.value + h.value / z.value) * scale);
    return Skia.RRectXY(Skia.XYWHRect(x0, y0, Math.max(4, x1 - x0), Math.max(4, y1 - y0)), 3, 3);
  }, [height, left, scale, top]);

  const move = useMemo(() => {
    const go = (x: number, y: number) => {
      "worklet";
      cancelAnimation(vx);
      cancelAnimation(vy);
      vx.value = (x - left) / scale - w.value / 2 / z.value;
      vy.value = (y - top) / scale - h.value / 2 / z.value;
    };
    return Gesture.Pan()
      .minDistance(0)
      .onBegin((event) => go(event.x, event.y))
      .onUpdate((event) => go(event.x, event.y))
      .onFinalize(() => {
        runOnJS(onMoved)();
      });
  }, [h, left, onMoved, scale, top, vx, vy, w, z]);

  return (
    <GestureDetector gesture={move}>
      <View style={[s.map, { height, bottom }]} accessible={false} testID="table-minimap">
        <Canvas style={s.canvas}>
          <Path path={grounds} color={colors.surfaceHigh} />
          <Path path={ideas} color={colors.borderStrong} />
          <RoundedRect rect={eye} color={colors.primary} style="stroke" strokeWidth={1.5} />
        </Canvas>
      </View>
    </GestureDetector>
  );
});

const s = StyleSheet.create({
  map: {
    position: "absolute",
    right: 14,
    width: WIDTH,
    borderRadius: radii.lg,
    backgroundColor: colors.surface,
    ...shadows.control,
  },
  canvas: { flex: 1 },
});
