import { memo, useCallback, useSyncExternalStore } from "react";
import { I18nManager, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTranslation } from "react-i18next";
import Animated, { useAnimatedStyle, withTiming, type SharedValue } from "react-native-reanimated";
import { durations } from "../../design/motion";
import { colors, radii, shadows } from "../../design/tokens";
import { getClipPlaybackDurationMs, getPlayableClipForIdea } from "../../domain/clipPresentation";
import { buildClipLineages } from "../../domain/clipGraph";
import { shownPhotoOf } from "../../domain/ideaPhoto";
import { AREA_HEAD, CARD_H, CARD_W, PILE_HEAD, PILE_PAD, type AreaBox, type PileBox } from "../../domain/table";
import { UserText } from "../../i18n";
import type { InlinePlayerClock, SongIdea } from "../../types";
import { fmtDuration, isIdeaTitleAutoNamed } from "../../utils";
import { CollectionCover } from "../common/CollectionCover";
import { IdeaPhotoThumb, useShownPhoto } from "../common/IdeaPhotoThumb";
import { WorkspaceArt } from "../common/WorkspaceArt";
import type { Fills } from "./tableFills";

/** How much of a thing is worth drawing from this far away. */
export type TableDetail = "near" | "mid" | "far";

export type TableHand = { dx: SharedValue<number>; dy: SharedValue<number> };

const PICTURE = 34;
const WRITING_W = 700;
const inner = { direction: I18nManager.isRTL ? ("rtl" as const) : ("ltr" as const) };

/** Goes to its place, and with the hand while it is held. Let go, it settles from where
 *  the hand left it. Only what is held listens to the hand. */
function usePlace(x: number, y: number, hand: TableHand | null) {
  const dx = hand?.dx ?? null;
  const dy = hand?.dy ?? null;
  return useAnimatedStyle(
    () => ({
      transform: [
        { translateX: dx ? x + dx.value : withTiming(x, { duration: durations.gentle }) },
        { translateY: dy ? y + dy.value : withTiming(y, { duration: durations.gentle }) },
      ],
    }),
    [x, y, dx, dy]
  );
}

type CardProps = {
  id: string;
  idea: SongIdea;
  x: number;
  y: number;
  hand: TableHand | null;
  detail: TableDetail;
  picked: boolean;
  /** What is in the hand would pile up with it. */
  target: boolean;
  dimmed: boolean;
  /** Lies in a collection, on its own ground. */
  areaCard: boolean;
  /** The one whose sound this is. */
  playing: "on" | "paused" | null;
  clock: InlinePlayerClock | null;
  workspaceColor?: string;
  onActivate: (id: string) => void;
};

const TableCard = memo(function TableCard({
  id,
  idea,
  x,
  y,
  hand,
  detail,
  picked,
  target,
  dimmed,
  areaCard,
  playing,
  clock,
  workspaceColor,
  onActivate,
}: CardProps) {
  const { t } = useTranslation();
  const place = usePlace(x, y, hand);
  const photo = useShownPhoto(shownPhotoOf(idea)?.thumbUri);
  const sketch = idea.kind === "project";
  const clip = getPlayableClipForIdea(idea);
  const named = !isIdeaTitleAutoNamed(idea);
  const meta = sketch
    ? t("brand.takeCount", { count: buildClipLineages(idea.clips).length })
    : clip
      ? fmtDuration(getClipPlaybackDurationMs(clip) ?? 0)
      : "";
  const unheard = !playing && idea.clips.some((entry) => entry.unheard);
  const lit = picked || target || playing != null;

  return (
    <Animated.View
      style={[s.place, place, hand ? s.held : null, dimmed ? s.dimmed : null]}
      accessible
      accessibilityRole="button"
      accessibilityLabel={[idea.title, meta].filter(Boolean).join(", ")}
      accessibilityState={{ selected: picked }}
      accessibilityActions={[{ name: "activate" }]}
      onAccessibilityAction={() => onActivate(id)}
    >
      {sketch && detail !== "far" ? (
        <>
          <View style={[s.edge, s.edgeFar]} />
          <View style={[s.edge, s.edgeNear]} />
        </>
      ) : null}
      <View style={[s.card, detail === "near" ? shadows.card : detail === "far" && !areaCard ? s.cardFar : null, picked || target ? s.cardPicked : null, lit ? s.cardLit : null]}>
        {detail === "near" ? (
          <View style={[s.row, inner]}>
            <View style={s.lead}>
              {sketch ? (
                <>
                  {photo.shown ? (
                    <IdeaPhotoThumb uri={photo.shown} size={PICTURE} onMissing={photo.onMissing} />
                  ) : (
                    <View style={s.art}>
                      <WorkspaceArt quiet color={workspaceColor} size={PICTURE} />
                    </View>
                  )}
                  <View style={s.disc} />
                </>
              ) : null}
              {clip ? (
                <Ionicons
                  name={playing === "on" ? "pause" : "play"}
                  size={16}
                  color={playing ? colors.primaryDeep : colors.textStrong}
                  style={s.glyph}
                />
              ) : null}
            </View>
            <View style={s.words}>
              <UserText value={idea.title} style={[named ? s.named : s.unnamed, playing ? s.playingInk : null]} numberOfLines={1}>
                {idea.title}
              </UserText>
              <Text style={s.meta} numberOfLines={1}>
                {meta}
              </Text>
            </View>
            {unheard ? <View style={s.unheard} accessibilityLabel={t("revisit.unheard")} /> : null}
          </View>
        ) : detail === "mid" ? (
          <View style={[s.midWords, inner]}>
            <UserText value={idea.title} style={[named ? s.named : s.unnamed, s.mid]} numberOfLines={2}>
              {idea.title}
            </UserText>
          </View>
        ) : null}
        {playing && clock ? <Progress clock={clock} /> : null}
      </View>
    </Animated.View>
  );
});

/** A card not worth filling in: too far away to read, or not reached yet. One plain view,
 *  so hundreds of them cost next to nothing. */
const TableCardShape = memo(function TableCardShape({
  id,
  title,
  x,
  y,
  areaCard,
  picked,
  lit,
  dimmed,
  onActivate,
}: {
  id: string;
  title: string;
  x: number;
  y: number;
  areaCard: boolean;
  picked: boolean;
  lit: boolean;
  dimmed: boolean;
  onActivate: (id: string) => void;
}) {
  return (
    <View
      style={[
        s.place,
        s.card,
        { left: x, top: y },
        areaCard ? null : s.cardFar,
        picked ? s.cardPicked : null,
        picked || lit ? s.cardLit : null,
        dimmed ? s.dimmed : null,
      ]}
      accessible
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ selected: picked }}
      accessibilityActions={[{ name: "activate" }]}
      onAccessibilityAction={() => onActivate(id)}
    />
  );
});

/** One idea's place on the paper: a plain shape, filled in while it is near or held. */
export const TableSlot = memo(function TableSlot({
  fills,
  heldDetail,
  ...card
}: Omit<CardProps, "detail"> & {
  fills: Fills;
  /** How it is drawn while in the hand; null when it lies on the paper. */
  heldDetail: TableDetail | null;
}) {
  const { id } = card;
  const listen = useCallback((onChange: () => void) => fills.listen(id, onChange), [fills, id]);
  const fill = useSyncExternalStore(listen, () => fills.get(id));
  if (fill || heldDetail) return <TableCard {...card} detail={fill ?? heldDetail!} />;
  return (
    <TableCardShape
      id={id}
      title={card.idea.title}
      x={card.x}
      y={card.y}
      areaCard={card.areaCard}
      picked={card.picked}
      lit={card.target || card.playing != null}
      dimmed={card.dimmed}
      onActivate={card.onActivate}
    />
  );
});

function Progress({ clock }: { clock: InlinePlayerClock }) {
  const { sharedPositionMs, sharedDurationMs } = clock;
  const style = useAnimatedStyle(() => ({
    width: CARD_W * Math.min(1, sharedDurationMs.value > 0 ? sharedPositionMs.value / sharedDurationMs.value : 0),
  }));
  return <Animated.View style={[s.progress, style]} />;
}

export const TableAreaBox = memo(function TableAreaBox({
  box,
  hidden,
  detail,
  target,
}: {
  box: AreaBox;
  /** How many of its ideas are in the hand. */
  hidden: number;
  detail: TableDetail;
  target: boolean;
}) {
  const place = usePlace(box.x, box.y, null);
  const size = useAnimatedStyle(() => ({ height: withTiming(box.h, { duration: durations.gentle }) }), [box.h]);
  const count = box.area.ideaIds.length - hidden;
  return (
    <Animated.View style={[s.place, s.area, { width: box.w }, place, size, target ? s.areaTarget : null]}>
      <View style={[s.areaHead, inner, box.folded ? s.areaHeadFolded : null]} accessible accessibilityRole="header">
        <CollectionCover collection={box.area.collection} size={detail === "near" ? 30 : 40} />
        <UserText
          value={box.area.collection.title}
          style={[s.areaTitle, detail === "mid" ? s.areaTitleMid : detail === "far" ? s.areaTitleFar : null]}
          numberOfLines={1}
        >
          {box.area.collection.title}
        </UserText>
        {detail === "near" ? <Text style={s.count}>{count}</Text> : null}
        {detail !== "far" ? (
          <Ionicons
            name={box.folded ? "chevron-down" : "chevron-up"}
            size={detail === "near" ? 18 : 28}
            color={colors.textSecondary}
          />
        ) : null}
      </View>
    </Animated.View>
  );
});

export const TablePileBox = memo(function TablePileBox({
  box,
  label,
  hand,
  detail,
  picked,
  target,
}: {
  box: PileBox;
  label: string;
  hand: TableHand | null;
  detail: TableDetail;
  picked: boolean;
  target: boolean;
}) {
  const { t } = useTranslation();
  const place = usePlace(box.x, box.y, hand);
  const words = label || t("table.piledUp", { count: box.ideaIds.length });
  return (
    <Animated.View
      style={[s.place, s.pile, { width: box.w, height: box.h }, place, hand ? s.held : null, picked || target ? s.pileLit : null]}
    >
      <View style={[s.pileHead, inner]}>
        <UserText
          value={words}
          style={[s.pileLabel, label ? s.pileNamed : null, detail === "near" ? null : s.pileLabelMid]}
          numberOfLines={1}
        >
          {words}
        </UserText>
      </View>
    </Animated.View>
  );
});

export const TableWriting = memo(function TableWriting({
  x,
  y,
  words,
  kind,
  detail,
}: {
  x: number;
  y: number;
  words: string;
  kind: "workspace" | "month";
  detail: TableDetail;
}) {
  // `x` is the edge the words start at.
  const place = usePlace(I18nManager.isRTL ? x - WRITING_W : x, y, null);
  return (
    <Animated.View style={[s.place, place, s.writing]}>
      <UserText
        value={words}
        style={[
          kind === "workspace" ? s.workspace : s.month,
          detail === "near" ? null : kind === "workspace" ? s.workspaceMid : s.monthMid,
        ]}
        numberOfLines={1}
      >
        {words}
      </UserText>
    </Animated.View>
  );
});

const s = StyleSheet.create({
  place: { position: "absolute", left: 0, top: 0 },
  held: { zIndex: 20 },
  dimmed: { opacity: 0.3 },
  card: {
    width: CARD_W,
    height: CARD_H,
    borderRadius: radii.xl,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: "transparent",
    overflow: "visible",
  },
  /** From far away white on paper is nothing to see. */
  cardFar: { backgroundColor: colors.surfaceHigh },
  cardPicked: { backgroundColor: colors.primarySurface },
  cardLit: { borderColor: colors.primary },
  edge: {
    position: "absolute",
    height: CARD_H,
    borderRadius: radii.xl,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderMuted,
  },
  edgeNear: { left: 5, right: 5, top: 4, backgroundColor: colors.surfaceContainer },
  edgeFar: { left: 10, right: 10, top: 8, backgroundColor: colors.surfaceHigh },
  row: { flex: 1, flexDirection: "row", alignItems: "center", paddingEnd: 8 },
  lead: { width: 44, height: "100%", alignItems: "center", justifyContent: "center" },
  art: { borderRadius: radii.lg, overflow: "hidden" },
  disc: {
    position: "absolute",
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.photoDisc,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.photoDiscRing,
  },
  glyph: { position: "absolute" },
  words: { flex: 1, gap: 1 },
  named: { fontFamily: "Lora_600SemiBold", fontSize: 13.5, lineHeight: 18, color: colors.textPrimary },
  unnamed: { fontFamily: "PlusJakartaSans_500Medium", fontSize: 12.5, lineHeight: 17, color: colors.textStrong, fontVariant: ["tabular-nums"] },
  playingInk: { color: colors.primaryDeep },
  meta: { fontFamily: "PlusJakartaSans_500Medium", fontSize: 11, color: colors.textSecondary, fontVariant: ["tabular-nums"] },
  unheard: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.textSecondary },
  midWords: { flex: 1, justifyContent: "center", paddingHorizontal: 8 },
  mid: { fontSize: 19, lineHeight: 23, color: colors.textPrimary },
  progress: { position: "absolute", left: 0, bottom: 0, height: 3, borderRadius: radii.xs, backgroundColor: colors.primary },
  area: { borderRadius: radii.xl, backgroundColor: colors.surfaceContainer },
  areaTarget: { backgroundColor: colors.primarySurface },
  areaHead: { height: AREA_HEAD, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14 },
  areaHeadFolded: { height: "100%" },
  areaTitle: { flex: 1, fontFamily: "Lora_600SemiBold", fontSize: 17, color: colors.textPrimary },
  areaTitleMid: { fontSize: 28 },
  areaTitleFar: { fontSize: 36 },
  count: { fontFamily: "PlusJakartaSans_500Medium", fontSize: 13, color: colors.textSecondary, fontVariant: ["tabular-nums"] },
  pile: { borderRadius: radii.xl, borderWidth: 1.5, borderStyle: "dashed", borderColor: colors.borderStrong },
  pileLit: { borderColor: colors.primary },
  pileHead: { height: PILE_HEAD, justifyContent: "center", paddingHorizontal: PILE_PAD },
  pileLabel: { fontFamily: "PlusJakartaSans_500Medium", fontSize: 12, color: colors.textSecondary },
  pileNamed: { fontFamily: "PlusJakartaSans_600SemiBold", color: colors.textStrong },
  pileLabelMid: { fontSize: 20 },
  writing: { width: WRITING_W },
  workspace: { fontFamily: "Lora_600SemiBold", fontSize: 24, lineHeight: 34, color: colors.textPrimary },
  workspaceMid: { fontSize: 38, lineHeight: 50 },
  month: { fontFamily: "PlusJakartaSans_600SemiBold", fontSize: 13, lineHeight: 26, color: colors.textSecondary },
  monthMid: { fontSize: 24, lineHeight: 30 },
});
