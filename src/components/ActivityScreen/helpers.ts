import {
  ActivityDayEntry,
  getActivityCollectionPath,
  activityVerb,
} from "../../domain/activity";
import { IdeaStatus, SongIdea, Workspace } from "../../types";
import { colors } from "../../design/tokens";
import { i18n } from "../../i18n/instance";
import { currentFormatLocale } from "../../i18n/formatLocale";

/** The space between two days, and the least a day and its space may take. */
export const CELL_GAP = 4;
const MIN_STRIDE = 20;
const MAX_STRIDE = 26;

/** Whole weeks only: the columns are fitted to the width, so no week is ever cut at an
 *  edge. `stride` is a day plus its gap; `columns` is how many weeks show at once. */
export function fitWeeks(width: number, weekCount: number) {
  const columns = Math.max(1, Math.min(weekCount, Math.floor((width + CELL_GAP) / MIN_STRIDE)));
  const stride = Math.min(MAX_STRIDE, Math.max(MIN_STRIDE, (width + CELL_GAP) / columns));
  return { columns, stride };
}

/** The first column to show so the focused one rides near the edge time is heading to. */
export function firstColumnFor(focused: number, columns: number, weekCount: number, rtl: boolean) {
  const first = rtl ? focused - 2 : focused - columns + 3;
  return Math.min(Math.max(0, weekCount - columns), Math.max(0, first));
}

/** Indexed by `activityShade`; 0 (an empty day) is a point, not a shade. */
export const ACTIVITY_SHADES = [
  "transparent",
  colors.activityOne,
  colors.activityFew,
  colors.primaryDeep,
  colors.activityFull,
] as const;

export type ActivityItemResult = ActivityDayEntry & {
  ideaStatus: IdeaStatus;
  completionPct: number;
  activityLabel: string;
  contextLabel: string;
};

export function formatActivityTimeLabel(ts: number, withDay = false) {
  return new Date(ts).toLocaleString(currentFormatLocale(), {
    ...(withDay ? { month: "short", day: "numeric" } : {}),
    hour: "numeric",
    minute: "2-digit",
  });
}

const VERB_KEYS = {
  recorded: "activity.recordedAt",
  edited: "activity.editedAt",
  created: "activity.createdAt",
} as const;

export function buildActivityItemResults(
  entries: ActivityDayEntry[],
  workspaces: Workspace[],
  /** One day is already the page's line; across several, each card says its own. */
  singleDay: boolean
): ActivityItemResult[] {
  // Index ideas by workspace:idea once so this is O(entries), not O(entries × ideas).
  const ideaByKey = new Map<string, SongIdea>();
  for (const workspace of workspaces) {
    for (const idea of workspace.ideas) {
      ideaByKey.set(`${workspace.id}:${idea.id}`, idea);
    }
  }

  return entries.map((entry) => {
    const idea = ideaByKey.get(`${entry.workspaceId}:${entry.ideaId}`);

    return {
      ...entry,
      ideaStatus: idea?.status ?? (entry.ideaKind === "song" ? "seed" : "clip"),
      completionPct: idea?.completionPct ?? 0,
      activityLabel: i18n.t(VERB_KEYS[activityVerb(entry)], { time: formatActivityTimeLabel(entry.latestAt, !singleDay) }),
      contextLabel: getActivityCollectionPath(workspaces, entry.workspaceId, entry.collectionId),
    };
  });
}
