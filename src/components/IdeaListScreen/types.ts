import type { IdeaSortMetric } from "../../domain/ideaSort";
import type {
  ClipVersion,
  IdeaSort,
  IdeasTimelineMetric,
  InlinePlayerControls,
} from "../../types";
import type { MutableRefObject, ReactNode } from "react";
import type { Animated } from "react-native";
import type { SharedValue } from "react-native-reanimated";

/** Per-idea search-match info: which fields matched + the matched line to show. */
export type SearchMeta = {
  matches: boolean;
  title: boolean;
  notes: boolean;
  lyrics: boolean;
  snippet: string | null;
  snippetField: "notes" | "lyrics" | null;
};

/** A list entry names its idea; the row reads the idea itself from the store. The
 *  entries array is rebuilt only when the ORDER or MEMBERSHIP of the list changes
 *  (or a label), so an edit to one idea wakes one row, never the list. */
export type IdeaListEntry =
  | {
      key: string;
      type: "idea";
      ideaId: string;
      /** A sketch's card wears its stack of pages, so its row is its own kind. */
      isSketch?: boolean;
      /** The day-bucket label of this row's sort timestamp (sticky chip source). */
      dayLabel: string;
      dayDividerLabel?: string | null;
      dayStartTs?: number | null;
      /** The collection it lives in, on a page that shows several (All ideas). */
      collectionTitle?: string | null;
    }
  | {
      /** A folded day group. Renders a labelled marker in place of its items;
       *  tap to expand. Carries the count of items tucked inside. */
      key: string;
      type: "collapsedDay";
      label: string;
      dayStartTs: number;
      count: number;
    };

export type IdeaListItemMeta = {
  playClip: ClipVersion | null;
  clipDurationLabel: string;
  projectPrimaryDurationLabel: string;
  projectClipCount: number;
  hasProjectLyrics: boolean;
  /** A sketch's chord chart and notes, beside its lyrics: the card's quiet glyphs. */
  hasProjectChart: boolean;
  hasProjectNotes: boolean;
  hasProjectClipCount: boolean;
  hasExpandedProjectIndicators: boolean;
};

export type CollectionListModel = {
  listRef?: MutableRefObject<any>;
  listEntries: IdeaListEntry[];
  topContent?: ReactNode;
  listDensity: "comfortable" | "compact";
  showDateDividers: boolean;
  /** Dividers of any grouping are on (dates, time of day, collections). */
  showDividers: boolean;
  listFooterSpacerHeight: number;
  searchNeedle: string;
  ideasSort: IdeaSort;
  activeTimelineMetric: "created" | "updated" | null;
  activeSortMetric: IdeaSortMetric;
  lyricsFilterMode: "all" | "with" | "without";
  /** A filter is on: an empty list says the filter hid it, not that it is gone. */
  filterActive?: boolean;
  onClearFilters?: () => void;
  inlinePlayer: InlinePlayerControls;
  rowLayoutsRef: MutableRefObject<Record<string, { y: number; height: number }>>;
  highlightMapRef: MutableRefObject<Record<string, Animated.Value>>;
  /** The first mostly-visible row changed (drives the day chip and the scrubber readout). */
  onFirstViewableEntry?: (entry: IdeaListEntry | null) => void;
  /** Exact row geometry (listGeometry): the list is full-length from the first frame. */
  getItemLayout?: (data: ArrayLike<IdeaListEntry> | null | undefined, index: number) => { length: number; offset: number; index: number };
  onRowHeight?: (entryKey: string, kind: string, height: number) => void;
  onHeaderLength?: (length: number) => void;
  /** Bumps when measured geometry changes, so the list re-lays its spacers. */
  layoutVersion?: number;
  playIdeaFromList: (ideaId: string, clip: any) => Promise<void> | void;
  openIdeaFromList: (ideaId: string, clip: any) => Promise<void> | void;
  hideTimelineDay: (metric: "created" | "updated", dayStartTs: number) => Promise<void>;
  /** Expand a previously-collapsed day group back into the list. */
  expandTimelineDay: (metric: "created" | "updated", dayStartTs: number) => void;
  /** UI-thread scroll offset mirrored from the list — drives the collapsing header. */
  collapseScrollY?: SharedValue<number>;
  /** Top inset reserving space for the absolute collapsing header overlay. */
  contentPaddingTop?: number;
  /** Content and viewport heights, written from the list for the scrubber's track. */
  contentHeightValue?: SharedValue<number>;
  viewportHeightValue?: SharedValue<number>;
};
