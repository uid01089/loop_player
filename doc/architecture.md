# LoopPlayer — Architecture

| | |
|---|---|
| **Document** | `doc/architecture.md` |
| **Status** | As-is architecture baseline — documents the implemented system; aligned with `doc/requirements.md` 1.0.0 |
| **Version** | 1.0.0 (matches `package.json`) |
| **Last updated** | 2026-11-27 |
| **Related documents** | `doc/requirements.md` (input — authoritative requirements, conventions and section 6 traceability); `doc/design.md` (companion code-level design, v1.0.0 — kept in sync with this document) |

**Conventions:** `FR-nnn` functional, `NFR-nnn` non-functional, `OBS-nn` resolved findings (see `doc/requirements.md` section 8). Code references use `file:line` as of 2026-10-17; re-verify after refactors.

---

## 1. System overview

### 1.1 Purpose

LoopPlayer is a single-page, browser-based **audio looping PWA for musicians** with a
**German-language UI** (FR-045). A musician loads one audio file, marks a loop range
("Bereich") and point-of-interest markers on the waveform, adjusts playback speed
(0.5–2×) and an optional pre-play wait countdown (0–10 s), and exchanges the complete
setup as a JSON session file that can embed the audio itself, making it self-contained
(FR-035/FR-036). The app is installable (FR-044) and usable offline after the first
full visit (NFR-001).

### 1.2 Architectural style

- **Single-page, client-only PWA.** One HTML shell (`index.html`), one TypeScript
  entry (`src/main.ts`) bundled by Vite (NFR-003). No routing, no server-rendered
  views, no page navigations (session import intentionally reloads the page,
  FR-036).
- **No backend.** There is no server component, no user account and no upload path.
  The only network activity is the app fetching its own (same-origin) assets — the
  single `fetch` call in application code decodes a local `data:` URL during a full
  session import (NFR-007, FR-036 AC5; settings-only imports never call `fetch`).
- **All user data is local.** Application state lives in `localStorage` (key
  `loopPlayer`), the audio blob in IndexedDB (database `loopPlayerDb`, store
  `audioFiles`, key `currentAudio`) (FR-002/FR-003). Both are accessed exclusively
  through the DataModel (section 2.6).
- **Thin library core.** wavesurfer.js 7 (with its Regions plugin) provides waveform
  rendering, decoding, playback, seeking and the on-waveform region/marker widgets;
  all control logic (looping, countdown, persistence, dialogs, keyboard, PWA) is
  application code (section 6).
- **Composition via a small service-locator hub** (`src/Context.ts`) instead of a
  framework or DI container — appropriate for a five-module application (decision
  D8, section 7).
- **German UI** throughout; all user-facing feedback and the session-import mode
  choice use accessible native `<dialog>` helpers rather than `prompt()`/`alert()`
  or `confirm()` (FR-045, FR-049, FR-051, NFR-008, OBS-01/OBS-11).

### 1.3 Scope

**In scope (as implemented):** audio file loading & persistence (FR-001–FR-007),
waveform display (FR-008/FR-009), playback, looping & navigation (FR-010–FR-014),
play region management (FR-015–FR-020), markers (FR-021–FR-025), playback speed
(FR-026–FR-029), wait time & countdown (FR-030–FR-034), session export/import
(FR-035–FR-038), keyboard shortcuts (FR-039), PWA & offline support (FR-040–FR-044,
NFR-001), German UI, help, privacy notice & credits (FR-045–FR-047, FR-054), dialog-based prompts
(FR-049), startup integrity (FR-050), and the tooling baseline (NFR-002–NFR-004,
NFR-010).

**Out of scope:** multi-track or multi-file management (exactly one audio file is
retained, IndexedDB key `currentAudio`), audio editing/effects, backend/server
storage, user accounts, and i18n beyond German (no i18n mechanism, hardcoded German
strings).

### 1.4 Deployment unit

The build output is a fully self-contained static bundle (`dist/`): relative asset
URLs (Vite `base: "./"`, NFR-003), all third-party CSS and icon fonts bundled via npm
imports (no CDN, OBS-09/OBS-13), a hand-written service worker and a PWA manifest.
Deployment requires a secure context (HTTPS or localhost) for service worker and
installability (NFR-001, FR-044; assumption 4 in `doc/requirements.md` section 7).
GitHub Pages deploys this bundle via `.github/workflows/deploy.yml`, which builds
`dist/` and uploads it as a Pages artifact; the Pages source must be set to
**GitHub Actions**.

---

## 2. Component view

### 2.1 Module map

| Component | File(s) | Responsibility (single) | Main collaborators |
|---|---|---|---|
| Entry & bootstrap | `src/main.ts` | Fail-fast DOM resolution, startup restore order, service worker registration + update banner | Context, DataModel, utils |
| Composition root | `src/Context.ts` | Lazy shared singletons: WaveSurfer instance, RegionsManager, DataModel; creates LoopPlayer | WaveSurfer, LoopPlayer, RegionsManager, DataModel |
| Main controller | `src/LoopPlayer.ts` | GUI + WaveSurfer event wiring, audio loading & object-URL lifecycle, region looping, speed/wait-time/countdown, keyboard shortcuts, session import/export triggers | Context, DataModel, RegionsManager, dialogs, utils |
| Region & marker manager | `src/RegionsManager.ts` | Play region + markers on the waveform (create/drag/resize/delete/rename/info), persistence via DataModel | Context, RegionsPlugin, DataModel, dialogs, utils |
| Persistence gateway | `src/DataModel.ts` | In-memory state, defensive normalization, localStorage + IndexedDB persistence, JSON session export/import | utils, types |
| Pure helpers | `src/utils.ts` | `formatTime`, `clampSpeed`, `clampWaitTime` (no dependencies) | — |
| Shared types | `src/types.ts` | `GuiElements`, state model types, `isRecord` type guard | — |
| Dialog helpers | `src/dialogs.ts` | Accessible native `<dialog>`-based `askText` / `showMessage` | Browser `<dialog>` API |
| Static shell | `index.html`, `public/sw.js`, `public/manifest.webmanifest`, `public/region-handle.css` | German UI markup/styles, service worker, PWA manifest, region-handle styling | Browser platform |
| Tooling | `vite.config.ts`, `tsconfig.json`, `package.json`, `.forgejo/workflows/ci.yml`, `src/*.test.ts` | Build, strict type gate, tests, CI | Vite, TypeScript, Vitest, happy-dom |

### 2.2 Entry and bootstrap — `src/main.ts`

`main.ts` is the only startup path and fixes the startup order:

1. Bundles the third-party CSS by importing `bootstrap/dist/css/bootstrap.min.css`
   and `bootstrap-icons/font/bootstrap-icons.css` (`src/main.ts:1-2`) — the no-CDN
   delivery decision (OBS-09/OBS-13, NFR-001/003).
2. Resolves all 15 required GUI elements by id through `getRequiredElement`
   (`src/main.ts:13-19`), which **throws** `Missing required GUI element: #<id>` on
   the first missing element instead of failing later and silently (FR-050). The
   result is the typed `GuiElements` record (`src/main.ts:21-37`,
   `src/types.ts:8-24`).
3. Creates the `Context`, obtains the DataModel and performs the **first**
   `loadFromLocalStorage()` (`src/main.ts:39-41`).
4. Applies the persisted (clamped) playback speed and wait time to the controls
   **before** the player is created, so the UI never flashes the HTML defaults
   (`src/main.ts:43-49` — FR-028/FR-034, OBS-14).
5. Calls `context.createLoopPlayer()` (`src/main.ts:51`), which wires all events and
   triggers the audio restore (section 4b).
6. Registers the service worker `./sw.js` (when supported; failures are logged via
   `console.warn`, never fatal) and implements the German update banner
   (`Neue Version verfügbar` / `Neu laden`, `role="status"`, added at most once)
   (`src/main.ts:57-114` — FR-040/FR-041).

### 2.3 Composition root — `src/Context.ts`

`Context` is the **only** place where the shared singletons are created; it is the
composition root of the application:

- `getWaveSurfer()` lazily creates the single WaveSurfer instance with the app's
  configuration (container `#waveform`, wave color `#a0c4ff`, progress color
  `#4361ee`) (`src/Context.ts:40-49` — FR-008).
- `getRegionsManager()` lazily creates the RegionsManager, which registers the
  Regions plugin on the shared WaveSurfer instance (`src/Context.ts:56-61`).
- `getDataModel()` lazily creates the DataModel (`src/Context.ts:68-73`).
- `createLoopPlayer()` constructs the main controller with the GUI record and a
  back-reference to the context (`src/Context.ts:31-33`).

Because `LoopPlayer`'s constructor requests WaveSurfer first and the RegionsManager
second (`src/LoopPlayer.ts:40-43`), the effective creation order is
**DataModel → WaveSurfer → RegionsManager (plugin registration) → LoopPlayer**.
This ordering is deterministic and owned by exactly one module.

### 2.4 Main controller — `src/LoopPlayer.ts`

`LoopPlayer` is the main controller: it owns all GUI event listeners and WaveSurfer
playback events, and delegates state changes to the DataModel and region/marker
manipulation to the RegionsManager (`src/LoopPlayer.ts:39-46`).

Responsibilities:

- **Event wiring** (`_init`, `src/LoopPlayer.ts:51-117`): audio file input, play/
  pause, jump-to-start, add/clear region, add marker, speed slider + number input
  (`input`/`change`), wait-time input, export button, import file input, and a
  window-level `keydown` handler. WaveSurfer events subscribed: `timeupdate`,
  `ready`, `play`, `finish`, `pause`. It then triggers the startup audio restore.
- **Audio loading & object-URL lifecycle** (`_onAudioFileSelected`,
  `_loadAudioBlob`, `src/LoopPlayer.ts:124-178`): object-URL creation, one-shot
  `ready`/`error` handlers that revoke the URL in both outcomes, German error label
  on decode failure (FR-001/FR-005/FR-006/FR-007).
- **Startup/audio-ready restore** (`_loadAudioFromStorage`, `_onAudioReady`,
  `src/LoopPlayer.ts:184-247`): reloads persisted state, auto-loads the stored
  audio, and re-applies speed (not re-persisted), wait time, play region (clamped
  to the actual duration; dropped when clamping leaves it empty, with the stale persisted entry wiped) and markers
  (filtered to `[0, duration]`) (FR-004/FR-025/FR-028/FR-034).
- **Playback & looping** (`_onPlayPause`, `_onJumpToStart`, `_onTimeUpdate`,
  `_onFinish`, `_playRegion`, `_startPlaybackRespectingRegion`,
  `src/LoopPlayer.ts:291-326,529-574,629-640`): play/pause toggle with button state
  sync, region wrap on `timeupdate`, restart on natural `finish`, region-aware
  start, jump-to-start (FR-010–FR-014).
- **Speed** (`_onSpeedChange`, `_onSpeedInputChange`, `_onSpeedInputCommit`,
  `_applySpeed`, `src/LoopPlayer.ts:383-472`): dual controls kept in sync via a
  single apply function (`SpeedSyncOptions`, `src/LoopPlayer.ts:13-18`), NaN
  tolerance, `clampSpeed` clamping, optional persistence (FR-026–FR-029).
- **Wait time & countdown** (`_onWaitTimeChange`, `_clearWaitTimers`,
  `_startWaitCountdown`, `src/LoopPlayer.ts:479-487,579-623`): cancel-on-change,
  restart-on-press, whole-second countdown display `Warte: <N>s`
  (FR-030–FR-033).
- **Keyboard shortcuts** (`_isEditableTarget`, `_onKeyDown`,
  `src/LoopPlayer.ts:257-285`): `ArrowLeft` → jump-to-start, `ArrowRight` →
  play/pause, `!e.repeat` guard, `preventDefault`, editable-field exemption
  (FR-039, OBS-02).
- **Session triggers** (`_onExportJson`, `_onImportJson`,
  `src/LoopPlayer.ts:492-540`): delegates to DataModel; the import first asks via
  `askChoice` whether to replace the song (`full`) or apply only
  region/markers/settings to the current song (`settings`), reloads after a
  successful import, shows a German error dialog on failure, and resets the input
  in `finally` also on cancellation (FR-035–FR-038, FR-051).

### 2.5 Region & marker manager — `src/RegionsManager.ts`

`RegionsManager` owns everything that lives **on the waveform** as regions: the
single play region and the markers. It registers the Regions plugin on the shared
WaveSurfer instance in its constructor (`src/RegionsManager.ts:28-37`) and
subscribes to `region-updated`, `region-clicked` and `region-double-clicked`
(`src/RegionsManager.ts:135-142`).

Responsibilities:

- **Play region**: `createOrUsePlayRegion` creates the blue region
  (`rgba(67,97,238,0.3)`, drag + resize) or moves the existing one via
  `setOptions`, guaranteeing at most one region (FR-015/FR-017,
  `src/RegionsManager.ts:91-113`); every change is persisted through the DataModel
  and reflected in the info line (FR-018/FR-020).
- **Markers**: `addMarkerAtCurrentPosition` adds zero-width red draggable markers
  (`rgba(255,0,0,0.5)`, not resizable, content not directly editable)
  (FR-021/FR-022, `src/RegionsManager.ts:67-82`); double-click rename via
  `askText` with cancel/empty no-op (FR-023, `src/RegionsManager.ts:185-205`);
  drag-to-delete below 1 % of the duration (FR-024,
  `src/RegionsManager.ts:150-166`).
- **Clearing**: `clearRegions` / `clearAllMarkers` remove waveform objects and clear
  persisted state (FR-006/FR-019, `src/RegionsManager.ts:42-58`).
- **Info display**: `updateRegionInfo` renders
  `Start: <mm:ss.mmm> | Ende: <mm:ss.mmm> | Dauer: <mm:ss.mmm>` or
  `Kein Bereich ausgewählt` (FR-020, `src/RegionsManager.ts:118-130`).
- **Click suppression**: region/marker clicks stop event propagation so clicking a
  region or marker never seeks the waveform (FR-009,
  `src/RegionsManager.ts:174-176`).

The manager never touches storage directly: all persistence goes through DataModel
setter/delete methods followed by `saveToLocalStorage()`
(`src/RegionsManager.ts:210-246`).

### 2.6 Persistence gateway — `src/DataModel.ts`

`DataModel` is the **single persistence gateway**: it holds the in-memory state,
normalizes everything that enters it, and is the only module that touches
`localStorage` and `IndexedDB`. It has no dependency on WaveSurfer or any
controller; its only DOM interaction is the programmatic download anchor created
during session export (`src/DataModel.ts:506-510`).

Responsibilities:

- **State & constants**: storage key `loopPlayer`, session-tracking key
  `loopPlayerSession`, database `loopPlayerDb` (version 1), store `audioFiles`,
  key `currentAudio`; default state
  `{ File: null, PlayRegion: null, Markers: [], PlaybackSpeed: 1, WaitTime: 0 }`
  (`src/DataModel.ts:16-35`).
- **Defensive normalization**: one private `_normalizeState` used by **both**
  `loadFromLocalStorage` and `importFromJson` (OBS-08, NFR-006) with per-field
  normalizers — `_toStoredFileMeta`, `_normalizePlayRegion` (swap reversed regions),
  `_normalizeMarkers` (shape filter), `_normalizePlaybackSpeed`,
  `_normalizeWaitTime` (`src/DataModel.ts:80-214`, details in section 5).
- **localStorage persistence** (`src/DataModel.ts:40-68`): writes are wrapped in
  try/catch with `console.warn`; reads parse defensively — corrupted values fall
  back to defaults instead of throwing (NFR-005).
- **IndexedDB audio storage** (`src/DataModel.ts:217-274`): promise-based
  open/put/get wrappers; each operation opens and closes its own connection; the
  write overwrites the single `currentAudio` blob; errors reject (no silent
  success) (FR-002).
- **File API plumbing** (`src/DataModel.ts:279-329`): `_readFileAsText` (session
  import, German error messages) and `_blobToDataUrl` (session export).
- **State accessors** (`src/DataModel.ts:337-461`): `setFile`/`getFile` (blob +
  metadata join), play region set/get/delete, marker set/get/clear, speed and wait
  time setters/getters.
- **Session export** (`exportToJson`, `src/DataModel.ts:496-511`): reads the stored
  blob from IndexedDB and, if present, embeds it as a base64 data URL under the
  top-level `Audio` key; downloads pretty-printed `loop_player_session.json`
  (FR-035).
- **Session import** (`importFromJson` + `_extractImportedAudio`,
  `src/DataModel.ts:471-568`): German error messages, JSON/object validation,
  normalization merge, and a `SessionImportMode` argument (`src/types.ts:71`):
  `full` decodes a data:-URL-only embedded audio into IndexedDB, replaces all
  five state fields and derives minimal metadata when needed; `settings` skips
  audio decoding and `File` replacement, applying only region/markers/speed/wait.
  Both modes save to localStorage (FR-036/FR-037/FR-051).
- **Session tracking** (FR-052/FR-053): `loopPlayerSession` persists
  `{ fileName, baseline, needsRebaseline }` separately from the exported session
  format. Import (either mode) records the file name and a snapshot of the five
  content fields; a successful export records the download name and the exported
  snapshot. The import flag lets `LoopPlayer` refresh the baseline once after the
  audio-ready restore normalizes values, so a fresh import starts clean.
  `isSessionDirty()` compares the current snapshot against the baseline, so every
  mutation that ends in `saveToLocalStorage()` automatically drives the
  "Ungespeicherte Änderungen" badge. `saveToLocalStorage` and
  `loadFromLocalStorage` dispatch a payload-free window event
  `loopplayer:statechange` (`STATE_CHANGE_EVENT` in `src/types.ts`); `LoopPlayer`
  listens and re-renders both header indicators.

### 2.7 Pure helpers and shared types — `src/utils.ts`, `src/types.ts`

- `src/utils.ts` contains three dependency-free helpers used everywhere:
  `formatTime` (`mm:ss.mmm`, minutes may exceed 59 — FR-020), `clampSpeed`
  (`[0.5, 2]` — FR-027), `clampWaitTime` (`[0, 10]` — FR-030/FR-031)
  (`src/utils.ts:11-38`). Purity makes them directly unit-testable
  (`src/utils.test.ts`).
- `src/types.ts` defines the shared state model (`StoredFileMeta`,
  `PlayRegionData`, `MarkerData`, `LoopPlayerData`, `AudioFile`) and the
  `GuiElements` record type, plus the `isRecord` type guard used by the
  normalization gate (`src/types.ts:1-76`). It backs FR-002/FR-003/FR-025 and
  NFR-006.

### 2.8 Dialog helpers — `src/dialogs.ts`

`dialogs.ts` replaces `window.prompt()`/`window.alert()` with accessible native
`<dialog>`-based helpers (OBS-01, FR-049/FR-051):

- `askText(message, defaultValue)` — modal text prompt; resolves with the entered
  text on confirm (`Übernehmen`, or implicit Enter submission) and `null` on cancel
  (`Abbrechen` button or Escape) (`src/dialogs.ts:80-121`).
- `askChoice(message, choices)` — modal choice with one submit button per
  option (each with a visible description) and `Abbrechen`; resolves the selected
  value or `null` on cancel (FR-051) (`src/dialogs.ts:124-192`).
- `showMessage(message)` — modal message with an `OK` button
  (`src/dialogs.ts:194-205`).
- All use `showModal()` (native focus trapping), focus the intended control on
  open, style themselves via the `dialog.lp-dialog` rules in `index.html:61-89`,
  and remove their DOM nodes after closing (`src/dialogs.ts:52-70`).

All user-facing call sites use these helpers: marker add/rename (FR-021/FR-023),
no-audio guards (FR-016), the import mode choice (FR-051) and import errors
(FR-037) — the dialog-based feedback required by NFR-008/NFR-009.

### 2.9 Static assets and browser layer

- `index.html` — the German UI shell (`lang="de"`): file inputs, transport buttons,
  speed/wait controls, waveform container, region info, countdown span
  (`aria-live="polite"`), inline styles for dialogs and the SW update banner, the
  `Bedienungsanleitung` section (FR-046), the `Datenschutz und Privatsphäre`
  section (FR-054), the third-party credits footer (FR-047), manifest/icon links
  and the module script tag
  (`index.html:1-205`).
- `public/sw.js` — the hand-written service worker: pre-cache `loopplayer-v4`,
  delete-old-caches activation with `skipWaiting()`/`clients.claim()`, and
  stale-while-revalidate runtime caching for GET http(s) requests (FR-042/FR-043,
  NFR-001) (section 4g).
- `public/manifest.webmanifest` — PWA manifest (`LoopPlayer`, `lang: de`,
  `start_url`/`scope` `./`, `display: standalone`, theme `#0d6efd`, 192/512 px
  icons `any maskable`) (FR-044).
- `public/region-handle.css` — enlarges the region handles to ~40 px with a dark
  background, white border and squared region corners for easier grabbing
  (FR-018/FR-048); linked from `index.html:11` and pre-cached by the service
  worker.
- `public/icons/icon-192.png`, `icon-512.png` — app icons referenced by the
  manifest and HTML.

### 2.10 Tooling layer

- **Vite 7** (`vite.config.ts`): `base: "./"` (relative, subdirectory-deployable),
  dev server on port 8080 with `host: true` (NFR-003).
- **TypeScript 5 strict** (`tsconfig.json`): target ES2022, lib ES2023 + DOM,
  `strict`, `noUnusedLocals`, `noUnusedParameters`, `noFallthroughCasesInSwitch`,
  `isolatedModules`; `tsc --noEmit` runs as part of `npm run build` and
  `npm run typecheck`, making type errors a build gate (NFR-002/004).
- **Scripts** (`package.json:6-13`): `dev`, `build` (`tsc --noEmit && vite build`),
  `preview`, `typecheck`, `format` (Prettier for `src/**/*.ts` +
  `vite.config.ts`), `test` (`vitest run`).
- **Tests** (`src/*.test.ts`): Vitest with happy-dom — pure helpers
  (`src/utils.test.ts`), dialog helpers (`src/dialogs.test.ts`) and the DataModel
  normalization for `loadFromLocalStorage`/`importFromJson` including mocked
  `fetch`/`_putAudioBlob` for embedded audio (`src/DataModel.test.ts`). Full DOM
  integration tests of the player are explicitly out of scope (NFR-010).
- **Forgejo CI** (`.forgejo/workflows/ci.yml`): on push/PR for `main` and
  `typescript` — Node 22, `npm ci`, `npm run typecheck`, `npm run build`,
  `npm run test` (NFR-010).

---

## 3. Layering and dependency rules

### 3.1 Layers

```
presentation /     src/main.ts · src/LoopPlayer.ts · src/RegionsManager.ts · src/dialogs.ts
entry layer        (DOM events in → handler logic → DataModel calls out; no direct
                   localStorage/IndexedDB access; dialogs/utils as leaves)

composition root  src/Context.ts
                  (lazily creates and hands out WaveSurfer, RegionsManager,
                   DataModel, LoopPlayer; fixes creation order)

state/persistence src/DataModel.ts
layer             (in-memory state · defensive normalization · localStorage ·
                   IndexedDB · session JSON — the only storage access point)

shared kernel     src/types.ts (state model + type guard) · src/utils.ts (pure helpers)

browser platform  Service Worker (public/sw.js) · IndexedDB · localStorage ·
                  Web Audio (via wavesurfer.js) · native <dialog> · FileReader
```

Static assets (`index.html`, `public/*`) form the deployment shell around this;
`index.html` binds the presentation layer to the DOM at startup.

### 3.2 Dependency rules

1. **Dependencies point downward.** Controllers depend on the persistence layer and
   the shared kernel; the shared kernel depends on nothing. `utils.ts` and
   `types.ts` import no project or third-party modules.
2. **DataModel is the single persistence gateway.** No module other than
   `DataModel` touches `localStorage` or `IndexedDB`. All writes follow the
   pattern *mutate via setter → explicit `saveToLocalStorage()`*; robustness
   (try/catch + `console.warn`, NFR-005) and shape tolerance (normalizers,
   NFR-006) are therefore centralized in one auditable place. The controllers stay
   storage-agnostic, which is what makes the DataModel normalizers unit-testable.
3. **Context is the composition root.** It is the only module allowed to
   instantiate the shared singletons. Controllers receive collaborators via Context
   getters (service-locator style) and keep only `import type` references to each
   other and to wavesurfer.js (`src/LoopPlayer.ts:1-8`,
   `src/RegionsManager.ts:2,5-7`), so there are no runtime import cycles between
   controllers; the wiring graph is owned in one file.
4. **Third-party audio code is confined.** The WaveSurfer instance is created only
   in `Context.getWaveSurfer` (FR-008); the Regions plugin is registered only in
   `RegionsManager`. `LoopPlayer` and `RegionsManager` use wavesurfer types only.
   Replacing or versioning the audio library is a one-module concern at the
   composition root.
5. **GUI state flows one way.** The DOM is not a state store: every user input
   event is immediately parsed, clamped and mirrored into the DataModel, and every
   GUI update (labels, info line, countdown, button state) originates either from
   an event handler or from a DataModel read (startup/audio-ready restore). The
   two-way coupling between the speed slider and the number input is mediated
   exclusively by `_applySpeed` (`src/LoopPlayer.ts:439-472`) so the controls
   cannot feed back into each other. Persisted state, not the DOM, is the source
   of truth across reloads.
6. **No storage logic in the presentation layer.** RegionsManager and LoopPlayer
   call DataModel mutators and `saveToLocalStorage()` but never serialize state
   themselves — session export/import is likewise fully delegated to the DataModel
   (FR-035/FR-036).
7. **Known, accepted coupling.** The active play region is referenced twice —
   `LoopPlayer.regionToPlay` (looping logic) and `RegionsManager.regionToPlay`
   (waveform widget + persistence) — pointing at the same plugin `Region` object
   and kept in sync by convention (creation return value, explicit clears). This
   is documented as a maintainability risk in section 9.

---

## 4. Key architectural data flows

### 4a. Audio file selection → decode → waveform → IndexedDB + localStorage

1. The user selects a file in `#audioFile` (`index.html:112`, `accept="audio/*,.m4a,.mp3,.wav"`); the `change` event reaches `LoopPlayer._onAudioFileSelected` (`src/LoopPlayer.ts:124-145`) (FR-001).
2. `_loadAudioBlob(file, file.name)` (`src/LoopPlayer.ts:155-178`) creates an object URL, registers one-shot `ready` and `error` handlers on the shared WaveSurfer, and calls `wavesurfer.load(url)`; the loaded-file label is set immediately (FR-005).
3. Concurrently, `DataModel.setFile(file)` (`src/DataModel.ts:337-353`) writes the raw `File` blob into IndexedDB — database `loopPlayerDb` (version 1), store `audioFiles`, key `currentAudio`, overwriting any previous blob (FR-002) — and records the file metadata in state; on resolution `saveToLocalStorage()` persists the metadata under `loopPlayer`, with a missing/unknown MIME type stored as `audio/*` (FR-003); a rejection of the chain is caught and logged via
`console.warn("Konnte die Audiodatei nicht speichern.", err)` and never breaks the
load flow (NFR-005). UI decode and IndexedDB write run independently of each other.
4. The previous play region and all markers are removed from the waveform and cleared from persisted state (`regionsManager.clearRegions()` / `clearAllMarkers()` → `DataModel.deletePlayRegion()` / `clearAllMarkers()` + save, `src/LoopPlayer.ts:139-142`, `src/RegionsManager.ts:42-58`), so stale positions are never carried over and `LoopPlayer.regionToPlay` is nulled
next to the `clearRegions()` call so no stale region reference survives file
selection (FR-006).
5. The file input value is reset (`src/LoopPlayer.ts:144`) so selecting the same file again re-triggers `change` (FR-001 AC3).
6. On `ready`: the permanent `_onAudioReady` handler (`src/LoopPlayer.ts:184-232`) fires **first** — it is registered during `_init()` (`src/LoopPlayer.ts:111`), i.e. before the per-load one-shot handler, and wavesurfer.js 7.12.12 invokes listeners in registration order. It restores speed (clamped, not re-persisted), wait time, the play region (start/end clamped to the actual duration; dropped when clamping leaves it empty, `end <= start`, and the stale persisted entry is wiped via `deletePlayRegion()` + save) and the markers (filtered to `[0, duration]`) (FR-028/FR-034/FR-025/FR-013). Afterwards the one-shot handler revokes the object URL, unregisters the error handler and sets the label to the file name (FR-005/FR-007).
7. On `error`: the object URL is revoked as well, the label becomes `Fehler beim Laden der Audiodatei`, and the failure is logged via `console.warn` (FR-007, NFR-008). A later successful load resets the label to the new file name (FR-005 AC3).

**Resource discipline:** exactly one object URL exists per load; both terminal outcomes revoke it, and each one-shot handler unregisters its counterpart (`wavesurfer.un`) so a late event of the other kind cannot fire a second time (FR-007).

### 4b. Startup restore

1. `main.ts` resolves all 17 required GUI elements through `getRequiredElement`; a missing element aborts startup with `Missing required GUI element: #<id>` (FR-050, `src/main.ts:13-37`).
2. A `Context` is created; the DataModel is obtained and `loadFromLocalStorage()` runs (first read). The defensive normalizer maps the persisted JSON to valid values or defaults — corrupted data degrades instead of throwing (NFR-005/006, section 5).
3. The persisted (clamped) speed and wait time are applied to the slider, number input, `N.NNx` display and wait-time input **before** the player exists, eliminating the HTML-default flash (`src/main.ts:43-49`; FR-028/FR-034, OBS-14). The HTML keeps `1.00x`/`0` only as a no-JS fallback (FR-028 AC2).
4. `context.createLoopPlayer()` wires all GUI and WaveSurfer events and calls `_loadAudioFromStorage()` (`src/LoopPlayer.ts:238-247`), which re-reads localStorage (a second, idempotent load — see section 9) and asks `DataModel.getFile()` for the metadata + blob join; the join succeeds only if **both** stored metadata and stored blob exist (`src/DataModel.ts:360-374`).
5. With blob and metadata present, `_loadAudioBlob` decodes and renders the waveform automatically (FR-004 AC1) and flow 4a step 6 applies (audio-ready restore). Otherwise the app starts empty with the label `Keine Datei geladen` (FR-004 AC2, FR-005).
6. Service worker registration runs after player creation and is independent of the audio flow (FR-040, `src/main.ts:57-114`).

### 4c. Playback & region looping

1. A play/pause click (button or the → shortcut, `src/LoopPlayer.ts:270-285,291-306`) — FR-010/FR-039.
2. If audio is playing: wait timers are cleared and `wavesurfer.pause()` is called; the `pause` event resets the button to the play state (FR-010, FR-032 AC2).
3. If paused and the clamped wait time (read fresh from the input, FR-031 AC4) is > 0: the countdown starts (flow 4e).
4. Otherwise `_startPlaybackRespectingRegion` (`src/LoopPlayer.ts:629-640`) runs: if the cursor lies inside the active region (`start <= pos < end`), playback starts as region playback (`wavesurfer.play(start, end)`); otherwise playback starts from the current position over the whole track (FR-013).
5. While playing with an active region, every `timeupdate` checks `currentTime >= region.end` and restarts region playback at `region.start` (`src/LoopPlayer.ts:529-538,572-574`) — the region loops continuously (FR-011). The wrap path calls `_playRegion` directly, bypassing the countdown, so there is **no wait between loop repetitions** (FR-033).
6. If playback finishes naturally with an active region (e.g. region end == track end), the `finish` handler restarts region playback (FR-012); without a region the track simply stops and the button resets to `Play` (FR-010 AC3, `src/LoopPlayer.ts:544-551`).
7. `Zum Anfang` (`src/LoopPlayer.ts:313-326`) seeks to the region start (or 0 without a region) and, if currently playing, resumes region/normal playback; while paused only the cursor moves (FR-014).
8. Click-to-seek is wavesurfer.js default behavior; clicking inside the play region or a marker is suppressed because the region click handler stops event propagation (FR-009, `src/RegionsManager.ts:174-176`).
9. The `play`/`pause` events drive the button icon/label so the control always reflects the real playback state, including programmatic stops (FR-010, `src/LoopPlayer.ts:556-565,647-660`).

### 4d. Region & marker lifecycle (create, manipulate, persist, drag-to-delete)

1. `Bereich hinzufügen` (`src/LoopPlayer.ts:340-355`): guard — with no audio (`duration <= 0`) the German dialog `Bitte lade zuerst eine Audiodatei` is shown and nothing changes (FR-016); otherwise a region spanning `[max(0, t-1), min(duration, t+2)]` around the current position is requested (FR-015).
2. `RegionsManager.createOrUsePlayRegion` (`src/RegionsManager.ts:91-113`): the first call adds the blue region (`rgba(67,97,238,0.3)`, draggable + resizable); every later call moves/resizes the **single** existing region via `setOptions` instead of adding another (FR-017). Creation and updates persist `{Start, End}` via the DataModel and refresh the region info line (FR-018/FR-020).
3. Dragging the region body or its handles fires the plugin's `region-updated` event → re-persist + info refresh (`src/RegionsManager.ts:150-158`); the handles are enlarged by `public/region-handle.css` (~40 px, dark, white border, squared corners) for easier grabbing (FR-018/FR-048).
4. `Bereich löschen` (`src/LoopPlayer.ts:331-334`, `src/RegionsManager.ts:42-49,210-213`): removes the region from the waveform, sets persisted `PlayRegion` to `null`, and resets the info line; looping then no longer applies (FR-019).
5. `Marker setzen` (`src/LoopPlayer.ts:362-376`): same no-audio guard (FR-016); then the modal `askText` dialog opens pre-filled with `Marker bei <formatted time>` (FR-021/FR-049). Cancelling (Abbrechen or Escape) or submitting an empty/whitespace-only label adds **no** marker; otherwise `RegionsManager.addMarkerAtCurrentPosition` adds a zero-width red draggable marker and persists the `{Time, Label}` list (FR-021/FR-022/FR-025, `src/RegionsManager.ts:67-82,236-246`).
6. Dragging a marker fires `region-updated`: if the new position falls below 1 % of the track duration the marker is removed from the waveform and from persisted state (drag-to-delete); any other position is re-persisted (FR-024, `src/RegionsManager.ts:150-166`).
7. Double-clicking a marker opens the same `askText` dialog to rename it; confirming a non-empty label updates the displayed content and the persisted label, cancel/empty keeps the old label. Double-clicking the play region only stops propagation (FR-023, `src/RegionsManager.ts:185-205`).
8. On audio-ready, persisted markers are re-instantiated only where `0 <= Time <= duration`; out-of-range markers are silently dropped for the new audio (FR-025, `src/LoopPlayer.ts:222-231`).

### 4e. Speed, wait time & countdown lifecycle

1. Speed slider `input` → `_applySpeed` (sync number input, persist, format); number input `input` (while typing) → apply (sync slider, no formatting); number input `change` (commit) → apply all, or on a non-numeric value reset the input to the slider value (`src/LoopPlayer.ts:383-431`) (FR-026/FR-029).
2. `_applySpeed` (`src/LoopPlayer.ts:439-472`) ignores NaN rates entirely (FR-029), clamps via `clampSpeed` to `[0.5, 2]` (FR-027), applies the rate to playback, syncs slider/input and the `N.NNx` display, and — when persisting — stores the **clamped** value (FR-027 AC2).
3. Wait-time `input`/`change` (`src/LoopPlayer.ts:479-487`): non-numeric values are not persisted (FR-030 AC2); any accepted change first clears running countdown timers and the display so the pending start timer can never fire with an outdated setting, and the handler never starts playback (FR-032 AC3); the clamped value is persisted (FR-030).
4. Play while paused with a clamped wait time > 0 → `_startWaitCountdown` (`src/LoopPlayer.ts:598-623`): the display shows `Warte: Ns` with `N = Math.round(waitSeconds)` (whole-second rounding, FR-031 AC3), a per-second interval decrements the display, and a `setTimeout` at `N × 1000` ms clears all timers and calls `_startPlaybackRespectingRegion` (FR-031).
5. Pressing play again during a countdown **restarts** it from the full duration (clear + restart, never cancel) (FR-032 AC1); pausing during playback clears timers and display (FR-032 AC2). The double-clear discipline guarantees the pending start timer cannot double-fire (FR-032 AC3).
6. Countdown expiry starts playback region-aware (FR-013); the startup/audio-ready restores re-apply speed and wait time without re-persisting them (FR-028/FR-034).

### 4f. Session export & import

**Export (FR-035):**

1. `Exportieren` (`src/LoopPlayer.ts:492-496`) triggers `DataModel.exportToJson()` (`src/DataModel.ts:496-511`).
2. The audio blob is read from IndexedDB; if one is stored it is encoded to a base64 data URL via `FileReader.readAsDataURL` and added under the top-level `Audio` key, making the session self-contained (FR-035 AC3, OBS-12).
3. The five state fields (`File` metadata only — no audio data — plus `PlayRegion`, `Markers`, `PlaybackSpeed`, `WaitTime`) are serialized pretty-printed with 2-space indentation into a JSON blob and downloaded as `loop_player_session.json` via a temporary object URL and a programmatic anchor click; the URL is revoked afterwards (FR-035 AC1/AC2).
4. If reading/encoding the audio fails, the export rejects and the failure is logged via `console.warn` — no dialog, no silent partial export (FR-035 AC4).

**Import (FR-036/FR-037/FR-038/FR-051):**

5. Selecting a `.json` file (`index.html:114`) opens an `askChoice` dialog (`src/LoopPlayer.ts:511-529`): `full` replaces the song and all session state, `settings` keeps the current song and `File` metadata and applies only region/markers/speed/wait (FR-051). Cancelling is a no-op; otherwise `DataModel.importFromJson(file, mode)` runs (`src/LoopPlayer.ts:530`).
6. On success the page is reloaded; a German dialog shows `Fehler beim Importieren der JSON-Datei: <reason>` on failure; the input value is reset in `finally` on success, failure and cancellation (FR-037/FR-038).
7. Pipeline (`src/DataModel.ts:525-545`): no file → `Keine Datei übergeben.`; text read via `FileReader` (`Datei konnte nicht als Text gelesen werden.` / `Datei konnte nicht gelesen werden.` on failure); `JSON.parse` plus top-level object gate → `Ungültiges Session-Datei-Format.` (FR-037).
8. `_normalizeState(parsed, current)` normalizes the five fields — missing fields keep current values, every present field is normalized per NFR-006 (FR-036). In `settings` mode only `PlayRegion`, `Markers`, `PlaybackSpeed` and `WaitTime` are applied; `_extractImportedAudio` is never called and `File` stays untouched, so the current audio blob in IndexedDB survives (FR-036 AC3).
9. In `full` mode, `_extractImportedAudio` (`src/DataModel.ts:471-489`) decodes only a string value starting with `data:` — `fetch(dataUrl)` → blob → IndexedDB (FR-036 AC5; the only `fetch` in app code, NFR-007). A decode failure aborts the import with `Die eingebettete Audiodatei konnte nicht geladen werden.` **before** any state merge, leaving the current state untouched. If embedded audio exists but the session has no `File` metadata, minimal metadata (`name ""`, type from the decoded blob or `audio/*`, size, `lastModified 0`) is derived so the audio can be restored (FR-036).
10. The merged state is saved to `localStorage`; the reload re-enters flow 4b. A full import restores the newly stored audio, region (clamped/dropped), markers (filtered) and settings; a settings-only import restores the unchanged audio and applies the session's region/markers/settings to it. A self-contained full session needs no prior audio load, an audio-less full session requires loading the audio first (FR-036 AC1/AC2; documented in the usage section, FR-046).

### 4g. Service worker install & update flow

1. `registerServiceWorker()` registers `./sw.js` when the browser supports Service Workers; registration failure is logged via `console.warn` and never fatal (FR-040, `src/main.ts:57-83,114`).
2. **Install** (`public/sw.js:10-12`): the five core assets with stable names — `./`, `./region-handle.css`, `./manifest.webmanifest`, `./icons/icon-192.png`, `./icons/icon-512.png` — are pre-cached into `loopplayer-v4`, then `skipWaiting()` is called (FR-042). The hashed build outputs (JS bundle, bundled CSS, icon fonts) cannot be pre-cached (names unknown at authoring time) and enter the cache on first use instead (FR-043).
3. **Activate** (`public/sw.js:14-20`): all caches other than `loopplayer-v4` are deleted and `clients.claim()` takes control of open pages, so a new version takes effect immediately after reload (FR-042 AC2).
4. **Runtime caching** (`public/sw.js:23-39`): all GET http(s) requests are served stale-while-revalidate — the cached response is returned immediately while a background network fetch refreshes the cache (`res.ok` or opaque responses are cached on first use); a network failure falls back to the cached copy. Because all third-party CSS is bundled, this covers only the app's own assets (FR-043, NFR-001).
5. **Update detection** (`src/main.ts:64-78`): a waiting worker while a controller exists, or an installing worker reaching `installed` while a controller exists, triggers the banner; the very first installation (no previous controller) shows no banner (FR-041 AC3).
6. The banner (`role="status"`, fixed at the bottom, German, added at most once — id guarded) offers `Neu laden`, which reloads the page so the waiting worker activates; with the stale-while-revalidate cache the updated assets may first need the background fetch to have refreshed the cache (FR-041, `src/main.ts:89-112`).

**Offline model (NFR-001):** after one full online visit, the app shell and all bundled assets come from the SW cache and the audio comes from IndexedDB, so a previously loaded file works offline. The first-ever visit still requires network access (the SW can only cache after being installed) — a documented limitation.

---

## 5. Persisted state model and normalization contract

### 5.1 Shape

The persisted state (`localStorage` key `loopPlayer`) is exactly:

```jsonc
{
  "File":           { "name": "...", "type": "...", "size": 0, "lastModified": 0 } | null,
  "PlayRegion":     { "Start": 0, "End": 0 } | null,
  "Markers":        [ { "Time": 0, "Label": "..." } ],
  "PlaybackSpeed":  1,      // clamped to [0.5, 2]
  "WaitTime":       0       // clamped to [0, 10]
}
```

Types: `src/types.ts:29-71` (`StoredFileMeta`, `PlayRegionData`, `MarkerData`,
`LoopPlayerData`, `AudioFile`, `SessionImportMode`); defaults: `src/DataModel.ts:28-34`. The audio
**blob** never enters this JSON — it lives only in IndexedDB (`loopPlayerDb` /
`audioFiles` / `currentAudio`, FR-002); `AudioFile` (metadata + blob) exists only
as the in-memory return shape of `DataModel.getFile()`. Session files additionally
contain an optional top-level `Audio` key (base64 data URL) when audio was stored
at export time (FR-035/FR-036, OBS-12).

### 5.2 Field table

| Field | Type | Default | Normalization | Stored in |
|---|---|---|---|---|
| `File` | `StoredFileMeta \| null` | `null` | non-object → `null`; wrong-typed members → `""` / `"audio/*"` / `0` / `0` (`_toStoredFileMeta`, `src/DataModel.ts:115-129`) | localStorage + session (metadata only) |
| `PlayRegion` | `{Start, End} \| null` | `null` | kept only when both are finite numbers; swapped when `End < Start`; otherwise `null` (`src/DataModel.ts:138-155`) | localStorage + session |
| `Markers` | `{Time, Label}[]` | `[]` | non-array → `[]`; entries kept only with finite-number `Time` and string `Label` (`src/DataModel.ts:164-184`); restore additionally filtered to `[0, duration]` (`src/LoopPlayer.ts:222-231`) | localStorage + session |
| `PlaybackSpeed` | `number` | `1` | finite numbers clamped to `[0.5, 2]`, otherwise `1` (`src/DataModel.ts:193-197`) | localStorage + session |
| `WaitTime` | `number` | `0` | finite numbers clamped to `[0, 10]`, otherwise `0` (`src/DataModel.ts:206-210`) | localStorage + session |
| `Audio` (session only) | `string` | absent | decoded only when a string starting with `data:`; otherwise ignored — never fetched (`src/DataModel.ts:474-477`) | session export/import only |

### 5.3 Normalization contract (NFR-006, OBS-08)

1. **Single gate.** One private `_normalizeState` (`src/DataModel.ts:80-107`) is
   used by **both** load paths — `loadFromLocalStorage` and `importFromJson` — so
   persisted and imported data pass through identical validation.
2. **Top level must be an object** (`isRecord`, `src/types.ts:74-76`); otherwise
   the whole input is ignored and defaults/current values survive.
3. **Unknown fields are dropped; missing fields keep the current (`base`) values**
   — imports merge into the live state rather than replacing it (FR-036).
4. **Every known field is validated field-by-field** per the table above; nested
   invalid values degrade to normalized defaults — no unchecked casts anywhere
   (NFR-006 AC1).
5. **Defense in depth at use time.** Beyond storage normalization, the applied
   rate is clamped again by `clampSpeed` in `_applySpeed`
   (`src/LoopPlayer.ts:452`) and the wait time by `clampWaitTime` at play time
   (`src/LoopPlayer.ts:292-294`) (FR-027/FR-031).
6. **Robustness.** `localStorage` reads/writes are wrapped in try/catch with
   `console.warn`; a corrupted `loopPlayer` value yields default state instead of
   an exception; IndexedDB operations are promise-based and reject on error
   (NFR-005). Storage failures are logged, never surfaced as dialogs (NFR-008).
7. **Writes are normalized too.** `saveToLocalStorage` maps `File` through
   `_toStoredFileMeta` before serializing (`src/DataModel.ts:42-45`), so the
   stored shape is always the canonical metadata shape.

---

## 6. External dependencies

| Dependency | Version (`package.json`) | License (FR-047) | Role in the architecture | Where used |
|---|---|---|---|---|
| `wavesurfer.js` | ^7.0.0 | BSD-3-Clause | Waveform rendering, audio decoding/playback (Web Audio), seeking, playback rate; Regions plugin provides the play region and marker widgets | Instance created in `src/Context.ts:40-49`; plugin registered in `src/RegionsManager.ts:31-33`; type-only imports in `src/LoopPlayer.ts:1-2`, `src/RegionsManager.ts:2` |
| `bootstrap` | ^5.3.8 | MIT | CSS-only layout/styling (grid, buttons, form controls). No Bootstrap JavaScript is used; all interactivity is application code | Bundled via `import` in `src/main.ts:1` |
| `bootstrap-icons` | ^1.13.2 | MIT | Icon font + CSS for all control icons | Bundled via `import` in `src/main.ts:2` |

All three are npm dependencies bundled into the build — **no CDN requests**
(OBS-09/OBS-13, NFR-001/003/007). Versions and licenses are credited in the footer
(`index.html:196-203`, FR-047).

**Browser platform APIs** (no polyfills; evergreen browsers only, NFR-002):

- Service Worker API — `public/sw.js` + registration/update banner in `src/main.ts` (FR-040–FR-043).
- IndexedDB — audio blob persistence in `src/DataModel.ts:217-274` (FR-002).
- `localStorage` — state persistence in `src/DataModel.ts:40-68` (FR-003).
- Web Audio — indirectly via wavesurfer.js (playback, playback rate).
- Native `<dialog>` / `showModal()` — accessible modal helpers in `src/dialogs.ts` (FR-049).
- `FileReader` — session text read and audio→data-URL encoding (`src/DataModel.ts:279-329`).
- Blob object URLs — audio loading (`src/LoopPlayer.ts:155-178`) and session download (`src/DataModel.ts:505-510`).
- `fetch` — exactly one call site: decoding a local `data:` URL during session import (`src/DataModel.ts:480`, NFR-007).

---

## 7. Technology decisions, rationale and constraints

### 7.1 Decisions

| # | Decision | Rationale | Alternative considered / rejected |
|---|---|---|---|
| D1 | **Strict TypeScript as a build gate** (`tsc --noEmit` inside `npm run build` + `typecheck` script; strict flags, `tsconfig.json:8-15`) | A solo-maintained GUI app benefits most from compile-time integrity; combined with the runtime fail-fast DOM check (FR-050) this gives two integrity layers at zero runtime cost | Plain JS / looser tsconfig — rejected: no build gate, NFR-004 violated |
| D2 | **Vite 7 with relative base `./`** (`vite.config.ts:4`) | The bundle is deployable from any subdirectory without reconfiguration (NFR-003 AC1); fast dev server on port 8080 (`vite.config.ts:5-8`) | Absolute base — rejected: breaks subdirectory deployments |
| D3 | **ES2022 target, ES2023 + DOM lib, no down-transpilation** (`tsconfig.json:3-6`) | Musicians' desktop browsers are evergreen; ES2022 keeps the output lean and the SW/IndexedDB/Web Audio requirements explicit (NFR-002) | Legacy transpilation — rejected: NFR-002 explicitly excludes old browsers |
| D4 | **Hand-written 39-line service worker** (pre-cache list + stale-while-revalidate + `skipWaiting`/`clients.claim`, versioned by the cache-name constant `loopplayer-v4`) | The asset surface is small and mostly stable-name; a hand-written SW is fully auditable and adds no dependency. Cache-name bumping on each release is the accepted cost | `vite-plugin-pwa` / Workbox — rejected as speculative complexity for a 6-asset app; generated precache manifests would automate the hashed-asset gap but add a build dependency |
| D5 | **All third-party CSS bundled via npm imports, no CDN** | Offline capability (NFR-001), privacy/no third-party requests (NFR-007), deterministic builds (NFR-003); resolves OBS-09/OBS-13 | CDN `<link>` tags — rejected: breaks offline after first load and adds third-party requests |
| D6 | **Client-only, no backend; localStorage + IndexedDB as the only stores** | Privacy by construction (NFR-007): user audio never leaves the device; simplest architecture that meets the requirement | Backend/account storage — out of scope per `doc/requirements.md` section 1 |
| D7 | **Native `<dialog>`-based prompt/message/choice helpers** | Accessibility (focus trapping, FR-049/FR-051/NFR-009), German-styled dialogs (NFR-008), resolves OBS-01; zero dependencies | `window.prompt`/`alert`/`confirm` — rejected (OBS-01); a modal library — rejected as unnecessary dependency |
| D8 | **Manual composition via a `Context` service locator** | Five modules do not justify a DI framework; the composition root makes the creation order (DataModel → WaveSurfer → RegionsManager → LoopPlayer) explicit and testable | DI container / framework (React/Vue/etc.) — rejected: speculative complexity for a single-view app |
| D9 | **Bootstrap CSS-only** | Layout/styling utility without JS payload; all interactive behavior is owned by the app's controllers | Bootstrap JS bundle — rejected: unused functionality |
| D10 | **DataModel as the single persistence gateway** (rule 2, section 3.2) | Centralizes robustness (NFR-005) and shape tolerance (NFR-006), keeps controllers storage-agnostic and the normalizers unit-testable | Scattered storage access — rejected: untestable and fragile |
| D11 | **Page reload as the import application mechanism for both import modes** (FR-036/FR-051) | Reuses the entire, already-implemented startup restore path (flow 4b) for full replacement and for settings-only overlay (current blob survives, region/markers are re-clamped to its duration) instead of duplicating live-state patching in the UI | Live in-place application of imported state — rejected: would need a second state-propagation path through all controllers for no user-visible benefit |

### 7.2 Constraints from the non-functional requirements

| NFR | Architectural consequence |
|---|---|
| **NFR-001** — offline after first visit | Service worker pre-cache + SWR (section 4g), bundled CSS/fonts (D5), audio from IndexedDB (FR-002). First-visit offline use is impossible and documented as a limitation (also stated in the usage section, `index.html:190-192`) |
| **NFR-002** — ES2022 baseline, modern browsers | `tsconfig.json:3-6`; service worker/IndexedDB/Web Audio required; no legacy fallbacks |
| **NFR-003** — Vite bundle, relative base, port 8080 | `vite.config.ts`; npm scripts (`package.json:6-13`); build output includes bundled CSS and icon font files |
| **NFR-004** — strict TS build gate | `tsc --noEmit` in `build` and `typecheck`; strict flag set; enforced again in CI |
| **NFR-005** — persistence robustness | All storage I/O centralized in DataModel with try/catch + `console.warn`; IndexedDB rejects instead of silently succeeding; corrupted state → defaults (section 5.3 item 6) |
| **NFR-006** — data-shape tolerance | Single normalizer for load + import; field table in section 5.2; unit-tested in `src/DataModel.test.ts` |
| **NFR-007** — local-only data handling | No backend, no CDN, no telemetry; the only `fetch` decodes a `data:` URL; non-`data:` `Audio` values are never fetched (section 4f step 7) |
| **NFR-008** — German feedback via dialogs | All user-facing failures use `showMessage`/`askText` or the loaded-file label; storage issues stay console-only |
| **NFR-009** — accessibility baseline | `aria-live="polite"` on countdown, region info and loaded-file label; `aria-label`s on the file inputs and speed number input; `<dialog>` focus trapping; editable-field exemption for shortcuts. Waveform region/marker manipulation is **mouse-only** — documented limitation (OBS-11) |
| **NFR-010** — maintainability, tests, CI | Eight small single-responsibility modules with JSDoc; shared types in `src/types.ts`; Prettier; Vitest + happy-dom unit tests for the pure/normalization/dialog layers; Forgejo CI running typecheck + build + test (full player DOM integration tests explicitly out of scope) |

---

## 8. Requirements traceability (requirements → architecture elements)

Every functional and non-functional requirement mapped to the architectural
element(s) that realize it. (The inverse mapping, code → requirements, is in
`doc/requirements.md` section 6.)

| Requirement | Architecture element(s) / mechanism |
|---|---|
| FR-001 | Audio file input (`index.html:112`); `LoopPlayer._onAudioFileSelected` + `_loadAudioBlob` (`src/LoopPlayer.ts:124-178`) |
| FR-002 | DataModel IndexedDB layer — `loopPlayerDb`/`audioFiles`/`currentAudio` (`src/DataModel.ts:16-20,217-274,337-353`) |
| FR-003 | `DataModel.setFile` metadata + localStorage persistence (`src/DataModel.ts:337-353`); `StoredFileMeta` (`src/types.ts:29-34`) |
| FR-004 | Startup restore order in `main.ts` (`src/main.ts:39-51`); `LoopPlayer._loadAudioFromStorage` (`src/LoopPlayer.ts:238-247`); `DataModel.getFile` metadata+blob join (`src/DataModel.ts:360-374`) |
| FR-005 | `loadedFileName` label updates (`src/LoopPlayer.ts:155-178,238-247`); element with `aria-live` (`index.html:113`) |
| FR-006 | Clear regions/markers on new file (`src/LoopPlayer.ts:139-142`); `RegionsManager.clearRegions`/`clearAllMarkers` (`src/RegionsManager.ts:42-58`) |
| FR-007 | One-shot ready/error handlers + object-URL revoke + German error label (`src/LoopPlayer.ts:155-178`) |
| FR-008 | `Context.getWaveSurfer` configuration (`src/Context.ts:40-49`); `#waveform` container + height (`index.html:14,121`) |
| FR-009 | Region click propagation stop (`src/RegionsManager.ts:174-176`); wavesurfer default click-to-seek |
| FR-010 | `_onPlayPause` + `play`/`pause`/`finish` state sync (`src/LoopPlayer.ts:291-306,544-565,647-660`); button markup (`index.html:124-127`) |
| FR-011 | `_onTimeUpdate` region wrap + `_playRegion` (`src/LoopPlayer.ts:529-538,572-574`) |
| FR-012 | `_onFinish` region restart (`src/LoopPlayer.ts:544-551`) |
| FR-013 | `_startPlaybackRespectingRegion` region-aware start (`src/LoopPlayer.ts:629-640`) |
| FR-014 | `_onJumpToStart` region-aware jump + resume (`src/LoopPlayer.ts:313-326`); button (`index.html:140-143`) |
| FR-015 | `_onAddRegion` ±1/+2 s clamped region (`src/LoopPlayer.ts:340-355`); button (`index.html:128-131`) |
| FR-016 | No-audio guards + `showMessage("Bitte lade zuerst eine Audiodatei")` (`src/LoopPlayer.ts:341-344,363-366`; `src/dialogs.ts:129-140`) |
| FR-017 | `RegionsManager.createOrUsePlayRegion` single-region reuse (`src/RegionsManager.ts:91-113`) |
| FR-018 | Region drag/resize + persistence + info update (`src/RegionsManager.ts:91-113,150-158,228-231`); handle styling (`public/region-handle.css:2-10`) |
| FR-019 | `_onClearRegions` + `clearRegions` + persisted `null` (`src/LoopPlayer.ts:331-334`; `src/RegionsManager.ts:42-49,210-213`) |
| FR-020 | `updateRegionInfo` + `formatTime` (`src/RegionsManager.ts:118-130`; `src/utils.ts:11-16`); info element (`index.html:159-161`) |
| FR-021 | `_onAddMarker` + `askText` prefill/no-op rules (`src/LoopPlayer.ts:362-376`; `src/dialogs.ts:80-121`); `addMarkerAtCurrentPosition` (`src/RegionsManager.ts:67-82`) |
| FR-022 | Zero-width red draggable, non-resizable, non-editable marker options (`src/RegionsManager.ts:67-82`) |
| FR-023 | `_onRegionDoubleClicked` rename + cancel/empty no-op + region double-click propagation stop (`src/RegionsManager.ts:185-205`) |
| FR-024 | `_onRegionUpdated` drag-to-delete below 1 % / re-persist (`src/RegionsManager.ts:150-166`) |
| FR-025 | Marker persistence (`src/RegionsManager.ts:236-246`), restore filtered to duration (`src/LoopPlayer.ts:222-231`), list normalization (`src/DataModel.ts:164-184`) |
| FR-026 | Dual speed controls (`index.html:146-149`) + three handlers + `_applySpeed` sync (`src/LoopPlayer.ts:383-472`) |
| FR-027 | `clampSpeed` clamping + persisted clamped value (`src/LoopPlayer.ts:439-472`; `src/utils.ts:25-27`) |
| FR-028 | Pre-player startup restore (`src/main.ts:43-49`) + audio-ready restore without re-persisting (`src/LoopPlayer.ts:185-192`) |
| FR-029 | NaN tolerance in input/commit/apply (`src/LoopPlayer.ts:398-410,417-431,448-450`) |
| FR-030 | `_onWaitTimeChange` persist clamped, NaN ignored (`src/LoopPlayer.ts:479-487`; `src/utils.ts:36-38`); input (`index.html:152-153`) |
| FR-031 | `_startWaitCountdown` whole-second display + delayed start (`src/LoopPlayer.ts:291-306,598-623`); countdown element (`index.html:156`) |
| FR-032 | Countdown restart/cancel semantics: `_onPlayPause`, `_onWaitTimeChange`, `_clearWaitTimers` (`src/LoopPlayer.ts:291-306,479-487,579-623`) |
| FR-033 | Loop wrap path bypasses the countdown (`src/LoopPlayer.ts:529-538,572-574`) |
| FR-034 | Wait-time restore at startup (`src/main.ts:49`) and on audio-ready (`src/LoopPlayer.ts:194-196`) |
| FR-035 | `DataModel.exportToJson` + optional base64 `Audio` (`src/DataModel.ts:496-511`); trigger + warn on failure (`src/LoopPlayer.ts:492-496`); button (`index.html:116-119`) |
| FR-036 | `LoopPlayer._onImportJson` + reload (`src/LoopPlayer.ts:505-540`); `DataModel.importFromJson` with full/settings modes + `_extractImportedAudio` data:-URL-only decode + metadata derivation (`src/DataModel.ts:471-568`); input (`index.html:114`) |
| FR-037 | German import error messages (`src/DataModel.ts:279-298,484-488,525-545`) + dialog (`src/LoopPlayer.ts:533-537`) |
| FR-038 | Import input reset in `finally`, also on cancellation (`src/LoopPlayer.ts:537-539`) |
| FR-039 | Window keydown handler with `!e.repeat`, `preventDefault`, editable exemption (`src/LoopPlayer.ts:257-285`); docs (`index.html:184-189`) |
| FR-040 | Service worker registration (`src/main.ts:57-83,114`; `public/sw.js`) |
| FR-041 | Update detection + German banner (`src/main.ts:64-78,89-112`); banner styles (`index.html:91-105`) |
| FR-042 | SW install pre-cache + activate cleanup (`public/sw.js:1-20`) |
| FR-043 | SW stale-while-revalidate fetch handler (`public/sw.js:22-39`) |
| FR-044 | PWA manifest (`public/manifest.webmanifest:1-15`) + HTML links/theme color (`index.html:7-10`) |
| FR-045 | German UI strings across `index.html`, `src/LoopPlayer.ts`, `src/RegionsManager.ts`, `src/dialogs.ts`, `src/DataModel.ts`, `src/main.ts` |
| FR-046 | `Bedienungsanleitung` section (`index.html:166-192`) |
| FR-047 | Credits footer with versions/licenses + bundling note (`index.html:196-203`) |
| FR-054 | German `#privacy` section in `index.html`: local-only storage, no server/account/analytics, bundled assets without external runtime loads, same-origin service-worker caching, local `data:`-URL decoding, external links only on click (details in NFR-007) |
| FR-048 | Enlarged region handles (`public/region-handle.css:2-10`) |
| FR-049 | `askText`/`askChoice`/`showMessage` modal helpers + `dialog.lp-dialog` styles (`src/dialogs.ts:1-205`; `index.html:61-89`) |
| FR-050 | `getRequiredElement` fail-fast lookup over all 17 elements (`src/main.ts:13-37`) |
| FR-051 | Import mode choice: `askChoice` call (`src/LoopPlayer.ts:511-530`), `DialogChoice`/`SessionImportMode` (`src/dialogs.ts:124-192`; `src/types.ts:71`), settings-only branch (`src/DataModel.ts:546-553`) |
| FR-052 | Separate `Audio:`/`Session:` header labels (`index.html`, `src/main.ts` element map), `getSessionFileName()` plus `loopPlayerSession` tracking metadata (`src/DataModel.ts`), rendered by `LoopPlayer._updateSessionStatus` |
| FR-053 | Baseline snapshot in `src/DataModel.ts` (`_snapshotState`, `isSessionDirty`, `_saveSessionMeta`/`_loadSessionMeta`), payload-free `STATE_CHANGE_EVENT` (`src/types.ts`), `sessionStatus` badge (`index.html`, `src/LoopPlayer.ts`) |
| NFR-001 | SW pre-cache + SWR (`public/sw.js`); IndexedDB audio (`src/DataModel.ts:239-274`); bundled CSS (`src/main.ts:1-2`); documented first-visit limitation (`index.html:190-192`) |
| NFR-002 | ES2022 target / ES2023+DOM lib (`tsconfig.json:3-6`); browser API requirements |
| NFR-003 | Vite config (`vite.config.ts`); npm scripts (`package.json:6-13`) |
| NFR-004 | Strict TS flags + build gate (`tsconfig.json:8-15`; `package.json:8,10`) |
| NFR-005 | Centralized storage robustness (`src/DataModel.ts:40-51,57-68,239-274`) |
| NFR-006 | Defensive normalizers (`src/DataModel.ts:80-214`; `src/types.ts:74-76`) |
| NFR-007 | Local-only processing; single `data:`-URL `fetch` (`src/DataModel.ts:471-489`); no backend/CDN |
| NFR-008 | German dialog/error strings (`src/dialogs.ts`; `src/LoopPlayer.ts:341-344,363-366,514-518`; `src/DataModel.ts:521-551`) |
| NFR-009 | `aria-live`/`aria-label` markup (`index.html:112-160`), dialog focus trapping (`src/dialogs.ts:52-70`), shortcut exemption (`src/LoopPlayer.ts:257-263`); waveform mouse-only limitation |
| NFR-010 | Module split + JSDoc (`src/*.ts`); tests (`src/utils.test.ts`, `src/dialogs.test.ts`, `src/DataModel.test.ts`); format script (`package.json:11`); CI (`.forgejo/workflows/ci.yml`) |

---

## 9. Known limitations, risks and architectural assumptions

### 9.1 Documented limitations (accepted, aligned with `doc/requirements.md`)

1. **First-visit offline gap (NFR-001).** The service worker can only cache assets
   once installed, so a first-ever visit without network cannot yield a fully
   working app; there are no external fallbacks (D5). Documented in the usage
   section (`index.html:190-192`).
2. **Waveform manipulation is mouse-only (NFR-009, OBS-11).** Regions and markers
   have no keyboard operation and no ARIA roles/labels; the waveform widget is
   delegated to wavesurfer.js. Accepted and documented; not scheduled.
3. **Single audio file.** Exactly one audio blob is retained (`currentAudio`);
   loading another overwrites it (FR-002 AC2). Multi-file management is out of
   scope.
4. **Whole-second wait time.** Fractional seconds are rounded
   (`Math.round`) rather than supported (FR-031 AC3; OBS-03 decision).
5. **Storage failures degrade silently by design (NFR-005/008).** localStorage/
   IndexedDB problems are logged via `console.warn` (persistence is lost) and are
   intentionally not surfaced as dialogs.

### 9.2 Risks and observations

1. **Duplicated play-region reference.** `LoopPlayer.regionToPlay` and
   `RegionsManager.regionToPlay` reference the same plugin `Region` object and are
   kept in sync by convention (creation return value, explicit clears in
   `_onClearRegions`). A future change to the region lifecycle must touch both;
   this is the main maintainability hotspot of the current design (section 3.2
   rule 7).
2. **Redundant startup state load.** `loadFromLocalStorage()` runs twice at
   startup — in `main.ts:41` (for the pre-player control restore) and again in
   `LoopPlayer._loadAudioFromStorage` (`src/LoopPlayer.ts:239`). Harmless today
   (normalization is idempotent for valid data) but worth simplifying if the
   startup sequence changes.
3. **Object-URL lifecycle depends on wavesurfer events.** `_loadAudioBlob` relies
   on wavesurfer emitting exactly one of `ready`/`error` per load. Both handlers
   unregister each other and revoke the URL, so the normal cases are leak-free;
   a hypothetical neither-case hang would retain the URL until GC.
4. **Session files can be large.** Self-contained sessions embed the audio as
   base64 (~1.37× the blob size). Accepted for portability (OBS-12 decision).
5. **Manual cache-version bumping.** The SW cache name `loopplayer-v4`
   (`public/sw.js:1`) must be bumped by hand on each service worker change;
   forgetting the bump leaves clients on the old cache (mitigated by the
   stale-while-revalidate runtime cache, which still refreshes assets when
   online).
6. **Stale inline comment in the SW — resolved.** The `public/sw.js:22` comment
   used to mention "CDN assets (Bootstrap)" although Bootstrap is bundled since
   OBS-09/OBS-13; it was corrected during the design stage to describe the
   bundled-asset caching (see `doc/design.md` §10, item 1), so this observation is
   closed. The caching behavior itself was always correct and is unchanged.
7. **Test coverage is deliberately narrow (NFR-010).** Pure helpers, dialogs and
   DataModel normalization are unit-tested; `LoopPlayer`/`RegionsManager` DOM
   integration and the service worker are not (explicitly out of scope).
8. **No i18n mechanism.** All UI strings are hardcoded German; extracting them
   would be a cross-cutting change (assumption 2).

### 9.3 Architectural assumptions (from `doc/requirements.md` section 7)

1. **Single user, single device, single file.** `localStorage`/IndexedDB are
   per-browser and not synced.
2. **German-only audience.** No i18n planned (FR-045).
3. **Library behavior is part of the contract.** Seeking, `play(start, end)` loop
   semantics, region dragging and waveform rendering are delegated to
   wavesurfer.js 7; the requirements treat the observed library behavior as
   authoritative.
4. **HTTPS or localhost deployment.** Required for service worker and PWA install
   (NFR-001, FR-044).
5. **Desktop-first usage.** Responsive Bootstrap grid, but region/marker
   interactions are pointer-centric (NFR-009 limitation).