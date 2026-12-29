import { shownPhotoOf } from "./ideaPhoto";
import { getActivityEventsWithHistory, startOfActivityDay } from "./activity";
import { createHiddenDayMatcher, isIdeaInHiddenDays, type HiddenDayMatcher } from "./hiddenDayGroups";
import { i18n } from "../i18n/instance";
import { currentFormatLocale } from "../i18n/formatLocale";
import { getIdeaCreatedAt, getIdeaUpdatedAt } from "./ideaSort";
import { isIdeaUnheard } from "./unheard";
import type { ActivityEvent, ClipVersion, SongIdea, Workspace } from "../types";
import { getCollectionAncestors, getCollectionById, getCollectionScopeIds } from "../utils";

const DAY_MS = 24 * 60 * 60 * 1000;
const AROUND_THIS_TIME_WINDOW_DAYS = 30;
const AROUND_THIS_TIME_SNAPSHOT_LIMIT = 10;
/** Unheard clips shown on the page itself; the rest are behind "See all". */
const UNHEARD_SECTION_SIZE = 2;

export type RevisitSectionKey = "unheard" | "pickup" | "forgotten" | "vault" | "around";

export type RevisitCandidate = {
  key: string;
  ideaId: string;
  workspaceId: string;
  workspaceTitle: string;
  collectionId: string;
  collectionTitle: string;
  collectionPathLabel: string;
  title: string;
  itemKind: "project" | "clip";
  primaryClip: ClipVersion;
  /** The idea's photo, small copy. */
  photoUri?: string;
  createdAt: number;
  updatedAt: number;
  ageDays: number;
  archiveAgeDays: number;
  sessionsCount: number;
  updateEventCount: number;
  variationCount: number;
  lyricsVersionCount: number;
  hasNotes: boolean;
  hasLyrics: boolean;
  wasRenamed: boolean;
  completionPct: number;
  pickupScore: number;
  forgottenScore: number;
  vaultScore: number;
};

/** How long ago, in the unit a person would say it. */
export type RevisitSpan = { unit: "day" | "week" | "month" | "year"; count: number };

/**
 * Why a card resurfaced, as data. The card turns it into words through t()
 * (revisit.reason.*), so the line reads in the app's language and stays a
 * label, not a sentence (copy pass, 2026-10-15).
 */
export type RevisitReason =
  | { kind: "sessions"; count: number }
  | { kind: "variations"; count: number }
  | { kind: "lyrics" }
  | { kind: "notes" }
  | { kind: "untouched"; span: RevisitSpan }
  | { kind: "oneTake" }
  | { kind: "raw" }
  | { kind: "recorded"; span: RevisitSpan }
  | { kind: "recordedToday" }
  | { kind: "heard" }
  | { kind: "made"; span: RevisitSpan }
  | { kind: "season"; season: "winter" | "spring" | "summer" | "fall"; year: number }
  | { kind: "yearAgoThisWeek" }
  | { kind: "thisWeekIn"; year: number };

export type RevisitSectionItem = {
  candidate: RevisitCandidate;
  reason: RevisitReason;
};

/** The ways an idea can resurface — shown as a "why" tag on each feed card. */
export type RevisitTag = "unheard" | "unfinished" | "seed" | "vault" | "anniversary";

export type RevisitFeedItem = {
  candidate: RevisitCandidate;
  reason: RevisitReason;
  tag: RevisitTag;
};

/** Which resurfacing types the user wants in their feed (all on by default). */
export type RevisitTagPrefs = Partial<Record<RevisitTag, boolean>>;

// DEV PREVIEW ONLY — set true to drop the age gates + burial rule so your real,
// recent ideas populate the feed (to eyeball the page). Revert to false before
// shipping. Only ever active in dev builds. "Anniversary" still needs a genuinely
// ~1-year-old item near today's date, so it won't appear from recent data.
const REVISIT_PREVIEW_ALL = __DEV__ && false;

// The "active shelf" per workspace: the N most-recently-touched ideas are your
// current work, not something to rediscover — so they never qualify. This also
// keeps low-activity accounts quiet (nothing has been buried yet).
const RECENT_SHELF_SIZE = REVISIT_PREVIEW_ALL ? 0 : 3;
// Cap the daily feed so it reads as a curated shortlist, not an inbox.
const REVISIT_FEED_LIMIT = 5;

export type RevisitSection = {
  key: RevisitSectionKey;
  title: string;
  subtitle: string;
  items: RevisitSectionItem[];
  totalCount?: number;
  actionLabel?: string;
  emptyTitle: string;
  emptySubtitle: string;
};

export type RevisitAroundSnapshot = {
  title: string;
  subtitle: string;
  windowLabel: string;
  year: number;
  startTs: number;
  endTs: number;
  items: RevisitSectionItem[];
};

export type RevisitSourceOption = {
  id: string;
  label: string;
  count: number;
  included: boolean;
  workspaceId?: string;
  depth?: number;
  /** Workspace avatar inputs (workspace rows only) so Sources can render the
   * same marble avatar used across the app. */
  color?: string;
  avatarKey?: number;
};

type BuildRevisitModelArgs = {
  workspaces: Workspace[];
  activityEvents: ActivityEvent[];
  excludedWorkspaceIds: string[];
  excludedCollectionIds: string[];
  hiddenCandidateIds: string[];
  snoozedUntilById: Record<string, number>;
  vaultExposureCountById: Record<string, number>;
  vaultLastSeenAtById: Record<string, number>;
  /** Which resurfacing types to include; omitted tags default to on. */
  enabledTags?: RevisitTagPrefs;
  /** false = keep the same batch until the user acts (no daily reshuffle). */
  dailyRefresh?: boolean;
  /** Candidates that were unheard when this visit to the page began: one played
   *  here stays in its place, marked heard, instead of vanishing under the finger. */
  unheardThisVisit?: ReadonlySet<string>;
  now?: number;
};

export type RevisitModel = {
  totalEligibleCount: number;
  feed: RevisitFeedItem[];
  workspaceOptions: RevisitSourceOption[];
  collectionOptions: RevisitSourceOption[];
  sections: RevisitSection[];
  /** Every unheard clip, oldest first; the section shows the first few. */
  unheardItems: RevisitSectionItem[];
  aroundSnapshot: RevisitAroundSnapshot;
};

type RevisitThresholds = {
  pickupMinAgeDays: number;
  forgottenMinAgeDays: number;
  vaultMinAgeDays: number;
  aroundMinAgeDays: number;
};

function buildCandidateKey(workspaceId: string, ideaId: string) {
  return `${workspaceId}:${ideaId}`;
}

function looksLikeDefaultTitle(title: string) {
  const trimmed = title.trim();
  if (!trimmed) return true;

  return (
    /^\d{1,2}:\d{2} [AP]M \d{2}\/\d{2}\/\d{4}( v\d+)?$/i.test(trimmed) ||
    /^new clip [—-] \d{2}\/\d{2}\/\d{4},? .+$/i.test(trimmed) ||
    /^\d{1,2}:\d{2}[AP]M [A-Z][a-z]{2} \d{1,2}(st|nd|rd|th)( \(\d+\))?$/i.test(trimmed) ||
    /^import \d{1,2}:\d{2}[AP]M [A-Z][a-z]{2} \d{1,2}(st|nd|rd|th)( \(\d+\))?$/i.test(trimmed) ||
    /^imported clip [—-] .+$/i.test(trimmed)
  );
}

function hashFraction(seed: string) {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 10000) / 10000;
}

function pickDailySubsetCount(sectionKey: RevisitSectionKey, poolSize: number, rotationKey: string) {
  if (poolSize <= 0) return 0;
  if (sectionKey === "around") return 1;

  // A daily feature: one idea per section is the norm. A section only earns a
  // second card on the ~1-in-5 days its hash clears the bar — so the page reads
  // as a tight, single-pick set, with the occasional pair for variety.
  if (poolSize < 2) return 1;
  const promoteToTwo = hashFraction(`${sectionKey}:count:${rotationKey}:${poolSize}`) > 0.8;
  return promoteToTwo ? 2 : 1;
}

function shuffleCandidatesDaily<T extends { key: string }>(
  items: T[],
  sectionKey: RevisitSectionKey,
  rotationKey: string
) {
  if (items.length <= 1) return items;

  return [...items].sort((a, b) => {
    const aRank = hashFraction(`${sectionKey}:${rotationKey}:${a.key}`);
    const bRank = hashFraction(`${sectionKey}:${rotationKey}:${b.key}`);
    return aRank - bRank || a.key.localeCompare(b.key);
  });
}

function buildDailyCandidateWindow(
  candidates: RevisitCandidate[],
  sectionKey: RevisitSectionKey,
  rotationKey: string
) {
  if (candidates.length === 0) return candidates;

  const visibleCount = pickDailySubsetCount(sectionKey, candidates.length, rotationKey);
  const windowSize = Math.min(
    candidates.length,
    Math.max(visibleCount + 2, visibleCount * 2)
  );
  const candidateWindow = candidates.slice(0, windowSize);
  return shuffleCandidatesDaily(candidateWindow, sectionKey, rotationKey).slice(0, visibleCount);
}

export function dormancySpan(days: number): RevisitSpan {
  if (days <= 1) return { unit: "day", count: 1 };
  if (days < 14) return { unit: "day", count: days };
  if (days < 60) return { unit: "week", count: Math.max(2, Math.round(days / 7)) };
  if (days < 365) return { unit: "month", count: Math.max(2, Math.round(days / 30)) };
  return { unit: "year", count: Math.max(1, Math.round(days / 365)) };
}

function seasonReason(ts: number): RevisitReason {
  const date = new Date(ts);
  const month = date.getMonth();
  const season =
    month <= 1 || month === 11
      ? "winter"
      : month <= 4
        ? "spring"
        : month <= 7
          ? "summer"
          : "fall";
  return { kind: "season", season, year: date.getFullYear() };
}

function formatMonthDayLabel(ts: number) {
  return new Intl.DateTimeFormat(currentFormatLocale(), {
    month: "short",
    day: "numeric",
  }).format(new Date(ts));
}

function formatAroundSnapshotWindowLabel(now: number) {
  const nowDate = new Date(now);
  const center = new Date(nowDate.getFullYear() - 1, nowDate.getMonth(), nowDate.getDate()).getTime();
  const start = center - AROUND_THIS_TIME_WINDOW_DAYS * DAY_MS;
  const end = center + AROUND_THIS_TIME_WINDOW_DAYS * DAY_MS;
  const startDate = new Date(start);
  const endDate = new Date(end);
  const sameYear = startDate.getFullYear() === endDate.getFullYear();

  if (sameYear) {
    return `${formatMonthDayLabel(start)} – ${formatMonthDayLabel(end)}, ${endDate.getFullYear()}`;
  }

  return `${formatMonthDayLabel(start)}, ${startDate.getFullYear()} – ${formatMonthDayLabel(end)}, ${endDate.getFullYear()}`;
}

function buildAroundSnapshotWindow(now: number) {
  const nowDate = new Date(now);
  const center = new Date(
    nowDate.getFullYear() - 1,
    nowDate.getMonth(),
    nowDate.getDate()
  ).getTime();
  const startTs = startOfActivityDay(center - AROUND_THIS_TIME_WINDOW_DAYS * DAY_MS);
  const endTs = startOfActivityDay(center + AROUND_THIS_TIME_WINDOW_DAYS * DAY_MS);

  return {
    year: new Date(center).getFullYear(),
    startTs,
    endTs,
  };
}

function buildCollectionPathLabel(workspace: Workspace, collectionId: string) {
  const collection = getCollectionById(workspace, collectionId);
  if (!collection) return "Unknown collection";
  const ancestors = getCollectionAncestors(workspace, collectionId);
  return [...ancestors.map((item) => item.title), collection.title].join(" / ");
}

function buildEventsByIdea(
  workspaces: Workspace[],
  activityEvents: ActivityEvent[]
) {
  const eventsByIdea = new Map<string, ActivityEvent[]>();
  const allEvents = getActivityEventsWithHistory(workspaces, activityEvents);

  for (const event of allEvents) {
    const key = buildCandidateKey(event.workspaceId, event.ideaId);
    const list = eventsByIdea.get(key);
    if (list) {
      list.push(event);
      continue;
    }
    eventsByIdea.set(key, [event]);
  }

  return eventsByIdea;
}

type WorkspaceHiddenIndex = {
  hiddenIdeaIds: Set<string>;
  hiddenDays: HiddenDayMatcher;
  byCollection: Map<string, { hiddenIdeaIds: Set<string>; hiddenDays: HiddenDayMatcher }>;
};

/** Precompute a workspace's hidden ideas/days once, so per-idea checks don't rebuild Sets.
 *  Folded date groups are matched by the same predicate the list uses (07-H2). */
function buildWorkspaceHiddenIndex(workspace: Workspace): WorkspaceHiddenIndex {
  const byCollection = new Map<string, { hiddenIdeaIds: Set<string>; hiddenDays: HiddenDayMatcher }>();
  for (const collection of workspace.collections) {
    byCollection.set(collection.id, {
      hiddenIdeaIds: new Set(collection.ideasListState.hiddenIdeaIds ?? []),
      hiddenDays: createHiddenDayMatcher(collection.ideasListState.hiddenDays),
    });
  }
  return {
    hiddenIdeaIds: new Set(workspace.ideasListState?.hiddenIdeaIds ?? []),
    hiddenDays: createHiddenDayMatcher(workspace.ideasListState?.hiddenDays),
    byCollection,
  };
}

function isIdeaHiddenByIndex(index: WorkspaceHiddenIndex, idea: SongIdea) {
  const collection = index.byCollection.get(idea.collectionId);
  if (index.hiddenIdeaIds.has(idea.id) || collection?.hiddenIdeaIds.has(idea.id)) return true;
  return (
    isIdeaInHiddenDays(index.hiddenDays, idea) ||
    (!!collection && isIdeaInHiddenDays(collection.hiddenDays, idea))
  );
}

function isCollectionExcluded(
  workspace: Workspace,
  collectionId: string,
  excludedCollectionIds: Set<string>
) {
  if (excludedCollectionIds.has(collectionId)) return true;
  return getCollectionAncestors(workspace, collectionId).some((item) =>
    excludedCollectionIds.has(item.id)
  );
}

function getPrimaryClip(idea: SongIdea) {
  return idea.clips.find((clip) => clip.isPrimary) ?? idea.clips[0] ?? null;
}

function computePickupScore(candidate: Omit<RevisitCandidate, "pickupScore" | "forgottenScore" | "vaultScore">) {
  let score = Math.min(candidate.ageDays, 180) * 0.46;
  score += Math.min(candidate.sessionsCount, 5) * 12;
  score += Math.min(candidate.updateEventCount, 6) * 4;
  score += Math.min(candidate.variationCount, 4) * 8;
  score += Math.min(candidate.lyricsVersionCount, 3) * 6;
  score += candidate.hasNotes ? 12 : 0;
  score += candidate.wasRenamed ? 8 : -4;
  score += candidate.itemKind === "project" ? 10 : 0;

  if (candidate.completionPct > 0 && candidate.completionPct < 100) {
    score += 12 - Math.min(Math.abs(candidate.completionPct - 55) * 0.18, 8);
  }

  if (candidate.ageDays < 7) {
    score -= 38;
  }

  return score;
}

function computeForgottenScore(candidate: Omit<RevisitCandidate, "pickupScore" | "forgottenScore" | "vaultScore">) {
  let score = Math.min(candidate.archiveAgeDays, 365) * 0.4;
  score += candidate.itemKind === "clip" ? 12 : -120;
  score += candidate.sessionsCount <= 2 ? 14 : 0;
  score += candidate.variationCount === 0 ? 10 : 0;
  score += candidate.wasRenamed ? 8 : 0;
  score += candidate.hasNotes ? 6 : 0;

  return score;
}

function computeVaultScore(
  candidate: Omit<RevisitCandidate, "pickupScore" | "forgottenScore" | "vaultScore">,
  rotationKey: string,
  exposureCount: number,
  lastSeenAt: number | undefined,
  now: number
) {
  const randomScore = hashFraction(`${candidate.key}:${rotationKey}`) * 72;
  const ageBoost = Math.min(candidate.archiveAgeDays, 720) * 0.08;
  const underexposedBoost = candidate.sessionsCount <= 1 ? 8 : 0;
  const recentPenalty =
    typeof lastSeenAt === "number" && now - lastSeenAt < 21 * DAY_MS ? 28 : 0;
  const exposurePenalty = exposureCount * 11;
  return randomScore + ageBoost + underexposedBoost - recentPenalty - exposurePenalty;
}

function buildPickupReason(candidate: RevisitCandidate, now: number): RevisitReason {
  if (candidate.sessionsCount >= 3) return { kind: "sessions", count: candidate.sessionsCount };
  if (candidate.variationCount >= 2) return { kind: "variations", count: candidate.variationCount };
  if (candidate.hasLyrics) return { kind: "lyrics" };
  if (candidate.hasNotes) return { kind: "notes" };
  return {
    kind: "untouched",
    span: dormancySpan(Math.max(0, Math.floor((now - candidate.updatedAt) / DAY_MS))),
  };
}

function buildForgottenReason(candidate: RevisitCandidate): RevisitReason {
  if (candidate.sessionsCount <= 1 && candidate.variationCount === 0) return { kind: "oneTake" };
  if (!candidate.hasNotes) return { kind: "raw" };
  return { kind: "recorded", span: dormancySpan(candidate.archiveAgeDays) };
}

function buildUnheardReason(candidate: RevisitCandidate, stillUnheard: boolean, now: number): RevisitReason {
  if (!stillUnheard) return { kind: "heard" };
  if (startOfActivityDay(candidate.createdAt) >= startOfActivityDay(now)) return { kind: "recordedToday" };
  return { kind: "recorded", span: dormancySpan(candidate.archiveAgeDays) };
}

function buildVaultReason(candidate: RevisitCandidate): RevisitReason {
  if (candidate.archiveAgeDays >= 330) return seasonReason(candidate.createdAt);
  return { kind: "made", span: dormancySpan(candidate.archiveAgeDays) };
}

function getAnniversaryDistanceDays(ts: number, now: number) {
  const date = new Date(ts);
  const nowDate = new Date(now);
  const nowDayTs = startOfActivityDay(now);
  const anniversaryTimestamps = [
    new Date(nowDate.getFullYear() - 1, date.getMonth(), date.getDate()).getTime(),
    new Date(nowDate.getFullYear(), date.getMonth(), date.getDate()).getTime(),
    new Date(nowDate.getFullYear() + 1, date.getMonth(), date.getDate()).getTime(),
  ];

  return Math.min(
    ...anniversaryTimestamps.map((candidateTs) =>
      Math.round(Math.abs(startOfActivityDay(candidateTs) - nowDayTs) / DAY_MS)
    )
  );
}

function computeAroundThisTimeScore(candidate: RevisitCandidate, now: number) {
  const distanceDays = getAnniversaryDistanceDays(candidate.createdAt, now);
  let score = Math.max(0, 45 - distanceDays) * 2.1;
  score += Math.min(candidate.archiveAgeDays, 720) * 0.05;
  score += Math.min(candidate.sessionsCount, 4) * 2.5;
  score += candidate.hasNotes ? 6 : 0;
  score += candidate.hasLyrics ? 5 : 0;

  if (distanceDays <= 3) {
    score += 14;
  }

  if (candidate.archiveAgeDays < 330) {
    score -= 40;
  }

  return score;
}

function buildAroundThisTimeReason(candidate: RevisitCandidate, now: number): RevisitReason {
  const createdAt = new Date(candidate.createdAt);
  const nowDate = new Date(now);
  const distanceDays = getAnniversaryDistanceDays(candidate.createdAt, now);
  const yearsAgo = nowDate.getFullYear() - createdAt.getFullYear();

  if (distanceDays <= AROUND_THIS_TIME_WINDOW_DAYS && yearsAgo >= 1) {
    return yearsAgo === 1
      ? { kind: "yearAgoThisWeek" }
      : { kind: "thisWeekIn", year: createdAt.getFullYear() };
  }

  return seasonReason(candidate.createdAt);
}

function compareByScore(
  a: RevisitCandidate,
  b: RevisitCandidate,
  scoreKey: "pickupScore" | "forgottenScore" | "vaultScore"
) {
  const secondaryAgeKey =
    scoreKey === "pickupScore" ? "ageDays" : "archiveAgeDays";

  return (
    b[scoreKey] - a[scoreKey] ||
    b[secondaryAgeKey] - a[secondaryAgeKey] ||
    a.title.localeCompare(b.title) ||
    a.key.localeCompare(b.key)
  );
}

function pickVaultItems(candidates: RevisitCandidate[], maxItems: number) {
  const picked: RevisitCandidate[] = [];
  const seenKinds = new Set<string>();
  const seenWorkspaces = new Set<string>();

  const passes = [
    (candidate: RevisitCandidate) =>
      !seenKinds.has(candidate.itemKind) && !seenWorkspaces.has(candidate.workspaceId),
    (candidate: RevisitCandidate) => !seenWorkspaces.has(candidate.workspaceId),
    () => true,
  ];

  for (const shouldInclude of passes) {
    for (const candidate of candidates) {
      if (picked.length >= maxItems) {
        return picked;
      }
      if (picked.some((item) => item.key === candidate.key)) continue;
      if (!shouldInclude(candidate)) continue;
      picked.push(candidate);
      seenKinds.add(candidate.itemKind);
      seenWorkspaces.add(candidate.workspaceId);
    }
  }

  return picked;
}

function getRevisitThresholds(): RevisitThresholds {
  if (REVISIT_PREVIEW_ALL) {
    // Keep the anniversary gate honest (it's date-based); relax the rest so
    // recent items surface for a preview.
    return { pickupMinAgeDays: 0, forgottenMinAgeDays: 0, vaultMinAgeDays: 0, aroundMinAgeDays: 330 };
  }
  return {
    pickupMinAgeDays: 10,
    forgottenMinAgeDays: 21,
    vaultMinAgeDays: 45,
    aroundMinAgeDays: 330,
  };
}

function applyStandardAgeBias(
  candidates: RevisitCandidate[],
  scoreKey: "pickupScore" | "forgottenScore" | "vaultScore"
) {
  return candidates
    .map((candidate) => ({
      ...candidate,
      [scoreKey]:
        candidate[scoreKey] +
        Math.min(
          scoreKey === "pickupScore" ? candidate.ageDays : candidate.archiveAgeDays,
          scoreKey === "pickupScore" ? 240 : 365
        ) * (scoreKey === "pickupScore" ? 0.1 : 0.18),
    }))
    .sort((a, b) => compareByScore(a, b, scoreKey));
}

function isForgottenCandidate(
  candidate: RevisitCandidate,
  forgottenMinAgeDays: number
) {
  return (
    candidate.itemKind === "clip" &&
    candidate.archiveAgeDays >= forgottenMinAgeDays &&
    candidate.sessionsCount <= 3 &&
    candidate.variationCount <= 1 &&
    !candidate.hasLyrics &&
    candidate.completionPct < 60
  );
}

function getVaultDevelopmentSignals(candidate: RevisitCandidate) {
  let count = 0;
  if (candidate.itemKind === "project") count += 1;
  if (candidate.sessionsCount >= 3) count += 1;
  if (candidate.variationCount >= 1) count += 1;
  if (candidate.hasNotes) count += 1;
  if (candidate.hasLyrics) count += 1;
  if (candidate.wasRenamed) count += 1;
  if (candidate.completionPct >= 60) count += 1;
  return count;
}

function isVaultCandidate(
  candidate: RevisitCandidate,
  vaultMinAgeDays: number
) {
  return (
    candidate.archiveAgeDays >= vaultMinAgeDays &&
    getVaultDevelopmentSignals(candidate) >= 1
  );
}

export function buildRevisitModel({
  workspaces,
  activityEvents,
  excludedWorkspaceIds,
  excludedCollectionIds,
  hiddenCandidateIds,
  snoozedUntilById,
  vaultExposureCountById,
  vaultLastSeenAtById,
  enabledTags,
  dailyRefresh = true,
  unheardThisVisit,
  now = Date.now(),
}: BuildRevisitModelArgs): RevisitModel {
  const activeWorkspaces = workspaces.filter((workspace) => !workspace.isArchived);
  const excludedWorkspaceIdSet = new Set(excludedWorkspaceIds);
  const excludedCollectionIdSet = new Set(excludedCollectionIds);
  const hiddenCandidateIdSet = new Set(hiddenCandidateIds);
  const eventsByIdea = buildEventsByIdea(activeWorkspaces, activityEvents);
  // Daily rotation reshuffles the batch each day; "stays put" uses a fixed key.
  const rotationKey = dailyRefresh ? new Date(now).toISOString().slice(0, 10) : "stable";
  const isTagOn = (tag: RevisitTag) => enabledTags?.[tag] !== false;
  const thresholds = getRevisitThresholds();
  const hiddenIndexByWorkspaceId = new Map(
    activeWorkspaces.map((workspace) => [workspace.id, buildWorkspaceHiddenIndex(workspace)])
  );

  const workspaceOptions: RevisitSourceOption[] = activeWorkspaces
    .map((workspace) => {
      const hiddenIndex = hiddenIndexByWorkspaceId.get(workspace.id)!;
      const count = workspace.ideas.filter((idea) => {
        const primaryClip = getPrimaryClip(idea);
        return !!primaryClip?.audioUri && !isIdeaHiddenByIndex(hiddenIndex, idea);
      }).length;

      return {
        id: workspace.id,
        label: workspace.title,
        count,
        included: !excludedWorkspaceIdSet.has(workspace.id),
        color: workspace.color,
        avatarKey: workspace.avatarKey,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));

  const collectionOptions: RevisitSourceOption[] = activeWorkspaces
    .flatMap((workspace) => {
      const hiddenIndex = hiddenIndexByWorkspaceId.get(workspace.id)!;
      return workspace.collections.map((collection) => {
        const scopeIds = getCollectionScopeIds(workspace, collection.id);
        const count = workspace.ideas.filter((idea) => {
          const primaryClip = getPrimaryClip(idea);
          return (
            scopeIds.has(idea.collectionId) &&
            !!primaryClip?.audioUri &&
            !isIdeaHiddenByIndex(hiddenIndex, idea)
          );
        }).length;

        return {
          id: collection.id,
          workspaceId: workspace.id,
          label: `${workspace.title} • ${buildCollectionPathLabel(workspace, collection.id)}`,
          count,
          depth: getCollectionAncestors(workspace, collection.id).length,
          included:
            !excludedWorkspaceIdSet.has(workspace.id) &&
            !isCollectionExcluded(workspace, collection.id, excludedCollectionIdSet),
        };
      });
    })
    .sort((a, b) => a.label.localeCompare(b.label));

  const allCandidates: RevisitCandidate[] = [];
  const unheardKeys = new Set<string>();

  for (const workspace of activeWorkspaces) {
    if (excludedWorkspaceIdSet.has(workspace.id)) continue;
    const hiddenIndex = hiddenIndexByWorkspaceId.get(workspace.id)!;

    for (const idea of workspace.ideas) {
      const primaryClip = getPrimaryClip(idea);
      if (!primaryClip?.audioUri) continue;
      if (isIdeaHiddenByIndex(hiddenIndex, idea)) continue;
      if (isCollectionExcluded(workspace, idea.collectionId, excludedCollectionIdSet)) continue;

      const key = buildCandidateKey(workspace.id, idea.id);
      if (hiddenCandidateIdSet.has(key)) continue;

      const snoozedUntil = snoozedUntilById[key];
      if (typeof snoozedUntil === "number" && snoozedUntil > now) continue;

      const collection = getCollectionById(workspace, idea.collectionId);
      if (!collection) continue;

      const createdAt = getIdeaCreatedAt(idea);
      const updatedAt = getIdeaUpdatedAt(idea);
      const ageDays = Math.max(0, Math.floor((now - updatedAt) / DAY_MS));
      const archiveAgeDays = Math.max(0, Math.floor((now - createdAt) / DAY_MS));
      const ideaEvents = eventsByIdea.get(key) ?? [];
      const sessionsCount = new Set(
        ideaEvents.map((event) => startOfActivityDay(event.at))
      ).size;
      const updateEventCount = ideaEvents.filter((event) => event.metric === "updated").length;
      const variationCount = Math.max(0, idea.clips.length - 1);
      const lyricsVersionCount = idea.kind === "project" ? idea.lyrics?.versions.length ?? 0 : 0;
      const hasNotes =
        idea.notes.trim().length > 0 || primaryClip.notes.trim().length > 0;
      const hasLyrics = lyricsVersionCount > 0;
      const wasRenamed = !looksLikeDefaultTitle(idea.title);

      const candidateBase = {
        key,
        ideaId: idea.id,
        workspaceId: workspace.id,
        workspaceTitle: workspace.title,
        collectionId: collection.id,
        collectionTitle: collection.title,
        collectionPathLabel: buildCollectionPathLabel(workspace, collection.id),
        title: idea.title,
        itemKind: idea.kind,
        primaryClip,
        photoUri: shownPhotoOf(idea)?.thumbUri,
        createdAt,
        updatedAt,
        ageDays,
        archiveAgeDays,
        sessionsCount,
        updateEventCount,
        variationCount,
        lyricsVersionCount,
        hasNotes,
        hasLyrics,
        wasRenamed,
        completionPct: idea.completionPct,
      } satisfies Omit<
        RevisitCandidate,
        "pickupScore" | "forgottenScore" | "vaultScore"
      >;

      if (isIdeaUnheard(idea)) unheardKeys.add(key);
      allCandidates.push({
        ...candidateBase,
        pickupScore: computePickupScore(candidateBase),
        forgottenScore: computeForgottenScore(candidateBase),
        vaultScore: computeVaultScore(
          candidateBase,
          rotationKey,
          vaultExposureCountById[key] ?? 0,
          vaultLastSeenAtById[key],
          now
        ),
      });
    }
  }

  // Unheard: recorded here and never played back, oldest first. No age gate, no
  // daily rotation: it is a list of what waits, not a surprise.
  const unheardItems: RevisitSectionItem[] = isTagOn("unheard")
    ? allCandidates
        .filter((candidate) => unheardKeys.has(candidate.key) || unheardThisVisit?.has(candidate.key))
        .sort((a, b) => a.createdAt - b.createdAt || a.key.localeCompare(b.key))
        .map((candidate) => ({ candidate, reason: buildUnheardReason(candidate, unheardKeys.has(candidate.key), now) }))
    : [];
  // A clip shows in one section only.
  const unheardItemKeys = new Set(unheardItems.map((item) => item.candidate.key));

  // Burial gate: an idea only resurfaces once newer work has been layered on top
  // of it. Per workspace, the RECENT_SHELF_SIZE most-recently-touched ideas are
  // your active shelf and never qualify — which also keeps low-activity accounts
  // quiet (nothing has been buried yet).
  const recentShelfKeys = new Set<string>();
  const candidatesByWorkspace = new Map<string, RevisitCandidate[]>();
  for (const candidate of allCandidates) {
    const list = candidatesByWorkspace.get(candidate.workspaceId);
    if (list) list.push(candidate);
    else candidatesByWorkspace.set(candidate.workspaceId, [candidate]);
  }
  for (const list of candidatesByWorkspace.values()) {
    list.sort((a, b) => b.updatedAt - a.updatedAt);
    for (let i = 0; i < Math.min(RECENT_SHELF_SIZE, list.length); i++) {
      recentShelfKeys.add(list[i].key);
    }
  }
  const eligibleCandidates = allCandidates.filter(
    (candidate) => !recentShelfKeys.has(candidate.key) && !unheardItemKeys.has(candidate.key)
  );

  const pickupPoolBase = eligibleCandidates
    .filter(
      (candidate) =>
        candidate.ageDays >= thresholds.pickupMinAgeDays &&
        (candidate.itemKind === "project"
          ? (
              candidate.sessionsCount >= 1 ||
              candidate.variationCount >= 1 ||
              candidate.hasNotes ||
              candidate.hasLyrics ||
              candidate.wasRenamed ||
              candidate.completionPct >= 10
            )
          : (
              candidate.sessionsCount >= 2 ||
              candidate.updateEventCount >= 2 ||
              candidate.variationCount >= 1 ||
              candidate.hasNotes ||
              (candidate.wasRenamed && candidate.updateEventCount >= 1) ||
              candidate.completionPct >= 25
            ))
    )
    .sort((a, b) => compareByScore(a, b, "pickupScore"));
  const pickupPool = applyStandardAgeBias(pickupPoolBase, "pickupScore");
  const pickupItems = buildDailyCandidateWindow(
    pickupPool,
    "pickup",
    rotationKey
  )
    .map((candidate) => ({
    candidate,
    reason: buildPickupReason(candidate, now),
  }));

  const takenKeys = new Set(pickupItems.map((item) => item.candidate.key));

  const forgottenPoolBase = eligibleCandidates
    .filter(
      (candidate) =>
        !takenKeys.has(candidate.key) &&
        isForgottenCandidate(candidate, thresholds.forgottenMinAgeDays)
    )
    .sort((a, b) => compareByScore(a, b, "forgottenScore"));
  const forgottenPool = applyStandardAgeBias(forgottenPoolBase, "forgottenScore");
  const forgottenItems = buildDailyCandidateWindow(
    forgottenPool,
    "forgotten",
    rotationKey
  )
    .map((candidate) => ({
    candidate,
    reason: buildForgottenReason(candidate),
  }));

  for (const item of forgottenItems) {
    takenKeys.add(item.candidate.key);
  }

  const vaultPoolBase = eligibleCandidates
    .filter(
      (candidate) =>
        !takenKeys.has(candidate.key) &&
        isVaultCandidate(candidate, thresholds.vaultMinAgeDays)
    )
    .sort((a, b) => compareByScore(a, b, "vaultScore"));
  const vaultPool = applyStandardAgeBias(vaultPoolBase, "vaultScore");
  const vaultWindow = buildDailyCandidateWindow(vaultPool, "vault", rotationKey);
  const vaultItems = pickVaultItems(vaultWindow, vaultWindow.length).map((candidate) => ({
    candidate,
    reason: buildVaultReason(candidate),
  }));

  for (const item of vaultItems) {
    takenKeys.add(item.candidate.key);
  }

  const aroundMatcher = (candidate: RevisitCandidate) =>
    candidate.archiveAgeDays >= thresholds.aroundMinAgeDays &&
    getAnniversaryDistanceDays(candidate.createdAt, now) <= AROUND_THIS_TIME_WINDOW_DAYS;

  const buildAroundItems = (pool: RevisitCandidate[], limit: number) =>
    shuffleCandidatesDaily(
      pool
      .filter(aroundMatcher)
      .map((candidate) => ({
        candidate,
        score: computeAroundThisTimeScore(candidate, now),
      }))
      .sort(
        (a, b) =>
          b.score - a.score ||
          a.candidate.title.localeCompare(b.candidate.title) ||
          a.candidate.key.localeCompare(b.candidate.key)
      )
      .map(({ candidate }) => candidate),
      "around",
      rotationKey
    )
      .slice(0, limit)
      .map((candidate) => ({
        candidate,
        reason: buildAroundThisTimeReason(candidate, now),
      }));

  const aroundSnapshotItems = buildAroundItems(eligibleCandidates, AROUND_THIS_TIME_SNAPSHOT_LIMIT);
  const aroundSnapshotWindow = buildAroundSnapshotWindow(now);
  const aroundItems = (() => {
    const primaryPool = eligibleCandidates.filter((candidate) => !takenKeys.has(candidate.key));
    const primaryItems = buildAroundItems(primaryPool, 1);
    if (primaryItems.length > 0) return primaryItems;
    return buildAroundItems(eligibleCandidates, 1);
  })();
  const eligibleCandidateCount = new Set([
    ...pickupPoolBase.map((candidate) => candidate.key),
    ...forgottenPoolBase.map((candidate) => candidate.key),
    ...vaultPoolBase.map((candidate) => candidate.key),
    ...aroundSnapshotItems.map((item) => item.candidate.key),
  ]).size;

  // Single "Revisit today" feed: round-robin the enabled buckets (highest-intent
  // first) for a varied, capped daily batch, each item wearing its own tag.
  const feedBuckets: { items: RevisitSectionItem[]; tag: RevisitTag }[] = (
    [
      { items: pickupItems, tag: "unfinished" as const },
      { items: forgottenItems, tag: "seed" as const },
      { items: vaultItems, tag: "vault" as const },
      { items: aroundItems, tag: "anniversary" as const },
    ]
  ).filter((bucket) => isTagOn(bucket.tag));

  const feed: RevisitFeedItem[] = [];
  const seenFeedKeys = new Set<string>();
  const maxBucketLength = Math.max(0, ...feedBuckets.map((bucket) => bucket.items.length));
  for (let index = 0; index < maxBucketLength && feed.length < REVISIT_FEED_LIMIT; index += 1) {
    for (const bucket of feedBuckets) {
      const item = bucket.items[index];
      if (!item || seenFeedKeys.has(item.candidate.key)) continue;
      seenFeedKeys.add(item.candidate.key);
      feed.push({ candidate: item.candidate, reason: item.reason, tag: bucket.tag });
      if (feed.length >= REVISIT_FEED_LIMIT) break;
    }
  }

  return {
    totalEligibleCount: eligibleCandidateCount,
    feed,
    workspaceOptions,
    collectionOptions,
    unheardItems,
    sections: [
      {
        key: "unheard",
        title: "Unheard",
        subtitle: "Recorded, never played back",
        items: unheardItems.slice(0, UNHEARD_SECTION_SIZE),
        totalCount: unheardItems.length,
        actionLabel:
          unheardItems.length > UNHEARD_SECTION_SIZE
            ? i18n.t("revisit.seeAll", { count: unheardItems.length })
            : undefined,
        emptyTitle: "Nothing unheard",
        emptySubtitle: "Clips you haven't played wait here.",
      },
      {
        key: "pickup",
        title: "Unfinished",
        subtitle: "You put work in, then set it down",
        items: pickupItems,
        emptyTitle: "Nothing left unfinished",
        emptySubtitle: "Check back later.",
      },
      {
        key: "forgotten",
        title: "Loose seeds",
        subtitle: "Recorded once, never developed",
        items: forgottenItems,
        emptyTitle: "No loose seeds today",
        emptySubtitle: "Older clips will surface here.",
      },
      {
        key: "vault",
        title: "Deep cuts",
        subtitle: "Older pieces, shuffled back up",
        items: vaultItems,
        emptyTitle: "No deep cuts today",
        emptySubtitle: "More older material will surface later.",
      },
      {
        key: "around",
        title: "Around this time",
        subtitle: "From this date in past years",
        items: aroundItems,
        totalCount: aroundSnapshotItems.length,
        actionLabel:
          aroundSnapshotItems.length > aroundItems.length ? i18n.t("revisit.seeSnapshot") : undefined,
        emptyTitle: "Nothing seasonal yet",
        emptySubtitle: "Check back later.",
      },
    ],
    aroundSnapshot: {
      title: i18n.t("revisit.aroundTitle"),
      subtitle: i18n.t("revisit.aroundSnapshotSubtitle"),
      windowLabel: formatAroundSnapshotWindowLabel(now),
      year: aroundSnapshotWindow.year,
      startTs: aroundSnapshotWindow.startTs,
      endTs: aroundSnapshotWindow.endTs,
      items: aroundSnapshotItems,
    },
  };
}
