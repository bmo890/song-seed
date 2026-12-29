import { memo } from "react";
import Svg, { G, Path, Rect } from "react-native-svg";
import { colors } from "../../design/tokens";
import { getWorkspaceTheme } from "../../domain/workspaceTheme";
import {
  WORKSPACE_ART_LEAVES,
  WORKSPACE_ART_MARK_BOX,
  WORKSPACE_ART_MARK_LEFT,
  WORKSPACE_ART_MARK_TOP,
  WORKSPACE_ART_MARK_UNITS,
  WORKSPACE_ART_SIZE,
} from "../../domain/workspaceArt";

/**
 * The SongNook picture in a workspace's colour, the same one the lock screen shows.
 * `quiet` is the one a sketch without a photo wears on its card (founder, 2026-12-29):
 * the mark in the workspace's colour on its pale ground, so real photos stand out.
 */
export const WorkspaceArt = memo(function WorkspaceArt({
  color,
  size,
  quiet = false,
}: {
  color?: string | null;
  size: number;
  quiet?: boolean;
}) {
  const theme = getWorkspaceTheme(color ?? undefined);
  const ground = quiet ? theme.tint : color || colors.primary;
  const mark = quiet ? theme.accent : colors.page;
  const scale = WORKSPACE_ART_MARK_BOX / WORKSPACE_ART_MARK_UNITS;
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${WORKSPACE_ART_SIZE} ${WORKSPACE_ART_SIZE}`}>
      <Rect width={WORKSPACE_ART_SIZE} height={WORKSPACE_ART_SIZE} fill={ground} />
      <G transform={`translate(${WORKSPACE_ART_MARK_LEFT} ${WORKSPACE_ART_MARK_TOP}) scale(${scale})`}>
        <Rect x={57.5} y={42} width={5} height={44} rx={2.5} fill={mark} />
        <Rect x={41} y={84} width={38} height={5} rx={2.5} fill={mark} />
        {WORKSPACE_ART_LEAVES.map((d) => (
          <Path key={d} d={d} fill={mark} stroke={mark} strokeWidth={3} strokeLinejoin="round" />
        ))}
      </G>
    </Svg>
  );
});
