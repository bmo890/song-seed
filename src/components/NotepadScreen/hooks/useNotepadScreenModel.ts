import { deleteWithUndo } from "../../common/deleteFeedback";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Share } from "react-native";
import { useNavigation, useRoute } from "@react-navigation/native";
import { useStore } from "../../../state/useStore";
import { useMagpiePrefsStore } from "../../../state/useMagpiePrefsStore";
import { useSparkPrefsStore } from "../../../state/useSparkPrefsStore";
import { buildShareTextFromNotes } from "../../../domain/notepad";
import { canStartSpark } from "../../../domain/proGating";
import { spendSparkTry, sparkTriesUsed, type SparkGame } from "../../../services/sparkTries";
import { hasProAccess } from "../../../domain/entitlements";
import { openProUpsell, countProUse } from "../../common/proUpsell";
import type { ContentDirection, Note, WordLadderExercise, CutUpSpark, MagpieSpark } from "../../../types";
import { useTranslation } from "react-i18next";
import { appActions } from "../../../state/actions";
import { getRootNavigation, openSketchPage } from "../../../navigation";
import { pendingRecorderLyrics } from "../../../services/pendingRecorderLyrics";
import { haptic } from "../../../design/haptics";
import { toast } from "../../common/toastStore";
import type { PageHomeChoice } from "../components/NoteEditor";

export type NotebookEntry =
  | { kind: "note"; updatedAt: number; isPinned: boolean; note: Note }
  | { kind: "ladder"; updatedAt: number; isPinned: false; exercise: WordLadderExercise }
  | { kind: "cutup"; updatedAt: number; isPinned: false; spark: CutUpSpark }
  | { kind: "magpie"; updatedAt: number; isPinned: false; spark: MagpieSpark };

export function useNotepadScreenModel() {
  const { t } = useTranslation();
  const route = useRoute<any>();
  const navigation = useNavigation<any>();
  const notes = useStore((s) => s.notes);
  const addNote = useStore((s) => s.addNote);
  const updateNote = useStore((s) => s.updateNote);
  const deleteNote = useStore((s) => s.deleteNote);
  const startSongTargetPicking = useStore((s) => s.startSongTargetPicking);
  const wordLadders = useStore((s) => s.wordLadders);
  const addWordLadder = useStore((s) => s.addWordLadder);
  const deleteWordLadder = useStore((s) => s.deleteWordLadder);
  const cutUpSparks = useStore((s) => s.cutUpSparks);
  const addCutUpSpark = useStore((s) => s.addCutUpSpark);
  const deleteCutUpSpark = useStore((s) => s.deleteCutUpSpark);
  const magpieSparks = useStore((s) => s.magpieSparks);
  const addMagpieSpark = useStore((s) => s.addMagpieSpark);
  const deleteMagpieSpark = useStore((s) => s.deleteMagpieSpark);

  // The spark page's filter (kinds; none lit = all) and order, remembered.
  const sparkKinds = useSparkPrefsStore((s) => s.kinds);
  const sparkOrder = useSparkPrefsStore((s) => s.order);

  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedNoteIds, setSelectedNoteIds] = useState<string[]>([]);
  const [selectedLadderIds, setSelectedLadderIds] = useState<string[]>([]);
  const [selectedCutUpIds, setSelectedCutUpIds] = useState<string[]>([]);
  const [selectedMagpieIds, setSelectedMagpieIds] = useState<string[]>([]);
  const handledRouteOpenTokenRef = useRef<number | null>(null);
  const sparkCount = wordLadders.length + cutUpSparks.length + magpieSparks.length;
  // The route decides the room: NotepadHome is the Lyric Pad (notes), SparkHome
  // is the Lyric Spark page (word tools + saved sparks). No tab switch — each is
  // its own page, reached from its own sidebar row.
  const activeTab: "lyrics" | "sparks" = route.name === "SparkHome" ? "sparks" : "lyrics";

  const filteredNotes = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    if (!needle) return notes;
    return notes.filter((note) => {
      return (
        note.title.toLowerCase().includes(needle) ||
        note.body.toLowerCase().includes(needle)
      );
    });
  }, [notes, searchQuery]);

  const filteredLadders = useMemo(() => {
    if (sparkKinds.length > 0 && !sparkKinds.includes("ladder")) return [];
    const needle = searchQuery.trim().toLowerCase();
    if (!needle) return wordLadders;
    return wordLadders.filter((exercise) => {
      return (
        exercise.title.toLowerCase().includes(needle) ||
        exercise.roleSeed.toLowerCase().includes(needle) ||
        exercise.placeSeed.toLowerCase().includes(needle) ||
        exercise.draft.toLowerCase().includes(needle) ||
        exercise.revision.toLowerCase().includes(needle)
      );
    });
  }, [wordLadders, searchQuery, sparkKinds]);

  const filteredCutUps = useMemo(() => {
    if (sparkKinds.length > 0 && !sparkKinds.includes("cutup")) return [];
    const needle = searchQuery.trim().toLowerCase();
    if (!needle) return cutUpSparks;
    return cutUpSparks.filter((spark) => {
      return (
        spark.title.toLowerCase().includes(needle) ||
        spark.sourceText.toLowerCase().includes(needle) ||
        spark.assembledDraftText.toLowerCase().includes(needle)
      );
    });
  }, [cutUpSparks, searchQuery, sparkKinds]);

  const filteredMagpies = useMemo(() => {
    if (sparkKinds.length > 0 && !sparkKinds.includes("magpie")) return [];
    const needle = searchQuery.trim().toLowerCase();
    if (!needle) return magpieSparks;
    return magpieSparks.filter((spark) => {
      return (
        spark.title.toLowerCase().includes(needle) ||
        spark.draft.toLowerCase().includes(needle) ||
        spark.fragments.some((f) => f.text.toLowerCase().includes(needle)) ||
        (spark.book?.title.toLowerCase().includes(needle) ?? false) ||
        (spark.book?.author.toLowerCase().includes(needle) ?? false)
      );
    });
  }, [magpieSparks, searchQuery, sparkKinds]);

  // Lyrics (notes) and Sparks each get their own tab, so their entries are built
  // as separate lists; the active tab decides which set the list renders.
  const lyricEntries = useMemo<NotebookEntry[]>(
    () =>
      filteredNotes.map((note) => ({
        kind: "note",
        updatedAt: note.updatedAt,
        isPinned: note.isPinned,
        note,
      })),
    [filteredNotes]
  );

  const sparkEntries = useMemo<NotebookEntry[]>(() => {
    const ladderEntries: NotebookEntry[] = filteredLadders.map((exercise) => ({
      kind: "ladder",
      updatedAt: exercise.updatedAt,
      isPinned: false,
      exercise,
    }));
    const cutUpEntries: NotebookEntry[] = filteredCutUps.map((spark) => ({
      kind: "cutup",
      updatedAt: spark.updatedAt,
      isPinned: false,
      spark,
    }));
    const magpieEntries: NotebookEntry[] = filteredMagpies.map((spark) => ({
      kind: "magpie",
      updatedAt: spark.updatedAt,
      isPinned: false,
      spark,
    }));
    return [...ladderEntries, ...cutUpEntries, ...magpieEntries];
  }, [filteredLadders, filteredCutUps, filteredMagpies]);

  const activeEntries = activeTab === "sparks" ? sparkEntries : lyricEntries;

  const sections = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const startOfTodayMs = startOfToday.getTime();
    const startOfYesterdayMs = startOfTodayMs - 24 * 60 * 60 * 1000;
    const startOfWeekMs = startOfTodayMs - 7 * 24 * 60 * 60 * 1000;

    const pinned: NotebookEntry[] = [];
    const today: NotebookEntry[] = [];
    const yesterday: NotebookEntry[] = [];
    const thisWeek: NotebookEntry[] = [];
    const earlier: NotebookEntry[] = [];

    for (const entry of activeEntries) {
      if (entry.isPinned) {
        pinned.push(entry);
        continue;
      }
      if (entry.updatedAt >= startOfTodayMs) {
        today.push(entry);
      } else if (entry.updatedAt >= startOfYesterdayMs) {
        yesterday.push(entry);
      } else if (entry.updatedAt >= startOfWeekMs) {
        thisWeek.push(entry);
      } else {
        earlier.push(entry);
      }
    }

    // Oldest first (the spark page's order) turns the whole timeline over:
    // the earliest bucket leads and each bucket reads oldest to newest.
    const ascending = activeTab === "sparks" && sparkOrder === "asc";
    const byTime = ascending
      ? (a: NotebookEntry, b: NotebookEntry) => a.updatedAt - b.updatedAt
      : (a: NotebookEntry, b: NotebookEntry) => b.updatedAt - a.updatedAt;
    const timeline: Array<{ key: string; label: string; entries: NotebookEntry[] }> = [
      { key: "today", label: t("notepad.today"), entries: today.sort(byTime) },
      { key: "yesterday", label: t("notepad.yesterday"), entries: yesterday.sort(byTime) },
      { key: "thisWeek", label: t("notepad.earlierWeek"), entries: thisWeek.sort(byTime) },
      { key: "earlier", label: t("notepad.earlier"), entries: earlier.sort(byTime) },
    ];
    const buckets = [
      { key: "pinned", label: t("notepad.pinned"), entries: pinned.sort(byTime) },
      ...(ascending ? timeline.reverse() : timeline),
    ];

    return buckets.filter((bucket) => bucket.entries.length > 0);
  }, [activeEntries, activeTab, sparkOrder, t]);

  const totalNoteCount = notes.length;
  const totalEntryCount =
    notes.length + wordLadders.length + cutUpSparks.length + magpieSparks.length;
  const isSearching = searchQuery.trim().length > 0;
  const isFilteringSparks = activeTab === "sparks" && sparkKinds.length > 0;

  const activeNote = useMemo(
    () => (activeNoteId ? notes.find((n) => n.id === activeNoteId) ?? null : null),
    [activeNoteId, notes]
  );

  useEffect(() => {
    const routeNoteId = route.params?.noteId as string | undefined;
    const routeOpenToken = route.params?.openToken as number | undefined;
    if (!routeNoteId || typeof routeOpenToken !== "number" || handledRouteOpenTokenRef.current === routeOpenToken) {
      return;
    }

    if (!notes.some((note) => note.id === routeNoteId)) {
      return;
    }

    handledRouteOpenTokenRef.current = routeOpenToken;
    setActiveNoteId(routeNoteId);
  }, [notes, route.params?.noteId, route.params?.openToken]);

  const handleNewNote = useCallback(() => {
    const id = addNote();
    setActiveNoteId(id);
  }, [addNote]);

  // Each word game gives a free user one try, for good (services/sparkTries.ts):
  // starting is what counts, so deleting a spark gives no try back; only a spark left
  // with nothing written returns it. Sparks already made stay open and editable.
  const startSpark = useCallback((game: SparkGame, start: () => string) => {
    const isPro = hasProAccess("lyric-spark");
    if (!canStartSpark(sparkTriesUsed(game), isPro)) {
      openProUpsell("lyric-spark");
      return;
    }
    const sparkId = start();
    if (!isPro) spendSparkTry(game, sparkId);
    else countProUse("lyric-spark");
  }, []);

  const handleNewWordLadder = useCallback(() => {
    startSpark("wordLadder", () => {
      const id = addWordLadder("", "");
      navigation.navigate("WordLadderHome", { exerciseId: id });
      return id;
    });
  }, [addWordLadder, navigation, startSpark]);

  const handleNewCutUp = useCallback(() => {
    startSpark("cutUp", () => {
      const id = addCutUpSpark("");
      navigation.navigate("CutUpHome", { sparkId: id });
      return id;
    });
  }, [addCutUpSpark, navigation, startSpark]);

  const handleNewMagpie = useCallback(() => {
    startSpark("magpie", () => {
      const id = addMagpieSpark(useMagpiePrefsStore.getState().bookLanguage);
      navigation.navigate("MagpieHome", { sparkId: id });
      return id;
    });
  }, [addMagpieSpark, navigation, startSpark]);

  const handleOpenNote = useCallback(
    (note: Note) => {
      if (selectionMode) {
        toggleSelectNote(note.id);
        return;
      }
      setActiveNoteId(note.id);
    },
    [selectionMode] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const handleOpenLadder = useCallback(
    (exercise: WordLadderExercise) => {
      if (selectionMode) {
        toggleSelectLadder(exercise.id);
        return;
      }
      navigation.navigate("WordLadderHome", { exerciseId: exercise.id });
    },
    [navigation, selectionMode] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const handleOpenCutUp = useCallback(
    (spark: CutUpSpark) => {
      if (selectionMode) {
        toggleSelectCutUp(spark.id);
        return;
      }
      navigation.navigate("CutUpHome", { sparkId: spark.id });
    },
    [navigation, selectionMode] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const handleOpenMagpie = useCallback(
    (spark: MagpieSpark) => {
      if (selectionMode) {
        toggleSelectMagpie(spark.id);
        return;
      }
      navigation.navigate("MagpieHome", { sparkId: spark.id });
    },
    [navigation, selectionMode] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const handleCloseNote = useCallback(() => {
    if (activeNoteId) {
      // Read the live store, not this render's `notes`: the editor flushes its drafts
      // and closes in the same tick, so the closure still holds the page as it was
      // before the first commit (empty) and a page typed in under the idle window
      // would be deleted on the way out.
      const note = useStore.getState().notes.find((n) => n.id === activeNoteId);
      if (note && !note.title.trim() && !note.body.trim()) {
        // A blank page left behind is nothing to keep.
        deleteNote(activeNoteId, { recentlyDeleted: false });
      }
    }
    setActiveNoteId(null);
  }, [activeNoteId, deleteNote]);

  const handleUpdateNote = useCallback(
    (updates: { title?: string; body?: string; textDirection?: ContentDirection }) => {
      if (!activeNoteId) return;
      updateNote(activeNoteId, updates);
    },
    [activeNoteId, updateNote]
  );

  const handleTogglePin = useCallback(
    (noteId: string) => {
      const note = notes.find((n) => n.id === noteId);
      if (!note) return;
      updateNote(noteId, { isPinned: !note.isPinned });
    },
    [notes, updateNote]
  );

  const handleDeleteNote = useCallback(
    (noteId: string) => {
      deleteWithUndo(() => deleteNote(noteId));
      if (activeNoteId === noteId) setActiveNoteId(null);
    },
    [activeNoteId, deleteNote]
  );

  // ── Selection mode (notes and Word Ladder sparks can be bulk-selected) ──
  const beginSelection = useCallback((noteId: string) => {
    setSelectionMode(true);
    setSelectedNoteIds([noteId]);
    setSelectedLadderIds([]);
    setSelectedCutUpIds([]);
    setSelectedMagpieIds([]);
  }, []);

  const beginLadderSelection = useCallback((ladderId: string) => {
    setSelectionMode(true);
    setSelectedLadderIds([ladderId]);
    setSelectedNoteIds([]);
    setSelectedCutUpIds([]);
    setSelectedMagpieIds([]);
  }, []);

  const beginCutUpSelection = useCallback((cutUpId: string) => {
    setSelectionMode(true);
    setSelectedCutUpIds([cutUpId]);
    setSelectedNoteIds([]);
    setSelectedLadderIds([]);
    setSelectedMagpieIds([]);
  }, []);

  const beginMagpieSelection = useCallback((magpieId: string) => {
    setSelectionMode(true);
    setSelectedMagpieIds([magpieId]);
    setSelectedNoteIds([]);
    setSelectedLadderIds([]);
    setSelectedCutUpIds([]);
  }, []);

  const toggleSelectNote = useCallback((noteId: string) => {
    setSelectedNoteIds((prev) =>
      prev.includes(noteId) ? prev.filter((id) => id !== noteId) : [...prev, noteId]
    );
  }, []);

  const toggleSelectLadder = useCallback((ladderId: string) => {
    setSelectedLadderIds((prev) =>
      prev.includes(ladderId) ? prev.filter((id) => id !== ladderId) : [...prev, ladderId]
    );
  }, []);

  const toggleSelectCutUp = useCallback((cutUpId: string) => {
    setSelectedCutUpIds((prev) =>
      prev.includes(cutUpId) ? prev.filter((id) => id !== cutUpId) : [...prev, cutUpId]
    );
  }, []);

  const toggleSelectMagpie = useCallback((magpieId: string) => {
    setSelectedMagpieIds((prev) =>
      prev.includes(magpieId) ? prev.filter((id) => id !== magpieId) : [...prev, magpieId]
    );
  }, []);

  // Leave selection mode automatically once nothing is selected, regardless of
  // whether the last item deselected was a note or a spark.
  useEffect(() => {
    if (
      selectionMode &&
      selectedNoteIds.length === 0 &&
      selectedLadderIds.length === 0 &&
      selectedCutUpIds.length === 0 &&
      selectedMagpieIds.length === 0
    ) {
      setSelectionMode(false);
    }
  }, [selectionMode, selectedNoteIds, selectedLadderIds, selectedCutUpIds, selectedMagpieIds]);

  const cancelSelection = useCallback(() => {
    setSelectionMode(false);
    setSelectedNoteIds([]);
    setSelectedLadderIds([]);
    setSelectedCutUpIds([]);
    setSelectedMagpieIds([]);
  }, []);

  // Selection spans only the visible tab, so "select all" fills that tab's items
  // and clears the other tab's.
  const selectAllVisible = useCallback(() => {
    if (activeTab === "sparks") {
      setSelectedNoteIds([]);
      setSelectedLadderIds(filteredLadders.map((exercise) => exercise.id));
      setSelectedCutUpIds(filteredCutUps.map((spark) => spark.id));
      setSelectedMagpieIds(filteredMagpies.map((spark) => spark.id));
    } else {
      setSelectedNoteIds(filteredNotes.map((note) => note.id));
      setSelectedLadderIds([]);
      setSelectedCutUpIds([]);
      setSelectedMagpieIds([]);
    }
  }, [activeTab, filteredNotes, filteredLadders, filteredCutUps, filteredMagpies]);

  const selectedNotes = useMemo(
    () => notes.filter((note) => selectedNoteIds.includes(note.id)),
    [notes, selectedNoteIds]
  );

  const allSelected =
    activeTab === "sparks"
      ? filteredLadders.length + filteredCutUps.length + filteredMagpies.length > 0 &&
        filteredLadders.every((exercise) => selectedLadderIds.includes(exercise.id)) &&
        filteredCutUps.every((spark) => selectedCutUpIds.includes(spark.id)) &&
        filteredMagpies.every((spark) => selectedMagpieIds.includes(spark.id))
      : filteredNotes.length > 0 && filteredNotes.every((note) => selectedNoteIds.includes(note.id));
  const allSelectedPinned = selectedNotes.length > 0 && selectedNotes.every((note) => note.isPinned);

  const handleDeleteSelected = useCallback(() => {
    deleteWithUndo(() => {
      selectedNoteIds.forEach((id) => deleteNote(id));
      selectedLadderIds.forEach((id) => deleteWordLadder(id));
      selectedCutUpIds.forEach((id) => deleteCutUpSpark(id));
      selectedMagpieIds.forEach((id) => deleteMagpieSpark(id));
    });
    cancelSelection();
  }, [selectedNoteIds, selectedLadderIds, selectedCutUpIds, selectedMagpieIds, deleteNote, deleteWordLadder, deleteCutUpSpark, deleteMagpieSpark, cancelSelection]);

  const handleToggleSelectedPin = useCallback(() => {
    const nextPinned = !allSelectedPinned;
    selectedNoteIds.forEach((id) => updateNote(id, { isPinned: nextPinned }));
    cancelSelection();
  }, [selectedNoteIds, allSelectedPinned, updateNote, cancelSelection]);

  const handleDuplicateSelected = useCallback(() => {
    const notesToCopy = selectedNotes;
    notesToCopy.forEach((note) => {
      const newId = addNote();
      updateNote(newId, {
        title: note.title.trim() ? `${note.title} (${t("notepad.copySuffix")})` : note.title,
        body: note.body,
      });
    });
    cancelSelection();
    return notesToCopy.length;
  }, [selectedNotes, addNote, updateNote, cancelSelection, t]);

  const handleShareSelected = useCallback(() => {
    const text = buildShareTextFromNotes(selectedNotes);
    if (!text) return;
    const count = selectedNotes.length;
    void Share.share({
      title: t("notepad.shareTitle", { count }),
      message: text,
    });
  }, [selectedNotes, t]);

  // ── Add to song ─────────────────────────────────────────────────────────
  // Hands the pending pages off to the global song-target-picker and sends the
  // user to the workspace list to navigate to whichever song they want, the same
  // way clipboard copy/move works elsewhere in the app.
  const handleStartAddToSong = useCallback(() => {
    startSongTargetPicking(selectedNoteIds);
    cancelSelection();
    navigation.navigate("Workspaces");
  }, [startSongTargetPicking, selectedNoteIds, cancelSelection, navigation]);

  // ── A page's way into a song (founder, 2026-11-30) ────────────────────
  // "Add to sketch" / "Add to loose clip" browse the library with the picker on,
  // its filter set to what was asked for; "New sketch" makes one from the page;
  // "Record with it" opens a new clip's recorder with the page on screen.
  // "New sketch" asks its name and Save to first (NewSketchSheet), like a recording.
  const [newSketchNoteId, setNewSketchNoteId] = useState<string | null>(null);
  const closeNewSketch = useCallback(() => setNewSketchNoteId(null), []);
  const finishNewSketch = useCallback(
    (ideaId: string) => {
      // Haptics vocabulary: success, a meaningful completion.
      haptic.success();
      openSketchPage(navigation, { ideaId, initialSongTab: "lyrics" });
      toast(t("notepad.sketchMade"), "disc-outline", {
        action: {
          label: t("collection.recordTake"),
          onPress: () => {
            useStore.getState().armRecording({ ideaId });
            getRootNavigation(navigation)?.navigate("Recording");
          },
        },
      });
    },
    [navigation, t]
  );

  const handleFindHome = useCallback(
    (noteId: string, choice: PageHomeChoice) => {
      const store = useStore.getState();
      const note = store.notes.find((candidate) => candidate.id === noteId);
      if (!note || !note.body.trim()) return;
      if (choice === "sketch" || choice === "clip") {
        startSongTargetPicking([noteId], choice);
        navigation.navigate("Workspaces");
        return;
      }
      if (choice === "new") {
        if (!appActions.resolveNewWorkCollection()) {
          // Haptics vocabulary: error, something failed.
          haptic.error();
          toast(t("notepad.noPlaceForSketch"), "alert-circle-outline");
          return;
        }
        setNewSketchNoteId(noteId);
        return;
      }
      const home = appActions.resolveNewWorkCollection();
      if (!home) {
        haptic.error();
        toast(t("notepad.noPlaceForSketch"), "alert-circle-outline");
        return;
      }
      store.requestInlineStop();
      store.requestPlayerClose();
      if (!appActions.quickRecordIdea(home.collectionId)) return;
      pendingRecorderLyrics.set({
        kind: "page",
        noteId,
        title: note.title.trim(),
        baseText: note.body,
        text: note.body,
      });
      getRootNavigation(navigation)?.navigate("Recording");
    },
    [navigation, startSongTargetPicking, t]
  );

  return {
    handleFindHome,
    newSketchNoteId,
    closeNewSketch,
    finishNewSketch,
    sections,
    totalNoteCount,
    totalEntryCount,
    sparkCount,
    activeTab,
    isSearching,
    isFilteringSparks,
    searchQuery,
    setSearchQuery,
    activeNote,
    handleNewNote,
    handleNewWordLadder,
    handleNewCutUp,
    handleNewMagpie,
    handleOpenNote,
    handleOpenLadder,
    handleOpenCutUp,
    handleOpenMagpie,
    handleCloseNote,
    handleUpdateNote,
    handleTogglePin,
    handleDeleteNote,

    selectionMode,
    selectedNoteIds,
    selectedLadderIds,
    selectedCutUpIds,
    selectedMagpieIds,
    selectedNotes,
    allSelected,
    allSelectedPinned,
    beginSelection,
    beginLadderSelection,
    beginCutUpSelection,
    beginMagpieSelection,
    toggleSelectNote,
    toggleSelectLadder,
    toggleSelectCutUp,
    toggleSelectMagpie,
    cancelSelection,
    selectAllVisible,
    handleDeleteSelected,
    handleToggleSelectedPin,
    handleDuplicateSelected,
    handleShareSelected,
    handleStartAddToSong,
  };
}
