# SongNook — what we tell people (one source for both stores)

**Status:** approved by the founder 2026-10-25 ("go with your recommendations for all
eight"). D1–D4 are built (D2/D3 ship with the next store builds); the policy and terms
below are published at songnook.app. Once approved, this file is the
single source: the privacy policy, the terms, Apple's App Privacy answers, Google's Data
safety answers, the ratings and the store descriptions are all taken from it, word for
word, on both stores. `store-listing.md` and `store-privacy-answers.md` are superseded
where they disagree.

The facts below come from a code sweep of `main` on 2026-10-25 (file references kept in
section 1), not from earlier docs.

---

## 1. The facts (verified in code, 2026-10-25)

**Never happens:** analytics, crash-reporting SDKs, ads, ad networks, tracking, accounts,
sign-in, email collection, contact forms, reading the clipboard. No library sync: the
library lives on the phone.

**Leaves the phone automatically (no tap):**

| What | Where to | What is sent | Why |
|---|---|---|---|
| App update check, every launch | Expo (`u.expo.dev`) | App version, platform, update channel, a random install ID made by the app, and after a failed launch the error text (up to 1 KB) | Delivering fixes between store releases |
| Purchase status, every launch (iOS today; Android once its key is added) | RevenueCat (`api.revenuecat.com`) | An anonymous RevenueCat ID, Apple's per-app device ID (IDFV), device model, OS, app version, language, store country, purchase receipts | Knowing whether Pro is bought, restoring it |

RevenueCat starts today even though every feature is still free (`App.tsx:1220`,
`services/billing.ts:113`). See decision D1.

**Leaves the phone only when the person uses a feature:**

| Feature | Where to | What is sent |
|---|---|---|
| Word Finder, English (and Spanish) | Datamuse (`api.datamuse.com`) | The word, plus up to 5 theme words if set (Spanish: a spelling pattern) |
| Word Finder, Hebrew | Our server → Anthropic (Claude) and Dicta | The word and theme words. Our server keeps an anonymous shared cache of results (word → suggestions, no person or IP attached) |
| Magpie (borrowed words) | Gutendex / Project Gutenberg (English), our server → Ben-Yehuda Project (Hebrew) | Which page of which public-domain book; loads a book cover image. Starts when the Magpie screen first opens |
| SongNook Send (making a link) | Our server, `send.songnook.app` (Cloudflare) | What the person picked: audio clips, or a whole sketch as one package (which can carry its lyrics, notes, chords and pins), file names, optional title, sender name and message |
| Opening a Send link | Our server | Nothing about the person; downloads the parcel |
| Feedback / diagnostics | The person's own mail app | Only if they choose to: the crash log, the save journal, app and OS version |

**Our servers:**
- Send keeps a parcel **7 days**, then deletes files and details. Abandoned uploads go
  within a day. It counts downloads per file, never who downloaded. There is no button
  to delete a link early; email does it. Abuse reports: a Report link on the recipient
  page (email).
- Send, the Hebrew word server and the Magpie server use the requester's **IP address
  for rate limits only**: counters that expire within about 2 hours, no logs of who did
  what.
- The Send recipient web page loads its fonts from Google Fonts (so the recipient's
  browser contacts Google). See D4.

**Stays on the phone:**
- The library (SQLite + audio files), settings, word lookup cache.
- A local crash log (last 20) and save journal (last 400 saves): never sent unless shared.
- The free-month record (when the month began) in the phone's secure storage (Keychain on
  iOS), deliberately kept through reinstall and Erase everything, so the month can't be
  restarted. Never sent.
- **Device backups:** iCloud backup (iOS) and Google's Android backup include the library
  by default. We don't see these; Apple and Google hold them.

**Permissions:**
- Microphone (recording, tuner).
- Notifications (the recording / playback notification that keeps a take going with the
  screen locked).
- Photos picker (iOS: choosing a video to take its sound; no library access is granted, the
  system picker hands over one file). Video never leaves the phone; only its sound is kept.
  The same picker hands over one photo for an idea (2026-12-26) or a collection's cover (2026-12-29). It stays on the phone, in
  backups and in what the person chooses to send; its location is not kept.
- Location, while in use (2026-12-28; NOT released, needs new store builds): only if the person
  turns on Places. One reading as a recording starts; the phone's own service (Apple's or
  Google's) turns it into a neighborhood's name, and only the name is kept. We never receive
  it, and it is left out of Send, shares and archives. The policy's
  Location line is live (founder approved, 2026-12-28). Draft store answers: end of §4.
- Face ID / fingerprint: only to confirm Erase everything.
- Android: Bluetooth and USB (to use external microphones and interfaces), foreground
  services of type microphone and media playback, storage access for the file picker.
- iOS also carries an unused **camera** description from the image picker plugin. See D2.

---

## 2. Decisions (all eight: the recommendation, founder 2026-10-25)

Each is "fix the app" or "say it in the policy".

- **D1. RevenueCat before Pro exists.** It contacts RevenueCat on every launch today though
  nothing is for sale. **Recommend: start it only once the paywall is live** (one line in
  `initBilling`, ships by OTA). The policy still describes purchases, for when Pro opens.
- **D2. Unused camera permission text (iOS).** **Recommend: remove it** (image-picker plugin
  `cameraPermission: false`; needs the next store build). Otherwise reviewers may ask why.
- **D3. Advertising ID (Android).** RevenueCat's Android library may pull in Google's
  advertising-ID permission. **Recommend: block it** (`blockedPermissions` +=
  `com.google.android.gms.permission.AD_ID`, next store build), then answer Play's
  "Advertising ID: No".
- **D4. Google Fonts on the Send page.** **Recommend: serve the fonts from our own server**
  (a small server deploy), so a recipient's browser talks only to us. Otherwise disclose.
- **D5. Search words in the privacy labels.** Words typed into the Word Finder go to
  Datamuse / Anthropic / Dicta, and our Hebrew cache keeps word → results with no person
  attached. In August we called this "not collection". Apple and Google count third
  parties too, and Datamuse's own logging is outside our control. **Recommend: declare it
  honestly** as Search history, not linked to the person, for app functionality. It adds
  one line to the label and removes any doubt.
- **D6. The install and device IDs.** Expo's update check sends a random install ID;
  RevenueCat sends Apple's per-app device ID. **Recommend: declare** "Device ID / Device or
  other IDs", not linked, app functionality, no tracking. (Many apps skip this; we said we
  would be honest.)
- **D7. Target audience on Play.** **Recommend: 13 and over.** Teen songwriters are real
  users; under-13 puts the app in Google's Families program, with much stricter rules. (If
  you prefer the simplest path, 18 and over.)
- **D8. Device backups and the free-month record.** **Recommend: keep both, and say so.**
  Backups protect people's work; the month record stops reinstall loops. Both are
  disclosed below.

---

## 3. Privacy policy and terms

Published 2026-10-25: `docs/privacy-policy.md` and `docs/terms-of-use.md` are the text,
built into the Send Worker (`npm run build:legal`) and served at songnook.app/privacy and
/terms. Edit those files, never a copy here.

---

## 4. The privacy labels (same facts, each store's words)

**Apple: App Privacy** (all items: Not linked to you · Not used for tracking · App
Functionality)
- Purchases → **Purchase History**
- Identifiers → **Device ID** (D6)
- User Content → **Audio Data**, **Other User Content** (titles, lyrics and notes in a
  sent sketch, sender name, message)
- Search History → **Search History** (D5)
- "Data Used to Track You": **None**.

**Google: Data safety**
- Collects data: **Yes**. Shares data: **No** (Expo, RevenueCat, Cloudflare, Datamuse,
  Anthropic, Dicta act as service providers). Encrypted in transit: **Yes**. Account
  deletion: no accounts.
- Financial info → **Purchase history**: optional (only if Pro is bought), App
  functionality.
- Device or other IDs: **required** (the update check runs for everyone), App
  functionality.
- Audio → **Voice or sound recordings**, **Music files**: optional (only when sending),
  App functionality, deleted after 7 days.
- Files and docs: optional (a sent sketch package), App functionality.
- App activity → **In-app search history**: optional (Word Finder), App functionality.
- Other user-generated content (title, name, message, lyrics in a sketch): optional, App
  functionality.
- Deletion: parcels delete themselves after 7 days; by email sooner.
- **Advertising ID:** No (after D3).

**Location, for the first release that has Places** (checked against both stores' own pages
2026-12-28; founder said yes 2026-12-29, entered in Play's Data safety form with 1.0.4):
- **Apple:** no change, Location stays undeclared. Apple counts data as collected when we or
  a partner of ours can reach it; the name lookup is Apple's own service, and Apple says
  apps don't answer for data Apple collects.
- **Google:** declare Location → **Approximate** and **Precise** (the app asks for both
  permissions): collected, **optional**, App functionality. Google counts anything sent off
  the phone, even when it never reaches us, and the name lookup may go to Google. Leave
  "processed ephemerally" unticked: we can't vouch for how long Google's service keeps it.

**Play foreground services:** microphone ("continues a recording while the app is in the
background or the screen is locked") and media playback ("keeps playback and its lock-screen
controls going in the background").

---

## 5. Ratings and audience

- **Apple age rating:** answer No to violence, mature themes, gambling, unrestricted web
  access. "User-generated content" / sharing: **Yes**, narrowly: people send their own
  recordings by private expiring link; no public feed, search, chat or profiles; a Report
  link. Let the console compute the rating; expect 4+ or 9+.
- **Google (IARC):** category **"All other app types"**. Users interact / share content: **Yes** (private links only). Expect
  "Everyone", possibly with a "Users interact" note.
- **Play target audience:** **13 and over** (D7). Not designed for children.
- **Ads:** No ads (both stores).
- **App access (Play):** everything usable with no login; no credentials needed.
- **Government / financial / health / news / dating apps:** No.

---

## 6. Store description (one voice, both stores)

**2026-11-23, NEW CURRENT COPY for 1.0.3 (founder, written together line by line).** The
founder dropped the feature-list description: "short and sweet", say what SongNook lets
you do and let people find the rest inside. Niche (founder): **songwriters and working
musicians; writing and developing songs (point of creation, before the DAW) and
rehearsing the set.** The subtitle and the Play short description are the same line on
both stores; the description does not repeat it. The Pro paragraph names every Pro
feature the description mentions (Apple 2.3.2); layers are not mentioned, so not listed.
Apple appends the same subscription paragraph as before (below, per language in
`store-listing-translations.md`). Everything under this entry is the history it replaces.

- **Apple subtitle = Play short description:** `A quiet corner for your songs` (29)
- **Apple promotional text:** `New: record in stereo with your phone's own mics, and fix how a clip sounds in one tap.` (founder kept; what's new, changes without review)
- **Apple keywords (100), 2026-11-23:** `songwriting,songwriter,rehearsal,practice,lyrics,chords,voice memo,stereo recorder,setlist,demo,band` (adds rehearsal, practice, band, stereo; drops tuner, metronome, song ideas). Other languages in `store-listing-translations.md`.
- **Screenshots:** kept as they are (founder: new captions are "too much"). **songnook.app:** later.
- **1.0.3 store builds, 2026-11-23 (from 5f46924d, runtime 1.0.3):** iOS build 35 (.ipa on
  EAS, not uploaded to App Store Connect), Android versionCode 22 (.aab on EAS, founder uploads
  by hand). Builds 34 / 21 failed (audio-studio patch, fixed in 5f46924d). Not submitted.
- **Consoles, 2026-11-23:** Apple 1.0.3 version created, build 35 attached, description /
  promo / What's new / keywords saved in en-US, de, he, pt-BR, es-MX, es-ES; subtitle (App
  Information) "A quiet corner for your songs" in all six; manual release. Play: production
  release 22 (1.0.3) drafted with notes in six languages; default listing short + full
  description saved as draft in six languages. Apple warned (ITMS-90725) that from April 2027
  uploads must be built with the iOS 27 SDK (Xcode 27): move the EAS iOS image before then.
- **1.0.3 SUBMITTED 2026-11-23 (founder: "Submit"):** Apple: Waiting for Review, manual release
  (founder presses Release). Google: 13 changes in review (release 22 at 100% + short and full
  description in six listings); managed publishing off, so it goes live on approval. Google's
  pre-review check flagged `android.hardware.screen.portrait` as a required feature (the app is
  portrait-only since 1.0.0, `app.json` orientation); device reach unchanged from 1.0.2 (0 lost),
  so it was ignored ("publishing is more critical"). If wanted later: mark the feature
  `required="false"` in the manifest via a config plugin.
- **1.0.3 RELEASED 2026-11-24.** Apple: approved, the founder pressed Release. Google: went
  live on approval the same day (Play Console: production active, latest release 22 (1.0.3),
  "Last published on November 24, 2026", nothing left in review). No over-the-air update exists
  for runtime 1.0.3 yet, so phones run the reviewed builds. The iPhone build was never run on a
  real iPhone before release (simulator only; stereo unheard on iPhone).
- **Android 1.0.3 (versionCode 24; 23 was the failed build), 2026-11-25:** reinstall safety (Keep app data on
  uninstall; the return note through Google backup). First attempt (ea51d8d6) failed
  Android lint: the iPhone permission texts in `languages/*.json` reached Android as
  stray translations; they now sit under `"ios"` (96b8055f). Rebuilt as ec4df25a, FINISHED: https://expo.dev/artifacts/eas/7WWWzWwvB_YKOHYsf2HVHIOq7mrVdeYk84TJhVjPxsA.aab (founder uploads by hand).
  Play "What's new" (founder's wording, 2026-11-25): "Updates to automatic library
  backups." he: "עדכונים לגיבוי האוטומטי של הספרייה." es (419 + ES): "Actualizaciones
  de las copias automáticas de la biblioteca." de: "Aktualisierungen bei den
  automatischen Bibliotheks-Backups." pt-BR: "Atualizações nos backups automáticos da
  biblioteca."
- **1.0.4 store builds, 2026-12-26 (from 9ed1ae51, runtime 1.0.4, its own update channel):**
  Bluetooth and background playback fixes (no call mode outside a Bluetooth-mic take; a
  system pause stops the pitch engine; headphones out pauses; music-player audio focus so
  SongNook never plays over another app; interruptions on iPhone). iOS build 36 (.ipa on EAS,
  upload to App Store Connect scheduled, EAS submission cefe4d50). Android versionCode 25:
  https://expo.dev/artifacts/eas/agr-uc3prXHXjrNbd4UY_eq6r2MFA_jpr25RuXDenuI.aab
  **Not run on a real phone before release (founder: "I dont want to test lets just publish").**
  What's new, both stores (founder's wording, 2026-12-26): "Bluetooth and background
  playback fixes." he: "תיקונים ל-Bluetooth ולהשמעה ברקע." es (419 + ES): "Correcciones
  de Bluetooth y de la reproducción en segundo plano." de: "Fehlerbehebungen für Bluetooth
  und die Wiedergabe im Hintergrund." pt-BR: "Correções de Bluetooth e da reprodução em
  segundo plano." Not yet submitted in either console.
- **1.0.4 as submitted, 2026-12-29 (from c20a4dcb; every earlier 1.0.4 build is superseded):**
  iOS build 39 (EAS f6ddd06a), Android versionCode 28 (EAS 7df2c9e7). Adds the organizing
  work: Table sort, Sort by ear, covers, sketch photos, Places, View all, Unheard, the new
  Activity grid, and one free try of Table sort / Sort by ear after the free month. Apple
  releases automatically on approval (founder, 2026-12-29); Play goes live on approval.
  Tested in the iPhone simulator only, not on a real phone or on Android.
  Apple: submitted 2026-12-29, "Waiting for Review". Google: 28 (1.0.4) at 100%, all
  countries, sent 2026-12-30 with the Data safety (location) change; PUBLISHED the same day.
- **1.0.4 RELEASED on Apple 2026-12-31 (00:56 Israel time).** Approved and live by itself; the
  store lookup shows 1.0.4 in the US, UK, Israel and Germany. Over-the-air updates up to
  2a0e8197 were already waiting for runtime 1.0.4. The sideways Table on iPhone still needs a
  new store build.
- **1.0.4 second pass, 2026-12-26 (founder: "Fix all", so builds 36 / 25 are superseded):**
  a play from the card or a headset resumes the pitch engine natively (only what the
  system itself paused); the song comes back after a call on iPhone; Android asks for the
  card when playback starts in the background; a headset's next / previous walks the
  collection's cards or a sketch's takes while a card preview plays; the card's artwork
  takes the workspace's colour; "Keep together" now makes the NEW take the sketch's primary
  (replaces the 2026-11-30 rule); `android.hardware.screen.portrait` declared optional
  (ends the Play pre-review warning).
  Founder uploaded vc 24 (2026-11-25, "take it from here"): production release 24 (1.0.3)
  added from the library, notes in all six listings, 100% rollout, all countries, device
  reach unchanged; sent for review (managed publishing off, so it goes live on approval).
  APPROVED and PUBLISHED the same day: Publishing overview reads "Last published on
  November 25, 2026", notification "App update published" (checked 2026-11-25 evening).

```
SongNook is for songwriters and working musicians, to write and develop songs and rehearse the set.

Record when inspiration hits, now in stereo. Organize your ideas however you like, with every take and every lyric draft saved together. It brings back old ideas you'd otherwise have forgotten about, and writing tools are there when a line won't come. When a song is ready, export it lined up to the beat for your DAW.

Rehearsing? Slow down the hard part, loop it, and mark up the song until it's in your hands. Share the set with your band, lyrics, chords, notes and all.

No account and no ads. Your songs stay on your phone and are never used to train AI.

SongNook Pro, free for your first month: practice tools (slow down, change key, loops that speed up as you go), writing tools (rhymes, synonyms and writing games), stage charts (transpose, capo, setlists), unlimited sharing, and studio export.
```

---


This is the founder-approved copy, live in both consoles since 2026-10-25. Three SHARE lines (sealed Send, Export for your DAW, Send from a computer) approved 2026-11-09. The two stores
differ only where marked.

**2026-11-14 (founder, before pressing Release):** new opening line ("A quiet corner for
songwriting and practice…", no feature names in it), and the PRO paragraph now names what
Pro adds, since the split changed that day (Apple 2.3.2: say which features need a
purchase). Lyric Spark reads "writing exercises", as on the Pro page. Apple locks the
description of an approved version, so v1.0.0 shipped with the old text; the new one goes
in with the next iOS version. Play took it the same day: English plus
es-419, es-ES, de-DE, pt-BR and iw-IL sent for review 2026-11-14. Apple also locks the
promotional text until Release; change it right after. Translations: `store-listing-translations.md`.

**2026-11-15 (founder):** rewritten to match songnook.app: the same four steps (catch it,
write it, finish it, never lose it), then the band, practice, backup, and Pro as five
benefit groups (each still naming its features, for Apple 2.3.2). Features are described,
not named (founder: "no one knows what we are talking about"); SongNook Send is introduced
by what it does against a bare audio file. Play: all six listings sent for review
2026-11-15. Apple: rides along with the next version after 1.0.1 (1.0.1 went to review
with the 2026-11-14 text). Same day: REHEARSE became PRACTICE and opens
with learning other people's songs (founder: "part of it is learning other peoples music").

**2026-11-16 (founder, with 1.0.2):** the quiet-corner line is said once per store: the Play
short description and the Apple subtitle keep it; the description now opens on what it
holds (every idea, take, lyric and chart, voice memo to finished song), so nothing on
either page repeats it or "write, finish, learn the set". Apple's promotional text stays
on organization and the band. What's new for 1.0.2 below; all five languages in
`store-listing-translations.md`. Screenshots now localized per language (§ Screenshots).

- **Name:** SongNook
- **Tagline (both stores, the intro screen and the feature graphic):** A quiet corner to finish songs.
- **Apple subtitle (30):** `A quiet corner to finish songs`
- **Play short description (80):** `A quiet corner for songwriting and practice. Never lose a gem.` (61; founder 2026-11-16. Was `A quiet corner for songwriting and practice. Write, finish, learn the set.` (2026-11-15); before that `A quiet corner to finish songs. Record, organize, rehearse, never lose a gem.`)
- **Apple promotional text (170):** `Hundreds of voice memos, finally in order. Sort ideas into collections, find any one in seconds, and turn it into a song. Then send it to your band, ready to play.` (163; 2026-11-15, founder picked: organization first, then the band. Replaced the 2026-11-14 line, which repeated the description's opening right above it. Promotional text changes any time, no new version.)
- **Apple keywords (100):** `songwriting,songwriter,lyrics,chords,voice memo,recorder,song ideas,setlist,tuner,metronome,demo`
- **Categories:** Apple: Music, then Productivity.
- **Links:** support https://songnook.app/privacy#contact · marketing https://songnook.app

**Full description.** Play uses this text as is. Apple changes the backup line to
"Files, iCloud Drive or wherever you keep things", because Apple doesn't allow naming
other platforms. Apple also appends the subscription paragraph below.

```
For songwriters and working musicians: every idea, take, lyric and chord chart in one place, from the first voice memo to the finished song. No account, no ads.

Your songs stay on your phone. We never see them, and they are never used to train AI.

CATCH IT
• Record the moment inspiration hits, in one tap
• Bring in voice memos, audio files, or the sound from a video
• Keep it organized your way, with collections, tags and search

WRITE IT
• Lyrics and chords side by side, every draft kept
• Rhymes and synonyms as you write
• Writing games to break writer's block. Every word is yours.

FINISH IT
• Every take of a song together, with version history for recordings and lyrics
• Record a harmony or another part on top, and play any part on its own

NEVER LOSE IT
• Old gems come back to you: unfinished songs and ideas you forgot
• Set one aside to come back to, or look back at what you made any week, any year

FOR THE BAND
• SongNook Send gives your band the whole song, not a bare audio file: the recording with its lyrics, chords, sections, marked moments and notes, by private link
• Receive the setlist ready to learn
• Only people with the link can open it, not even SongNook
• Setlists and chord charts for the stage, with a reader that scrolls as you play

PRACTICE
• Slow down the tricky parts, change the key, and loop a passage until it's in your hands
• Mark the verse and chorus, and pin the moments that matter
• A tuner, and a metronome with practice patterns: accent or silence any beat

BACKUP AND EXPORT
• Back up and export to Files, iCloud Drive or Google Drive
• Take your ideas into Logic, Ableton and other recording apps

PRO
Your first month includes every tool, free, no card needed. After that, recording, writing, organizing and sharing your songs stay free. SongNook Pro adds:
• Practice tools: speed, pitch, and loops that build up speed
• Gig-ready charts: transpose, capo, setlists, chart books and PDFs
• Writing help: rhymes and synonyms, and unlimited writing games (one free try of each)
• Unlimited sharing: SongNook Send links (one a month free) and workspaces (two free)
• Up to 8 parts on one take (one free)
• Studio export, lined up to the beat
```

**What's new, 1.0.2 (both stores, ≤ 500 for Play):**

```
New in the metronome: practice patterns. Build up to four bars, accent or silence any beat or sub-beat, and turn on a screen flash to see the beat from across the room.
```

**What's new, 1.0.4 (both stores; founder picked "Short", 2026-12-29; other languages in
store-listing-translations.md):**

```
New ways to organize your ideas: Table sort, Sort by ear, collection covers and sketch photos. Plus Bluetooth and background playback fixes.
```

**What's new, 1.0.3 (both stores; founder approved 2026-11-23):**

```
Record in stereo with your phone's own mics, free. Fix how a clip sounds in one tap, or shape the lows, mids and highs yourself. And a new metronome practice where beats drop out at random, to work on your internal rhythm.
```

```he
הקלטה בסטריאו עם המיקרופונים של הטלפון, בחינם. תיקון הצליל של קטע בהקשה אחת, או עיצוב הנמוכים, האמצע והגבוהים בעצמכם. ותרגול חדש במטרונום שבו פעמות נעלמות באקראי, כדי לעבוד על תחושת הקצב הפנימית.
```

```es
Graba en estéreo con los micrófonos del teléfono, gratis. Corrige el sonido de un clip con un toque, o ajusta tú los graves, medios y agudos. Y una nueva práctica con metrónomo en la que algunos pulsos desaparecen al azar, para trabajar tu ritmo interno.
```

```de
Nimm in Stereo mit den Mikrofonen deines Telefons auf, kostenlos. Korrigiere den Klang eines Clips mit einem Tipp, oder forme Tiefen, Mitten und Höhen selbst. Und eine neue Metronom-Übung, bei der Schläge zufällig wegfallen, um an deinem inneren Rhythmus zu arbeiten.
```

```pt
Grave em estéreo com os microfones do telefone, de graça. Corrija o som de um clipe com um toque, ou molde você mesmo graves, médios e agudos. E uma nova prática com metrônomo em que batidas somem ao acaso, para trabalhar seu ritmo interno.
```

**Apple only, appended (required for auto-renewing Pro):**

```
SongNook Pro is available as a yearly or monthly subscription, or a one-time lifetime purchase. Subscriptions renew automatically unless cancelled at least 24 hours before the end of the period; manage or cancel them in your App Store account settings.
Terms of Use: https://songnook.app/terms
Privacy Policy: https://songnook.app/privacy
```

**Writing rules the founder set:**
- Describe only what users do. Leave out crash safety, settings and other non-features.
- Describe a feature by what it does; our own names mean nothing to someone who hasn't
  used SongNook (2026-11-15). SongNook Send is the one name kept, introduced by what it does.
- Package similar features as a benefit ("Practice tools"), not a list of every control.
- Don't list languages.
- No marketing flourishes.

**Graphics:** see `docs/store-assets/`. Render them with `npm run brand:render`.

**Screenshots (founder approved 2026-11-09):** eight real screens from a demo library, each with
a caption on paper above it. Apple: `apple/screenshots`, 1320×2868 (6.9"). Play: `play/screenshots`,
1080×2160 (Play allows at most 2:1). Both stores show the whole screen (Play first, Apple on 2026-11-14 after the founder saw
the live page cut the record button in half); Apple's new set goes up with the next iOS
version. Re-cut with `scripts/store/compose-screenshots.py` from
`raw/`; restage the library with the dev-only "Store library (dev)" collection menu row.
In the consoles 2026-11-10: App Store Connect has the eight saved on the version page (its slot now
takes 6.1"/6.3", so they went up resized to 1206×2622) with the three SHARE lines; Play has them
plus the lines saved as a DRAFT on the default listing, not yet sent for review.

| # | Screen | Caption |
|---|---|---|
| 1 | Recorder, mid-take | Catch it before it's gone / Tap once and you're recording. |
| 2 | Harbor Lights sketch, versions unfolded | Every idea grows into a song / Takes, versions and side ideas in one sketch. |
| 3 | Lyrics with chords | Lyrics and chords, every draft kept / Write, chart and transpose in one place. |
| 4 | Player: sections, pin, layer, chorus loop, 0.75×, +2 st | Learn it, then layer it / Loop the hard part, slow it down, add another part. (2026-11-14) |
| 5 | Borrowed Words page with phrases marked | Stuck on a line? / Lyric Spark: writing exercises to get past the block. (2026-11-14) |
| 6 | Album demos collection | Get organized / Workspaces and collections for every project. |
| 7 | Revisit | Old ideas, new life / Revisit brings back the ones you forgot. (2026-11-16: was "Never lose a gem", now the Play short description's) |
| 8 | A received sketch in the player: marks, layer, lyrics, chart, the sender's note | Send the song, not just the audio / Lyrics, chords, notes and marks go with it. |

**Translations:** all five languages are in both consoles (`store-listing-translations.md`).

**1.0.2 submitted 2026-11-16 (founder: "yes submit 1.0.2 now, go ahead with all of it"):**
- **Apple:** version 1.0.2, build 32. Description, promotional text and What's new are in all six
  localizations. English carries the re-cut set (7 = "Old ideas, new life") and Hebrew its own
  set, both at 1206×2622. The other languages use the English set. Release is manual, so the
  founder presses Release after approval.
- **Play:** production release 19 (1.0.2) at 100%, with notes in six languages, sent together
  with the listing text for all six listings and the Hebrew phone screenshots (iw-IL). The
  AI-asset declaration is "Don't label" (real captures, captions drawn by the script).
  Managed publishing is off, so Play goes live as soon as Google approves.
- **Screenshots:** Hebrew captured on a Hebrew clone of the Store 6.9 sim (`raw/he/`) and
  composed with `STORE_LANG=he`. Spanish, German and Portuguese still show the English set.
- **Hebrew re-cut, same day (founder: "we should be using HEBREW in the actual content"):** the
  dev store library stages in Hebrew in the Hebrew app (`src/dev/storeLibraryHebrew.ts`), so
  every title, note, lyric, collection, workspace, book and sender in the Hebrew shots is
  Hebrew. Apple: 1.0.2 pulled from review, Hebrew set swapped, resubmitted (manual release
  kept). Play: the iw-IL phone set is replaced and sent with the 1.0.2 review, which the
  founder chose to restart for it ("yes to now do it"). songnook.app's Hebrew
  page carries the six new screens (`public/screens/he/`, deployed 6c4e82ac).
- **Apple approved 1.0.2, 2026-11-17** (email "Review of your SongNook (iOS) submission is
  complete", submission 421b1379). Manual release: live once the founder presses Release.

- **2026-11-23: 1.0.2 released on Apple by the founder.** 1.0.3 gets its own update channel
  version (`runtimeVersion` 1.0.3 in app.json; every earlier store build is 1.0.0), so an
  over-the-air update from main reaches 1.0.3 phones only. A JS fix for phones still on 1.0.x
  must be published from a branch at the 1.0.2 version commit (`fe65b5c5`) with runtime 1.0.0.

---

## 7. Terms of use: what has to change

`docs/terms-of-use.md` still says SongNook and Send are "free of charge". It needs a
**SongNook Pro** section:
- Pro is sold through the App Store or Google Play, at the price shown in the app before
  buying; payment, renewal, cancellation and refunds are handled by the store.
- Subscriptions renew automatically until cancelled in the store's account settings.
- The free month: every Pro tool for 30 days, once per device; when it ends nothing made
  with Pro is lost; you can keep using what's free.
- Restore purchases from Settings.
- Send: free for 3 links a month; unlimited with Pro. (Receiving is always free.)
- Word games: three free tries of each game; unlimited with Pro.
- The "No warranty" liability cap stays "the amount you paid", which now can be non-zero.

---

## 8. Next steps once approved

1. Code: D1 (OTA), D2 + D3 (next store build), D4 (server deploy).
2. Publish the new privacy policy and terms at songnook.app (`npm run build:legal` + Send
   Worker deploy with `--config`).
3. Fill Play Console App content from sections 4–5; Apple App Privacy from section 4.
4. Store listings from section 6 (en, then he and es).
5. Screenshots and the Play feature graphic.
