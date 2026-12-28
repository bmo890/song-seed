import { getIdeaCreatedAt, getIdeaUpdatedAt } from "./ideaSort";
import { getCollectionById, getCollectionScopeIds } from "../utils";
import type { ActivityEvent, ActivityMetric, ActivitySource, SongIdea, Workspace } from "../types";
import { currentFormatLocale } from "../i18n/formatLocale";

export type ActivityMetricFilter = ActivityMetric | "both";

export type ActivityDayEntry = {
  ideaId: string;
  ideaKind: "song" | "clip";
  ideaTitle: string;
  workspaceId: string;
  collectionId: string;
  createdCount: number;
  updatedCount: number;
  latestAt: number;
  latestMetric: ActivityMetric;
  latestSource: ActivitySource;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const HISTORY_SEED_SOURCE: ActivitySource = "history-seed";

function getActivityIdeaKind(idea: SongIdea): "song" | "clip" {
  return idea.kind === "project" ? "song" : "clip";
}

export function startOfActivityDay(ts: number) {
  const date = new Date(ts);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

export function startOfActivityWeek(ts: number) {
  const date = new Date(startOfActivityDay(ts));
  date.setDate(date.getDate() - date.getDay());
  return date.getTime();
}

export function endOfActivityWeek(ts: number) {
  return startOfActivityWeek(ts) + 6 * DAY_MS;
}

function buildSyntheticEvent(
  workspaceId: string,
  idea: SongIdea,
  at: number,
  metric: ActivityMetric
): ActivityEvent {
  return {
    id: `${HISTORY_SEED_SOURCE}:${workspaceId}:${idea.id}:${metric}`,
    at,
    workspaceId,
    collectionId: idea.collectionId,
    ideaId: idea.id,
    ideaKind: getActivityIdeaKind(idea),
    ideaTitle: idea.title,
    clipId: null,
    metric,
    source: HISTORY_SEED_SOURCE,
  };
}

function buildActivityValidityMaps(workspaces: Workspace[]) {
  const workspaceIds = new Set<string>();
  const collectionIdsByWorkspace = new Map<string, Set<string>>();
  const ideaIdsByWorkspace = new Map<string, Set<string>>();

  for (const workspace of workspaces) {
    workspaceIds.add(workspace.id);
    collectionIdsByWorkspace.set(
      workspace.id,
      new Set(workspace.collections.map((collection) => collection.id))
    );
    ideaIdsByWorkspace.set(
      workspace.id,
      new Set(workspace.ideas.map((idea) => idea.id))
    );
  }

  return { workspaceIds, collectionIdsByWorkspace, ideaIdsByWorkspace };
}

export function filterOrphanedActivityEvents(
  workspaces: Workspace[],
  events: ActivityEvent[]
) {
  const { workspaceIds, collectionIdsByWorkspace, ideaIdsByWorkspace } = buildActivityValidityMaps(workspaces);

  return events.filter((event) => {
    if (!workspaceIds.has(event.workspaceId)) return false;
    const collectionIds = collectionIdsByWorkspace.get(event.workspaceId);
    if (!collectionIds?.has(event.collectionId)) return false;
    const ideaIds = ideaIdsByWorkspace.get(event.workspaceId);
    if (!ideaIds?.has(event.ideaId)) return false;
    return true;
  });
}

export function buildSyntheticActivityEvents(
  workspaces: Workspace[],
  persistedEvents: ActivityEvent[]
) {
  const existingKeys = new Set(
    persistedEvents.map((event) => `${event.workspaceId}:${event.ideaId}:${event.metric}`)
  );
  const synthetic: ActivityEvent[] = [];

  for (const workspace of workspaces) {
    for (const idea of workspace.ideas) {
      const createdAt = getIdeaCreatedAt(idea);
      const createdKey = `${workspace.id}:${idea.id}:created`;
      if (!existingKeys.has(createdKey)) {
        synthetic.push(buildSyntheticEvent(workspace.id, idea, createdAt, "created"));
      }

      if (idea.kind !== "project") continue;
      const updatedAt = getIdeaUpdatedAt(idea);
      const updatedKey = `${workspace.id}:${idea.id}:updated`;
      if (updatedAt > createdAt && !existingKeys.has(updatedKey)) {
        synthetic.push(buildSyntheticEvent(workspace.id, idea, updatedAt, "updated"));
      }
    }
  }

  return synthetic;
}

export function getActivityEventsWithHistory(
  workspaces: Workspace[],
  persistedEvents: ActivityEvent[]
) {
  const persistedLiveEvents = filterOrphanedActivityEvents(workspaces, persistedEvents);

  return [...persistedLiveEvents, ...buildSyntheticActivityEvents(workspaces, persistedLiveEvents)].sort(
    (a, b) => b.at - a.at
  );
}

/** Bringing a file in is not writing (founder, 2026-12-28): an import never counts on
 *  the day it arrived. One that kept the date it was recorded stays on that day,
 *  because that is a day its writer played; an import date is the only date a file
 *  without its own has, so `at` before `importedAt` is exactly "kept its own". */
export function withoutImportArrivals(events: ActivityEvent[], workspaces: Workspace[]) {
  const importedAtByIdea = new Map<string, number>();
  for (const workspace of workspaces) {
    for (const idea of workspace.ideas) {
      if (idea.importedAt) importedAtByIdea.set(`${workspace.id}:${idea.id}`, idea.importedAt);
    }
  }
  return events.filter((event) => {
    const fromImport = event.source === "import";
    if (event.metric === "updated") return !fromImport;
    if (!fromImport && event.source !== HISTORY_SEED_SOURCE) return true;
    const importedAt = importedAtByIdea.get(`${event.workspaceId}:${event.ideaId}`);
    return importedAt === undefined ? !fromImport : event.at < importedAt;
  });
}

export function filterActivityEvents(
  events: ActivityEvent[],
  workspaces: Workspace[],
  {
    workspaceId,
    collectionId,
    excludedWorkspaceIds,
    excludedCollectionIds,
    metric,
    year,
  }: {
    /** Single-scope (collection-level activity page): keep only this workspace… */
    workspaceId?: string | null;
    /** …and this collection subtree. */
    collectionId?: string | null;
    /** Multi-exclude (global activity page): drop these whole workspaces… */
    excludedWorkspaceIds?: Set<string>;
    /** …and these collection subtrees. */
    excludedCollectionIds?: Set<string>;
    metric: ActivityMetricFilter;
    year: number;
  }
) {
  const workspace = workspaceId
    ? workspaces.find((candidate) => candidate.id === workspaceId) ?? null
    : null;
  const collectionScopeIds =
    workspace && collectionId ? getCollectionScopeIds(workspace, collectionId) : null;

  // Expand each excluded collection to its whole subtree so descendants drop too.
  let excludedCollectionScopeIds: Set<string> | null = null;
  if (excludedCollectionIds && excludedCollectionIds.size > 0) {
    excludedCollectionScopeIds = new Set();
    for (const ws of workspaces) {
      for (const excludedId of excludedCollectionIds) {
        if (ws.collections.some((collection) => collection.id === excludedId)) {
          for (const id of getCollectionScopeIds(ws, excludedId)) {
            excludedCollectionScopeIds.add(id);
          }
        }
      }
    }
  }

  const start = new Date(year, 0, 1).getTime();
  const end = new Date(year + 1, 0, 1).getTime();

  return events.filter((event) => {
    if (event.at < start || event.at >= end) return false;
    if (workspaceId && event.workspaceId !== workspaceId) return false;
    if (collectionScopeIds && !collectionScopeIds.has(event.collectionId)) return false;
    if (excludedWorkspaceIds && excludedWorkspaceIds.has(event.workspaceId)) return false;
    if (excludedCollectionScopeIds && excludedCollectionScopeIds.has(event.collectionId)) return false;
    if (metric !== "both" && event.metric !== metric) return false;
    return true;
  });
}

/** Ideas touched per day, the number the list under the grid gives. Never events: one
 *  lyric saved eight times is one idea. */
export function buildActivityCountsByDay(events: ActivityEvent[]) {
  const ideasByDay = new Map<number, Set<string>>();
  for (const event of events) {
    const dayTs = startOfActivityDay(event.at);
    const ideas = ideasByDay.get(dayTs) ?? new Set<string>();
    ideas.add(`${event.workspaceId}:${event.ideaId}`);
    ideasByDay.set(dayTs, ideas);
  }
  return new Map([...ideasByDay].map(([dayTs, ideas]) => [dayTs, ideas.size]));
}

/** The grid's four shades, each a fixed number of ideas (1, 2–3, 4–7, 8 and up), so a
 *  day looks the same whatever the rest of the year held. 0 is a day without any. */
export function activityShade(count: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) return 0;
  if (count < 2) return 1;
  if (count < 4) return 2;
  return count < 8 ? 3 : 4;
}

export type ActivityVerb = "recorded" | "edited" | "created";

/** What happened, in the card's one word. A sketch or a clip made without playing was
 *  created, never recorded; a new take in a sketch was recorded. */
export function activityVerb(entry: Pick<ActivityDayEntry, "ideaKind" | "latestMetric" | "latestSource">): ActivityVerb {
  if (entry.latestSource === "recording") return "recorded";
  if (entry.latestMetric === "updated") return "edited";
  if (entry.latestSource === "import") return "recorded";
  return entry.latestSource === "history-seed" && entry.ideaKind === "clip" ? "recorded" : "created";
}

export function buildActivityRangeEntries(
  events: ActivityEvent[],
  startDayTs: number,
  endDayTs: number
) {
  const start = startOfActivityDay(Math.min(startDayTs, endDayTs));
  const end = startOfActivityDay(Math.max(startDayTs, endDayTs));
  const grouped = new Map<string, ActivityDayEntry>();

  for (const event of events) {
    const eventDay = startOfActivityDay(event.at);
    if (eventDay < start || eventDay > end) continue;
    const key = `${event.workspaceId}:${event.ideaId}`;
    const existing = grouped.get(key);
    if (existing) {
      if (event.at > existing.latestAt) {
        existing.latestAt = event.at;
        existing.latestMetric = event.metric;
        existing.latestSource = event.source;
      }
      if (event.metric === "created") existing.createdCount += 1;
      if (event.metric === "updated") existing.updatedCount += 1;
      if (event.ideaTitle.length > 0) existing.ideaTitle = event.ideaTitle;
      continue;
    }
    grouped.set(key, {
      ideaId: event.ideaId,
      ideaKind: event.ideaKind,
      ideaTitle: event.ideaTitle,
      workspaceId: event.workspaceId,
      collectionId: event.collectionId,
      createdCount: event.metric === "created" ? 1 : 0,
      updatedCount: event.metric === "updated" ? 1 : 0,
      latestAt: event.at,
      latestMetric: event.metric,
      latestSource: event.source,
    });
  }

  return [...grouped.values()].sort((a, b) => b.latestAt - a.latestAt);
}

export function buildActivityHeatmapMatrix(year: number) {
  const start = startOfActivityWeek(new Date(year, 0, 1).getTime());
  const end = endOfActivityWeek(new Date(year, 11, 31).getTime());
  const weeks: number[][] = [];

  // Step by calendar day (not fixed 24h) so a DST transition can't drift a cell off local
  // midnight, which would duplicate one day and drop another on two weeks each year.
  // `end` is the last week's Saturday, so the span is a day short of whole weeks.
  const weekCount = Math.round((end + DAY_MS - start) / WEEK_MS);
  const cursor = new Date(start);
  for (let weekIndex = 0; weekIndex < weekCount; weekIndex += 1) {
    const week: number[] = [];
    for (let offset = 0; offset < 7; offset += 1) {
      week.push(startOfActivityDay(cursor.getTime()));
      cursor.setDate(cursor.getDate() + 1);
    }
    weeks.push(week);
  }

  const monthMarkers = Array.from({ length: 12 }, (_, month) => {
    const monthStart = startOfActivityDay(new Date(year, month, 1).getTime());
    // Round, not floor: after the spring clock change a week is an hour short,
    // so floor landed every later month label one column early (2026-10-16).
    const weekIndex = Math.max(0, Math.round((startOfActivityWeek(monthStart) - start) / WEEK_MS));
    return {
      month,
      label: new Date(year, month, 1).toLocaleDateString(currentFormatLocale(), { month: "short" }),
      weekIndex,
    };
  }).filter((marker, index, items) => index === 0 || marker.weekIndex !== items[index - 1].weekIndex);

  return { weeks, monthMarkers };
}

export function getActivityCollectionPath(
  workspaces: Workspace[],
  workspaceId: string,
  collectionId: string
) {
  const workspace = workspaces.find((candidate) => candidate.id === workspaceId) ?? null;
  if (!workspace) return "";
  const collection = getCollectionById(workspace, collectionId);
  if (!collection) return workspace.title;

  const path: string[] = [collection.title];
  let currentParentId = collection.parentCollectionId ?? null;
  while (currentParentId) {
    const parent = getCollectionById(workspace, currentParentId);
    if (!parent) break;
    path.unshift(parent.title);
    currentParentId = parent.parentCollectionId ?? null;
  }
  return `${workspace.title} / ${path.join(" / ")}`;
}
