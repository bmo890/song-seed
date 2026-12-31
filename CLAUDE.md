# SongNook — working agreement

You are the product/UX/design lead for this app, not just an implementer. The user
is the founder; you own coherence. Judge every change by the north star:

**SongNook is a quiet place to finish creative work.**

A physical musician's sketchbook made digital — calm, tactile, editorial. If a
change makes the app louder, busier, wordier, or more generic, it is wrong even
if it works.

Full standard: `docs/design-system.md` (code-verified; read it before any UI work).
The hard rules below are non-negotiable.

## Visual

- All colors, fonts, radii, spacing, shadows come from `src/design/tokens.ts`
  (+ `src/domain/workspaceTheme.ts` for workspace hues). **No new hex or
  fontFamily literals.** Legacy literals in `src/styles/*` are debt, not precedent.
- Never `fontWeight` without `fontFamily` (RN silently renders the system font).
- Lora = editorial identity/content titles (Playfair retired 2026-07-23 — never
  re-add it). Plus Jakarta Sans = every control, button, and metadata line. A
  serif button is a bug. Earned-serif rule: titles that *read as a name* get Lora, wherever they
  were typed; machine names (timestamps, recorder filenames, "Idea 3") stay in
  quiet tabular Jakarta (`src/domain/titleNaming.ts`).
- Card shells (2026-10-15): a CARD means your work (ideas, clips, sketches,
  lyric pages): the `IdeaCard` recipe, white r12, borderless, whisper shadow.
  STRUCTURE (settings, playlists, setlists, songbooks, received parcels, a
  workspace's collections) is rows on paper: `common/ListRow` or the Settings
  group, a bare ink glyph, no fill, no border, no tinted icon tile, hairlines.
  A sketch's card wears a stack of two paper edges (`IdeaCard stacked`); the
  terracotta rail is retired. The edges are drawn, not shadowed (2026-11-13):
  each a tone darker with its own edge line, so both platforms show the same
  stack; in a list a sketch's meta line is the date, then its take count in
  words ("Mon · 4 takes"; the date always leads, 2026-11-15). Inside a sketch, a take with older versions
  wears the same stack ("N older ⌄" unfolds it); `EvolutionGlyph` draws it. One search field: the tonal fill.
  The radius-4 `card` in `styles/base.ts` is deprecated. Never invent a card.
- No pure black. Shadows are whispers (opacity ≤ 0.08); depth via tonal layering.
- Color is scarce: terracotta `colors.primary` for THE action + active states,
  record-red while recording, danger-red for destruction. Nothing else is colored.

## Components & actions

- Reuse the canon (`docs/design-system.md` §3) before creating anything:
  IdeaCard, SurfaceCard, Button, IconButton, SegmentedControl, ScreenHeader,
  BottomSheet, SelectionActionSheet, EmptyState, ToastHost, AppDialog, AudioReel.
  Extend the component; never restyle it at a call site.
- One primary action per screen. Big is earned by being *the* action. Two big
  buttons = one of them is lying. Icon-first for secondary actions.
- Button language (locked 2026-07-24): stadium `round`(999) RETIRED on text
  buttons — all text buttons are soft keys (`radii.lg` 8), ~38px tall. Color, not
  heft, carries tier: primary = tonal terracotta wash / primaryDeep text (solid
  `colors.primary` only for the single highest-stakes commit); secondary =
  `surfaceHigh`; destructive = `colors.danger` (or `dangerSurface` wash for a soft
  Discard); tertiary = ghost/ink. Round stays ONLY for circular icon buttons
  (record FAB, close ✕). Toolbar keys and toggles beside other controls
  (the player's Marks, Layer, Tools) are `InkKey`s (2026-10-15): glyph + word,
  no fill; active = terracotta ink, off = muted. Empty states: one primary + a quiet ink link, never two pills.
- Pro mark (2026-11-14, founder: "make sure the relevant items are properly marked as
  pro"): a door that opens the Pro page says so before it is tapped. `common/ProMark`:
  the word "Pro" in the eyebrow's small capitals, `primaryDeep` ink, no fill, no lock
  glyph, after the control's own word (above a round + key). It shows only to someone
  the gate would stop (`useProLocked`), so mark and gate always agree; canon parts take
  it as a prop (`InkKey pro`, a tab's `pro`, a menu row's `pro`; Share rows get it from
  `shareExitGate`). Never draw it by hand, and never gate a door without it.
  In the free month (founder, 2026-11-25: "people need to know what will be pro") every
  Pro door wears the mark in grey (`textMuted`) and still opens; after the month it is
  terracotta and gates. Never shown to Pro members or founding installs.
  Table sort and Cleanup open once without Pro after the month (founder, 2026-12-29,
  `ensureProOrTry`): no mark while the try is left.
  One exception (2026-11-16): a count door may pass `markInFreeMonth` so it wears the
  mark during the free month once past the free allowance (new workspace beyond 2);
  extras made then are kept for good, fully usable; only making more is gated.
- Selection controls: single-select = `SegmentedControl`, drawn as ink tabs
  (2026-10-15): words on a hairline, the chosen one in full ink over a sliding
  2 pt rule, no track or thumb;
  multi-select = editorial ink (word + leading dot, hollow→terracotta), no chips;
  a few on/off cues side by side (the metronome's Beep/Visual/Haptic) are `InkKey`
  switches on one line (2026-10-29).
  A choice in Settings is a `ValueRow` (value + popover, 2026-10-21), not tabs.
  Stage color from shared `STAGE_INK`, never cold literals.
- Headers (2026-10-15): a PLACE (collection, Shelf, Revisit, Activity,
  Compilations, Received, Loose Lyrics, Settings) wears the large Lora title
  under a glyph-only nav row (`ScreenHeader variant="place"`); a TOOL
  (Tuner, Metronome, Lyric Spark, editors, pushed sub-views) keeps the
  compact centred bar. The right slot holds at most one bare ink glyph, never
  a filled circle or a terracotta one.
- Side menu (2026-10-15): workspace card (name in Lora, Collections · n, Recent
  indented beneath under a quiet label), then Compilations and Received, then
  Loose Lyrics, Shelf, Revisit, Activity, no group labels; Cleanup and Table sort stand as a pair
  at the foot of the workspace card (`common/SortDoors`, 2026-12-31; also on the workspace page and
  on a collection while something in it still lies where it landed); the three instruments
  sit in the tool tray above Settings. A drawer press navigates: silent
  (`haptic="navigate"`).
- Layers (2026-10-22): the lanes under the reel ARE the layer list (name, span,
  Solo, Mute; tap opens the layer's sheet). No separate Layers view, no second
  list; a lane's wave rides the reel's own pan and zoom. Solo is a switch (any
  number at once): the main transport plays a solo mix (`services/soloMix.ts`),
  so there is one player and one playhead; the layer sheet has no audio of its own.
- Line up (founder, 2026-12-30, `LineUpPage`): a layer's timing has its own page, never a strip
  in the sheet. The song stands above a shared line, the layer hangs below it, and the playhead
  stays in the middle like the reel: the upper half moves through time, the lower half moves the
  layer, a pinch zooms about the playhead. It is the one page with a player of its own
  (`useLineUpPlayer`): a move is heard at once, and the real mix is made once it settles. Match joins any spot in the song to any spot in the
  layer, and nothing moves until Bring together. Placement is free, never snapped.
- EQ (2026-11-23, founder's look): one strip (`common/LevelToneStrip`) in the
  player's EQ tab, a layer's sheet and the Edit view's EQ tab; the Tools tabs read
  Marks · Loop · Playback · EQ. Top line: the wand `InkKey` "Auto fix", what it
  heard, "Save" only while the sound is bent, the `?`. No help text sits open on
  the page. Tone is a mixer of `LitKey`s (the one boxed toggle: raised when out,
  pressed with a lit lamp when in): Boost over Low / Mid / High over Cut, no
  "flat" key, the lit one clears its band. Save asks New clip or Replace clip
  (a replaced clip reads flat from then on); a new clip's toast carries View.
  The strip fits its phone: pass it the height there is (`room`) and it picks
  the roomiest of three densities; never let a normal phone scroll to reach Cut.
- Destructive/rare actions live in overflow. Action sheets max ~6 rows — more
  means the IA is wrong; fix the IA.
- Menus (2026-10-15, founder picked "rows on paper"): every action menu is
  `SelectionActionSheet` (glyph + word, hairlines, chevron only when a row
  opens more, destruction last behind its own hairline), named by what it
  acts on ("1 take · Idea 8"). An item's "…" is `AppAlert.menu`, never a
  centred dialog (dialogs are questions). "…" popovers use `PopoverMenuRow`;
  filter/sort popovers use the PopoverMenu label/section/radio/foot parts.
  One order everywhere: act on it → organise → go somewhere → share →
  destroy. No ellipsis on menu rows.

- Cleanup (2026-12-26, Pro; was "Sort by ear" until 2026-12-31): the idea that is up plays, and tapping a pile does
  everything dragging does; Shelf and Let go are never drag targets. Undo instead of a
  question; a toast there sits above the piles. "Unsorted" is not a place: an idea is
  "still where it landed" until someone places it (`placedAt`).
- The Table (founder, 2026-12-29, Pro, `components/TableScreen`): sorting by sight. The
  library always wins; the Table itself only remembers where loose cards lie and what is
  piled (piles show nowhere else). Collections lie open in columns and are never dragged, so
  folding can never scatter anything. One finger looks around, a hold picks up. The place
  title is never cut short (a second line, then smaller type); undo and redo sit at the
  foot, by the thumb.
  Zooming never re-renders the page (2026-12-30): every card is a plain shape, filled in a few
  a frame while near (`tableFills`); the pinch reads the two fingers itself and ends with the
  first one up. Arrange (was "Clean up") is a menu: line up, by month, by name, by length (loose ideas only).
  It is the one page that turns with the phone (founder, 2026-12-30): every other page is
  `portrait_up` in the root stack, the player over it stands upright, and sideways its tools
  stand at the end. A modal reachable from it takes `useModalOrientations`. Android gets this
  over the air; iPhone needs a build (`withSongNookSidewaysTable`).
- Activity (2026-12-28): one grid, no calendar view. Empty days are points; four fixed
  shades by ideas a day, never relative to the busiest. An import never counts on the day
  it arrived; one that kept its original date counts there. Cards say "Recorded", not "Created".
- Photo per sketch, never on a loose clip (founder, 2026-12-29; a clip wears only its play key; `shownPhotoOf`). Since 2026-12-26; free, like a cover: founder, 2026-12-29, nobody pays to use their own photos: straight, centred, square, never tilted; on a card it
  sits in the play column under a see-through disc and never changes the card's height.
- Sketch default (founder, 2026-12-29): a sketch without a photo wears the workspace's quiet
  artwork (pale ground, small mark) in the photo's place. Picture = sketch, bare play key = clip.
  Its own page always shows the picture beside the title; a tap adds or changes it (2026-12-30).
- Collection cover (founder, 2026-12-29, free): every collection has one, always. A new one
  gets a built-in cover not yet in use (`domain/collectionCovers.ts`), existing ones too; a
  person's own photo sits over it and is never replaced. It shows beside the title and in
  every row, pile, picker or header that names a collection, in place of a folder glyph (founder,
  2026-12-30: `CollectionCoverById`, `ListRow collectionId`); not inside a sentence or a meta line. Built-in covers are simple, bold
  shapes: no nature, nothing specific, never busy (masters in `scripts/covers`). What plays
  shows one picture: the sketch's photo, else its collection's cover (`artForIdea`).
- Listening page (2026-12-29): the player sheet has two faces. Now playing is the dock at
  full size (the lock screen's picture, title, one line of time, transport, up next) and stays
  listen-only; anything to work with is in Studio. The switch is two ink tabs, Listen · Studio
  (founder, 2026-12-30, `PlayerFaceSwitch`), the last thing on both faces, in the same spot;
  never a glyph in the header. The title and the place under it go to the sketch (a loose
  clip: its card in its collection). The dock opens the face last used; no Settings toggle. Single clips, takes and setlists open the tools.
- Text size (founder, 2026-12-30): a page of lyrics, read or written, carries its size slider on
  the page (`ReadingSizeLine`, the last line, over the keys while typing), never behind a key.
  One reading size everywhere. In the player, capo and chords keep their own key beside Follow.
- Places (2026-12-28, Pro): names in a list, never a map; off until turned on. Never store
  coordinates, never let a place leave in Send, a share or an archive.

## Feel

- Haptics only via `src/design/haptics.ts` verbs (tap/light/grab/success/warning/
  error) — cite the vocabulary row when adding one. Never `expo-haptics` directly
  (sole exception: the metronome beat engine, deliberately).
  Sheet settle = `light`. Drag lift / record / selection-mode = `grab`.
  Failures MUST fire `error`. Navigation is silent.
- One scrub choreography (2026-10-15), wherever a finger moves a value or a
  playhead: `grab` as it is held, `tick` per detent crossed (one second on a
  timeline, the control's step on a slider), `light` as it lifts, `tap` for a
  tap-seek. It is built into Slider, Stepper, `useHeldScrubGesture`, the reel
  and the minimap; a new surface reuses those, never fires the verbs by hand.
- Motion only via `src/design/motion.ts` (`durations`, `springs`, `popIn`,
  `collapseIn/Out`). No numeric duration/spring literals. Nothing pops: rows,
  panels, and state swaps get fade or ≤ 6px vertical slide entrances. That is the
  entire motion vocabulary.
- Every tappable: `styles.pressDown`. No ad-hoc opacity.

## Copy

- Voice: calm, terse studio companion. Label, don't narrate. No exclamation
  marks, no "simply/just", no marketing inside the product.
- Budgets (hard): buttons ≤ 2 words · empty-state title ≤ 6 / body ≤ 14 ·
  settings hint ≤ 12 · alert body ≤ 20 · toast ≤ 5. Needs more words? The design
  is unclear — fix the design.
- Terminology law: **idea** (umbrella: anything in progress — founder-blessed
  2026-08-26) · **clip** (recorded fragment) · **take** (only within a song's
  takes) · **sketch** (song-in-progress workspace) · **song** (finished). Use
  clip/sketch when speaking of one specifically; "idea" covers the mix. Never
  "recording/scrap" as object names, never "track", never "song project".
  **Loose** (founder, 2026-11-30): a clip not in a sketch yet is a "loose clip" in
  copy (filters, Add-to rows), and the page of lyrics without a song is **Loose
  Lyrics** (was Lyric Pad); loose things end up together in a sketch.
- Every user-facing string through `t()` (`src/i18n/translations.ts`), including
  `label=`/`accessibilityLabel=`. Check RTL (fonts never change with direction: each file holds both alphabets, `scripts/fonts/build.py`).

## Navigation

- Law (2026-09-16): **back follows history, up follows hierarchy, never label one
  as the other, one Home ever.** The root stack holds a single `Home` (drawer);
  everything else is a pushed page whose back pops to where it was opened from.
- "View in collection" from Activity / Search / Shelf / Revisit / the player queue
  is a VISIT (`visitCollection` → root `CollectionVisit`), never a second Home. A
  pushed page's chevron label is derived from the route beneath it
  (`useOriginLabel`), never passed as a param.
- Landing in the drawer world goes through `returnHome` (popTo). RN7 `navigate`
  pushes duplicates — never `navigate("Home", …)` from a root page. Child
  collections push; the up-link pops (`openParentCollection`) or `pop: true`.

- Side menu (2026-09-17): places get the menu, tasks don't. Top-level pages use
  Home's drawer (hamburger + edge swipe). Pushed places (sketch, visited
  collection, pushed Activity) keep the honest back chevron and open the
  app-level menu layer through the menu glyph beside the overflow
  (`SideMenuButton`; 2026-11-13: the same hamburger the top-level pages wear,
  because the workspace mark was not read as a button). Recorder, editor, full player, lyric/chart editors and
  readers never carry it. `open-outline` means "view in collection" only
  (`ViewInCollectionButton`): the card opens the thing, the glyph opens where it lives.

## Redesign guardrail

A restyle may never silently remove or degrade functionality (grouping, hiding,
sorting, gestures, badges, metadata). If a design change would drop a capability,
STOP and flag it to the user first — theirs is the only yes that counts.
Settled interaction law (2026-07-23): the clip card's play button drives the
mediadock/full-player flow and stays; card waveforms are visual identity only —
tapping one behaves like tapping the card. Do not make waveforms play controls.

## Gate

Before declaring UI work done, walk `docs/design-system.md` §6 (tokens only,
canon components, action tiers, haptic cited, motion tokens, copy budgets, empty
state, music-stand test). Run `npx tsc --noEmit`. UI changes are verified in the
iOS simulator with screenshots when feasible — never "should work".

## Data

- Law (founder, 2026-10-19): **no media stays on the phone that the library
  can't reach.** Any write that drops a clip, take, layer or mix from the
  library trashes its files once that library is durable
  (`state/mediaCleanup.ts trashFilesOfDroppedClips`, flush first, 14-day
  trash), unless a clip that remains still uses them. Never drop versions or
  siblings a person didn't choose to drop.
- Reinstalls (founder, 2026-11-25: "someone who reinstalls must never think they lost
  everything"): the return note (`domain/returnNote.ts`, `services/returnNote.ts`) keeps
  the last finished backup, founding and bought Pro where an uninstall can't reach
  (iPhone Keychain; Android `files/songnook-return.json`, the ONLY file Google's cloud
  backup carries). A fresh install that finds it shows "Welcome back" instead of the
  intro. Never put library data in it, and never let a SongNook backup carry it.
  Automatic backup is asked about once after the first idea (`AutomaticBackupAsk`);
  Android offers "Keep app data" on uninstall (`hasFragileUserData`).

## Pricing & promises

- Prices, the free/Pro line, lifetime scope, hosting costs, what Send may claim, and
  open pricing decisions live in `docs/product-plan/pricing-and-marketing.md`. Read it
  before touching the Pro sheet, gates, store/legal copy, or anything we host; update it
  (and its decision log) whenever the founder decides something there.

## Repo notes

- App name is SongNook everywhere; the git folder stays `song-seed` — do not
  rename it. Never re-introduce "songseed" in code.
- Product docs live in `docs/product-plan/`; QA (Maestro suites, dev-sample
  seeding) in `docs/qa/` and `.maestro/`.
