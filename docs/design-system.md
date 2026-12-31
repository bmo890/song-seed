# SongNook Design System

**North star: a quiet place to finish creative work.**

SongNook is a physical musician's sketchbook made digital — intentional, tactile,
editorial. Every decision below serves that sentence. When a rule here conflicts
with something in the code, the rule wins for new work; the code gets a punch-list
entry.

This document is the single source of truth for visual language, interaction
feedback, copy voice, and component reuse. It is code-verified (2026-07-23).
The condensed enforceable version lives in the repo-root `CLAUDE.md`; agents load
that automatically and come here for detail.

---

## 1. Principles

1. **Simplicity** — clarity over features; complex UI hides behind progressive disclosure.
2. **Creative focus** — audio ideas, lyrics, and creative evolution always outrank configuration and metadata.
3. **Progressive disclosure** — show only what the moment needs; advanced actions live in overflow.
4. **Predictability** — one interaction model everywhere; shared patterns behave identically on every screen.
5. **Calm** — quiet, focused, inviting. No bright colors, heavy decoration, or dashboard density. The app should feel like opening a notebook, not launching software.

A litmus test for any screen: *could this sit open on a music stand without
distracting from the instrument?*

---

## 2. Visual language

Source of truth: `src/design/tokens.ts`. This section mirrors it; if they ever
disagree, fix one of them in the same commit.

### Color

| Token | Value | Use |
|---|---|---|
| `colors.page` | `#FDFBF7` | Base page background |
| `colors.surface` | `#FFFFFF` | Lifted cards/sheets |
| `colors.surfaceContainer` | `#F4F1ED` | Sub-nav, segmented tracks, utility bg |
| `colors.surfaceHigh` | `#EDE9E4` | Secondary buttons, hover/selected fills |
| `colors.textPrimary` | `#1b1c1a` | Primary text (warm charcoal — never pure black) |
| `colors.textSecondary` | `#84736f` | Secondary text, muted icons |
| `colors.textMuted` | `#a89994` | Tertiary/annotation text |
| `colors.textStrong` | `#524440` | Emphasis within UI chrome |
| `colors.primary` | `#B87D6B` | The one terracotta accent |
| `colors.primaryDeep` | `#824F3F` | Accent-tone icons, dense accents |
| `colors.record` / `recordSurface` / `recordBorder` | `#C0453B` / `#FCF2F0` / `#EBD3CE` | Recording state only |
| `colors.playhead` | `#D95B56` | Playback position only |
| `colors.danger` / `dangerSurface` | `#A8443A` / `#FBEFEC` | Destructive only |
| `colors.borderSubtle` / `borderMuted` | `#E8E4DF` / `#D7C2BD` | Technical lines |

Rules:
- **No new hex literals outside `tokens.ts` / `workspaceTheme.ts`.** Import `colors`. (~1,000 legacy literals exist in `src/styles/*`; they are debt, not precedent.)
- Color is scarce: terracotta for the primary action + active states, record-red for recording, danger-red for destruction. Everything else is warm neutral.
- Workspace accent colors come from `src/domain/workspaceTheme.ts` (7 earthy hues) — never invent an eighth.

### Typography

Fonts: **Lora** (serif — decided 2026-07-23, replacing Playfair Display app-wide)
+ **Plus Jakarta Sans** (UI). Each weight is one
file holding both alphabets (2026-12-31, founder: "the fonts shouldn't be different just
because I'm in RTL"): Lora and Jakarta, both with Heebo's plain Hebrew (founder: the Hebrew serif was
"too dramatic and hard to read", "something calm and quiet"; never bring one back), built by
`scripts/fonts/build.py` into `assets/fonts`. Same letters in every language; nothing
swaps with the direction. Always use the usual family keys or `text.*` tokens.

**The earned serif (decided 2026-07-23, revised 2026-09-23):** the serif belongs
to what the user made *and named*. A title earns Lora by reading as a name,
wherever it was typed — in SongNook, or in the app the file came from. Machine
names stay in quiet tabular Jakarta: our own timestamp titles, recorder
filenames ("New Recording 7", "Voice 001", bare dates), default take titles
("Idea 3"), recovered and nameless imports. An in-app rename always counts.
The one rule lives in `src/domain/titleNaming.ts`. Chrome, buttons, and
metadata are always Jakarta — a serif button is a bug.

| Token | Face | Size/LH | Use |
|---|---|---|---|
| `text.pageTitle` | Lora 500 | 48/48 | Main-screen editorial titles only |
| `text.headerTitle` | Lora 600 | 22 | Secondary-screen headers (`ScreenHeader`) |
| `text.cardTitle` | Lora 500 | 30/36 | Large card headings (workspace cards) |
| `text.sectionTitle` | Jakarta 700 | 10, +1.0, CAPS | Uppercase metadata labels |
| `text.body` | Jakarta 400 | 14 | Body copy |
| `text.supporting` | Jakarta 400 | 13 | Secondary descriptions |
| `text.caption` | Jakarta 600 | 12 | Compact labels |
| `text.annotation` | Jakarta 600 | 10, +0.8, CAPS | Eyebrows, badges |

Rules:
- Prefer `text.*` tokens; when a bespoke size is unavoidable, still use the family constants.
- **Never `fontWeight` without `fontFamily`** — RN falls back to the system font (the "random font" bug).
- Numbers that update or align (durations, counts) get `fontVariant: ["tabular-nums"]`.
- Lora is for *content and identity* (titles of things the user made, screen identity). UI controls, buttons, and metadata are always Jakarta. If a button is in a serif, it's wrong.
- Never re-introduce Playfair Display — retired 2026-07-23 (too theatrical at content sizes).

### Shape & depth

Working canon (the overall visual concept is under active review in the v1
audit — until that concludes, this is law):

| Shell | Radius | Recipe | Use |
|---|---|---|---|
| **Content card** (`IdeaCard` shell, `styles/ideasList.ts`) | 12 | white, 1px `rgba(215,194,189,0.18)`, whisper shadow | Clips, songs, list content — anything the user made |
| **Structural card** (`common/SurfaceCard.tsx`) | 8 (`radii.lg`) | white, 1px `rgba(215,194,189,0.1)`, `shadows.card` | Settings groups, detail panels, scaffolding |
| Chips/pills | `radii.md` 6 / `round` 999 | — | Badges, segmented, pill buttons |
| Sheets | 18 top corners | `BottomSheet` | All bottom sheets |

- The generic radius-4 `card` style in `styles/base.ts` is **deprecated** — do not use it in new work.
- One-off card recipes (`WorkspaceCard`, `WorkspaceCollectionCard`, `OverdubLayerCard`) are known deviations slated for normalization; do not copy them.
- Shadows are ambient whispers (`shadows.*`, opacity ≤ 0.08). Depth comes primarily from tonal layering (white on `#FDFBF7`), not shadow.
- No pure black, anywhere, ever.

---

## 3. Component canon

**Reuse before creating. Restyle nothing inline.** If a canon component can't do
what you need, extend the component — never fork its look at the call site.

### The clip card (locked 2026-07-23)

One recipe everywhere (collection, version history, Activity, Revisit) — only the
meta cluster's contents vary per context:

- **Shell:** white, r12, **borderless**, whisper shadow (`0 2 8 rgba(61,55,50,.06)`).
  The resting card has zero lines on it.
- **Three rows, always:** title+duration · waveform strip · meta. Never a fourth
  row for chrome.
- **Title:** earned serif — named → Lora; auto-named → timestamp in tabular
  Jakarta. Duration top-right, tabular.
- **Waveform strip** (~22px, from sidecar peaks): visual identity at rest — tap
  behaves like tapping the card. Goes live (progress tint + drag-to-scrub) ONLY
  while this card is the active preview.
- **Meta row:** time-of-day left ("just now" only within the first minute) ·
  right cluster: stage dot · ♪ N takes · bookmark — glyphs, no pills.
  On the sketch page's take cards the bookmark rides the title row, before
  Primary and the duration — a mark in the reading line, never a badge laid
  over the duration (2026-09-15).
- **Play button:** bare glyph (no circle/border), 44pt hit area, flips to pause
  while previewing. Drives the preview session; the mediadock/full-player flow is
  untouched and sacred.
- **Sketch tell (exclusivity rule):** ONLY sketches get the workspace-color left
  spine (3.5px) + semibold title + ♪ N. No clip ever gets a spine.
- **Preview session:** card play pauses the queue dock, which minimizes to a
  controls-free pill; ✕/pill restores the dock paused (never auto-resume). One
  transport visible at a time.

### The sketch page (locked 2026-07-26)

- **Eyebrow says SKETCH** (`brand.sketch`), never SONG — the workspace object is
  a sketch; "song" is reserved for the finished thing. Overflow rows follow:
  "Edit sketch" / "Make sketch" / "Delete sketch".
- **Stage is ink, not a chip:** dot + uppercase word in the stage's `STAGE_INK`
  hue, display-only under the title (edited in the edit sheet). No gray pill.
- **Takes, not "Ideas":** the list section header inside a sketch is TAKES
  (`screens.takes`); clip-detail replies use `songDetail.replies`. Both via `t()`.
- **Primary-take strip:** bare glyph play (no filled circle), PRIMARY TAKE label
  in caps Jakarta, earned-serif title (Lora only when hand-named), locate glyph.
- **Toolbar:** view switch = canon `SegmentedControl`; sort (direction arrow) and
  filter (funnel) are bare `IconButton` glyphs on the trailing edge — active
  filter is told by filled glyph + terracotta ink. No circle chips.
- **One FAB:** record stands alone; Import lives in the header overflow.

### Layout stability law (locked 2026-07-27)

State changes must never resize a surface. A quiet page is one that doesn't
twitch — the recurring bug class here is a state that *adds* something and
pushes everything below it. Three rules, all violated at least once:

- **Reserve, don't add.** A border that appears on selection is declared at
  rest as `borderWidth: 2, borderColor: "transparent"` (padding reduced to
  match), so turning it on is a colour change. Same for any state ring.
- **Fixed-height zones.** A card's title row, strip zone and bottom zone all
  carry a fixed `minHeight` (26 / 18 / 26). Otherwise the bottom row changes
  height between rest and play (or with/without a soft key), the card's centre
  moves, and the lead play glyph — centred on the card — drifts off the
  waveform's axis.
- **Swap in place, don't insert.** Selection mode replaces the toolbar's
  controls row rather than inserting a bar above the list, so entering
  selection leaves every row exactly where it was.

### The metronome's grouping (locked 2026-07-28)

A meter says how many pulses a bar has; the **grouping** says how it's felt, and
5/4 is 2+3 for one song and 3+2 for the next. Grouping is therefore the single
source: `getMetronomeAccentPattern()` turns it into per-pulse click weights, and
the audio engine, the beat dots and the visual pulse all read that one array — so
what you see can never disagree with what you hear.

- **Three tiers**, never "beat 1 is big": weight 1 = downbeat, ≥ 0.65 = secondary,
  below = weak. Dot size and pulse depth follow the tier, so 4/4 reads
  strong-weak-mid-weak and 6/8 gets its real accent on pulse 4.
- **Chunk only when it helps you count.** The dot row opens a gap between groups
  only when some group runs to three or more — four dots read fine as four, six
  do not. 4/4 and 3/4 stay one even run; 6/8 shows 3 + 3; 5/4 shows its 2 + 3 or
  3 + 2. One length test, no meter-specific code.
- **Customising is additive.** Picking the meter's default grouping stores
  nothing, so the presets keep their hand-tuned click weights; only a genuine
  override derives a new pattern.
- **Subdivision is audio only (2026-09-05).** Halves / thirds / quarters render
  quiet weak-voice sub-clicks between pulses in the native engines; the dots, the
  haptic, the count-in math and a take's grid all stay on the beat. The same goes
  for the click voice (click / wood). Both are user preferences on the metronome
  store, never fields on `RecordingGrid`, and both controls are hidden on binaries
  without `supportsClickStyle`.
- **Eight meters, two rows of four** (2/4 3/4 4/4 5/4 · 6/8 7/8 9/8 12/8). Above
  eight pulses the beat row switches to a dense dot tier so 12/8 fits a phone;
  the three accent tiers keep their ratio.

### Direction policy — RTL (revised 2026-10-26, industry standard)

**`left` is the physical left on both platforms** (2026-12-31). Android would turn it into
`right` in Hebrew; `applyNativeDirection` switches that off, so what is checked on iPhone
holds on Android. Use `start`/`end` for what should mirror; a play triangle's nudge is
`marginLeft`.

Hebrew flips the app with `I18nManager.forceRTL`, so every `flexDirection: row`
mirrors for free. The rule follows Apple (UIKit `.playback`, "timeline
indicators" don't flip) and Material ("in Hebrew, timelines and media controls
retain left-to-right"), and what Apple Music's Hebrew player does:

**Mirrors (it is layout):** reading order, headers, lists and their rows (the
play queue, playlists, compilations: number on the right, drag handle on the
left), the mini player's frame (queue and title at the start edge, as Apple
Music does in Hebrew; its prev/play/next and progress line stay left to right),
menus, tabs and segment order, the side drawer (opens from the right),
non-media progress (an import or backup bar fills from the right, a process's
steps run right to left), calendars (the Activity heatmap: weekday letters on
the right, newest week on the left, like Apple's and Google's Hebrew calendars),
back/forward chevrons, toggles, and value controls: a slider that sets how much
(size, volume, level, tempo, speed) fills from the right, and a −/+ stepper puts
− on the right. `Slider` mirrors by default for this reason.

**Never mirrors:**
1. **Time.** Play/previous/next and every transport bar (the player's, the
   mini player's, Cleanup's, the recorder's Discard · Record · Save). The
   reel, waveforms, the minimap, scrub bars, layer lanes, marks and loops on the
   reel, and the controls that move a position on it (the inspector's edge chips,
   nudge carets and position slider: `Slider mirrors={false}`, `Stepper`
   chevrons). Time on tape runs left → right in every language.
2. **Notation and instruments.** A chord staff, the metronome's beats, the
   EQ's Low → Mid → High (2026-12-31), the tuner's ♭–♯ gauge, the chord picker's letters and chord types. A chord
   symbol ("C/G", "/E") reads left to right inside any line; a SEQUENCE of
   chords (a lyric line, the song's palette) follows the language.
3. **Content.** Writing direction comes from the STRING (`UserText`,
   `UserTextInput`, `resolveContentDirection`), never from the UI. The chord
   chart takes this per line and anchors each line's chords to the edge that
   line starts at.

**A row's play key leads at the start edge** (2026-12-31): left in English, right
in Hebrew, with the title beside it and the duration and "…" at the far end. This
is what Apple does: in Hebrew Podcasts each episode's play key sits at the right
edge, triangle still pointing right, "…" on the left; Apple Music in Arabic puts
artwork and track number on the right. It replaces "play is always on the left"
(2026-10-26). Clip cards, compact rows, takes and their older versions, editor
parts, practice marks, setlist parts, songbook rows, received previews, the
layer keys and the Listen cue all follow it: `playRowFrame` / `playRowRest`
(`src/i18n/direction.tsx`). The waveform or scrub line inside the row still runs
left → right.

**A meta line is `metaLine([...])`** (2026-12-31), never a hand-made `join(" · ")`:
"Ben · 1 בנוב׳" ran together and read "1 · Ben בנוב׳". It keeps the parts in order and
seals each one, so "10:51 AM Sep 30th" stays whole. Lines from `t()` get it by
themselves. A day with its month comes from `getDayMonth` ("Sep 15", "15 בספט׳",
"15. Sept."), never month + number by hand.

**The Table** fills from the start edge: in Hebrew the first collection and the first
card of a row lie on the right, and it opens there. Where a hand put something down is
never turned around. Undo and redo mirror.

**The record key** sits at the end edge: bottom-right in English, bottom-left in
Hebrew, always opposite the play keys so it never covers one (founder,
2026-10-26). Same for the round + key.

**A play triangle never flips**, and its optical nudge is physical
(`marginLeft`), never `marginStart`.

**A popover hangs from its trigger** at the trailing edge: anchor it with
`end:`, never `right:`, so in Hebrew it opens under the button on the left.
Hairlines and curls that sit between two things (a toast's divider before its
action, the evolution thread curling into a card) use `borderStart…`.

**A signed number** ("+2", "−25", "-12 cents") goes through
`signedNumberText()`: without it Hebrew shows "2+". The marks it adds keep the
sign on the digits and the line reading from the right ("+2 ח״ט").

**Alignment ≠ reading order (founder ruling 2026-09-11).** These are two decisions
and RTL forces you to make them separately. ALIGNMENT follows the UI's start edge
by default: a Hebrew collection name in the English app sits on the left with the
chrome around it, an English title in the Hebrew app sits on the right
(`UserText align="ui"`, the default; single-line `UserTextInput` likewise). Only
paragraphs a reader actually reads — lyrics, notes, a book page, chart text — and
multi-line editors keep CONTENT alignment (`align="content"`; multiline inputs
default to it), because a right-to-left paragraph pinned to the left edge is wrong
typography. The string always keeps its own writing direction: forcing an auto
title like "10:58 AM Jul 28th" to RTL would re-order its Latin runs.

**The layout trap (measured 2026-10-26, new architecture).** `textAlign:
"left" | "right"` IS swapped in RTL, but absolute insets (`left`/`right`) and
padding/margins are NOT; they stay physical. So a position that should mirror
uses logical `start`/`end` (`paddingStart`, `marginEnd`…), and one that must not
(a mark on the timeline) uses `left`/`right`, which already mean the physical
side. A row pinned left-to-right uses `direction: "ltr"` or `ltrRow`.
`physicalTextAlign()` pre-inverts for the swapped `textAlign`; `physicalEdge()`
names a physical layout edge. `transform: translateX` is physical too: a
sliding thumb computes from the physical left, so its target index is reversed
in RTL (`SegmentedControl`, `LyricsChordsToggle`).

**Directional glyphs.** Back, forward, undo, redo and next/previous arrows flip
with the reading axis — call `dirIcon()` (`src/design/directionalIcons.ts`), which
`IconButton`, `SelectionDock` and `SelectionActionSheet` apply for you. Play,
pause and record never flip; mirroring them would say the audio runs backwards.
Controls inside an unmirrored surface pass `noMirror` (e.g. "add bar
before/after" on the staff, where before really is to the left).

### Clip-note gestures (locked 2026-07-27)

A note attached to a clip obeys the card, not itself. **Tap** opens the note —
the same result whatever its length; **More / Less** is its own control and the
only thing that expands it in place; **long-press** enters selection, forwarded
to the card's handler because a nested Pressable would otherwise swallow the
gesture. Long-press must never mean "edit" on a clip surface: holding anything
in a list enters selection everywhere else in the app.

### The card's hold (founder, 2026-11-13)

The whole card is the hold target, not its title line. `IdeaCard`'s shell
answers a long-press on its padding, the lead column around the play glyph and
the gaps between its parts; every key a caller puts on a card (tags, the tag
suggestion, `+ Version`, `N older`, find-evolution, Primary) forwards the
card's handler, so a hold never fires the key's own tap. One hold time
everywhere on the card: `CARD_HOLD_MS` (450). The shell answers holds only;
taps stay with the parts inside it.

The one exception is a wave that is the player. At rest the strip is
pass-through, so a hold over it selects. Once the play glyph has made the card
the inline preview (playing or paused, the ✕ showing), the strip and the
compact row's scrub line belong to scrubbing; every other part of that card
still selects. The preview ends at the end of the clip or on ✕, and the wave
goes back to rest.

### The card's play glyph and the hand-over (founder, 2026-11-13)

Clips and sketches share one lead column, 52 pt, and one key size, 15 pt: play keys,
titles and waveforms line up down a mixed list (founder, 2026-12-31).
The play glyph's target is the whole lead column, not a box around the glyph:
nothing else lives there, and a thumb that landed above or below it used to
press nothing. A second press within half a second of pressing play is the
same press again and is ignored, so an impatient double tap cannot leave the
card live and silent at 0:00.

The card's preview and the full player stay two engines. Only the place is
handed over: opening the full player on the clip a card was previewing opens
at the preview's position, and carries on playing if the preview was playing
(`takePreviewHandoff` in `useInlinePlayer`, read by `FullPlayerProvider`'s
`openPlayer`). A preview that ran to its end, or was stopped more than ten
seconds earlier, hands nothing over: the clip opens from the start.

### The listening page (founder, 2026-12-29)

The player sheet has two faces: the full player, to work on a clip, and **Now playing**
(`components/ListeningView.tsx`), to listen to a playlist or a queue.

- **What is on it:** the picture (`artPhotoForIdea`, else `common/WorkspaceArt`, so it matches
  the lock screen), the title (Lora only when it reads as a name), where it lives, the canon
  `Slider` as the one line of time, `TransportBar`, up to three "Up next" rows, and the
  `PlayerFaceSwitch`. Nothing else: a new tool goes in the full player.
- **It is the dock at full size.** `isListeningOpen` and `isPlayerScreenMounted` are never both
  true; while it is up the root provider drives the queue and the full player underneath
  behaves as it does docked (frozen, its reel asleep, a solo let go).
- **Switching:** `common/PlayerFaceSwitch`, two ink tabs (Listen · Studio) under the transport,
  in the same spot on both faces (founder, 2026-12-30; the disc glyph is retired). It stands
  down while Tools or a page is open. Only it
  writes the last view (`usePlayerViewPrefsStore`). The dock's tap and swipe, and a collection's
  Play all, open the last view; one clip, a sketch's takes and a setlist open the tools.
- **Nothing moves between tracks:** the up-next rows are reserved from the phone's height and
  the queue's length, so the picture keeps its size as the queue runs out.

### The stage dial + title-row law (locked 2026-07-27)

Stage is a **dial**, not a dot: a hollow ring filled clockwise a quarter per
stage (`StageMark`). A single dot could only say "there is a stage"; the wedge
says *which* without being read. Copy is the **distance ladder** —
**Idea · Rough · Close · Song** — each word naming how far the work is from
done. (The songseed-era seed/sprout/stem metaphor was retired with the rename;
the storage keys still read seed/sprout/stem/song and stay that way.) The ink is
one warm hue gaining saturation across the ladder — `textMuted` → `stageMid` →
`stageLate` → `primaryDeep` — so the colour carries the progression on its own.

The dial is display-only. Where stage is *chosen* (edit sheet, collection
filter) the control stays hollow-→-filled selection ink, because there the fill
means "picked", not "progress" — two meanings for one fill would be a bug.

**Title-row law.** A status mark (PRIMARY, stage) rides the title row, just
before the duration — the most-read line on the card, so a rare status lands
without adding a surface. The row is single-line by construction
(`numberOfLines={1}`), so a mark can never wrap to a second row. Squeeze order
is fixed: the **title** takes the room and ellipsizes first, down to a floor of
`minWidth: 88`; past that the mark's **word** truncates (`flexShrink: 1`); the
**glyph never shrinks**, since it carries the meaning alone.

### The stemmed thread (Evolution, locked 2026-07-27)

- **The card is the present.** A multi-version lineage renders as one tinted
  shell; the head card plays the current version and wears its version tag
  ("v2 · Just now") plus its own note. No duplicate row for the current version.
- **The stem is only the past.** A warm line descends from the card through
  hollow nodes (v1, v2…). Each row obeys the clip-card law (2026-09-14): the
  play glyph auditions inline (node fills terracotta while playing), tapping
  the row opens that version in the full player, long-press selects. The stem never contains the future — actions are not
  timeline events. History folds behind ONE 40pt stem row (2026-09-14): a
  terminal node + "v3 · 2 older versions" + chevron; tap to unfold the older
  rows between the card and that row. The shell is slim (4pt inset) — a thread
  beside plain cards, not a box.
- **Version notes** are the clip's own notes field, shown as one italic Lora
  line under the node (`Lora_500Medium_Italic` — a real face, never
  `fontStyle`). Content you wrote earns the serif.
- **"New version" is the thread's action**, labeled in words (mic + two words)
  on the stem row's trailing edge. A take with no older versions is just a card
  — no shell, no stem — and carries a small ink `+` in its footer instead. The
  bare unlabeled mic is retired.
- **The recorder names the path:** arriving via "New version" shows
  "NEW VERSION OF ‹take›"; the FAB path keeps "Recording into ‹sketch›".
- **Primary wears a CROWN, never a spine** (locked 2026-07-27): a terracotta
  rule across the card's *top* + `primaryDeep` ink label (dot + word) in the
  same single colour. The left spine stays reserved for the sketch tell — status
  never borrows that device.
- **Stem rows are transports:** each carries a bare play glyph with its own hit
  target, so playback survives selection mode (audition a candidate before you
  commit to it). Same rule on full clip cards. An active row extends into the
  canon `ScrubBar` + ✕, mirroring compact collection rows.
- **Notes** (one treatment app-wide): italic Lora, clamped to 2 lines, with a
  `More`/`Less` affordance shown ONLY when the text truly overflows — measured
  against a hidden unclamped twin, because `onTextLayout` under `numberOfLines`
  only reports drawn lines. The affordance renders OUTSIDE the clamped Text or
  the ellipsis eats it. Expanded caps at 10 lines; longer notes belong to the
  notes sheet. When a search is active, the window slides to the match.
- **Musician words, not git words:** "Link as version of…" (was Set parent),
  "Make its own take" (was Start new thread), versions not "older takes".
  Groups hold whole threads (assignment at lineage level) and count with a
  music-note glyph, never git-branch.

| Need | Use | Notes |
|---|---|---|
| Content card shell | `common/IdeaCard.tsx` | ALL clip/song/content rows funnel here (via `ClipCard`, `InlineIdeaCard`, `IdeaListItem`). Never build a parallel clip card. |
| Structural card | `common/SurfaceCard.tsx` | |
| Buttons | `common/Button.tsx` (soft keys, r8 — tiers primary/secondary/destructive/quiet, see §Button language), `common/IconButton.tsx` (bare glyph, tones accent/muted/strong) | Icon-first: reach for `IconButton` + a conventional glyph before a labeled button. Stadium `round` retired on text buttons. |
| Tabs/modes | `common/SegmentedControl.tsx` | Sliding thumb; pass `persist` (useSegmentedThumb) when the control survives subtree swaps. |
| Screen header | `common/ScreenHeader.tsx` | Secondary screens: back + title (+ subtitle). Main screens: editorial `pageTitle`. There is no `AppHeader`; breadcrumbs component was removed — quiet `A › B` eyebrow text only. |
| Sheets | `common/BottomSheet.tsx` | The only sheet primitive. |
| Title field | `common/TitleInput.tsx` | The one place a title is typed: soft-key shell (`radii.lg`, hairline `borderSubtle`), Lora 18 for the value, Jakarta placeholder, trailing keys (sparkle, clear) sized into the padding only when shown (2026-09-15). |
| Metronome blocks | `common/metronome/MetronomeBlocks.tsx` | The one metronome vocabulary, shared by the recorder sheet and the Metronome page (2026-09-16). `MeterRow`: the eight meters on ONE line, small tabular keys, active = tonal wash. `FeelControl` ("Click on"): a glyph+word `SegmentedControl` of the feels players actually set for that meter (simple: beats/eighths/triplets/sixteenths · 5/4: 3+2/2+3/eighths · 7/8: its three groupings · compound: in two/three/four or eighths) + Custom, and the `BarStrip` under it — the bar as dots (filled accent, hollow click, small rest, ticks for sub-clicks), which becomes the editor in Custom (tap a pulse: accent → click → rest). Subdivision and grouping are never shown as separate questions. `CueRows` (2026-10-29, founder: "too much text"): Beep / Visual / Haptic as three `InkKey` switches on one line (glyph + word, terracotta ink on, muted off, no fill); beneath them only the settings of the cues that are on, each led by a glyph instead of a label (Beep: speaker-flanked volume slider + Click/Wood tabs; Haptic: phone glyph + three rising strength bars). No hint text. Rest-based feels appear only with `supportsSilentBeats`. |
| Speed & pitch dials | `common/SpeedPitchDials.tsx` | The one speed/pitch idiom (slider + presets + serif value + per-dial reset + pitch tick rail). The player's Playback tab and the clip editor both use it; never re-implement ± steppers. |
| EQ strip | `common/LevelToneStrip.tsx` | The one level-and-tone surface (founder, 2026-11-23), wherever sound is shaped: the player's **EQ** tab (the Tools tabs read Marks · Loop · Playback · EQ), a layer's sheet, the Edit view's EQ tab (`subject` clip / layer / draft picks the helper's words). Top line, fixed height so nothing that comes and goes moves the page: the wand `InkKey` "Auto fix" (terracotta while its choice stands; a second tap puts back what was there), a quiet line of what it heard ("Too loud · dull highs"), `InkKey` "Save" only while the sound is bent, and the compact `?`. No explanatory text sits open on the page; the helper holds it. Then Level (canon `Slider`, tabular dB readout, reset glyph once bent) with the "Even out" `Switch`, then Tone as a mixer: three columns, `LitKey` Boost over the band's name (Low, Mid, High: plain ink, not bold, air above and below) over `LitKey` Cut. There is no "flat" key: one of a band's two may be in, and tapping the lit one clears it. **It fits its phone** (founder, 2026-11-23: "it should auto adjust ... for height, i dont want a situation where a normal phone isnt tall enough"): the host says how much height there is (`room`; the player measures under its tabs with `useRoomBelow`, the Edit view works it out from the body's height and lets its tape give up height first, down to 104 pt, on every tab alike) and the strip draws at the roomiest of three densities that fits (`eqDensityForRoom`): roomy, then Level on one line (name · slider · value), then that with closer gaps and 44 pt keys. Nothing is dropped at any density, and the choice is made before the first frame, so the page never redraws. A phone too short even for the closest one scrolls the rest. |
| Line up | `PlayerScreen/components/LineUpPage.tsx` + `LineUpStage.tsx` | The one place a layer's timing is moved (founder, 2026-12-30), opened from its sheet's Timing row. Song above a shared line, layer below, playhead in the middle: the upper half scrubs and flicks, the lower half slides the layer, a pinch zooms about the playhead, the map goes anywhere. Both / Song / Layer picks what is heard through the main transport (Solo switches come back on close). Match: tap any spot in each, then **Bring together**; nothing moves before that. ±1 and ±10 ms, undo, Reset to as recorded. Placement is free, never snapped to a beat. |
| Saving a sound | `PlayerScreen` `handleSaveSound` | EQ is live and kept with the clip until Save. Save asks one question (`AppAlert.custom`): **New clip** (a copy titled "<title> EQ"; this clip goes back to flat) or **Replace clip** (the sound becomes the clip itself and its EQ reads flat from then on; destructive ink, last). A new clip's toast carries **View**, which jumps to it with the usual highlight flash. Saved renders are compressed (M4A). Not offered on a take with layers (its mix is the bench's job). |
| Action sheets | `common/SelectionActionSheet.tsx` | **Max ~6 rows.** More than that means the screen's information architecture is wrong — split by intent or promote the top 1–2 actions inline. Only a row that opens another sheet or picker points onward (`opens: true` → chevron); terminal rows carry no trailing glyph. A second-level sheet names its parent (`onBack`) and wears a back key beside its title — drilling in is never a one-way door (2026-09-15). |
| Overflow | `IconButton` `ellipsis-horizontal` → action sheet | |
| Empty states | `common/EmptyState.tsx` | The ONLY "nothing here yet" surface (2026-09-08): icon ring · Lora title · one Jakarta line · at most one tonal soft key + one quiet ink link. `compact` inside a screen. No page carries a permanent intro paragraph — the empty state teaches once, the help sheet keeps the details. |
| Shelf ledger | `common/Ledger.tsx` | The Shelf's signature: a hairline with two end brackets and a whisper lip — a shelf edge, not a divider. Carries the Shelf's section labels and its empty state (`EmptyState variant="ledger"`). Shelf only; every other page stays on the canon so the one special place stays special. |
| Toasts | `toastStore` / `ToastHost` | Every background `success` haptic pairs with a toast, never a dialog. |
| Dialogs | `AppDialog` / `WarmModal` | Confirmation only — never for information that could be a toast. |
| Help | `common/HelpButton.tsx` → `common/HelpSheet.tsx` | The ONLY `?` (default in headers, `compact` beside one control, `emphasized` on first visit where there is a real learning curve: Takes, Overdub, Recording). The sheet has no title (the page is the title): a Lora thesis, muted icon rows, scroll as a safety net. The word tools' step sheets (diagram + three points + one credit per tool) are the tutorial grammar; the page keeps only placeholders and state-driven feedback, never a hint line that repeats the sheet. |
| Waveform | `common/AudioReel.tsx` | Tap = play/pause, drag = scrub. Everywhere. |

**Fold geometry (founder ruling 2026-09-14).** The stem runs newest → oldest and
terminates at v1, the origin. The hinge row ("2 older versions" / "Hide 2 older
versions", with New version on its trailing edge) sits DIRECTLY UNDER the head
card in both states and history opens BELOW it; the hinge is a chevron on the
stem line, never a node, so an expanded thread with two versions shows exactly
two nodes. The old layout put the fold row after the history with a node of its
own and a repeated "v2", which read as three versions in the order v2 · v1 · v2.

### Button language (locked 2026-07-24)

**The stadium pill is retired.** `radius: round` (999) is banned on text buttons —
it is the single most "framework default" shape and reads as generic. Round stays
ONLY for genuinely circular icon buttons (the record FAB, close ✕). All text
buttons are **soft keys: `radii.lg` (8)**, refined proportions (~38px tall, never
46), color — not heft — carries meaning.

| Tier | Fill | Text | Use |
|---|---|---|---|
| **Primary (default)** | tonal terracotta wash (`#F3E4DE`) | `primaryDeep` | The one action per screen. Warm, unmistakably tappable, never shouty. |
| **Primary (emphasis)** | solid `colors.primary` | `onPrimary` | Reserve for the single highest-stakes commit (Save in a sheet, a paywall CTA). |
| **Secondary** | `surfaceHigh` neutral | `textStrong` | Supporting (Cancel). |
| **Tertiary / quiet** | transparent (ghost/ink) | `primaryDeep` | Low-stakes, links (From Lyrics Pad). Ink = text + terracotta rule. |
| **Destructive** | solid `colors.danger` | `onDanger` | Irreversible confirms (Delete). |
| **Destructive (soft)** | `dangerSurface` wash | `colors.danger` | Reversible (Discard). |
| **Record** | `colors.record` | `onRecord` | Reserved — recording only. |
| **Disabled** | `surfaceHigh`, opacity ~0.55 | `textMuted` | — |

- **One primary action per screen.** Two big buttons = one is lying. An empty
  state gets ONE primary + a quiet ink link, never two competing pills.
- Never a row of equal-weight text buttons; prefer an icon row with one accented member.
- Advanced/destructive/rare actions live in overflow.

### The picker (locked 2026-09-11)

When a page is acting as a picker — a compilation is collecting ("Add songs" /
"Add items" / "Browse collections"), or the Lyrics Pad is choosing a song — it
wears exactly ONE chrome, never a banner + count bar + dock together:

- **`PickerEyebrow`** — kind glyph + uppercase eyebrow (WHERE-eyebrow style) sitting
  above the page title: `ADDING TO SETLIST 1`, `CHOOSING A SONG FOR LYRICS`. On the
  hub it takes the COLLECTIONS section-label slot. Non-interactive.
- **`PickerFooter`** — sticky footer where the selection dock sits: ✕ `IconButton`
  (muted) left, primary soft key `Add N` right (`Add`, disabled, at zero). Pages
  that only host the picker (hub, Workspaces) show ✕ plus a quiet supporting line.
  Publishes its height like `SelectionDock` so the media dock lifts and lists clear it.
- **Cards read as pickable** via `IdeaCard pick="on" | "disabled"`: a 22pt
  `borderMuted` ring rides the card's TRAILING edge, filled terracotta + white
  check when picked. The play glyph keeps the lead slot — previewing a clip is
  the point of picking from cards (founder ruling 2026-09-11), so play auditions
  and the card toggles. Ineligible cards dim (`btnDisabled`) and their meta line
  says why (`No chart yet` / `No audio yet`). Long-press is just a tap. Commit =
  `success` + toast; nothing addable = `error` + info alert.
- While picking: no `SelectionTopBar`, no `SelectionDock`, no record FAB, no
  overflow ⋯; search + filter/sort stay live.

### Finding ideas (founder-approved, 2026-12-26)
- **All ideas** is a list, not a place in the tree: a quiet ink link under a workspace's
  collections ("View all 357 ideas"), the same screen as a collection, grouped by the sort
  menu's Group by. Never a second sticky row, never an "Unsorted" folder.
- **Still where it landed** (`idea.placedAt` empty) is the only "unsorted" there is. Any
  move, or "Here now" in Cleanup, settles it. It is counted, never nagged about.
- **The doors** (`common/SortDoors`, founder 2026-12-31: "hard to find"): Cleanup and Table
  sort are one pair of ink keys, in the side menu's workspace card, above a workspace's
  collections, and under a collection's title while something in it still lies where it
  landed. The "…" rows stay.
- **Cleanup** (Pro; `SortByEarScreen`; "Sort by ear" until 2026-12-31) is one card and the places to put it:
  - The card is the sounding idea at reading size; each new card plays itself, and nothing
    the person does to it (open, tag, name, drag) stops the sound.
  - Piles are structure: rows on paper. The one under a held card takes the terracotta wash
    and says what a drop will do. **Tapping a pile does everything dragging does**; Shelf and
    Let go are taps only, so a loose drag can never delete.
  - No question before anything that can be undone. Undo is always in the bar; a toast
    carries its own Undo only when the idea left the page's view (let go, another
    workspace), and it sits above the piles (`toastStore.setPageClearance`).
  - Every answer lands in the library at once. Leaving keeps it all; the summary offers the
    whole session back, and that is the one dialog.
- `PopoverMenuRow` takes a `detail` line (what the row would act on) and `pro`.
- **How you write** (Pro; `HowYouWriteScreen`, from the heatmap key's line in Activity) is a
  mirror, never a tracker: plain facts in Lora, one ink bar chart, no colour, no streaks,
  goals or scores, nothing sent. A fact without enough behind it is absent, never a zero
  (thresholds in `domain/howYouWrite.ts`), and the door shows only once the page has
  something to say. Imports without their own date never count towards a time of day.
- **Activity's grid** (founder picked "cleaned-up grid", 2026-12-28; one view, no calendar
  switch): a day without ideas is a point, a day with them a square in one of four fixed
  shades (`activityShade`: 1, 2–3, 4–7, 8 and up), never measured against the busiest day.
  - It counts ideas, not edits, and **an import never counts on the day it arrived**
    (`withoutImportArrivals`). One brought in with its original date stays on that date.
  - Whole weeks only (`fitWeeks`), and a month's name holds the edge while its month runs
    past, so nothing is ever cut.
  - Cards wear the collection card's waveform (`InlineIdeaCard waveform`) and say what
    happened and when: "Recorded 11:18 PM", "Edited…"; "Created" only for what nobody
    recorded. The day is named once: by the page for one day, by the cards across several.
- **A photo per sketch** (`domain/ideaPhoto.ts`; free). Never on a loose clip (founder,
  2026-12-29): a clip wears only its play key, which tells the two apart. One an older
  clip has stays out of sight, reachable in its player menu to see or remove. One photo, there to recognise a sketch
  by, never decoration the app adds.
  - Always straight, centred and square, never tilted (founder). On `IdeaCard` it takes the
    play column (52 pt) under a see-through disc (`colors.photoDisc`), so a card with a
    photo is exactly as tall as one without. No photo leaves no gap, box or prompt; compact
    rows never show one.
  - It rides along wherever that idea is named: dock, player title, sketch title, Sort by
    ear, lock screen. The player keeps it small beside the title; the reel keeps its room.
    Tapping it there opens the whole photo with Change and Remove (Undo in the toast).
  - The door is one row in the sketch's "…" menu ("Add photo", then "Photo"). The selection
    sheet has none: it is full at six rows.
  - A sketch made from a clip takes that clip's photo if it has none of its own. Lists draw
    the small copy only. Stored copies are redrawn, so where a photo was taken is never kept
    or sent.
- **A sketch without a photo** wears the workspace's artwork at its quietest (founder's pick
  4B, 2026-12-29): the theme's pale tint with a small accent mark, in the photo's place and
  under the same disc (`WorkspaceArt quiet`). So a card with a picture is a sketch and a card
  with a bare play key is a clip.
- **A collection's cover** (founder, 2026-12-29): every collection has one, with nothing to do.
  - A new collection gets one of 24 built-in covers, the first not yet used in its workspace
    (`nextCover`); the dialog shows it with "Another". Collections from before get theirs on
    load (`withCovers`). The collection stores a name (`cover`), never a file.
  - A person's own photo (`photo`) sits over the built-in one and is never replaced; removing
    it brings the built-in one back.
  - It sits at 72 pt beside the title, 44 pt in the workspace's list and 28 pt in nested rows,
    where it replaces the folder glyph. A tap beside the title, or "Cover" in the "…", opens
    the sheet: the cover, the 24, and "Your photos".
  - The built-in covers are simple, bold shapes on flat colour: no nature, nothing specific,
    not busy. Drawn in `scripts/covers/covers.html`, exported by `render-covers.mjs`. A name
    in use is never renamed; one that is retired falls back to another by the collection's id.
  - **One picture stands for what is playing** (`artForIdea`): a sketch's own photo, else its
    collection's cover, else the workspace's artwork. Never two at once. A playlist has no
    art of its own; it follows whatever plays. The dock, Now playing, the full player's header
    and the lock screen use this order, so a take wears its sketch's picture.

- **Places** (Pro; `components/PlacesScreen`, from Activity's line beside How you write;
  2026-12-28): a list of names, never a map. Off until someone turns it on there or in
  Preferences ("Keep the place"); nothing else ever asks.
  - One rough fix as a take starts (`services/recordedPlaces.ts`). The recorder never waits
    for it and no failure is ever announced: such a take just has no place.
  - Names only (`clip.place`): the neighborhood where the fix is sure of it (within 800 m),
    otherwise the city. **Coordinates are never stored**, and a place never travels in Send,
    a share or an exported archive; only a full backup carries it.
  - An idea belongs to the place of its first placed take. Forgetting a place leaves the
    ideas alone and has Undo.

### Selection controls (locked 2026-07-24)

Two treatments, used everywhere so single vs. multi reads at a glance:

- **Single-select** (Lyrics-style toggles, Evolution|Timeline, Takes tabs) →
  the sliding-thumb **`SegmentedControl`**. The one single-select primitive.
- **A setting** (founder, 2026-10-21: "drop downs instead of tab lists") →
  the Settings **`ValueRow`** (`SettingsShared.tsx`): the row says its value
  with a quiet chevron; a tap hangs the filter/sort popover
  (`PopoverRadioRow`) from the row's end. A preference is set once and read
  often, so it shows one word, not every option. Its section takes
  `settingsScreenStyles.pickerSection` so the popover hangs over what follows.
- **Multi-select** (Stage filter, tag pickers) → **editorial ink**: options as
  words with a leading ink-dot (hollow `borderMuted` → filled `colors.primary`
  when on), generous hit-padding for thumb targets. No capsules, no chips.
- **Equipment** (2026-10-14; this look founder, 2026-11-23: "like a mixer - like a
  button with a light when its engaged - 'pressed down'") → the **`LitKey`**
  (`common/LitKey.tsx`): out, a raised white key with a whisper shadow and a
  dark lamp over its word; in, it sits pressed (`surfaceHigh`, a shade under
  its top lip, the word one point down in full ink) and the lamp lights
  terracotta. The one boxed toggle in the app, and only for controls that are
  gear: the EQ's Boost and Cut keys. Nothing else may borrow it; a settings row
  or a filter is ink, never a key. A level is the canon `Slider` (the `Knob` was
  retired with the Sound room).
- Stage accent color comes from the shared `STAGE_INK` map (`StatusBadge`), never
  cold literals.

---

## 4. Interaction feedback

### Press
Every tappable surface uses `styles.pressDown` (or `pressDownStrong` for large
floating controls). No ad-hoc opacity values.

### Haptics — `src/design/haptics.ts` only

Never import `expo-haptics` directly. The sole sanctioned exception is the
metronome *beat* in `useMetronome.ts` — a musical output with its own intensity
control, deliberately outside the UI toggle.

| Verb | Intent |
|---|---|
| `tap` | Any acknowledged press: buttons, rows, toggles, slider release |
| `light` | Small state flips that should land: favorite, chip select, step/detent boundaries, **sheet settle (open or dismiss)** |
| `grab` | Picking something up: drag lift, entering selection mode, record start/stop |
| `success` | A completion the user waited for — always paired with a toast |
| `warning` | A destructive confirm opening |
| `error` | A failure — **required** on failed saves/exports/imports (currently unwired: debt) |

Rulings (2026-07-23, standardizing prior ambiguity):
- **Sheet settle = `light` everywhere.** Sheets open constantly; a medium thump is not quiet. `grab` is reserved for true lifts. (`PlayerSheet`'s `grab` on settle is now a deviation to fix.)
- Step controls (transpose, speed, pitch): boundary crossings = `light`, release = `tap`. No mixing per screen.
- Terminal states, not motion: gestures fire on settle, never continuously. Repeating ticks throttle ≥ 80ms, manual interaction only.
- Navigation (tab/screen changes) stays silent — arrival is its own feedback.

### Motion — `src/design/motion.ts` only

`durations`: fast 120 (menus/fades) · base 180 (toggles/thumbs) · gentle 220
(docks/sheets) · slow 300 (panel expansion). `springs`: surface / pop / handle.
Entrances: `popIn` (dialogs), `collapseIn`/`collapseOut` (panels, via
`AnimatedCollapse`).

- **No numeric duration or spring literals in new code** — import the tokens. (25 legacy literals across 15 values exist: debt, not precedent.)
- Nothing pops: list rows appearing/disappearing, panels revealing, state swaps all get an entrance/exit (fade or ≤ 6px vertical slide — never horizontal slides, never bounces).
- Fades and small vertical slides are the entire motion vocabulary. Motion explains *where things came from*; it never decorates.

### Sound
No UI sounds. Haptics carry all feel. The metronome click is music, not UI.

---

## 5. Copy & voice

**Voice: a calm, terse studio companion.** Musician-to-musician, lowercase-hearted,
never salesy, never explaining the obvious. The interface labels things; it does
not narrate them.

### Word budgets (hard limits)

| Surface | Budget |
|---|---|
| Button / action label | ≤ 2 words (prefer icon alone) |
| Empty-state title | ≤ 6 words |
| Empty-state body | ≤ 14 words, one sentence, ends with what to *do* |
| Settings row hint | ≤ 12 words — describe the effect, never justify the feature |
| Alert/confirm body | ≤ 20 words: what happens + what's at stake. No triple-clause paragraphs |
| Toast | ≤ 5 words |
| Help sheet | Thesis ≤ 10 words · ≤ 4 rows · row body ≤ 12 words. A sheet explains **invisible rules only** — a row that restates a visible label, placeholder, disabled or empty state is deleted, and a page whose rules are all visible has no `?` at all (help law, 2026-09-08) |

If a string needs more words to be understood, the *design* is unclear — fix the
design, not the copy.

### Terminology canon (decided 2026-07-23)

| Concept | Canonical | Banned as object names |
|---|---|---|
| A recorded audio fragment | **clip** | ~~recording~~ (verb only), ~~idea~~ (the creative concept, not the object), ~~scrap~~ (Cut-Up internal only) |
| Anything in progress (umbrella) | **idea** — the blessed umbrella for the clip+sketch mix, app-wide (broadened from collection-only 2026-08-26: "N ideas", "Raw ideas", Revisit all correct) | never replaces **clip** or **sketch** when the sentence means one specifically |
| A take of a song | **take** — only inside a song's takes context | |
| A song-in-progress container | **sketch** (workspace UI) | ~~song project~~ |
| A finished song | **song** | ~~track~~ |
| Collections | workspace › collection; songbook / setlist / playlist as themselves | |

### Mechanics
- **All user-facing strings go through `t()`** — including `label=` and `accessibilityLabel=` props. No inline English prose in components.
- One term per concept per sentence. Never "hum the idea — your first take lands here."
- No exclamation marks. No "simply/just/easily." No feature marketing inside the product.

---

## 6. Screen ship checklist (the gate)

Any PR touching UI passes ALL of these before merge:

1. Colors/fonts/radii/spacing from tokens — zero new literals.
2. Built from canon components — no inline restyling, no new one-off cards.
3. One primary action; destructive/rare actions in overflow; action sheets ≤ 6 rows.
4. Every interactive element: `pressDown` + a cited haptic verb from the table.
5. All motion uses `durations`/`springs`/presets; nothing pops in or out.
6. Copy within budgets, terminology canon respected, everything through `t()`, checked in RTL.
7. Empty state is the canon `EmptyState` and quiet (≤ 6 + ≤ 14 words); no permanent page intro.
8. Screen passes the music-stand test.

---

## 7. Known debt registry (do not copy these patterns)

- ~1,000 hex literals + ~860 fontFamily literals in `src/styles/*` and screen styles — migrate opportunistically when touching a file.
- `haptic.error` unwired; `PlayerSheet` settle uses `grab`; transpose mixes `tap`/`light` in `EditorScreen`.
- 25 hardcoded motion durations; two animation systems (RN Animated + Reanimated) with divergent spring configs; Settings/Tuner/Shelf/list-mutations have no transitions.
- Copy: `workspaceArchive/*` + `settingsBackup/*` clusters exceed budgets; `library/tracks_one` says "track"; Library empty states + `AppErrorBoundary` + mini-game `label=` props bypass i18n.
- One `fontWeight`-without-family at `IdeaListScreen/components/CollectionScreenContent.tsx:101`.
- Card one-offs: `WorkspaceCard`, `WorkspaceCollectionCard`, `OverdubLayerCard`.
