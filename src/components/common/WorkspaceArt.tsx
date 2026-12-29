import { memo } from "react";
import Svg, { G, Path, Rect } from "react-native-svg";
import { colors } from "../../design/tokens";
import {
  WORKSPACE_ART_LEAVES,
  WORKSPACE_ART_MARK_BOX,
  WORKSPACE_ART_MARK_LEFT,
  WORKSPACE_ART_MARK_TOP,
  WORKSPACE_ART_MARK_UNITS,
  WORKSPACE_ART_SIZE,
} from "../../domain/workspaceArt";

/** The SongNook picture in a workspace's colour, the same one the lock screen shows. */
export const WorkspaceArt = memo(function WorkspaceArt({ color, size }: { color?: string | null; size: number }) {
  const scale = WORKSPACE_ART_MARK_BOX / WORKSPACE_ART_MARK_UNITS;
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${WORKSPACE_ART_SIZE} ${WORKSPACE_ART_SIZE}`}>
      <Rect width={WORKSPACE_ART_SIZE} height={WORKSPACE_ART_SIZE} fill={color || colors.primary} />
      <G transform={`translate(${WORKSPACE_ART_MARK_LEFT} ${WORKSPACE_ART_MARK_TOP}) scale(${scale})`}>
        <Rect x={57.5} y={42} width={5} height={44} rx={2.5} fill={colors.page} />
        <Rect x={41} y={84} width={38} height={5} rx={2.5} fill={colors.page} />
        {WORKSPACE_ART_LEAVES.map((d) => (
          <Path key={d} d={d} fill={colors.page} stroke={colors.page} strokeWidth={3} strokeLinejoin="round" />
        ))}
      </G>
    </Svg>
  );
});
