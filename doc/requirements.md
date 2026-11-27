# LoopPlayer — Requirements

| | |
|---|---|
| **Document** | `doc/requirements.md` |
| **Status** | As-is baseline — reverse-engineered from the implemented code; updated for the resolved observations OBS-01 … OBS-14 (decision by the product owner: all findings improved) |
| **Version** | 1.0.0 (matches `package.json`) |
| **Last updated** | 2026-11-27 |
| **Related documents** | `doc/architecture.md` (system architecture, v1.0.0) and `doc/design.md` (code-level design, v1.0.0) — both exist and are kept in sync with this document. |

---

## 1. Purpose and scope

LoopPlayer is a single-page, browser-based **audio looping PWA for musicians** with a
**German-language UI**. A user loads an audio file, marks a loop range ("Bereich") and
point-of-interest markers on the waveform, adjusts playback speed and an optional
pre-play wait countdown, and can save/restore this setup as a JSON session file. The
session file optionally embeds the audio itself, making it self-contained. The app is
installable and usable offline after the first visit; all user data (audio, regions,
markers, settings) is stored locally in the browser.

The migrated codebase is **TypeScript built with Vite 7** (entry `src/main.ts`,
bundled app code, strict type checking as a build gate). All third-party CSS
(including Bootstrap and Bootstrap Icons) is bundled via npm dependencies — the app
loads no assets from a CDN.

**In scope of this document:** audio file loading & persistence, waveform display,
playback & looping, play region management, markers, playback speed, wait-time
countdown, session export/import (optionally self-contained with audio), session file
and unsaved-change indicators, PWA/offline
behavior, UI/i18n (German), privacy notice, keyboard shortcuts, dialog-based
user prompts, and
build/type-safety/test/CI expectations.

**Out of scope:** multi-track or multi-file management, audio editing/effects,
backend/server storage, user accounts, and i18n beyond German.

## 2. Conventions

- **Identifiers:** `FR-nnn` for functional, `NFR-nnn` for non-functional,
  `OBS-nn` for observations. All observations from the 1.0.0 review have been
  resolved and are documented in section 8 ("Resolved findings").
- **Priorities:** `Must` = essential to the core looping workflow;
  `Should` = important but degradable; `Could` = nice to have.
  All currently implemented requirements are treated as at least `Should`.
- **Owner:** all requirements are owned by the project maintainer (solo project).
- **Trace:** each requirement references the file(s) and line numbers that implement
  it (line numbers valid as of 2026-10-17 after the OBS resolutions; re-verify after
  refactors).
- **Shared dependencies** (stated once, apply throughout): `wavesurfer.js` 7 with its
  Regions plugin, Bootstrap CSS + Bootstrap Icons CSS bundled as npm dependencies
  (`package.json:15-16`), browser `localStorage`, browser `IndexedDB`, Service
  Worker API.
- **Shared state model:** the persisted state shape is
  `{ File, PlayRegion, Markers, PlaybackSpeed, WaitTime }`
  (`src/types.ts:55-61`, `src/DataModel.ts:26-34`). Session files additionally
  contain an optional top-level `Audio` key (base64 data URL) when the audio was
  stored at export time (`src/DataModel.ts:496-517`). `SessionImportMode`
  (`src/types.ts:71`) selects between a full import and applying settings only.
  Session *tracking* metadata (file name plus a baseline snapshot of the five
  state fields) is stored separately under the `localStorage` key
  `loopPlayerSession` and is never part of an exported session file
  (FR-052/FR-053).

## 3. System overview

- **Entry & wiring:** `src/main.ts` resolves all required DOM elements (fail-fast),
  applies the persisted speed/wait time to the controls before player creation
  (`src/main.ts:39-49`), assembles a `GuiElements` record, starts the app via
  `Context.createLoopPlayer()`, and registers the service worker including the
  update notification (`src/main.ts:57-87,114`).
- **Context:** `src/Context.ts` lazily creates the shared singletons — the WaveSurfer
  instance, the RegionsManager, and the DataModel.
- **LoopPlayer:** `src/LoopPlayer.ts` is the main controller (GUI + WaveSurfer event
  wiring, audio loading with object-URL/error handling, region looping, speed/wait-time
  handling, keyboard shortcuts, session import/export trigger).
- **RegionsManager:** `src/RegionsManager.ts` manages the play region and markers on
  the waveform and persists changes via the DataModel.
- **DataModel:** `src/DataModel.ts` holds application state, normalizes persisted and
  imported state through a private field-by-field normalizer, persists state to
  `localStorage` (key `loopPlayer`) and the audio blob to IndexedDB
  (`loopPlayerDb` / store `audioFiles` / key `currentAudio`), and implements JSON
  session export/import (optionally self-contained with embedded audio) with a
  full or settings-only import mode.
- **Helpers:** `src/utils.ts` contains the pure formatting/clamping helpers
  (`formatTime`, `clampSpeed`, `clampWaitTime`); `src/dialogs.ts` contains the
  accessible native `<dialog>`-based prompt/message/choice helpers (`askText`,
  `showMessage`, `askChoice`) replacing `window.prompt()`/`window.alert()`.
- **Static assets:** `index.html` (German UI), `public/sw.js` (service worker),
  `public/manifest.webmanifest` (PWA manifest), `public/region-handle.css`.
- **Tooling:** Vite 7 (`vite.config.ts`), strict TypeScript (`tsconfig.json`),
  scripts in `package.json` (`dev`, `build` = `tsc --noEmit && vite build`,
  `preview`, `typecheck`, `format`, `test` = `vitest run`), tests with Vitest +
  happy-dom (`src/*.test.ts`), Forgejo CI (`.forgejo/workflows/ci.yml`).

---

## 4. Functional requirements

### A. Audio file loading & persistence

#### FR-001 — Audio file selection and loading
**Priority:** Must · **Trace:** `index.html:112`, `src/LoopPlayer.ts:52-55,124-145,155-178`

The user can select a local audio file via a file input that offers audio files
(`accept="audio/*,.m4a,.mp3,.wav"`); the selected file is decoded and displayed on
the waveform without leaving the page.

**Acceptance criteria**
1. Selecting a supported audio file renders its waveform in the waveform container.
2. The file input accepts MP3, M4A and WAV files (via extension or MIME type).
3. After the file dialog is closed (with or without a selection), the input value is
   reset so selecting the same file again re-triggers the change event
   (`src/LoopPlayer.ts:144`).

#### FR-002 — Audio data persistence in IndexedDB
**Priority:** Must · **Trace:** `src/DataModel.ts:15-19,217-274,337-356`, `src/LoopPlayer.ts:130-137`

When a file is selected, its binary content is stored in IndexedDB under database
`loopPlayerDb` (version 1), object store `audioFiles`, key `currentAudio`, so it
survives page reloads.

**Acceptance criteria**
1. After selecting a file, the blob is readable from IndexedDB under `currentAudio`.
2. Loading another file overwrites the previously stored blob (exactly one audio file
   is retained).
3. IndexedDB errors reject the storing promise (no silent success).

#### FR-003 — File metadata persistence
**Priority:** Must · **Trace:** `src/DataModel.ts:115-135,337-356`, `src/types.ts:29-34`

The selected file's metadata (name, MIME type, size, lastModified) is stored as part
of the persisted state in `localStorage` under key `loopPlayer`. A missing/unknown
MIME type is stored as `audio/*`.

**Acceptance criteria**
1. After selecting a file, `File` in the persisted state contains the file's
   name, type, size and lastModified.
2. Metadata values that are not strings/numbers are normalized to the defaults
   `""`, `"audio/*"`, `0`, `0` respectively (`src/DataModel.ts:115-135`).

#### FR-004 — Automatic restore of the last audio file on startup
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:238-247`, `src/DataModel.ts:57-74,360-375`

On page load, the app restores persisted state from `localStorage` and, if both
stored metadata and stored blob exist, loads the previous audio file into the
waveform automatically.

**Acceptance criteria**
1. Reloading the page with a previously loaded file shows its waveform again without
   user interaction.
2. If no audio was ever stored (or the blob is missing), the app starts with no audio
   and shows the "no file loaded" text (see FR-005).

#### FR-005 — Loaded-file name display
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:155-178,238-247`, `index.html:113`

The name of the loaded file is displayed next to the file input (with
`aria-live="polite"`). When no file is loaded, the German placeholder
`Keine Datei geladen` is shown.

**Acceptance criteria**
1. After selecting or restoring a file, the displayed text equals the file name.
2. With no file loaded, the text is exactly `Keine Datei geladen`.
3. After a failed load (see FR-007) followed by a successful load, the label shows
   the newly loaded file's name again.
4. When a stored audio blob is restored without file metadata (audio-only session
   import per FR-036), the label shows `Gespeicherte Audiodatei` instead of
   `Keine Datei geladen` while the audio is restored and playable.

#### FR-006 — Loading a new file resets regions and markers
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:139-142`, `src/RegionsManager.ts:42-58`

Selecting a new audio file removes the existing play region and all markers, both
from the UI and from persisted state, so stale positions are not carried over.

**Acceptance criteria**
1. After loading a new file, no region and no markers are visible on the waveform.
2. The persisted state contains `PlayRegion: null` and `Markers: []`.

#### FR-007 — Object URL cleanup and load error feedback
**Priority:** Should · **Trace:** `src/LoopPlayer.ts:155-178`

Temporary blob object URLs created for playback are revoked once the audio has
finished loading — on the `ready` event **and** on the `error` event — to avoid
memory leaks. A decode failure additionally shows German feedback.

**Acceptance criteria**
1. After the waveform is ready, the object URL used for loading is revoked (no
   lingering references per loaded file).
2. If WaveSurfer emits `error` during loading, the object URL is revoked as well,
   the loaded-file label is set to `Fehler beim Laden der Audiodatei` and the error
   is logged via `console.warn`.
3. A successful later load resets the label to the new file name (see FR-005).

### B. Waveform display

#### FR-008 — Waveform rendering
**Priority:** Must · **Trace:** `src/Context.ts:40-49`, `index.html:14,121`

The audio waveform is rendered in the `#waveform` container, 100% width, ~128 px
high, using the app's color scheme (wave `#a0c4ff`, progress `#4361ee`).

**Acceptance criteria**
1. A loaded file shows a waveform with the specified two-tone coloring.
2. The waveform area spans the full content width and is scrollable/responsive
   (wavesurfer.js default behavior).

#### FR-009 — Click-to-seek with suppression inside regions/markers
**Priority:** Should · **Trace:** `src/RegionsManager.ts:174-179`

Clicking the waveform moves the playback cursor to the clicked position
(wavesurfer.js default). Clicking inside the play region or a marker does **not**
seek — the click event propagation is stopped by the region plugin handler.

**Acceptance criteria**
1. Clicking the waveform outside any region sets the playback position accordingly.
2. Clicking inside the blue play region or on a red marker does not change the
   playback position.

### C. Playback, looping & navigation

#### FR-010 — Play/pause toggle with button state
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:291-306,647-660`, `index.html:124-127`

A prominent play/pause button toggles audio playback. Its initial HTML label is
`Play` (matching the runtime labels). While playing it shows the pause icon
(`bi-pause-circle-fill`) with label `Pause`; while paused the play icon
(`bi-play-circle-fill`) with label `Play`.

**Acceptance criteria**
1. Clicking the button starts playback from the current position when paused.
2. Clicking the button while playing pauses playback at the current position.
3. The icon and label always reflect the actual playback state (also when playback
   stops programmatically, e.g. at track end — `src/LoopPlayer.ts:544-551`), and the
   initial HTML label matches the paused-state label `Play`.

#### FR-011 — Region looping: restart when the cursor reaches the region end
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:529-538,572-574`

While a play region exists and audio is playing, playback restarts at the region
start as soon as the cursor reaches the region end — the region loops continuously.

**Acceptance criteria**
1. With an active region and playback started inside it, the audio plays from region
   start, wraps to region start on reaching region end, and repeats indefinitely.
2. Without an active region, playback proceeds to the end of the track normally.

#### FR-012 — Loop restart on natural track finish
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:544-551`

If a play region exists when playback finishes naturally (e.g. region end == track
end), region playback restarts instead of staying stopped.

**Acceptance criteria**
1. With an active region, the `finish` event triggers playback from the region start.
2. Without an active region, track end leaves the player stopped and resets the
   button state to `Play`.

#### FR-013 — Region-aware playback start
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:629-640`

When playback is started (button or countdown expiry) and the current cursor lies
inside the play region (`start <= pos < end`), playback is started as region
playback; otherwise playback starts from the current position over the whole track.

**Acceptance criteria**
1. Cursor inside the region → playback loops within the region.
2. Cursor outside the region (before or after it) → normal playback from that
   position, with FR-011 applying once the cursor enters/reaches the region end.

#### FR-014 — Jump to start
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:313-326`, `index.html:140-143`

The `Zum Anfang` button moves the cursor to the region start if a play region
exists, otherwise to position 0. If audio is currently playing, playback continues
(region playback if a region exists).

**Acceptance criteria**
1. With a region: cursor jumps to region start; a running playback resumes inside
   the region (loop continues).
2. Without a region: cursor jumps to 0; a running playback resumes from 0.
3. While paused, the cursor moves but playback does not start.

### D. Play region management

#### FR-015 — Create a play region around the current position
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:340-355`, `index.html:128-131`

The `Bereich hinzufügen` button creates a play region spanning from 1 second before
to 2 seconds after the current playback position, clamped to `[0, duration]`.

**Acceptance criteria**
1. At position `t` (with `t ≥ 1` and `t + 2 ≤ duration`), the region is
   `[t-1, t+2]`.
2. Near the track start/end the region is clamped (never negative start, never end
   beyond duration).

#### FR-016 — Guard when no audio is loaded
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:341-344,363-366`, `src/dialogs.ts:129-140`

If the user presses `Bereich hinzufügen` or `Marker setzen` while no audio is loaded
(duration ≤ 0), the app shows the German message `Bitte lade zuerst eine Audiodatei`
in an accessible modal dialog (native `<dialog>`) and makes no change.

**Acceptance criteria**
1. Without audio, both buttons produce the dialog message and no region/marker is
   created.

#### FR-017 — Single play region, reused on re-creation
**Priority:** Must · **Trace:** `src/RegionsManager.ts:91-113`

At most one play region exists. Pressing `Bereich hinzufügen` again moves/resizes
the existing region (via option update) instead of adding another one.

**Acceptance criteria**
1. Repeated button presses always result in exactly one blue region
   (`rgba(67,97,238,0.3)`).
2. The region's start/end reflect the most recent creation position.

#### FR-018 — Region manipulation and persistence
**Priority:** Must · **Trace:** `src/RegionsManager.ts:91-113,150-158,228-233`, `public/region-handle.css:1-10`

The play region is draggable and resizable via its handles; every change (creation,
drag, resize) is persisted to `localStorage` and reflected in the region info
display.

**Acceptance criteria**
1. Dragging the region body or its handles updates start/end visibly; the handles
   are enlarged (~40 px wide, dark background) for easier gripping
   (`public/region-handle.css:2-7`).
2. After any manipulation, the persisted state's `PlayRegion` equals the new
   `{Start, End}`.

#### FR-019 — Clear the play region
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:331-334`, `src/RegionsManager.ts:42-49,210-213`

The `Bereich löschen` button removes the play region from the waveform and clears
it from persisted state. Looping then no longer applies.

**Acceptance criteria**
1. After clearing, no region is visible, region info shows the empty-state text,
   and persisted `PlayRegion` is `null`.
2. Playback continues (or can start) without looping.

#### FR-020 — Region info display and time formatting
**Priority:** Must · **Trace:** `src/RegionsManager.ts:118-130`, `src/utils.ts:11-22`, `index.html:159-160`

The region info area shows the current region as
`Start: <mm:ss.mmm> | Ende: <mm:ss.mmm> | Dauer: <mm:ss.mmm>` (monospace-styled
values), or `Kein Bereich ausgewählt` when no region exists. Times are formatted as
`mm:ss.mmm` by the shared `formatTime` helper. The info element is announced with
`aria-live="polite"`.

**Acceptance criteria**
1. With a region, the info shows the three formatted values matching the region.
2. Without a region, the info shows exactly `Kein Bereich ausgewählt`.
3. The format for e.g. 75.5 s is `01:15.500`.

### E. Markers

#### FR-021 — Add a labeled marker at the current position
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:362-376`, `src/RegionsManager.ts:67-81`, `src/dialogs.ts:80-127`, `index.html:132-135`

The `Marker setzen` button opens an accessible modal text dialog (native
`<dialog>`, pre-filled with `Marker bei <formatted time>`) and places a marker at
the current playback position. Cancelling the dialog (Abbrechen button or Escape)
or submitting an empty/whitespace-only label adds **no** marker.

**Acceptance criteria**
1. Confirming the dialog places a marker at the current position with the entered
   label shown on the waveform.
2. Submitting an empty or whitespace-only label adds no marker.
3. Cancelling the dialog adds no marker.

#### FR-022 — Marker look and interaction
**Priority:** Must · **Trace:** `src/RegionsManager.ts:67-81`

Markers are zero-width vertical markers (start == end) rendered in red
(`rgba(255,0,0,0.5)`), draggable to reposition, not resizable, and their label text
is not directly editable (only via double-click rename, FR-023).

**Acceptance criteria**
1. A marker appears as a thin red handle at the given position.
2. Dragging a marker moves it; it cannot be stretched.

#### FR-023 — Rename a marker via double-click
**Priority:** Must · **Trace:** `src/RegionsManager.ts:185-205`, `src/dialogs.ts:80-127`

Double-clicking a marker opens the same modal text dialog to rename it; confirming
a non-empty label replaces the label and the change is persisted. Cancelling the
dialog (Abbrechen or Escape) or submitting an empty/whitespace-only value keeps the
existing label. Double-clicking the play region does nothing beyond suppressing
event propagation.

**Acceptance criteria**
1. Double-click + confirm with a non-empty value updates the displayed label and the
   persisted `Label`.
2. Double-click + cancel keeps the existing label unchanged.
3. Double-click + empty value keeps the existing label unchanged.
4. Double-click on the play region does not open a dialog.

#### FR-024 — Delete a marker by dragging it to the start
**Priority:** Must · **Trace:** `src/RegionsManager.ts:150-168`, `index.html:172-173`

Dragging a marker so that its position falls below 1% of the track duration removes
the marker from the waveform and from persisted state. Moving a marker anywhere else
re-persists its new position.

**Acceptance criteria**
1. Dragging a marker to the far left (< 1% of duration) deletes it.
2. Dragging a marker to any other position keeps it and persists the new `Time`.

#### FR-025 — Marker persistence and restore
**Priority:** Must · **Trace:** `src/RegionsManager.ts:236-245`, `src/LoopPlayer.ts:222-231`, `src/DataModel.ts:164-190`

Markers are persisted as `{Time, Label}` pairs and restored on audio-ready. Only
markers with `0 ≤ Time ≤ duration` are restored; out-of-range markers are dropped.
Persisted/imported marker lists are normalized on load/import (see NFR-006): only
entries with a finite-number `Time` and a string `Label` are kept.

**Acceptance criteria**
1. After reload (same audio), all persisted markers reappear at their positions
   with their labels.
2. A persisted marker whose time exceeds the (new) duration is not restored.
3. Persisted/imported marker entries of the wrong shape are dropped on
   load/import (never cast unchecked).

### F. Playback speed

#### FR-026 — Dual speed controls with sync and rate display
**Priority:** Must · **Trace:** `index.html:146-149`, `src/LoopPlayer.ts:383-472`

Playback speed is controlled by a range slider (0.5–2, step 0.05) **and** a number
input (same bounds/step); both stay in sync, and the effective rate is displayed as
`N.NNx` (e.g. `1.00x`) next to them. The visible label is associated with the
slider; the number input carries an `aria-label`.

**Acceptance criteria**
1. Moving the slider updates the number input and the `N.NNx` display and applies
   the rate to playback.
2. Typing a valid number updates slider, display and playback rate.
3. Committing (blur/Enter) the number input re-syncs everything and formats the
   input to two decimals.

#### FR-027 — Speed clamping and persistence
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:439-472`, `src/utils.ts:25-33`

The applied rate is clamped to `[0.5, 2]` via the shared `clampSpeed` helper; each
change is persisted (`PlaybackSpeed` in `localStorage`).

**Acceptance criteria**
1. Entering e.g. `5` results in an applied and displayed rate of `2.00x`; entering
   `0.1` yields `0.50x`.
2. The clamped value is what gets persisted.

#### FR-028 — Speed restore at startup and on audio ready
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:184-192`, `src/main.ts:39-49`

At startup, the persisted (clamped) speed is applied to the slider, number input and
`N.NNx` display **before** the player is created, so the UI never flashes the HTML
defaults. When audio becomes ready, the persisted speed is applied again (clamped to
`[0.5, 2]`) to playback and all speed controls; the restore does not re-persist the
value.

**Acceptance criteria**
1. After reload, the controls and effective rate match the previously persisted
   speed from the first frame onward (no `1.00x` flash for differing persisted
   speeds).
2. The HTML fallback value (`1.00x`) only applies when JavaScript is disabled.

#### FR-029 — Invalid speed input handling
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:398-410,417-431,448-450`

Non-numeric speed input is ignored while typing; committing a non-numeric value
resets the number input to the current slider value. A NaN rate passed to the apply
function is ignored entirely.

**Acceptance criteria**
1. Typing `abc` changes nothing.
2. Committing `abc` restores the input to the slider's current value.

### G. Wait time & countdown

#### FR-030 — Wait time setting and persistence
**Priority:** Must · **Trace:** `index.html:152-153`, `src/LoopPlayer.ts:479-487`, `src/utils.ts:36-43`

A numeric `Wartezeit (s)` input (declared range 0–10, step 1) defines the delay
between pressing play and the actual playback start. Changes are persisted clamped
to `[0, 10]` (`WaitTime` in `localStorage`) on input/change.

**Acceptance criteria**
1. Changing the wait time updates the persisted value, clamped to [0, 10].
2. Non-numeric input is not persisted.
3. Changing the wait time while a countdown is running cancels that countdown
   (timers cleared, countdown display cleared); playback is not started from the
   change handler (see FR-032).

#### FR-031 — Pre-play countdown
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:291-306,598-623`, `index.html:156`

Pressing play/pause while paused with a (clamped) wait time > 0 starts a countdown.
The display shows `Warte: <N>s` (N = whole seconds, rounded from the entered value)
and updates every second; when the countdown ends, the display is cleared and
playback starts respecting the region (FR-013). The countdown element is announced
with `aria-live="polite"`.

**Acceptance criteria**
1. With wait time 3, pressing play shows `Warte: 3s`, then `2s`, `1s`, and playback
   starts after ~3 s.
2. With wait time 0, playback starts immediately (no countdown display).
3. Countdown duration is `Math.round(waitTime)` seconds — fractional entries are
   rounded (whole-second support only; UI step stays 1).
4. The value used at play time is clamped to `[0, 10]` regardless of what was typed
   (e.g. `20` yields a 10-second countdown).

#### FR-032 — Countdown restart, cancel-on-change, and cancel semantics
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:291-306,479-487,598-623`, `index.html:156`

Pressing play/pause again while the countdown runs **restarts** the countdown from
the full duration (it does not cancel playback-start). If audio is actually playing,
pressing play/pause pauses it and cancels any running countdown timers and display.
Changing the wait-time value while a countdown is running cancels the countdown
(all timers cleared, display cleared) so the pending start timer can never fire
with an outdated setting; the change handler itself never starts playback.

**Acceptance criteria**
1. Pressing play twice with wait time 5 restarts the countdown to `Warte: 5s`.
2. Pausing during playback clears the countdown display and prevents a delayed
   start.
3. Changing the wait time during a running countdown clears the countdown display
   and cancels the pending start; playback does not start later from the stale
   timer (the pending timer never double-fires).

#### FR-033 — No wait time between loop repetitions
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:529-538`, `index.html:156`

The wait time applies only before playback starts, not between loop repetitions of
the play region.

**Acceptance criteria**
1. With region looping active and wait time > 0, region repetitions are immediate
   (no countdown between wraps).

#### FR-034 — Wait time restore at startup and on audio ready
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:194-196`, `src/main.ts:49`, `src/DataModel.ts:206-214`

At startup, the persisted wait time (clamped to `[0, 10]` by the DataModel
normalizer) is applied to the input before the player is created. When audio
becomes ready, the wait-time input is set again to the persisted value clamped to
`[0, 10]`; the clamped value is shown but not re-persisted by the restore.

**Acceptance criteria**
1. After reload, the input shows the persisted wait time (bounded to 0–10) from the
   first frame onward.

### H. Session export & import

#### FR-035 — Export session as JSON download (optionally self-contained)
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:492-496`, `src/DataModel.ts:496-517,306-333`, `index.html:118-121`

The `Exportieren` button downloads the current state as a pretty-printed JSON file
named `loop_player_session.json`, containing `File` (metadata only), `PlayRegion`,
`Markers`, `PlaybackSpeed` and `WaitTime`. If an audio blob is currently stored in
IndexedDB, it is additionally embedded as a base64 data URL under a top-level
`Audio` key, making the session self-contained; without a stored blob the file
contains exactly the five state fields.

**Acceptance criteria**
1. Clicking the button downloads `loop_player_session.json`, pretty-printed with
   2-space indentation.
2. The exported `File` field contains metadata (name/type/size/lastModified) but no
   audio data.
3. With a stored audio blob, the export contains an `Audio` key with the audio as a
   base64 data URL; without one, no `Audio` key is present.
4. If reading the audio fails, the export fails with an error that is logged (no
   silent partial export).

#### FR-036 — Import session JSON (with optional embedded audio) and reload
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:505-539`, `src/DataModel.ts:525-569,471-493`, `index.html:112,175-183`

The session file input (accept `.json`) lets the user choose an import mode
(FR-051), then reads a JSON file and validates that the content is an object. In
`full` mode it decodes an optional `Audio` base64 data URL (fetch of the data URL
→ blob → store in IndexedDB; data URLs only, no network fetches) and merges all
normalized state fields into the current state (missing fields keep current
values; all fields normalized per NFR-006). In `settings` mode it keeps the
current audio blob and `File` metadata and merges only `PlayRegion`, `Markers`,
`PlaybackSpeed` and `WaitTime`. The merged state is saved to `localStorage` and the
page reloads to apply it. If a full import contains embedded audio but no `File`
metadata, minimal file metadata (name `""`, type from the decoded blob or
`audio/*`, size, lastModified `0`) is derived so the audio can be restored. The
intended workflow: a session containing the embedded audio can be imported without
loading the audio first; a session without embedded audio requires loading the
audio file first, then importing the session.

**Acceptance criteria**
1. A full import of a valid session file reloads the page; after reload the
   restored audio/region/markers/settings match the file (region and markers
   clamped/filtered to the loaded audio's duration per FR-025/FR-028/FR-034).
2. Importing a self-contained session (with `Audio`) restores the audio, region,
   markers and settings without the user having loaded the audio beforehand.
3. A settings-only import keeps the currently loaded audio and its `File`
   metadata, ignores any `Audio` key, and applies region/markers/settings to that
   audio after the reload.
4. A JSON file whose top level is not an object is rejected with an error (FR-037).
5. An `Audio` value that is not a `data:` URL string is ignored (no network access).

#### FR-037 — Import error feedback
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:533-539`, `src/DataModel.ts:525-542,471-493`

Import failures show a German message in an accessible modal dialog
(`Fehler beim Importieren der JSON-Datei: <reason>`); reasons include "no file
passed" (`Keine Datei übergeben.`), "file could not be read as text"
(`Datei konnte nicht als Text gelesen werden.`), "file could not be read"
(`Datei konnte nicht gelesen werden.`), malformed/non-object JSON
(`Ungültiges Session-Datei-Format.`) and a failed embedded-audio decode
(`Die eingebettete Audiodatei konnte nicht geladen werden.`).

**Acceptance criteria**
1. Importing a non-JSON or non-object file shows the dialog with
   `Fehler beim Importieren der JSON-Datei: Ungültiges Session-Datei-Format.`
2. Every import failure is reported to the user with a German, actionable message.

#### FR-038 — Import file input reset
**Priority:** Should · **Trace:** `src/LoopPlayer.ts:537-539`

After each import attempt (success or failure) the file input value is cleared, so
re-selecting the same file triggers a new import. Cancelling the import mode dialog
also resets the input without importing anything.

**Acceptance criteria**
1. Selecting the same session file twice in a row works without reloading the page
   in between.
2. Cancelling the mode dialog leaves the current state unchanged and allows the
   same file to be selected again.

#### FR-051 — Import mode choice
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:511-530`, `src/dialogs.ts:142-192`, `src/types.ts:71`

After selecting a session file, an accessible modal `askChoice` dialog asks which
scope to import: `full` ("Komplett importieren") replaces the current audio,
`File` metadata, region, markers and settings with the session content; `settings`
("Nur Einstellungen übernehmen") keeps the current audio and `File` metadata and
applies only region, markers, playback speed and wait time. Both options include a
German description of their effect; `Abbrechen` (or Escape) cancels without import.

**Acceptance criteria**
1. Choosing "Komplett importieren" calls the import with mode `full`.
2. Choosing "Nur Einstellungen übernehmen" calls the import with mode `settings`.
3. Cancelling the dialog performs no import and no reload.
4. The choice dialog is native-modal, focused, styled and removed after closing.

#### FR-052 — Separate indicators for the audio and session file
**Priority:** Must · **Trace:** `index.html` (header labels), `src/main.ts` (element map), `src/LoopPlayer.ts` (`_updateSessionStatus`), `src/DataModel.ts` (`getSessionFileName`)

The header shows two separate labels: `Audio:` with the loaded audio file name
(FR-005) and `Session:` with the name of the last imported or exported session
file. Without a tracked session file the session label reads
`Keine Session-Datei geladen`. A successful import stores the selected file name;
a successful export stores the download name `loop_player_session.json`. The
metadata is persisted across reloads.

**Acceptance criteria**
1. After importing `my-session.json`, the session label shows `my-session.json`
   after the reload.
2. After exporting, the session label shows `loop_player_session.json`.
3. The audio label (FR-005) remains a separate indicator and is not replaced by
   the session label.

#### FR-053 — Indicator for unsaved session changes
**Priority:** Must · **Trace:** `src/DataModel.ts` (baseline snapshot, `isSessionDirty`, `STATE_CHANGE_EVENT`), `src/LoopPlayer.ts` (`_updateSessionStatus`), `index.html` (`sessionStatus` badge)

The DataModel tracks a baseline snapshot of the five session content fields
together with the session file name. Whenever the current content differs from
that snapshot — e.g. after changing region, markers, playback speed, wait time
or the loaded audio — a German badge `Ungespeicherte Änderungen` is shown next
to the session file label. Restoring the original content clears the badge; a
successful import or export establishes a new baseline and clears it. State
changes are announced with the window event `loopplayer:statechange`, so the
indicator updates without a reload. The dirty state is persisted and therefore
survives a page reload. After an import the baseline is refreshed once when the
audio becomes ready (region/marker values may be clamped to the loaded audio),
so normalization alone does not raise the badge; loading a new audio file before
that point cancels the refresh.

**Acceptance criteria**
1. With no session loaded, or right after an import/export, no badge is shown.
2. After changing a marker, the speed, the wait time or the region, the badge is
   shown; reverting the change hides it.
3. After re-exporting, the badge is hidden and a later reload keeps it hidden.
4. After changing a session and reloading without exporting, the badge is still
   shown.

### I. Keyboard shortcuts

#### FR-039 — Arrow-key shortcuts with editable-field exemption
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:257-285`, `index.html:184-189`

Global keyboard shortcuts (window-level): `ArrowLeft` triggers jump-to-start
(FR-014) and `ArrowRight` triggers play/pause (FR-010). Both are guarded with
`!e.repeat` (auto-repeat ignored) and call `preventDefault()`. When the event
target is an editable element (`INPUT`, `TEXTAREA`, `SELECT` or
`isContentEditable`), the shortcuts do not apply so the native caret movement and
stepping work.

**Acceptance criteria**
1. Pressing `←` moves the cursor to region start/0.
2. Pressing `→` toggles playback.
3. Holding either key fires the action once, not repeatedly.
4. With the focus inside an editable field, the arrow keys behave natively and
   trigger no player action.

### J. PWA & offline support

#### FR-040 — Service worker registration
**Priority:** Must · **Trace:** `src/main.ts:57-87,114`

The app registers the service worker `./sw.js` from the application entry when the
browser supports Service Workers.

**Acceptance criteria**
1. In a supporting browser, `navigator.serviceWorker` shows an active registration
   for `sw.js` after the first visit.

#### FR-041 — Service worker update notification
**Priority:** Should · **Trace:** `src/main.ts:66-75,89-112`, `index.html:91-100`

When the service worker registration reports a new version (a waiting worker while
a controller exists, or a newly installed worker replacing an active one), the app
shows a small fixed German banner `Neue Version verfügbar` with a `Neu laden`
button that reloads the page so the update takes effect. The banner has
`role="status"`, appears at most once, and requires no additional dependencies.

**Acceptance criteria**
1. After an update is installed while the app is open, the banner becomes visible.
2. Clicking `Neu laden` reloads the page; after the reload the updated app is
   served (with the stale-while-revalidate cache this may require the cache to have
   been refreshed by the background fetch).
3. On the very first installation (no previous controller) no banner is shown.

#### FR-042 — Pre-cache core assets and cache lifecycle
**Priority:** Must · **Trace:** `public/sw.js:1-20`

On install, the service worker pre-caches the core static assets: `./`,
`./region-handle.css`, `./manifest.webmanifest`, `./icons/icon-192.png`,
`./icons/icon-512.png` (cache name `loopplayer-v4`). On activation it deletes all
older caches, calls `skipWaiting()` and `clients.claim()` so updates take effect
immediately.

**Acceptance criteria**
1. After first load, the five core assets are present in the `loopplayer-v4` cache.
2. Installing a new SW version (cache name bump) removes old caches on activation.

#### FR-043 — Runtime caching (stale-while-revalidate, same-origin assets)
**Priority:** Must · **Trace:** `public/sw.js:22-39`

All GET http(s) requests are served stale-while-revalidate: from cache when
available, while a network fetch updates the cache in the background. Successful
and opaque responses are cached on first use. Because all third-party CSS is
bundled (no CDN), this covers only the app's own assets: the built JS bundle, the
bundled Bootstrap/Bootstrap Icons CSS with the icon font files, and the core
assets.

**Acceptance criteria**
1. After first use, the built JS bundle, the bundled CSS (including the icon fonts)
   and the core assets are present in the cache.
2. With the network disconnected after a full load, the app still loads and serves
   cached assets.

#### FR-044 — Installability via web app manifest
**Priority:** Must · **Trace:** `public/manifest.webmanifest`, `index.html:7-11`

The app is installable as a PWA: manifest with `name`/`short_name` `LoopPlayer`,
`lang: de`, `start_url`/`scope` `./`, `display: standalone`, theme color `#0d6efd`,
background white, and 192/512 px icons (purpose `any maskable`); the manifest and
icons are linked from the HTML.

**Acceptance criteria**
1. The browser offers installation (address-bar install icon / home-screen add)
   when served over HTTPS or localhost.
2. The installed app launches standalone with the LoopPlayer icon and theme color.

### K. UI, language & help

#### FR-045 — German-language UI
**Priority:** Must · **Trace:** `index.html:3,110-194`, `src/LoopPlayer.ts:331-376,514-518`, `src/RegionsManager.ts:118-130,185-205`, `src/dialogs.ts:80-140`, `src/DataModel.ts:521-552`

The entire user-facing interface is German: `html lang="de"`, all control labels,
info texts, dialog prompts/messages and error feedback are in German.

**Acceptance criteria**
1. All visible labels, the usage section, and every dialog prompt/message/error is
   in German.

#### FR-046 — Built-in usage instructions
**Priority:** Should · **Trace:** `index.html:166-192`

The page contains a `Bedienungsanleitung` section documenting: loading audio,
defining regions, speed & wait time (incl. countdown restart semantics, cancel on
wait-time change, and no wait between loops), setting/renaming/deleting markers
(drag-to-start), session export/import incl. self-contained sessions (embedded
audio → import without loading the audio first; no embedded audio → audio first,
then session) and the full vs. settings-only import choice, the separate audio/
session file indicators and the unsaved-changes badge (FR-052/FR-053), keyboard
shortcuts (inactive inside editable fields), and PWA installation.

**Acceptance criteria**
1. The section covers each of the listed topics and matches actual behavior
   (verified against FR-011/013/014/021/023/024/031/032/033/036/039/044).

#### FR-047 — Third-party credits
**Priority:** Should · **Trace:** `index.html:196-202`

A footer lists the used components with licenses: wavesurfer.js 7 (incl. Regions
plugin, BSD-3-Clause), Bootstrap (MIT, CSS bundled with the app), Bootstrap Icons
(MIT, icon CSS with font files bundled with the app), each with a link and the
installed version.

**Acceptance criteria**
1. The footer names all three components, their versions and licenses, and states
   that the Bootstrap/Bootstrap Icons CSS is bundled with the app.

#### FR-054 — Privacy information in the UI
**Priority:** Should · **Trace:** `index.html` (`#privacy` section), NFR-007

A German `Datenschutz und Privatsphäre` section states that the app runs entirely
in the browser: audio, regions, markers and settings stay in browser storage
(IndexedDB and `localStorage`), with no server, no user account and no
analytics/tracking services. It further states that libraries, styles and fonts
are part of the app and served from this page (no external CDNs, fonts or scripts
loaded at runtime), that the service worker caches only this app's files for
offline use, that embedded session audio is decoded locally from a `data:` URL
without a network request, and that external links open only when clicked.

**Acceptance criteria**
1. The section is present in German with the heading `Datenschutz und Privatsphäre`.
2. It mentions local browser storage, no server/account/analytics, bundled assets
   with no external runtime loads, same-origin service-worker caching, local
   `data:`-URL decoding, and external links opening only on click.
3. The claims match the implementation (NFR-001/003/007, FR-036).

#### FR-048 — Enlarged region handles
**Priority:** Should · **Trace:** `public/region-handle.css:1-10`

Region handles are styled to ~40 px width with a dark background, white border and
squared region corners to make grabbing easier.

**Acceptance criteria**
1. Rendered handles are visibly wider than the wavesurfer default and use the dark
   styling.

### L. Dialogs & prompts

#### FR-049 — Accessible dialog helpers
**Priority:** Must · **Trace:** `src/dialogs.ts:80-202`, `index.html:61-89`

`window.prompt()` and `window.alert()` are replaced by accessible native
`<dialog>`-based helpers: `askText(message, defaultValue)` resolves to the entered
text or `null` when cancelled (Abbrechen button or Escape), `showMessage(message)`
shows a message with an OK button, and `askChoice(message, choices)` resolves to
one of the offered values or `null` when cancelled (FR-051). All are modal via
`showModal()` (native focus trapping), use German buttons
(`Übernehmen`/`Abbrechen`/`OK`), and remove themselves from the DOM after closing.
All user-facing call sites (marker add, marker rename, no-audio guards, import
mode and errors) use these helpers.

**Acceptance criteria**
1. `askText` resolves with the entered text on confirm and `null` on cancel/Escape.
2. `showMessage` resolves when the dialog is closed.
3. `askChoice` resolves the selected value and `null` on cancel.
4. Focus is trapped in the dialog while it is open (native `showModal()` behavior)
   and the intended control is focused on open.
5. The dialog elements are styled (`dialog.lp-dialog`, see `index.html:61-89`) and
   removed from the DOM after closing.

### M. Startup integrity

#### FR-050 — Fail-fast on missing DOM elements
**Priority:** Must · **Trace:** `src/main.ts:13-19,21-37`

At startup, every required GUI element is looked up by id; a missing element aborts
startup with an error `Missing required GUI element: #<id>` (typed lookup via a
`getRequiredElement` helper).

**Acceptance criteria**
1. With `index.html` intact the app starts without errors.
2. Removing any required element id from the HTML causes a thrown Error naming that
   id instead of a later silent failure.

---

## 5. Non-functional requirements

#### NFR-001 — Offline capability after first load
**Priority:** Must · **Trace:** `public/sw.js`, `src/DataModel.ts:239-274`, `index.html:190-192`, `src/main.ts:57-112`

After the first full visit (online), the app is fully usable offline for the
previously loaded audio: app shell, bundled JS/CSS (including Bootstrap and the
icon fonts, which ship with the app) come from the service-worker cache; the audio
comes from IndexedDB. There are no CDN dependencies, so every asset originates from
the app itself. The first visit still requires network access (the service worker
can only cache assets once it has been installed). New SW versions are announced
via the update banner (FR-041).

**Acceptance criteria**
1. With airplane mode after one online session: reload works; a previously loaded
   file plays; regions/markers/speed/wait all function.
2. First-ever visit without network does not yield a fully working app (documented
   limitation — no external fallbacks exist, the service worker is not yet
   installed).

#### NFR-002 — Modern browser support (ES2022 baseline)
**Priority:** Must · **Trace:** `tsconfig.json:3-6`, `public/sw.js`, `src/DataModel.ts:239-274`

The app targets modern evergreen browsers: ES2022 language level (lib ES2023 + DOM),
and requires Service Worker, IndexedDB and Web Audio support. Legacy browsers
(IE/old Safari without SW/IndexedDB) are not supported.

**Acceptance criteria**
1. The app functions in current Chrome, Edge, Firefox and Safari versions.
2. No transpilation below ES2022 is configured.

#### NFR-003 — Bundled delivery via Vite
**Priority:** Must · **Trace:** `package.json:6-13`, `vite.config.ts`

The app is delivered as a Vite bundle: `npm run dev` serves on port 8080 with
`host: true`; `npm run build` produces the production bundle with relative base
`./` (deployable from any subdirectory); `npm run preview` serves the build. The
build output contains the bundled CSS (`dist/assets/index-*.css`) and the icon
font files (`dist/assets/bootstrap-icons-*.woff2/.woff`).

**Acceptance criteria**
1. `npm run build` emits a deployable `dist/` using only relative asset URLs.
2. `npm run dev` is reachable at `localhost:8080`.
3. The bundled CSS references the locally bundled icon font files (no CDN URLs).

#### NFR-004 — Strict TypeScript as a build gate
**Priority:** Must · **Trace:** `tsconfig.json:8-15`, `package.json:8,11`

Type safety is enforced: `strict` mode, `noUnusedLocals`, `noUnusedParameters`,
`noFallthroughCasesInSwitch`, `isolatedModules`; `tsc --noEmit` runs as part of
`npm run build` and via `npm run typecheck`, so type errors fail the build.

**Acceptance criteria**
1. Introducing a type error breaks `npm run build` / `npm run typecheck`.

#### NFR-005 — Persistence robustness
**Priority:** Must · **Trace:** `src/DataModel.ts:40-51,57-74,239-274`

Storage failures must not crash the app: `localStorage` reads/writes are wrapped in
try/catch and log a `console.warn` on failure; IndexedDB operations are
promise-based and reject on error; a corrupted/absent persisted state falls back to
defaults instead of throwing.

**Acceptance criteria**
1. With `localStorage` unavailable (e.g. blocked), the app still starts and plays
   audio, only logging a warning and losing persistence.
2. A corrupted `loopPlayer` value results in default state (no exception).

#### NFR-006 — Data-shape tolerance for persisted and imported state
**Priority:** Must · **Trace:** `src/DataModel.ts:80-214`, `src/types.ts:74-76`

Persisted and imported JSON is defensively parsed by a single private normalizer
(`_normalizeState`, used by both `loadFromLocalStorage` and `importFromJson`):
the top level must be an object (`isRecord`), unknown fields are dropped, missing
fields keep the current values, and every known field is validated/normalized
field-by-field — `File` metadata via `_toStoredFileMeta`, `Markers` filtered to
entries with finite-number `Time` and string `Label`, `PlayRegion` kept only when
`Start`/`End` are finite numbers (swapped if `End < Start`, otherwise `null`),
`PlaybackSpeed` clamped to `[0.5, 2]` (default 1) and `WaitTime` clamped to
`[0, 10]` (default 0).

**Acceptance criteria**
1. Importing/persisting JSON with missing or wrongly typed fields does not throw;
   nested invalid values degrade to normalized defaults (never unchecked casts).
2. A hand-edited session file with `End < Start` produces a swapped, usable region.

#### NFR-007 — Local-only data handling (privacy)
**Priority:** Must · **Trace:** `src/DataModel.ts` (no network I/O), `src/main.ts:1-2` (bundled CSS imports)

All user data (audio, regions, markers, settings) is processed and stored exclusively
in the browser; there is no backend and no transmission of user data. There are no
CDN requests; the only network activity is the app's own asset loads. The embedded
audio in session imports is decoded from `data:` URLs only — a non-`data:` `Audio`
value is never fetched (FR-036).

**Acceptance criteria**
1. No user-originated audio or state data leaves the device (no XHR/fetch calls in
   app code; the only `fetch` call decodes a local `data:` URL).
2. No third-party fonts, stylesheets or scripts are requested at runtime; all
   libraries and assets are bundled and served from the app origin
   (`src/main.ts:1-2`, `vite.config.ts`).
3. The service worker caches only same-origin app assets; external hyperlinks are
   inert until the user clicks them.

#### NFR-008 — German user-facing error feedback via dialogs
**Priority:** Must · **Trace:** `src/LoopPlayer.ts:341-344,363-366,514-518`, `src/dialogs.ts:129-140`, `src/DataModel.ts:521-552`

User-visible failures are reported in German via the accessible dialog helpers
(no audio loaded, import errors) instead of `alert()`; audio load failures set the
loaded-file label to a German error text (FR-007). Storage-layer issues are logged
via `console.warn` (NFR-005) and are not surfaced as dialogs.

**Acceptance criteria**
1. Every implemented dialog/message/error string is German and actionable.
2. No user-facing feedback relies on `alert()`, `prompt()` or `confirm()`.

#### NFR-009 — Accessibility baseline
**Priority:** Should · **Trace:** `index.html:112-160`, `src/dialogs.ts:80-140`, `src/LoopPlayer.ts:257-285`

All controls carry accessible names (visible labels associated via `for`, or
`aria-label` on the file inputs and the speed number input); the countdown, region
info and loaded-file label are announced with `aria-live="polite"`; text entry and
confirmations use the accessible `<dialog>`-based helpers (FR-049); global arrow
shortcuts exempt editable fields (FR-039). Known constraints accepted as-is:
waveform regions/markers are mouse-only (no keyboard operation, no ARIA
roles/labels for the waveform areas — documented limitation, see resolved OBS-11).

**Acceptance criteria**
1. All controls are reachable and operable via Tab/Enter/Space in a supporting
   browser, and icon-only/ambiguous controls have `aria-label`s.
2. Countdown and region info updates are announced via `aria-live="polite"`.
3. Waveform region/marker manipulation requires a mouse/pointer (documented
   limitation).

#### NFR-010 — Maintainability, tests and CI
**Priority:** Should · **Trace:** `src/*.ts` (JSDoc, module split), `src/*.test.ts`, `package.json:6-13,24`, `.forgejo/workflows/ci.yml`

The codebase is structured into small single-responsibility TypeScript modules
(`main`, `Context`, `LoopPlayer`, `RegionsManager`, `DataModel`, `types`, `utils`,
`dialogs`) with JSDoc documentation, shared types in `src/types.ts`, and Prettier
formatting for `src/**/*.ts` and `vite.config.ts` (`npm run format`).

Unit tests (Vitest with happy-dom, `npm run test`) cover the pure helpers
(`src/utils.test.ts`), the `<dialog>` helpers (`src/dialogs.test.ts`), and the
DataModel normalization for `loadFromLocalStorage` and `importFromJson`
(`src/DataModel.test.ts`). A Forgejo CI workflow (`.forgejo/workflows/ci.yml`)
runs `npm ci`, `typecheck`, `build` and `test` on push and pull requests for the
`typescript` and `main` branches. Full DOM integration tests of the player are
explicitly out of scope.

**Acceptance criteria**
1. `npm run format` formats the TypeScript sources without errors.
2. Public classes/functions carry JSDoc comments.
3. `npm run test` passes with the unit test suite (Vitest).
4. The CI workflow runs typecheck, build and test on push/PR for `typescript` and
   `main`.

---

## 6. Traceability (code → requirements)

| Code location | Implements |
|---|---|
| `src/main.ts` | FR-028, FR-034 (startup restore), FR-040, FR-041, FR-050, FR-052 (element map), startup wiring for all FRs |
| `src/Context.ts` | FR-008 (WaveSurfer config), shared singletons for all FRs |
| `src/LoopPlayer.ts` | FR-001, FR-004–007, FR-009–016, FR-019–021, FR-026–033, FR-035–039, FR-045, FR-051–053, NFR-008 |
| `src/RegionsManager.ts` | FR-006, FR-009, FR-015–020, FR-021–025, FR-045, FR-048 (all state saves also drive FR-053) |
| `src/DataModel.ts` | FR-002–004, FR-025, FR-027, FR-030, FR-035–037, FR-045, FR-051–053, NFR-005/006/007 |
| `src/utils.ts` | FR-020 (formatTime), FR-027 (clampSpeed), FR-030/031 (clampWaitTime) |
| `src/dialogs.ts` | FR-016, FR-021, FR-023, FR-037, FR-045, FR-049, FR-051, NFR-008/009 |
| `src/types.ts` | State model types backing FR-002/003/025, `SessionImportMode` (FR-051), `STATE_CHANGE_EVENT` (FR-053), NFR-006 |
| `src/*.test.ts` | NFR-010 (unit tests for utils, dialogs, DataModel normalization and session status) |
| `index.html` | FR-001, FR-005, FR-010, FR-015–016, FR-019–021, FR-026, FR-030–031, FR-036, FR-039, FR-041 (styles), FR-044–047, FR-049 (dialog styles), FR-052–054, NFR-007 (privacy notice), NFR-009 |
| `public/sw.js` | FR-042–043, NFR-001 |
| `public/manifest.webmanifest` | FR-044 |
| `public/region-handle.css` | FR-018, FR-048 |
| `tsconfig.json` | NFR-002, NFR-004 |
| `vite.config.ts` | NFR-003 |
| `package.json` | NFR-003, NFR-004, NFR-010 |
| `.forgejo/workflows/ci.yml` | NFR-010 (CI: npm ci, typecheck, build, test) |

---

## 7. Assumptions

1. **Single user, single device, single file.** The app assumes one audio file at a
   time (IndexedDB key `currentAudio`) and per-browser persistence
   (`localStorage`/IndexedDB are not synced).
2. **German-only audience.** No i18n mechanism is planned; all strings are
   hardcoded German.
3. **Library behavior is part of the contract.** Playback seeking, `play(start,end)`
   loop semantics, region dragging and waveform rendering are delegated to
   wavesurfer.js 7; this document treats the observed library behavior as the
   requirement.
4. **HTTPS or localhost deployment.** PWA install and service worker require a
   secure context; the usage section states this explicitly (`index.html:191`).
5. **Desktop-first usage.** The layout is responsive (Bootstrap grid), but the
   core interactions (region/marker dragging) are pointer-centric.

---

## 8. Resolved findings (previously "Observations & open issues")

All findings from the 1.0.0 review were resolved on 2026-10-17 (product owner
decision: improve all issues). Where each resolution is specified:

- **OBS-01 — resolved.** `prompt()` cancel is now a no-op: cancelling or
  submitting an empty label adds no marker (FR-021) and keeps the existing marker
  label on rename (FR-023). Implemented with the `<dialog>`-based `askText` helper.
- **OBS-02 — resolved.** Arrow-key shortcuts exempt editable elements
  (`INPUT`/`TEXTAREA`/`SELECT`/`isContentEditable`) — FR-039.
- **OBS-03 — resolved.** The wait time is clamped to `[0, 10]` at use time
  (FR-031) and when persisted (FR-030); changing the wait time during a countdown
  cancels it, and the change handler never starts playback (FR-032). Whole-second
  rounding is kept (no fractional support).
- **OBS-04 — resolved.** `DataModel.clearAllRegions()`, the empty
  `RegionsManager._onRegionCreated` handler and its `region-created` subscription,
  and the redundant truthiness check in `main.ts` were removed.
- **OBS-05 — resolved.** All debug `console.log` statements were removed from
  production paths (`console.warn` inside catch blocks kept); the stale "click the
  region to play" hint was replaced by an accurate hint
  ("Lade eine Audiodatei, lege einen Bereich fest und drücke Play.", also reflected
  in the visible HTML hint, `index.html:163`).
- **OBS-06 — resolved.** The initial play button label in `index.html` is `Play`,
  matching the runtime labels (FR-010).
- **OBS-07 — resolved.** The object URL is revoked on `error` as well as `ready`,
  decode failures show the German label `Fehler beim Laden der Audiodatei` plus a
  `console.warn`, and a successful later load resets the label (FR-007, FR-005).
- **OBS-08 — resolved.** Persisted and imported state is normalized by a private
  normalizer used by both load paths: markers filtered, play regions validated and
  swapped if reversed, speed clamped to [0.5, 2], wait time clamped to [0, 10]
  (NFR-006, FR-025).
- **OBS-09 — resolved.** Bootstrap CSS and Bootstrap Icons (with font files) are
  bundled npm dependencies; the CDN links were removed and the footer credits state
  the bundling (FR-047, NFR-001, NFR-003). A German SW update notification
  ("Neue Version verfügbar" / "Neu laden") was added (FR-041).
- **OBS-10 — resolved.** A Vitest + happy-dom test suite covers the pure helpers,
  the dialog helpers and the DataModel normalization; `npm run test` and a Forgejo
  CI workflow (typecheck, build, test) were added (NFR-010).
- **OBS-11 — resolved (except waveform keyboard operation).** aria-labels on all
  icon-only/ambiguous controls, `aria-live="polite"` on countdown, region info and
  loaded-file label, and `<dialog>`-based prompt/message helpers replace
  `prompt()`/`alert()` (FR-049, NFR-009). Keyboard-operable regions/markers remain
  a documented limitation.
- **OBS-12 — resolved.** Session export embeds the audio as a base64 data URL
  (`Audio` key) when one is stored; import decodes it, stores it in IndexedDB and
  derives missing file metadata, making sessions self-contained and backward
  compatible with audio-less session files (FR-035, FR-036). The usage instructions
  document both workflows.
- **OBS-13 — resolved.** Bootstrap is used CSS-only and now bundled locally
  (see OBS-09); no CDN requests remain.
- **OBS-14 — resolved.** The persisted (clamped) speed and wait time are applied to
  the controls before the player is created, eliminating the `1.00x` flash; the
  HTML keeps `1.00x` only as a no-JS fallback (FR-028, FR-034).

---

## 9. Product owner decisions (closed)

The open questions of the 1.0.0 baseline were decided by the product owner on
2026-10-17 — all findings were improved:

1. **Prompt-cancel behavior (OBS-01):** cancel and empty input are a no-op (no
   marker / keep old label).
2. **Shortcut focus handling (OBS-02):** arrow shortcuts are suppressed while an
   editable field has focus.
3. **Wait-time clamping (OBS-03):** clamped to `[0, 10]` at use time and on
   persist; fractional seconds remain unsupported (whole-second rounding).
4. **Session portability (OBS-12):** sessions embed the audio (self-contained),
   backward compatible with audio-less session files.
5. **Offline first visit (OBS-09):** Bootstrap/icon assets are bundled locally; a
   German SW update notification was added. (True first-visit offline capability
   remains impossible without a pre-cached service worker — documented limitation.)
6. **Testing & CI (OBS-10):** Vitest unit tests and a Forgejo CI workflow are
   introduced as requirements (NFR-010).
7. **Accessibility (OBS-11):** aria-labels, `aria-live` regions and dialog-based
   prompts implemented; keyboard-operable regions/markers stay a documented
   limitation and are not scheduled.
8. **Dead code & logging (OBS-04/05):** unused methods, empty handler, stale hint
   and debug logs removed.