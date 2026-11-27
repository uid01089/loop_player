# LoopPlayer — Design

| | |
|---|---|
| **Document** | `doc/design.md` |
| **Status** | As-is code-level design baseline — documents the implemented modules and their contracts; aligned with `doc/requirements.md` 1.0.0 and `doc/architecture.md` 1.0.0 |
| **Version** | 1.0.0 (matches `package.json`) |
| **Last updated** | 2026-11-27 |
| **Related documents** | `doc/requirements.md` (input — authoritative requirements FR-001…FR-054, NFR-001…NFR-010, traceability §6, resolved findings §8); `doc/architecture.md` (companion system-level design — component view §2, layering §3, data flows §4, technology decisions §7) |

**Conventions:** `FR-nnn` functional, `NFR-nnn` non-functional, `OBS-nn` resolved
findings (see `doc/requirements.md` section 8). Code references use `file:line` **as
read on 2026-10-17 after the design-stage and review fixes recorded in section 10**
(`src/LoopPlayer.ts` is 661 lines as of this writing); re-verify after refactors.
Architecture flow names (flows 4a–4g of `doc/architecture.md` section 4) are reused
here so both documents stay comparable.

---

## 1. Design overview

### 1.1 Scope

This document specifies the code-level design of the implemented LoopPlayer
application: public exports and signatures of every module, internal state, event
wiring, the persisted data model and its normalization contract, the key algorithms
(play/pause, looping, countdown, audio load, region/marker lifecycle, session
export/import, shortcuts, startup), error handling, accessibility patterns, and the
unit-test design. It does not restate the system-level component view — that is
`doc/architecture.md` sections 2–4 — but every statement here is consistent with it.

### 1.2 Module map

Same decomposition as `doc/architecture.md` section 2.1; the section reference in
the last column points to the detailed design in this document.

| Component | File(s) | Single responsibility | Detailed in |
|---|---|---|---|
| Entry & bootstrap | `src/main.ts` | Fail-fast DOM resolution, startup restore order, service worker registration + update banner | §2.1 |
| Composition root | `src/Context.ts` | Lazy shared singletons: WaveSurfer, RegionsManager, DataModel; creates LoopPlayer | §2.2 |
| Main controller | `src/LoopPlayer.ts` | GUI + WaveSurfer event wiring, audio loading & object-URL lifecycle, region looping, speed/wait-time/countdown, keyboard shortcuts, session import/export triggers | §2.3 |
| Region & marker manager | `src/RegionsManager.ts` | Play region + markers on the waveform (create/drag/resize/delete/rename/info), persistence via DataModel | §2.4 |
| Persistence gateway | `src/DataModel.ts` | In-memory state, defensive normalization, localStorage + IndexedDB persistence, JSON session export/import | §2.5 |
| Shared types | `src/types.ts` | `GuiElements`, state model types, `isRecord` type guard | §2.6 |
| Pure helpers | `src/utils.ts` | `formatTime`, `clampSpeed`, `clampWaitTime` (dependency-free) | §2.7 |
| Dialog helpers | `src/dialogs.ts` | Accessible native `<dialog>`-based `askText` / `showMessage` | §2.8 |
| Static shell | `index.html`, `public/sw.js`, `public/manifest.webmanifest`, `public/region-handle.css` | German UI markup/styles, service worker, PWA manifest, region-handle styling | §4.11, §6 |
| Tooling | `vite.config.ts`, `tsconfig.json`, `package.json`, `.forgejo/workflows/ci.yml`, `src/*.test.ts` | Build, strict type gate, tests, CI | §7 |

### 1.3 Layering and dependency rules (summary)

The layering and its rules are specified in `doc/architecture.md` section 3; the
code-level consequences that shape every signature below are:

1. **Dependencies point downward** — controllers → DataModel → shared kernel
   (`types.ts`/`utils.ts` import nothing).
2. **DataModel is the only storage gateway.** No other module touches
   `localStorage`, `IndexedDB` or session JSON; controllers follow the pattern
   *mutate via setter → explicit `saveToLocalStorage()`* (FR-018/FR-025
   persistence, NFR-005/006 centralization).
3. **Context is the composition root** (service-locator style, architecture
   decision D8); controllers hold only `import type` references to each other
   (`src/LoopPlayer.ts:5-8`, `src/RegionsManager.ts:5-7`), so there are no runtime
   import cycles between controllers.
4. **wavesurfer.js is confined**: the instance is created only in
   `Context.getWaveSurfer` (FR-008), the Regions plugin only in
   `RegionsManager`; the controllers import wavesurfer types only.
5. **The DOM is not a state store**: every input event is parsed, clamped and
   mirrored into the DataModel; every GUI update originates from an event handler
   or a DataModel read. The persisted state, not the DOM, is the source of truth
   across reloads.

---

## 2. Module designs

### 2.1 `src/main.ts` — Entry & bootstrap (114 lines)

**Responsibility.** The only startup path: bundle third-party CSS, resolve all
required DOM elements fail-fast, apply persisted speed/wait-time before the player
exists, create the player, and register the service worker with the update banner
(FR-028/FR-034/FR-040/FR-041/FR-050).

**Public exports.** None — `main.ts` is a side-effectful entry module bundled by
Vite (`index.html:107`).

**Module-level side effects and order** (top-to-bottom):

1. `import "bootstrap/dist/css/bootstrap.min.css"` and
   `import "bootstrap-icons/font/bootstrap-icons.css"` (`src/main.ts:1-2`) —
   bundled CSS delivery, no CDN (OBS-09/OBS-13, NFR-001/003/007).
2. `guiElements` resolution — 15 fail-fast lookups (`src/main.ts:21-37`).
3. Startup sequence (see §4.1): `Context` + first `loadFromLocalStorage()`
   (`src/main.ts:39-41`), pre-player control restore (`src/main.ts:43-49`),
   `context.createLoopPlayer()` (`src/main.ts:51`).
4. `registerServiceWorker()` call (`src/main.ts:114`).

**Functions.**

```ts
function getRequiredElement<T extends HTMLElement>(id: string): T
```
Returns `document.getElementById(id)` cast to `T`; **throws**
`Error("Missing required GUI element: #<id>")` if absent (`src/main.ts:13-19`).
This is the FR-050 fail-fast gate: the first missing id aborts startup before any
listener is attached.

```ts
function registerServiceWorker(): void
```
No-op when `"serviceWorker" in navigator` is false (`src/main.ts:58-60`).
Otherwise registers `./sw.js`; on resolution: if `registration.waiting &&
navigator.serviceWorker.controller` → `showUpdateBanner()` (a waiting worker with
an existing controller = an update is ready, FR-041); subscribes to
`registration.updatefound` and shows the banner when the installing worker reaches
`state === "installed"` while a controller exists (`src/main.ts:68-78`). Registration
failure is logged via `console.warn("Service Worker konnte nicht registriert werden.", error)`
and never fatal (`src/main.ts:80-82`, FR-040, NFR-008).

```ts
function showUpdateBanner(): void
```
Id-guarded (`#swUpdateBanner` already present → return, so the banner appears at
most once, `src/main.ts:90-92`); creates `div.sw-update-banner` with
`role="status"`, a text node `Neue Version verfügbar`, and a `Neu laden` button
(`btn btn-sm btn-light`) whose click handler calls `location.reload()`
(`src/main.ts:94-111`). Styling comes from the inline `.sw-update-banner` rules
(`index.html:91-105`, fixed bottom pill, FR-041).

**Internal state.** None beyond the `guiElements` record; the module holds no
mutable globals.

**Element map (FR-050).** The `GuiElements` record binds these DOM ids
(`src/main.ts:21-37`, types in `src/types.ts:8-24`); all lookups are fail-fast:

| GuiElements key | DOM id | Element type | Used for |
|---|---|---|---|
| `audioFile` | `audioFile` | `HTMLInputElement` | audio file selection (FR-001) |
| `loadedFileName` | `loadedFileName` | `HTMLSpanElement` | loaded audio-file label, `aria-live="polite"` (FR-005) |
| `sessionFileName` | `sessionFileName` | `HTMLSpanElement` | tracked session-file label, `aria-live="polite"` (FR-052) |
| `sessionStatus` | `sessionStatus` | `HTMLSpanElement` | `Ungespeicherte Änderungen` badge, `role="status"` (FR-053) |
| `playPause` | `playPause` | `HTMLButtonElement` | play/pause toggle (FR-010) |
| `jumpToStart` | `jumpToStart` | `HTMLButtonElement` | jump-to-start (FR-014) |
| `addRegion` | `addRegion` | `HTMLButtonElement` | create region (FR-015) |
| `clearRegions` | `clearRegions` | `HTMLButtonElement` | clear region (FR-019) |
| `speed` | `speed` | `HTMLInputElement` | speed range slider (FR-026) |
| `speedInput` | `speedInput` | `HTMLInputElement` | speed number input (FR-026) |
| `speedValue` | `speedValue` | `HTMLSpanElement` | `N.NNx` rate display (FR-026) |
| `waitTime` | `waitTime` | `HTMLInputElement` | wait-time input (FR-030) |
| `waitCountdown` | `waitCountdown` | `HTMLSpanElement` | countdown display, `aria-live="polite"` (FR-031) |
| `regionInfo` | `regionTimes` | `HTMLSpanElement` | region info line, `aria-live="polite"` (FR-020) — note the key/`id` asymmetry |
| `addMarker` | `addMarker` | `HTMLButtonElement` | add marker (FR-021) |
| `exportJson` | `exportJson` | `HTMLButtonElement` | session export (FR-035) |
| `importJsonFile` | `importJsonFile` | `HTMLInputElement` | session import (FR-036) |

**Event wiring.** None in this module; all listeners are registered by the player
(§2.3) and the regions manager (§2.4).

### 2.2 `src/Context.ts` — Composition root (74 lines)

**Responsibility.** The only place where shared singletons are created; lazy
factories fix the creation order (architecture §2.3, decision D8).

**Public exports.**

```ts
export class Context {
  constructor(guiElements: GuiElements);
  createLoopPlayer(): LoopPlayer;
  getWaveSurfer(): WaveSurfer;
  getRegionsManager(): RegionsManager;
  getDataModel(): DataModel;
}
```

**Internal state** (`src/Context.ts:12-15`):

```ts
private readonly guiElements: GuiElements;
private wavesurfer: WaveSurfer | null = null;
private regionsManager: RegionsManager | null = null;
private dataModel: DataModel | null = null;
```

**Behavior.**

- `getWaveSurfer()` lazily creates the single instance with the app configuration
  `new WaveSurfer({ container: "#waveform", waveColor: "#a0c4ff", progressColor: "#4361ee" })`
  (`src/Context.ts:40-49`, FR-008). This is the only WaveSurfer instantiation in
  the app.
- `getRegionsManager()` lazily creates `RegionsManager(this.guiElements, this)`
  (`src/Context.ts:56-61`); the manager registers the Regions plugin in its
  constructor (§2.4).
- `getDataModel()` lazily creates `DataModel()` (`src/Context.ts:68-73`).
- `createLoopPlayer()` returns `new LoopPlayer(this.guiElements, this)`
  (`src/Context.ts:31-33`).

**Creation order.** Because the `LoopPlayer` constructor requests the
collaborators in the order DataModel → WaveSurfer → RegionsManager
(`src/LoopPlayer.ts:40-43`), the first `createLoopPlayer()` call deterministically
produces **DataModel → WaveSurfer (instance) → RegionsManager (plugin
registration) → LoopPlayer `_init()`**. Later getters return the existing
singletons.

**Event wiring.** None.

### 2.3 `src/LoopPlayer.ts` — Main controller (678 lines)

**Responsibility.** Main controller: owns all GUI event listeners and WaveSurfer
playback events, audio loading with object-URL lifecycle, the startup/audio-ready
restore, region looping, speed/wait-time handling incl. countdown, keyboard
shortcuts, and the session import/export triggers.

**Public exports.**

```ts
export class LoopPlayer {
  constructor(guiElements: GuiElements, context: Context);
}
```

The constructor resolves the collaborators from the context —
`context.getDataModel()`, `context.getWaveSurfer()`,
`context.getRegionsManager()` (`src/LoopPlayer.ts:40-43`) — and calls `_init()`.
Everything else is `private`; the module-local options interface is not exported:

```ts
interface SpeedSyncOptions {
  syncSlider?: boolean;   // write the clamped rate into the slider
  syncInput?: boolean;    // write the clamped rate into the number input
  persist?: boolean;      // DataModel.setPlaybackSpeed + saveToLocalStorage
  formatInput?: boolean;  // format the number input with toFixed(2)
}
```
(`src/LoopPlayer.ts:13-18`; defaults in `_applySpeed`: `syncSlider = true`,
`syncInput = true`, `persist = false`, `formatInput = false`.)

**Internal state** (`src/LoopPlayer.ts:25-31`):

```ts
private readonly dataModel: DataModel;
private readonly guiElements: GuiElements;
private readonly wavesurfer: WaveSurfer;
private readonly regionsManager: RegionsManager;
private regionToPlay: Region | null = null;                       // active play region widget
private waitTimeout: ReturnType<typeof setTimeout> | null = null; // pending countdown start
private waitInterval: ReturnType<typeof setInterval> | null = null; // per-second display tick
```

`regionToPlay` mirrors `RegionsManager.regionToPlay` (same plugin `Region`
object; kept in sync by convention — creation return value and explicit clears in
`_onClearRegions`, `_onAudioFileSelected` and the zero-width restore drop;
accepted coupling, architecture §3.2 rule 7 / §9.2.1).

**Event wiring** — `_init()` (`src/LoopPlayer.ts:51-117`):

| Source | Event | Handler | Lines |
|---|---|---|---|
| `guiElements.audioFile` | `change` | `_onAudioFileSelected` | 52-55 |
| `guiElements.playPause` | `click` | `_onPlayPause` | 57-60 |
| `guiElements.jumpToStart` | `click` | `_onJumpToStart` | 61-64 |
| `guiElements.addRegion` | `click` | `_onAddRegion` | 65-68 |
| `guiElements.clearRegions` | `click` | `_onClearRegions` | 69-72 |
| `guiElements.addMarker` | `click` | `_onAddMarker` | 73-76 |
| `guiElements.speed` | `input` | `_onSpeedChange` | 77-80 |
| `guiElements.speedInput` | `input` | `_onSpeedInputChange` | 81-84 |
| `guiElements.speedInput` | `change` | `_onSpeedInputCommit` | 85-88 |
| `guiElements.waitTime` | `change` | `_onWaitTimeChange` | 89-92 |
| `guiElements.waitTime` | `input` | `_onWaitTimeChange` | 93-96 |
| `guiElements.exportJson` | `click` | `_onExportJson` | 98-101 |
| `guiElements.importJsonFile` | `change` | `_onImportJson` | 102-105 |
| `window` | `keydown` | `_onKeyDown` | 107 |
| `window` | `loopplayer:statechange` | `_updateSessionStatus` (FR-053) | DataModel-driven |
| `wavesurfer` | `timeupdate` | `_onTimeUpdate` | 110 |
| `wavesurfer` | `ready` | `_onAudioReady` | 111 |
| `wavesurfer` | `play` | `_onPlay` | 112 |
| `wavesurfer` | `finish` | `_onFinish` | 113 |
| `wavesurfer` | `pause` | `_onPause` | 114 |

`_init()` ends by triggering the startup audio restore
`this._loadAudioFromStorage()` (`src/LoopPlayer.ts:116`). All handlers are bound
with `.bind(this)`; no handler is ever unregistered (the player lives for the
page lifetime).

**Private methods (signatures and contracts).**

```ts
private _onAudioFileSelected(e: Event): void
```
FR-001/FR-006. Reads `input.files?.[0]`; if a file was chosen: `_loadAudioBlob(file, file.name)`, fires the concurrent persistence chain
`dataModel.setFile(file).then(() => saveToLocalStorage())` whose rejection is
caught and logged via `console.warn("Konnte die Audiodatei nicht speichern.", err)`
— a failing IndexedDB write never breaks the load flow (FR-002/FR-003, NFR-005) —
and clears regions + markers via `regionsManager.clearRegions()` /
`clearAllMarkers()`; `regionToPlay` is nulled directly next to the `clearRegions()`
call (same sync point as `_onClearRegions`) so no stale region reference survives
file selection until `_onAudioReady` or a failed load (FR-006, architecture §3.2
rule 7). **Always** resets `input.value = ""` afterwards —
including when no file was selected — so re-selecting the same file re-fires
`change` (FR-001 AC3) (`src/LoopPlayer.ts:124-145`).

```ts
private _loadAudioBlob(blob: Blob, fileName: string): void
```
FR-001/FR-005/FR-007; the shared load path for user selection and startup restore.
Creates one object URL, registers **one-shot** handlers with
`wavesurfer.once("ready", onReady)` / `wavesurfer.once("error", onError)`, then
`wavesurfer.load(url)` (`src/LoopPlayer.ts:155-178`).

- `onReady`: unregisters the `error` handler (`wavesurfer.un`), revokes the URL,
  sets the label to `fileName || "Keine Datei geladen"` (158-163).
- `onError`: unregisters the `ready` handler, revokes the URL, logs
  `console.warn("Fehler beim Laden der Audiodatei.", error)` and sets the label to
  `Fehler beim Laden der Audiodatei` (164-170).

Both terminal outcomes revoke the URL and unregister their counterpart, so a late
event of the other kind cannot double-fire (FR-007). The label is additionally set
**immediately** at load start (`fileName || "Keine Datei geladen"`, 176-177), so
the UI never shows a stale name during decode.

```ts
private _onAudioReady(): void
```
FR-004/FR-025/FR-028/FR-034; runs after every successful decode (user-selected or
restored), in this order (`src/LoopPlayer.ts:184-232`):

1. **Speed restore** — `clampSpeed(dataModel.getPlaybackSpeed())` applied via
   `_applySpeed(clampedSpeed, { syncSlider: true, syncInput: true, persist: false, formatInput: true })`
   (185-192): syncs all controls but does **not** re-persist (FR-028).
2. **Wait-time restore** — `clampWaitTime(getWaitTime())` written into the input,
   not re-persisted (194-196, FR-034).
3. **Region restore** — `getPlayRegion()`; if present, start/end are clamped into
   `[0, duration]` via `Math.max(0, Math.min(region.Start, duration))` /
   `Math.min(region.End, duration)`. When the clamped interval is empty
   (`end <= start`, e.g. the region lies entirely beyond the new audio) the region
   is **dropped** instead of created: `regionToPlay` is nulled and
   `regionsManager.clearRegions()` is invoked so no degenerate
   `[duration, duration]` region can combine with the `timeupdate` wrap and the
   `finish` restart into a rapid play/restart cycle (204-211, FR-025 — mirrors the
   marker restore filter). Non-empty regions are created/moved as before via
   `regionToPlay = regionsManager.createOrUsePlayRegion(start, end)` (212-217);
   without a persisted region `regionToPlay = null` (218-220) (FR-013/FR-025).
   The drop branch wipes the stale persisted entry actively — in addition to
   `regionsManager.clearRegions()` (a no-op when no region widget exists, the
   common startup-restore case) it calls `dataModel.deletePlayRegion()` +
   `saveToLocalStorage()` (the same two-step the RegionsManager uses in
   `_clearStoredRegionForCurrentAudio`), so localStorage holds no stale region.
4. **Marker restore** — `getMarkers().forEach`: a marker is re-instantiated via
   `addMarkerAtCurrentPosition(marker.Label, marker.Time)` only if
   `0 <= Time <= duration`; out-of-range markers are silently dropped for the new
   audio (222-231, FR-025). Each add re-persists the (filtered) list, so the
   stored list self-heals toward the restored subset as soon as the first marker
   is added.

**`ready` firing order:** `_onAudioReady` is registered permanently in `_init()`
(`src/LoopPlayer.ts:111`), i.e. **before** the per-load one-shot handler from
`_loadAudioBlob`; wavesurfer.js 7.12.12 invokes listeners in registration order
(its emitter is an insertion-ordered listener map), so the restore above runs
**first** and the one-shot handler (revoke URL, unregister the error handler,
confirm the label) runs afterwards. The observable end state is identical; during
the restore the provisional label from load start is still displayed.

```ts
private async _loadAudioFromStorage(): Promise<void>
```
FR-004/FR-005. Called once from `_init` (`src/LoopPlayer.ts:116`). Re-runs
`dataModel.loadFromLocalStorage()` (a second, idempotent read after the one in
`main.ts:41` — accepted redundancy, architecture §9.2.2), then
`const file = await dataModel.getFile()` (metadata + blob join). If
`file && file.blob` →
`_loadAudioBlob(file.blob, file.name || "Gespeicherte Audiodatei")`: a restore
whose stored metadata lacks a file name (audio-only session import, FR-036)
surfaces the distinct German fallback `Gespeicherte Audiodatei` instead of the
misleading `Keine Datei geladen`, while a named restore keeps showing its file
name; otherwise the label is set to `Keine Datei geladen` (238-247).

```ts
private _isEditableTarget(target: EventTarget | null): boolean
```
FR-039/OBS-02. False for non-`HTMLElement` targets; true when
`tagName ∈ {INPUT, TEXTAREA, SELECT}` or `target.isContentEditable`
(`src/LoopPlayer.ts:257-263`).

```ts
private _onKeyDown(e: KeyboardEvent): void
```
FR-039. Window-level; first checks the editable exemption, then:
`e.code === "ArrowLeft" && !e.repeat` → `jumpToStart.click()` +
`e.preventDefault()`; `e.code === "ArrowRight" && !e.repeat` →
`playPause.click()` + `e.preventDefault()` (`src/LoopPlayer.ts:270-285`). The
shortcuts dispatch real button clicks, so shortcut behavior equals button
behavior by construction. `!e.repeat` ignores auto-repeat; `preventDefault()`
suppresses native scrolling.

```ts
private _onPlayPause(): void
```
FR-010/FR-031/FR-032; the play/pause state machine — detailed in §4.3
(`src/LoopPlayer.ts:291-306`).

```ts
private _onJumpToStart(): void
```
FR-014. With a region: `setTime(regionToPlay.start)`; if playing, resume as
region playback via `_playRegion(regionToPlay)`. Without a region:
`setTime(0)`; if playing, `wavesurfer.play()`. While paused only the cursor moves
(`src/LoopPlayer.ts:313-326`).

```ts
private _onClearRegions(): void
```
FR-019. `regionsManager.clearRegions()` (removes the widget, clears persisted
state, refreshes the info line) and `this.regionToPlay = null`
(`src/LoopPlayer.ts:331-334`) — the explicit sync point for the duplicated
region reference.

```ts
private async _onAddRegion(): Promise<void>
```
FR-015/FR-016. Guard: `getDuration() <= 0` →
`await showMessage("Bitte lade zuerst eine Audiodatei")` and return without any
change (341-344). Otherwise
`regionStart = Math.max(0, currentTime - 1)`,
`regionEnd = Math.min(duration, currentTime + 2)` and
`regionToPlay = regionsManager.createOrUsePlayRegion(regionStart, regionEnd)`
(346-354) — the `[-1 s, +2 s]` window clamped to `[0, duration]`.

```ts
private async _onAddMarker(): Promise<void>
```
FR-016/FR-021. Same no-audio guard (363-366). Then
`label = await askText("Gib eine Bezeichnung für den Marker ein:", \`Marker bei ${formatTime(currentTime)}\`)`;
`label === null || label.trim() === ""` → return (no marker); otherwise
`addMarkerAtCurrentPosition(label, currentTime)` (367-375).

```ts
private _onSpeedChange(e: Event): void      // slider "input"
private _onSpeedInputChange(e: Event): void // number input "input" (while typing)
private _onSpeedInputCommit(e: Event): void // number input "change" (commit)
```
FR-026/FR-029. All three parse with `Number.parseFloat` and delegate to
`_applySpeed` with different `SpeedSyncOptions` (`src/LoopPlayer.ts:383-391`,
398-410, 417-431): the slider syncs the input and formats it; typing in the input
syncs the slider but does not format (and a `NaN` while typing is ignored);
committing syncs everything and formats — or, on `NaN`, restores the input to the
slider's current value formatted `toFixed(2)` (419-422). Detailed in §4.6.

```ts
private _applySpeed(rate: number, { syncSlider, syncInput, persist, formatInput }: SpeedSyncOptions = {}): void
```
FR-026/FR-027/FR-029. `Number.isNaN(rate)` → return, touching nothing (448-450).
Otherwise: `clampedRate = clampSpeed(rate)` → `wavesurfer.setPlaybackRate(clampedRate)`;
optional slider sync (`.value = clampedRate.toString()`); optional input sync
(`formatInput ? toFixed(2) : toString()`); always updates the rate display
`speedValue.textContent = \`${clampedRate.toFixed(2)}x\``; if `persist`,
`setPlaybackSpeed(clampedRate)` + `saveToLocalStorage()` — the **clamped** value
is what gets stored (FR-027 AC2) (`src/LoopPlayer.ts:439-472`). This single
function is the only writer of the three speed controls, which makes the
slider↔input feedback loop impossible by construction.

```ts
private _onWaitTimeChange(): void
```
FR-030/FR-032. Parse the input; `NaN` → return (non-numeric input is not
persisted, FR-030 AC2). Otherwise **first** `_clearWaitTimers()` (cancels any
running countdown so the pending start timer can never fire with an outdated
setting), then `setWaitTime(clampWaitTime(waitTime))` + `saveToLocalStorage()`.
The handler **never starts playback** (479-487, FR-032 AC3).

```ts
private _onExportJson(): void
```
FR-035. `dataModel.exportToJson().catch(err => console.warn("Exportieren der
Session-Datei fehlgeschlagen.", err))` — an export failure is logged, never a
dialog, and never a silent partial export (492-496, FR-035 AC4).

```ts
private async _onImportJson(e: Event): Promise<void>
```
FR-036/FR-037/FR-038/FR-051. Reads `input.files?.[0]`; no file → return. The
handler is `async` and wraps the whole flow in `try/catch/finally`
(`src/LoopPlayer.ts:505-540`):

- `await askChoice<SessionImportMode>(...)` (511-529) shows the German choice
  dialog with the two options `full` ("Komplett importieren") and `settings`
  ("Nur Einstellungen übernehmen"); `null` (Abbrechen/Escape) → return without
  importing or reloading (FR-051 AC3);
- `await dataModel.importFromJson(file, mode)` (530) applies the chosen scope;
- success → `location.reload()` (531) — the import is applied by re-entering the
  startup restore path (§4.1);
- rejection → `showMessage("Fehler beim Importieren der JSON-Datei: " + (err
  instanceof Error ? err.message : String(err)))` (533-537) — all DataModel
  rejection messages are German (FR-037);
- `finally` → `input.value = ""` (537-539) — reset on success, failure **and**
  cancellation, so re-selecting the same file re-triggers the import (FR-038).

```ts
private _onTimeUpdate(): void
private _onFinish(): void
private _onPlay(): void
private _onPause(): void
private _playRegion(region: Region): void
```
Playback/looping core (FR-010–FR-013/FR-033), detailed in §4.3/§4.4:
`_onTimeUpdate` wraps region playback when
`isPlaying() && getCurrentTime() >= regionToPlay.end` (529-538); `_onFinish`
restarts region playback if a region exists, else resets the button to the play
state (544-551); `_onPlay`/`_onPause` sync the button (556-558, 563-565);
`_playRegion` is exactly `wavesurfer.play(region.start, region.end)` (572-574).

```ts
private _clearWaitTimers(): void
private _startWaitCountdown(waitSeconds: number): void
private _startPlaybackRespectingRegion(): void
```
Countdown lifecycle (FR-031/FR-032), detailed in §4.5: `_clearWaitTimers` clears
both timer handles (nulling them) and empties the countdown display (579-591);
`_startWaitCountdown` clears first (restart semantics), displays
`Warte: <N>s` with `N = Math.round(waitSeconds)`, runs a per-second interval and
a `N × 1000` ms start timeout (598-623); `_startPlaybackRespectingRegion` starts
region playback iff `start <= pos < end`, else plays the whole track from the
current position (629-640, FR-013).

```ts
private _updatePlayPauseButton(isPlaying: boolean): void
```
FR-010. Sets the `<i>` icon class to `bi bi-pause-circle-fill` (playing) or
`bi bi-play-circle-fill` (paused) and the `<span>` label to `Pause` / `Play`
(647-660). Called from the WaveSurfer `play`/`pause`/`finish` events — never
directly from `_onPlayPause` — so the button always reflects the **actual**
playback state, including programmatic stops at track end (FR-010 AC3). The
initial HTML state (`index.html:124-127`: icon `bi-play-circle-fill`, label
`Play`) matches the paused-state rendering.

```ts
private _updateSessionStatus(): void
```
FR-052/FR-053. Registered as the listener for `STATE_CHANGE_EVENT` in `_init()`
and also called once directly. Writes `getSessionFileName()` (or
`Keine Session-Datei geladen`) into `sessionFileName` and toggles the Bootstrap
`d-none` class on the `sessionStatus` badge according to `isSessionDirty()`.
Because every state mutation ends in `saveToLocalStorage()`, which dispatches the
event, the indicator follows region/marker/speed/wait/audio changes without an
extra call at each mutation site.

### 2.4 `src/RegionsManager.ts` — Region & marker manager (247 lines)

**Responsibility.** Owns everything that lives on the waveform as regions: the
single play region and the markers. Registers the Regions plugin on the shared
WaveSurfer instance; persists every change through the DataModel
(setter + `saveToLocalStorage()`); never touches storage itself.

**Public exports.**

```ts
export class RegionsManager {
  constructor(guiElements: GuiElements, context: Context);
  clearRegions(): void;
  clearAllMarkers(): void;
  addMarkerAtCurrentPosition(label: string, time: number): Region;
  createOrUsePlayRegion(start: number, end: number): Region;
  updateRegionInfo(): void;
}
```

**Internal state** (`src/RegionsManager.ts:14-19`):

```ts
private readonly context: Context;       // used for getWaveSurfer() in the drag-to-delete threshold
private readonly dataModel: DataModel;
private readonly regions: RegionsPlugin; // plugin instance from context.getWaveSurfer().registerPlugin(...)
private readonly guiElements: GuiElements;
private regionToPlay: Region | null = null;
private markers: Region[] = [];
```

The constructor registers the plugin exactly once:
`context.getWaveSurfer().registerPlugin(RegionsPlugin.create())`
(`src/RegionsManager.ts:31-33`) — the only plugin registration in the app — and
calls `_init()`.

**Event wiring** — `_init()` (`src/RegionsManager.ts:135-142`):

| Plugin event | Handler | Lines |
|---|---|---|
| `region-updated` | `_onRegionUpdated(region)` | 136 |
| `region-clicked` | `_onRegionClicked(_region, e)` | 137 |
| `region-double-clicked` | `_onRegionDoubleClicked(region, e)` | 138-141 |

**Method contracts.**

- `clearRegions()` (FR-006/FR-019): if `regionToPlay` exists —
  `regionToPlay.remove()`, `regionToPlay = null`,
  `_clearStoredRegionForCurrentAudio()` (DataModel `deletePlayRegion()` + save →
  persisted `PlayRegion: null`), `updateRegionInfo()` (empty-state text). No-op
  when there is no region (`src/RegionsManager.ts:42-49`).
- `clearAllMarkers()` (FR-006): removes every marker widget, empties the list,
  `_clearStoredMarkersForCurrentAudio()` (DataModel `clearAllMarkers()` + save →
  `Markers: []`) (`src/RegionsManager.ts:54-58`).
- `addMarkerAtCurrentPosition(label: string, time: number): Region` (FR-021/
  FR-022/FR-025): despite the name, the time is an explicit parameter — the
  add-marker flow passes the current position, the restore flow passes the
  persisted `Time`. Adds a zero-width region
  (`{ start: time, end: time, color: "rgba(255, 0, 0, 0.5)", drag: true, resize: false, content: label, contentEditable: false }`),
  pushes it onto `markers`, saves the marker list, returns the widget
  (`src/RegionsManager.ts:67-82`). The plugin renders a string `content` as a DOM
  text node (verified in `wavesurfer.js/dist/plugins/regions.esm.js` — the node
  builder uses `createTextNode`/`textContent`), so user labels are not injected
  as HTML.
- `createOrUsePlayRegion(start: number, end: number): Region` (FR-015/FR-017/
  FR-018): first call adds the blue region
  (`{ color: "rgba(67,97,238,0.3)", drag: true, resize: true }`); every later call
  moves/resizes the **single** existing region via `setOptions({ start, end, color, drag, resize })`
  instead of adding another — at most one play region exists by construction.
  Afterwards `_saveRegionToStorage(regionToPlay)` and `updateRegionInfo()`;
  returns the widget (`src/RegionsManager.ts:91-113`).
- `updateRegionInfo()` (FR-020): without a region writes exactly
  `Kein Bereich ausgewählt`; with a region writes into `regionInfo`
  (DOM id `regionTimes`) via `innerHTML`:
  `Start: <span class="region-time">…</span> | Ende: <span class="region-time">…</span> | Dauer: <span class="region-time">…</span>`
  with `formatTime(region.start)`, `formatTime(region.end)`,
  `formatTime(region.end - region.start)` — monospace-styled values
  (`index.html:22-28,159-161`). The only interpolated strings are `formatTime`
  outputs (digits and punctuation), so the `innerHTML` use is safe here
  (`src/RegionsManager.ts:118-130`).

**Private handlers and persistence helpers.**

- `_onRegionUpdated(region)` (FR-018/FR-024): if `region === regionToPlay` →
  `_saveRegionToStorage(region)` + `updateRegionInfo()` (drag/resize persistence).
  Otherwise the marker branch: `markers.indexOf(region)`; when found and
  `region.start < getWaveSurfer().getDuration() * 0.01` → splice from `markers`
  and `region.remove()` (drag-to-delete below 1 % of duration); then
  `_saveMarkersToStorage()` in both the delete and the move case — moving a
  marker re-persists its new position, deleting persists the reduced list
  (`src/RegionsManager.ts:150-166`).
- `_onRegionClicked(_region, e)`: `e.stopPropagation()` only — clicking a region
  or marker never seeks the waveform (FR-009) (`src/RegionsManager.ts:174-176`).
- `_onRegionDoubleClicked(region, e)` (FR-023): `e.stopPropagation()`; if the
  region is not a marker (`indexOf === -1`, i.e. the play region) → return, so a
  double-click on the play region does nothing beyond propagation stop
  (190-193). For markers: `label = await askText("Gib eine Bezeichnung für den
  Marker ein:", \`Marker bei ${formatTime(region.start)}\`)`; `null`/whitespace-only
  → keep the old label; otherwise `region.setOptions({ content: label })` +
  `_saveMarkersToStorage()` (195-204).
- `_clearStoredRegionForCurrentAudio()` / `_clearStoredMarkersForCurrentAudio()` /
  `_saveRegionToStorage(region)` / `_saveMarkersToStorage()`: the persistence
  layer boundary — each mutates DataModel state via setters and immediately calls
  `saveToLocalStorage()` (210-246). `_saveMarkersToStorage` maps every widget to
  `{ Time: marker.start, Label: typeof marker.getContent() === "string" ? content : "" }`
  and replaces the whole list via `setMarkers` (236-246): markers are persisted as
  a full snapshot after every change, which keeps list and waveform trivially
  consistent for the small marker counts this app targets (FR-025).

### 2.5 `src/DataModel.ts` — Persistence gateway (570 lines)

**Responsibility.** Single persistence gateway: holds the in-memory state,
normalizes everything that enters it, and is the only module that touches
`localStorage` and `IndexedDB`. No dependency on WaveSurfer or any controller;
its only DOM interaction is the programmatic download anchor during export.

**Public exports.**

```ts
export class DataModel {
  constructor();
  saveToLocalStorage(): void;
  loadFromLocalStorage(): void;
  setFile(file: File | null): Promise<StoredFileMeta | null>;
  getFile(): Promise<AudioFile | null>;
  setPlayRegion(start: number, end: number): void;
  getPlayRegion(): PlayRegionData | null;
  deletePlayRegion(): void;
  setMarkers(markers: MarkerData[]): void;
  getMarkers(): MarkerData[];
  setPlaybackSpeed(speed: number): void;
  getPlaybackSpeed(): number;
  setWaitTime(waitTime: number): void;
  getWaitTime(): number;
  clearAllMarkers(): void;
  getSessionFileName(): string | null;
  isSessionDirty(): boolean;
  rebaselineSession(): void;
  cancelPendingRebaseline(): void;
  exportToJson(): Promise<void>;
  importFromJson(file: File | null): Promise<LoopPlayerData>;
}
```

**Constants and internal state** (`src/DataModel.ts:16-34`):

```ts
private readonly STORAGE_KEY = "loopPlayer";      // localStorage key (FR-003)
private readonly SESSION_KEY = "loopPlayerSession"; // localStorage key (FR-052/053)
private readonly DB_NAME = "loopPlayerDb";        // IndexedDB database (FR-002)
private readonly DB_VERSION = 1;
private readonly AUDIO_STORE = "audioFiles";      // object store
private readonly AUDIO_KEY = "currentAudio";      // exactly one audio blob is retained
private data: LoopPlayerData;                     // default: { File: null, PlayRegion: null, Markers: [], PlaybackSpeed: 1, WaitTime: 0 }
private sessionFileName: string | null = null;   // last imported/exported file
private sessionBaseline: LoopPlayerData | null = null; // clean-state snapshot
private sessionNeedsRebaseline = false;           // post-import restore pending
```

**Storage methods.**

- `saveToLocalStorage()` (FR-003/NFR-005): builds
  `{ ...this.data, File: this._toStoredFileMeta(this.data.File) }` — the write
  path re-normalizes `File` so the stored shape is always the canonical metadata
  shape — `JSON.stringify`, `localStorage.setItem`, all inside try/catch with
  `console.warn("Could not save data model to localStorage.", error)` on failure
  (40-51).
- `loadFromLocalStorage()` (FR-004/NFR-005/006): `getItem`; empty string →
  return (defaults survive); `JSON.parse` →
  `this.data = this._normalizeState(parsed, this.data)`; the whole body is
  try/catch-wrapped, so corrupted JSON logs
  `console.warn("Could not load data model from localStorage.", error)` and keeps
   the current state (57-68).
 - `_saveSessionMeta()` / `_loadSessionMeta()` (FR-052/053): the separate key
   `loopPlayerSession` stores `{ fileName, baseline }`. Both paths are
   try/catch-wrapped; the baseline is passed through `_normalizeState` against a
   fresh default state so malformed metadata cannot poison `data`.
 - Both `saveToLocalStorage()` and `loadFromLocalStorage()` finish with
   `_notifyStateChange()`, dispatching a window `Event(STATE_CHANGE_EVENT)`
   (`loopplayer:statechange`). The event carries no payload; listeners read the
   current state via `getSessionFileName()` / `isSessionDirty()`.

**Session tracking (FR-052/FR-053).** `_snapshotState()` copies the five state
fields; `isSessionDirty()` compares it to `sessionBaseline` with `JSON.stringify`
and requires a non-null `sessionFileName`. `importFromJson` sets
`sessionFileName = file.name` and the baseline after merging; `exportToJson`
builds the JSON from the same snapshot it stores as the baseline, then sets the
name to the download name. Restoring the original values makes the model clean
again; no extra dirty bookkeeping is needed at region/marker/speed/wait
mutation sites. Import sets `needsRebaseline`; after the post-reload audio-ready
restore `LoopPlayer` calls `rebaselineSession()` once so clamping out-of-range
region/marker values does not raise the badge. `cancelPendingRebaseline()`
handles a user-selected audio file before that restore completes. Corrupt
session metadata without a usable baseline clears the tracked file name.

**Normalization contract** — `_normalizeState` and the per-field normalizers are
specified field-by-field in §3.3.

**IndexedDB layer** (FR-002/NFR-005) — promise wrappers, each operation opens and
closes its own connection:

- `_openDb(): Promise<IDBDatabase>` — wraps `indexedDB.open(DB_NAME, DB_VERSION)`;
  `onupgradeneeded` creates the `audioFiles` store when missing; `onerror`
  rejects (217-231).
- `_putAudioBlob(blob: Blob): Promise<void>` — `readwrite` transaction,
  `put(blob, AUDIO_KEY)` (overwrites the single previous blob, FR-002 AC2);
  resolves on `tx.oncomplete`, rejects on `tx.onerror`/`tx.onabort`; `finally`
  closes the connection (239-252). Errors **reject** — no silent success
  (FR-002 AC3).
- `_getAudioBlob(): Promise<Blob | null>` — `readonly` transaction,
  `get(AUDIO_KEY)`; resolves `request.result || null` (259-271).

**File API plumbing.**

- `_readFileAsText(file: File): Promise<string>` — `FileReader.readAsText`;
  resolves with the string result; a non-string result rejects with
  `Error("Datei konnte nicht als Text gelesen werden.")`; `onerror` rejects with
  `Error("Datei konnte nicht gelesen werden.")` (279-298, FR-037).
- `_blobToDataUrl(blob: Blob): Promise<string>` — `FileReader.readAsDataURL`;
  a non-string result rejects with
  `Error("Audiodaten konnten nicht in die Session-Datei übernommen werden.")`,
  `onerror` with `Error("Audiodaten konnten nicht gelesen werden.")` (306-329).
  These export-side errors surface only as the `console.warn` in
  `_onExportJson` (FR-035 AC4), not as dialogs.

**State accessors** (337-461): `setFile` stores the raw blob in IndexedDB and
records `{ name, type: file.type || "audio/*", size, lastModified }` in state
(FR-002/FR-003; a missing/unknown MIME type is stored as `audio/*`);
`getFile()` returns `null` when no metadata is stored, `null` when the blob is
missing, otherwise `{ ...data.File, blob }` — the metadata+blob join that makes
FR-004 require **both** halves (360-374). Ownership note: `setMarkers` copies the
incoming array (`[...markers]`) but `getMarkers` returns the live internal array;
callers treat it as read-only (the restore path in `LoopPlayer._onAudioReady`
iterates it while `addMarkerAtCurrentPosition` replaces the stored list via
`setMarkers`).

**Session export** — `exportToJson(): Promise<void>` (FR-035), detailed in §4.9
(496-511).

**Session import** — `importFromJson(file: File | null, mode: SessionImportMode =
"full"): Promise<LoopPlayerData>` plus
`_extractImportedAudio(parsed: Record<string, unknown>): Promise<Blob | null>`,
detailed in §4.9 (471-489, 525-569). In `settings` mode `_extractImportedAudio`
is skipped and `File` from the session is not applied.

### 2.6 `src/types.ts` — Shared types (81 lines)

**Responsibility.** The shared state model, the GUI element record, and the
`isRecord` type guard used by the normalization gate (NFR-006). Imports nothing.

**Public exports.**

```ts
export const STATE_CHANGE_EVENT = "loopplayer:statechange"; // FR-053

export interface GuiElements {          // src/types.ts:8-24
  audioFile: HTMLInputElement;
  loadedFileName: HTMLSpanElement;
  sessionFileName: HTMLSpanElement;     // FR-052
  sessionStatus: HTMLSpanElement;       // FR-053
  playPause: HTMLButtonElement;
  jumpToStart: HTMLButtonElement;
  addRegion: HTMLButtonElement;
  clearRegions: HTMLButtonElement;
  speed: HTMLInputElement;
  speedInput: HTMLInputElement;
  speedValue: HTMLSpanElement;
  waitTime: HTMLInputElement;
  waitCountdown: HTMLSpanElement;
  regionInfo: HTMLSpanElement;
  addMarker: HTMLButtonElement;
  exportJson: HTMLButtonElement;
  importJsonFile: HTMLInputElement;
}

export interface StoredFileMeta {       // src/types.ts:29-34
  name: string;
  type: string;
  size: number;
  lastModified: number;
}

export interface PlayRegionData {       // src/types.ts:39-42
  Start: number;
  End: number;
}

export interface MarkerData {           // src/types.ts:47-50
  Time: number;
  Label: string;
}

export interface LoopPlayerData {       // src/types.ts:55-61 — the persisted state
  File: StoredFileMeta | null;
  PlayRegion: PlayRegionData | null;
  Markers: MarkerData[];
  PlaybackSpeed: number;
  WaitTime: number;
}

export type AudioFile = StoredFileMeta & { blob: Blob };  // src/types.ts:66 — in-memory only, never persisted

export type SessionImportMode = "full" | "settings";      // src/types.ts:71 — FR-051

export function isRecord(value: unknown): value is Record<string, unknown>  // src/types.ts:79-81
```

`isRecord` is `typeof value === "object" && value !== null` — deliberately lenient
(an array is a record), because every consumer (`_normalizeState`,
`_toStoredFileMeta`, `_normalizePlayRegion`, `importFromJson`) immediately
performs stricter field checks; `importFromJson` uses it as the top-level object
gate (FR-036 AC3).

### 2.7 `src/utils.ts` — Pure helpers (38 lines)

**Responsibility.** Three dependency-free, deterministic helpers shared by the
controllers and the DataModel normalizers; purity makes them directly unit-testable.

```ts
export function formatTime(seconds: number): string      // src/utils.ts:11-16
```
Formats as `mm:ss.mmm` (2-digit minutes, 2-digit seconds, 3-digit milliseconds);
minutes are **not** taken modulo 60, so one hour renders as `61:01.500` (no hours
unit — documented in FR-020 and unit-tested). Example: `75.5` → `01:15.500`.

```ts
export function clampSpeed(rate: number): number         // src/utils.ts:25-27
```
`Math.min(2, Math.max(0.5, rate))` — bounds to `[0.5, 2]` (FR-027). The input is
assumed finite; callers guarantee that (DataModel checks `Number.isFinite`
before calling, `LoopPlayer._applySpeed` rejects `NaN` first).

```ts
export function clampWaitTime(seconds: number): number   // src/utils.ts:36-38
```
`Math.min(10, Math.max(0, seconds))` — bounds to `[0, 10]` (FR-030/FR-031); same
finite-input assumption.

### 2.8 `src/dialogs.ts` — Dialog helpers (205 lines)

**Responsibility.** Accessible native `<dialog>`-based replacements for
`window.prompt()`/`window.alert()` (OBS-01, FR-049, NFR-008/009). No imports; no
project state.

**Public exports.**

```ts
export async function askText(message: string, defaultValue: string): Promise<string | null>
```
Builds a `label.lp-dialog-message` containing the message text and an
`<input type="text">` (`form-control`, `autocomplete="off"`, pre-filled with
`defaultValue`), plus `Abbrechen` (`type="button"`, `btn-outline-secondary`) and
`Übernehmen` (`type="submit"`, `btn-primary`) buttons
(`src/dialogs.ts:80-121`). Behavior:

- Cancel click → `dialog.close()` (110); Escape triggers the native cancel →
  close as well.
- The form uses `method="dialog"`; `form.addEventListener("submit", () => { confirmed = true; })`
  fires for both the `Übernehmen` button and implicit Enter submission, **before**
  the dialog closes (112-116).
- After the dialog closes, resolves with `confirmed ? input.value : null` —
  `null` for every cancel path (FR-049 AC1; call sites treat `null` and
  whitespace-only as "no marker"/"keep label", FR-021/FR-023).

```ts
export async function showMessage(message: string): Promise<void>
```
Builds a `p.lp-dialog-message.mb-0` with the message and one `OK` submit button
(`btn-primary`); resolves (undefined) when the dialog is closed (FR-049 AC2)
(`src/dialogs.ts:194-205`).

```ts
export interface DialogChoice<T extends string> { value: T; label: string; description: string }
export async function askChoice<T extends string>(
  message: string,
  choices: readonly DialogChoice<T>[],
): Promise<T | null>
```
FR-051. Builds a `div` with the German prompt and a `ul.small.text-muted` listing
each `label: description`, then one `btn-outline-primary` submit button per choice
plus `Abbrechen` (`type="button"`) (`src/dialogs.ts:124-192`). Each choice button's
click handler stores its `value` in a result holder object (avoiding control-flow
narrowing across `await`); `showDialog` focuses `Abbrechen` first, so Enter cannot
accidentally trigger the destructive option. Cancel/Escape resolves `null`.

**Internal helpers (not exported).**

```ts
function buildDialogForm(body: HTMLElement, actions: HTMLButtonElement[]): HTMLFormElement
```
`form.method = "dialog"`, class `lp-dialog-form`; appends the body and a
`div.lp-dialog-actions` footer with the buttons (14-29).

```ts
function createDialog(form: HTMLFormElement): HTMLDialogElement
```
`<dialog class="lp-dialog">` wrapping the form (37-42); visual styling comes from
the inline rules `dialog.lp-dialog` / `::backdrop` (`index.html:61-71`).

```ts
function showDialog(dialog: HTMLDialogElement, initialFocus: HTMLElement): Promise<void>
```
Registers a `{ once: true }` `close` listener that removes the dialog from the DOM
and resolves the promise (57-64); appends the dialog to `document.body`, calls
`dialog.showModal()` (native modality + **focus trapping**, FR-049 AC3), then
`initialFocus.focus()` (66-68). Removal after closing keeps the document free of
dead dialogs (FR-049 AC4; unit-tested in `src/dialogs.test.ts:37-44`).

---

## 3. Types and data models

### 3.1 Persisted state shape

The persisted state (`localStorage` key `loopPlayer`) is exactly `LoopPlayerData`
(`src/types.ts:55-61`); the audio **blob** never enters this JSON — it lives only
in IndexedDB (`loopPlayerDb` / `audioFiles` / `currentAudio`, FR-002):

```jsonc
{
  "File":           { "name": "...", "type": "...", "size": 0, "lastModified": 0 } | null,
  "PlayRegion":     { "Start": 0, "End": 0 } | null,
  "Markers":        [ { "Time": 0, "Label": "..." } ],
  "PlaybackSpeed":  1,      // clamped to [0.5, 2]
  "WaitTime":       0       // clamped to [0, 10]
}
```

Defaults (constructor, `src/DataModel.ts:28-34`): `File: null`,
`PlayRegion: null`, `Markers: []`, `PlaybackSpeed: 1`, `WaitTime: 0`.
`AudioFile` (`StoredFileMeta & { blob: Blob }`) exists only as the in-memory
return shape of `DataModel.getFile()`.

**Session file envelope.** A session file contains the five state fields plus an
optional top-level `Audio` key (base64 data URL) when a blob was stored at export
time (FR-035/FR-036, OBS-12). `DataModel.exportToJson` types the payload as
`LoopPlayerData & { Audio?: string }` (`src/DataModel.ts:497`).

### 3.2 Storage ownership

| Store | Key/constant | Written by | Read by |
|---|---|---|---|
| `localStorage["loopPlayer"]` | `DataModel.STORAGE_KEY` | `saveToLocalStorage` | `loadFromLocalStorage` |
| IndexedDB `loopPlayerDb` v1 / store `audioFiles` / key `currentAudio` | `DB_NAME`/`AUDIO_STORE`/`AUDIO_KEY` | `_putAudioBlob` (via `setFile`, `_extractImportedAudio`) | `_getAudioBlob` (via `getFile`, `exportToJson`) |

### 3.3 Normalization rules (NFR-006, OBS-08)

**Single gate.** One private normalizer serves **both** load paths:

```ts
private _normalizeState(parsed: unknown, base: LoopPlayerData): LoopPlayerData   // src/DataModel.ts:80-107
```
- `loadFromLocalStorage`: `_normalizeState(JSON.parse(dataString), this.data)`.
- `importFromJson`: `_normalizeState(parsedSession, this.data)` — imports merge
  into the live state.

Rules, field by field:

1. **Top level must be a record** (`isRecord`, `src/types.ts:74-76`); otherwise
   the whole input is ignored and `{ ...base }` is returned — corrupted input
   degrades to the current state instead of throwing (NFR-006 AC1).
2. **Unknown fields are dropped** — the result object only ever carries the five
   known keys.
3. **Missing fields keep the current values** — each field is taken from
   `parsed` only when the key is present (`"File" in parsed ? … : base.File`, etc.),
   so a partial import/persist never blanks existing settings (FR-036).
4. **`File` → `_toStoredFileMeta(fileMeta: unknown): StoredFileMeta | null`**
   (`src/DataModel.ts:115-129`): non-object → `null`; per member —
   `name`: string else `""`; `type`: string else `"audio/*"` (FR-003 AC2);
   `size`: number else `0`; `lastModified`: number else `0`. The same helper is
   applied on the **write** path (`saveToLocalStorage`), so the stored `File`
   shape is always canonical.
5. **`PlayRegion` → `_normalizePlayRegion(value: unknown): PlayRegionData | null`**
   (`src/DataModel.ts:138-155`): non-record → `null`; `Start`/`End` must both be
   finite numbers (`typeof === "number" && Number.isFinite`) → otherwise `null`;
   if `End < Start` the pair is **swapped** (`{ Start: end, End: start }`), so a
   hand-edited reversed region stays usable (NFR-006 AC2, unit-tested).
6. **`Markers` → `_normalizeMarkers(value: unknown): MarkerData[]`**
   (`src/DataModel.ts:164-184`): non-array → `[]`; entries kept only when the
   entry is a record **and** `Time` is a finite number **and** `Label` is a
   string; everything else is silently dropped — never cast unchecked
   (FR-025 AC3). Restore adds a second, use-time filter
   `0 <= Time <= duration` (`LoopPlayer._onAudioReady`, §4.2).
7. **`PlaybackSpeed` → `_normalizePlaybackSpeed(value: unknown): number`**
   (`src/DataModel.ts:193-197`): finite number → `clampSpeed(value)` (bounded to
   `[0.5, 2]`); anything else → default `1`.
8. **`WaitTime` → `_normalizeWaitTime(value: unknown): number`**
   (`src/DataModel.ts:206-210`): finite number → `clampWaitTime(value)` (bounded
   to `[0, 10]`); anything else → default `0`.
9. **Defense in depth at use time.** Beyond storage normalization, the applied
   rate is clamped again by `clampSpeed` in `LoopPlayer._applySpeed`
   (`src/LoopPlayer.ts:452`) and the wait time by `clampWaitTime` at play time
   (`LoopPlayer._onPlayPause`, 292-294) and on restore
   (`_onAudioReady`, 186/195) — FR-027/FR-031.

Why one normalizer instead of two (decision, architecture D10/OBS-08): both
sources are untrusted JSON with the same shape, so separate validation rules
would drift; one gate is auditable, and its behavior is pinned by
`src/DataModel.test.ts` for both paths.

---

## 4. Key algorithms & event flows

Flow numbering cross-references `doc/architecture.md` section 4.

### 4.1 Startup sequence (architecture flow 4b/4g) — FR-004/FR-028/FR-034/FR-040/FR-041/FR-050

Executed top-to-bottom in `src/main.ts`:

1. **CSS bundling imports** (`src/main.ts:1-2`) — Bootstrap and Bootstrap Icons
   ship with the bundle (no CDN, OBS-09/OBS-13).
2. **Fail-fast DOM resolution** (`src/main.ts:21-37`) — 15
   `getRequiredElement` calls; the first missing id throws
   `Missing required GUI element: #<id>` and aborts startup before any listener
   is attached (FR-050).
3. **First state load** (`src/main.ts:39-41`) — `new Context(guiElements)`,
   `context.getDataModel()`, `dataModel.loadFromLocalStorage()`. The normalizer
   maps corrupted values to defaults instead of throwing (NFR-005/006).
4. **Pre-player control restore** (`src/main.ts:43-49`) —
   `persistedSpeed = clampSpeed(getPlaybackSpeed())`; `speed.value =
   persistedSpeed.toString()`, `speedInput.value = persistedSpeed.toFixed(2)`,
   `speedValue.textContent = \`${persistedSpeed.toFixed(2)}x\``;
   `waitTime.value = clampWaitTime(getWaitTime()).toString()`. Because this runs
   **before** `createLoopPlayer()`, the UI never flashes the HTML defaults
   (`1.00x` / `0` remain only as the no-JS fallback, FR-028 AC2, OBS-14).
5. **Player creation** (`src/main.ts:51`) — `context.createLoopPlayer()`.
   The constructor wires all events (§2.3 table) and immediately calls
   `_loadAudioFromStorage()` (`src/LoopPlayer.ts:116`): second (idempotent)
   `loadFromLocalStorage()`, `getFile()` join, and — if both metadata and blob
   exist — automatic `_loadAudioBlob(file.blob, file.name || "Gespeicherte Audiodatei")`
   (FR-004 AC1; the fallback covers audio-only session imports without file
   metadata, FR-036);
   otherwise the label becomes `Keine Datei geladen` (FR-004 AC2, FR-005).
   Audio-ready restore then re-applies speed/wait/region/markers (§4.2 step 4).
6. **Service worker registration** (`src/main.ts:57-83,114`) — feature-detected,
   failure only `console.warn`-logged (FR-040). Update detection: a waiting
   worker while a controller exists, or an installing worker reaching
   `installed` while a controller exists → `showUpdateBanner()` (FR-041 AC1);
   the very first installation (no previous controller) shows no banner
   (FR-041 AC3).
7. **Update banner** (`src/main.ts:89-112`) — id-guarded single
   `role="status"` pill with `Neue Version verfügbar` / `Neu laden`;
   the button reloads the page so the waiting worker activates.

The service-worker-side lifecycle (install pre-cache, activate cleanup,
stale-while-revalidate) is designed in §4.11.

### 4.2 Audio load pipeline (architecture flow 4a) — FR-001–FR-007

1. `change` on `#audioFile` → `_onAudioFileSelected` (FR-001).
2. If a file was selected: `_loadAudioBlob(file, file.name)` — object URL
   created, one-shot `ready`/`error` handlers registered, `wavesurfer.load(url)`,
   loaded-file label set immediately (FR-005).
3. Concurrently (not awaited): `dataModel.setFile(file)` writes the raw blob into
   IndexedDB (overwrites `currentAudio`, FR-002) and records the metadata; on
   resolution `saveToLocalStorage()` persists it (FR-003). A rejection of the
   chain is caught and logged via `console.warn("Konnte die Audiodatei nicht
   speichern.", err)` — the load flow is never broken by a storage failure
   (NFR-005). UI decode and persistence run independently.
4. The old region and all markers are removed and cleared from persisted state
   (`clearRegions()` → `PlayRegion: null`, `clearAllMarkers()` → `Markers: []`,
   FR-006) so stale positions are never carried over; `regionToPlay` is nulled
   next to the `clearRegions()` call so no stale region reference survives file
   selection (same sync point as `_onClearRegions`).
5. `input.value = ""` unconditionally (FR-001 AC3).
6. **`ready`** → `_onAudioReady` (§2.3) runs **first** — it is registered
   permanently in `_init()` (`src/LoopPlayer.ts:111`) and wavesurfer.js 7.12.12
   fires listeners in registration order, ahead of the per-load one-shot handler:
   speed restore (clamped, **not** re-persisted), wait-time restore, region
   restore (clamped to the actual duration; dropped when clamping leaves it
   empty, `end <= start`, with the stale persisted entry wiped), marker restore (filtered to `[0, duration]`) —
   FR-004/FR-025/FR-028/FR-034. Afterwards the one-shot handler revokes the URL,
   unregisters the error handler and confirms the loaded-file label.
7. **`error`** → the one-shot error handler revokes the URL, unregisters the
   ready handler, logs `console.warn` and sets the label to
   `Fehler beim Laden der Audiodatei` (FR-007). A later successful load resets
   the label to the new file name (FR-005 AC3).

Resource discipline: exactly one object URL per load; both terminal outcomes
revoke it; each one-shot handler unregisters its counterpart so a late event of
the other kind cannot fire (FR-007). Known residual risk: a load that emits
**neither** event would retain the URL until GC (architecture §9.2.3).

### 4.3 Play/pause state machine (architecture flow 4c) — FR-010/FR-031/FR-032

Effective states and transitions (`_onPlayPause`, `src/LoopPlayer.ts:291-306`):

| Current state | Event | Action | New state |
|---|---|---|---|
| paused | click / → shortcut | read `waitSeconds = clampWaitTime(parseFloat(waitTime.value) \|\| 0)`; if `> 0` → `_startWaitCountdown(waitSeconds)` | countdown-pending |
| paused | click / → (wait 0 or invalid input) | `_startPlaybackRespectingRegion()` | playing |
| countdown-pending | click / → | restart countdown from full duration (clear + `_startWaitCountdown` with the freshly read value) | countdown-pending |
| countdown-pending | wait-time input changed | `_onWaitTimeChange` → `_clearWaitTimers()` (timers + display cleared); **no playback start** | paused |
| countdown-pending | start timeout fires | `_clearWaitTimers()` then `_startPlaybackRespectingRegion()` | playing |
| playing | click / → | `_clearWaitTimers()` + `wavesurfer.pause()` | paused |
| playing | WaveSurfer `finish`, region exists | `_playRegion(regionToPlay)` | playing (region restart, FR-012) |
| playing | WaveSurfer `finish`, no region | `_updatePlayPauseButton(false)` | paused (button back to `Play`, FR-010 AC3) |

Button icon/label sync is **event-driven, not command-driven**: only the
WaveSurfer `play`/`pause` events (and the no-region `finish` branch) call
`_updatePlayPauseButton`, so the button mirrors the real playback state for
every transition source (`src/LoopPlayer.ts:556-565,544-551,647-660`, FR-010).

`NaN` handling in `_onPlayPause`: `Number.parseFloat(x) || 0` maps an empty or
non-numeric wait-time input to `0` → immediate start (no countdown) — an
accepted use-time tolerance consistent with FR-030 AC2.

### 4.4 Region looping (architecture flow 4c) — FR-011/FR-012/FR-013/FR-033

1. **Region-aware start** (`_startPlaybackRespectingRegion`, 629-640): with a
   region, playback starts as region playback (`play(start, end)`) iff the
   cursor is inside the half-open interval `start <= pos < end`; otherwise
   normal playback from the current position (FR-013 AC2 — once the cursor
   later reaches the region end, the wrap below takes over).
2. **Wrap on `timeupdate`** (`_onTimeUpdate`, 529-538): while playing with an
   active region, every `timeupdate` checks
   `getCurrentTime() >= regionToPlay.end` → `_playRegion(regionToPlay)` restarts
   at `region.start`. The check is `>=`, so it also catches seeking past the
   region end while playing. The wrap calls `_playRegion` **directly**,
   bypassing `_onPlayPause` and the countdown — no wait between loop repetitions
   (FR-033).
3. **Restart on natural `finish`** (`_onFinish`, 544-551): if the region end
   equals the track end, `play(start, end)` ends in `finish` rather than another
   `timeupdate`; the handler restarts region playback (FR-012). Without a
   region the track stops and the button resets to `Play` (FR-010 AC3).
4. **Jump-to-start** (`_onJumpToStart`, 313-326): region → `setTime(start)` +
   region resume if playing; no region → `setTime(0)` + resume if playing;
   paused → cursor only (FR-014).

### 4.5 Pre-play countdown lifecycle (architecture flow 4e) — FR-030–FR-034

`_startWaitCountdown(waitSeconds)` (`src/LoopPlayer.ts:598-623`), called only
from `_onPlayPause` with the already-clamped value:

1. `_clearWaitTimers()` first — pressing play during a countdown **restarts**
   it from the full duration instead of stacking a second timer set (FR-032
   AC1). The restart reads the wait time fresh from the input in `_onPlayPause`.
2. `remaining = Math.round(waitSeconds)` and display
   `Warte: ${remaining}s` (601-602) — whole-second rounding (FR-031 AC3, OBS-03
   decision: fractional seconds unsupported).
3. A 1000 ms `setInterval` decrements `remaining`; at `remaining <= 0` it clears
   the display, clears itself and nulls `waitInterval` (604-614); otherwise it
   refreshes `Warte: ${remaining}s` (611).
4. A `setTimeout(Math.round(waitSeconds) * 1000)` fires the actual start: its
   callback runs `_clearWaitTimers()` (idempotent — clears any residual display
   and nulls both handles) and then `_startPlaybackRespectingRegion()` (616-622).
   Because every cancellation path funnels through `_clearWaitTimers`, the
   pending start timer can never double-fire or fire with an outdated setting
   (FR-032 AC3).
5. **Double-clear discipline:** `_clearWaitTimers` (579-591) clears the timeout,
   clears the interval, nulls both fields and empties
   `waitCountdown.textContent`. It is invoked from `_onPlayPause` (pause during
   playback), `_onWaitTimeChange` (cancel-on-change), `_startWaitCountdown`
   (restart) and the timeout callback itself.
6. **No wait between loops:** the loop wrap path (§4.4 step 2) never consults
   the wait time (FR-033).

Edge case (accepted, consequence of the rounding decision): `0 < waitSeconds <
0.5` passes the `waitSeconds > 0` gate in `_onPlayPause` but rounds to
`remaining = 0` — the display briefly shows `Warte: 0s` and the 0 ms timeout
starts playback effectively immediately. Whole-second support only (FR-031 AC3).

Countdown display element: `#waitCountdown`, `aria-live="polite"`
(`index.html:156`), so changes are announced (FR-031, NFR-009).

### 4.6 Speed & wait-time control sync (architecture flow 4e) — FR-026–FR-030

- Slider `input` (`_onSpeedChange`, 383-391): parse → `_applySpeed(rate,
  { syncSlider: false, syncInput: true, persist: true, formatInput: true })`.
- Number input `input` while typing (`_onSpeedInputChange`, 398-410): `NaN` →
  ignore (nothing changes, FR-029 AC1); otherwise `_applySpeed(rate,
  { syncSlider: true, syncInput: false, persist: true, formatInput: false })`.
- Number input `change`/commit (`_onSpeedInputCommit`, 417-431): `NaN` → restore
  `speedInput.value = sliderValue.toFixed(2)` (FR-029 AC2); otherwise
  `_applySpeed` with all options true.
- `_applySpeed` (439-472): `NaN` → return entirely (FR-029); clamp via
  `clampSpeed` → `setPlaybackRate`; optional slider/input sync; always update
  `speedValue` as `${clampedRate.toFixed(2)}x`; `persist` stores the **clamped**
  value (FR-027). One writer for all three controls ⇒ no feedback loop.
- Wait time (`_onWaitTimeChange`, 479-487): `NaN` → not persisted (FR-030 AC2);
  otherwise clear countdown timers first, then persist
  `clampWaitTime(waitTime)` (FR-030 AC1/AC3). The declared input range is
  0–10 step 1 (`index.html:152-153`).
- Restores without re-persisting: startup (§4.1 step 4) and audio-ready
  (§4.2 step 6) apply the persisted clamped values to the controls with
  `persist: false` (FR-028/FR-034).

### 4.7 Play region lifecycle (architecture flow 4d) — FR-015–FR-020

1. `Bereich hinzufügen` (`_onAddRegion`, 340-355): no-audio guard
   (`getDuration() <= 0` → `showMessage("Bitte lade zuerst eine Audiodatei")`,
   no change, FR-016); otherwise the `[-1 s, +2 s]` window around the current
   position clamped to `[0, duration]` (FR-015).
2. `createOrUsePlayRegion` (§2.4): first call adds the blue region
   (`rgba(67,97,238,0.3)`, drag + resize); later calls move/resize the same
   widget via `setOptions` — exactly one region ever exists (FR-017); creation
   and update persist `{Start, End}` and refresh the info line (FR-018/FR-020).
3. Drag/resize fires `region-updated` → `_onRegionUpdated` re-persists and
   refreshes the info (FR-018); the handles are enlarged by
   `public/region-handle.css` (~40 px, dark `#333`, white border, squared region
   corners, FR-018 AC1/FR-048).
4. `Bereich löschen` (`_onClearRegions`, 331-334 → `clearRegions`): widget
   removed, persisted `PlayRegion: null`, info line reset to
   `Kein Bereich ausgewählt`; looping no longer applies (FR-019).
5. Clicking the region or a marker stops propagation, so wavesurfer's default
   click-to-seek never fires from inside a region/marker (FR-009).

### 4.8 Marker lifecycle (architecture flow 4d) — FR-016/FR-021–FR-025

1. **Add** (`_onAddMarker`, 362-376): no-audio guard (FR-016); `askText`
   pre-filled `Marker bei <formatted time>`; `null` (Abbrechen/Escape) or
   whitespace-only → **no marker** (FR-021, OBS-01); otherwise a zero-width red
   draggable, non-resizable, non-contenteditable marker is added at the current
   position and the full list is persisted (FR-021/FR-022/FR-025).
2. **Rename** (`_onRegionDoubleClicked`, 185-205): double-click a marker → same
   `askText` dialog (prefilled `Marker bei <formatted region.start>`); confirm
   with non-empty label → `setOptions({ content: label })` + persist; cancel/
   empty → keep the old label. Double-click on the play region → propagation
   stop only (FR-023).
3. **Drag-to-delete / move** (`_onRegionUpdated`, 150-166): new position
   `< duration * 0.01` → remove widget, splice from list (persisting the reduced
   list); any other position → persist the new `Time` (FR-024).
4. **Restore** (`_onAudioReady`, 222-231): only markers with
   `0 <= Time <= duration` are re-instantiated; out-of-range ones are dropped
   for the new audio (FR-025 AC2). Combined with the shape filter of
   `_normalizeMarkers` (§3.3 item 6), persisted/imported entries of the wrong
   shape never reach the waveform unchecked (FR-025 AC3).
5. **Clear on new file** (§4.2 step 4): all markers removed from waveform and
   persisted state (FR-006).

### 4.9 Session export & import (architecture flow 4f) — FR-035–FR-038, FR-051

**Export** (`DataModel.exportToJson`, `src/DataModel.ts:496-511`; triggered by
`_onExportJson`, 492-496):

1. `session = { ...this.data }` — the five state fields; `File` is metadata only,
   the audio blob never enters the JSON (FR-035 AC2).
2. `const audioBlob = await this._getAudioBlob()`; if a blob is stored,
   `session.Audio = await this._blobToDataUrl(audioBlob)` — base64 data URL,
   making the session self-contained (FR-035 AC3, OBS-12). Without a stored blob
   the object carries exactly the five fields (no `Audio` key).
3. `JSON.stringify(session, null, 2)` — pretty-printed with 2-space indentation —
   into a `Blob({ type: "application/json" })`; a temporary object URL and a
   programmatically created anchor with `download = "loop_player_session.json"`
   are clicked, then the URL is revoked (FR-035 AC1).
4. If reading/encoding the audio rejects, `exportToJson` rejects and
   `_onExportJson` logs `console.warn` — no dialog, no silent partial export
   (FR-035 AC4).

**Import** (`DataModel.importFromJson`, `src/DataModel.ts:525-569`; triggered by
`_onImportJson`, `src/LoopPlayer.ts:505-540`):

1. `_onImportJson` first awaits `askChoice<SessionImportMode>` with the two
   options `full` and `settings` (FR-051). Cancelling returns without calling the
   DataModel and without a reload; otherwise the chosen mode is passed to
   `importFromJson(file, mode)`.
2. `!file` → reject `Error("Keine Datei übergeben.")` (FR-037).
3. `_readFileAsText(file)` — failures reject with
   `Datei konnte nicht als Text gelesen werden.` / `Datei konnte nicht gelesen werden.`
   (FR-037).
4. `JSON.parse` in try/catch and an `isRecord` gate — malformed JSON or a
   top-level non-object rejects with `Ungültiges Session-Datei-Format.`
   (FR-036 AC4 / FR-037 AC1).
5. `const imported = this._normalizeState(parsed, this.data)` — normalize
   missing fields from the current state and validate/clamp present fields per
   §3.3 (FR-036, NFR-006). This happens in both modes; `imported.File` is only
   consumed by `full`.
6. **Mode `full`**: `_extractImportedAudio(parsed)` runs after normalization but
   before the state replacement: only a string value starting with `data:` is
   decoded — `fetch(dataUrl)` → `blob` → `_putAudioBlob` (the only `fetch` call
   in application code; a non-`data:` `Audio` value such as `https://…` is
   ignored without any network access, FR-036 AC5, NFR-007). A decode failure
   rejects with `Die eingebettete Audiodatei konnte nicht geladen werden.` and
   `this.data` is still untouched (FR-037). Then `this.data = imported` applies
   all five fields, and minimal metadata derivation
   (`audioBlob && !this.data.File` → `{ name: "", type: blob.type || "audio/*",
   size, lastModified: 0 }`) makes an audio-only session restorable (FR-036 AC2).
7. **Mode `settings`**: `_extractImportedAudio` is never called (no fetch, no
   IndexedDB write), and `File` stays as it is. Only `PlayRegion`, `Markers`,
   `PlaybackSpeed` and `WaitTime` are copied from `imported` into `this.data`
   (FR-036 AC3, FR-051 AC2).
8. `saveToLocalStorage()` and resolve with the merged state.
9. Back in `_onImportJson`: success → `location.reload()`; the reload re-enters
   the startup restore path (§4.1). A full import restores the newly stored
   blob, region (clamped, dropped when clamping leaves it empty, stale persisted
   entry wiped), markers (filtered) and settings; a settings-only import reloads
   the unchanged blob/metadata and applies the session's region/markers/settings
   to it. A self-contained full session needs no prior audio load; an audio-less
   full session requires loading the audio first (FR-036 AC1/AC2; documented in
   the usage section, FR-046).
10. `finally` → `input.value = ""` on success, failure and cancellation (FR-038).

**Complete FR-037 message inventory** (exact strings, all German, shown via
`showMessage` as `Fehler beim Importieren der JSON-Datei: <reason>`):

| Reason string | Raised at |
|---|---|
| `Keine Datei übergeben.` | `importFromJson` no-file guard (`src/DataModel.ts:530`) |
| `Datei konnte nicht als Text gelesen werden.` | `_readFileAsText` non-string result (`src/DataModel.ts:286`) |
| `Datei konnte nicht gelesen werden.` | `_readFileAsText` reader error (`src/DataModel.ts:293`) |
| `Ungültiges Session-Datei-Format.` | `JSON.parse` failure (`src/DataModel.ts:539`) and non-object top level (`src/DataModel.ts:542`) |
| `Die eingebettete Audiodatei konnte nicht geladen werden.` | `_extractImportedAudio` catch (`src/DataModel.ts:485-487`) |

### 4.10 Keyboard shortcuts (FR-039, OBS-02)

Window-level `keydown` (`_onKeyDown`, `src/LoopPlayer.ts:270-285`):

1. `_isEditableTarget(e.target)` → return: inside `INPUT`/`TEXTAREA`/`SELECT`/
   `isContentEditable` the arrows keep their native behavior (caret movement,
   number stepping) and trigger no player action.
2. `e.code === "ArrowLeft" && !e.repeat` → `jumpToStart.click()` +
   `e.preventDefault()` (FR-014 behavior).
3. `e.code === "ArrowRight" && !e.repeat` → `playPause.click()` +
   `e.preventDefault()` (FR-010 behavior).

`!e.repeat` makes held keys fire once; dispatching real `.click()`s guarantees
shortcut and button behavior cannot diverge. Documented in the usage section
(`index.html:184-189`).

### 4.11 Service worker install & update flow (architecture flow 4g) — FR-040–FR-043, NFR-001

`public/sw.js` (39 lines, hand-written, cache constant `loopplayer-v4`):

1. **Install** (10-12): pre-cache the five stable-name core assets — `./`,
   `./region-handle.css`, `./manifest.webmanifest`, `./icons/icon-192.png`,
   `./icons/icon-512.png` — into `loopplayer-v4`, then `skipWaiting()`
   (FR-042). The hashed build outputs (JS bundle, bundled CSS, icon fonts) have
   unknown names at authoring time and enter the cache on first use (FR-043).
2. **Activate** (14-20): delete every cache whose name differs from
   `loopplayer-v4`, then `clients.claim()` — a new version takes effect after
   reload (FR-042 AC2). The cache name must be bumped by hand on SW changes
   (accepted cost, architecture §9.2.5).
3. **Fetch** (23-39): GET requests with `http…` URLs only; stale-while-revalidate
   — return the cached response immediately while a background `fetch` refreshes
   the cache (`res.ok` or opaque responses are cached); network failure falls
   back to the cached copy. Since all third-party CSS is bundled, this covers
   only the app's own assets (FR-043, NFR-001). The line-22 comment accurately
   describes this after the design-stage fix (§10).
4. **Registration & update banner** live in `src/main.ts` (§4.1 steps 6-7,
   FR-040/FR-041).

Offline model (NFR-001): after one full online visit, the shell and bundled
assets come from the SW cache and the audio from IndexedDB; the first-ever visit
requires network (documented limitation, `index.html:190-192`).

---

## 5. Error handling strategy

**Three tiers, deliberately different in surfacing:**

1. **Fail-fast startup (developer-facing).** `getRequiredElement` throws
   `Error("Missing required GUI element: #<id>")` for the first missing id
   (`src/main.ts:13-19`, FR-050) — a broken HTML contract aborts at startup
   instead of producing silent later failures. No other startup step throws.

2. **German user-facing feedback (dialogs and labels, never `alert`/`prompt`/
   `confirm` anywhere in the codebase).**
   - No-audio guards: `showMessage("Bitte lade zuerst eine Audiodatei")`
     (`src/LoopPlayer.ts:342,364`, FR-016).
   - Audio decode failure: loaded-file label becomes
     `Fehler beim Laden der Audiodatei` (`src/LoopPlayer.ts:168-169`, FR-007).
   - Import failures: `showMessage("Fehler beim Importieren der JSON-Datei: " +
     reason)` with the five German reasons of §4.9 (FR-037).
   - Marker prompts via `askText` with German message and buttons
     (`Übernehmen`/`Abbrechen`, `src/dialogs.ts:99,104`; `OK`, 136).
   - Storage-layer issues are **intentionally not** surfaced as dialogs
     (NFR-008): persistence problems are logged and the app keeps working
     (NFR-005).

3. **`console.warn`-only robustness (storage and PWA layers).**
   - `localStorage` save/load wrapped in try/catch with warnings
     (`src/DataModel.ts:40-51,57-68`) — blocked storage degrades to an
     in-memory session (NFR-005 AC1).
   - Corrupted persisted state → defaults via `_normalizeState`
     (`src/DataModel.test.ts:91-100` pins this) instead of throwing (NFR-005 AC2).
   - IndexedDB operations are promise-based and **reject** on error — callers
     decide: `setFile` failures are caught in `_onAudioFileSelected` and logged
     via `console.warn("Konnte die Audiodatei nicht speichern.", err)` without
     crashing the load flow (`src/LoopPlayer.ts:135-137`); export failures
     surface as `console.warn` only (`src/LoopPlayer.ts:493-495`).
   - Service worker registration failure → `console.warn`
     (`src/main.ts:80-82`).

**Audio load error path** (FR-007/OBS-07): the one-shot `error` handler revokes
the object URL, unregisters the `ready` handler, warns, sets the German error
label; a subsequent successful load resets the label (§4.2 step 7). The design
accepts that a load emitting neither `ready` nor `error` would retain the URL
until GC (architecture §9.2.3).

**Console string language note.** The two DataModel storage warnings are English
("Could not save/load data model to localStorage.", `src/DataModel.ts:49,66`) —
developer-facing diagnostics; NFR-008 requires German only for user-facing
feedback. All other warnings (SW registration, audio load, audio-file save, export)
are German.

---

## 6. UI & accessibility patterns

**Live regions** (`aria-live="polite"`, NFR-009): `#loadedFileName`
(`index.html:113`, FR-005), `#regionTimes` (`index.html:161`, FR-020),
`#waitCountdown` (`index.html:156`, FR-031). All three are updated as complete
text assignments so screen readers announce a coherent phrase.

**Labels and names:** visible `<label for>` associations for the speed slider
(`for="speed"`, `index.html:146`) and the wait-time input (`for="waitTime"`,
152); `aria-label`s on the file inputs and the speed number input
(`index.html:112,114,148`); the icon-only-content buttons all carry visible
German text spans (`index.html:124-143`), with the `<i>` icon decorative.

**Dialog accessibility (FR-049):** both helpers use `showModal()` — native
modality and focus trapping — focus the intended control on open (the text input
for `askText`, the OK button for `showMessage`, `src/dialogs.ts:68,118,139`),
resolve on `close`, and remove their DOM nodes afterwards. Escape and `Abbrechen`
are indistinguishable cancel paths (`askText` → `null`). Styling:
`dialog.lp-dialog` + `::backdrop` rules (`index.html:61-71`).

**Region handles (FR-018 AC1/FR-048):** `public/region-handle.css` sets
`.wavesurfer-handle` to 40 px width, dark `#333` background, white border, and
squares the region corners (`public/region-handle.css:2-11`) — sized for
grabbing with a mouse; linked from `index.html:11` and pre-cached by the SW.

**Documented limitation (NFR-009/OBS-11):** waveform regions and markers are
mouse-only — no keyboard operation, no ARIA roles/labels on the waveform areas.
Accepted and documented (usage section and `doc/architecture.md` §9.1); not
scheduled for change.

**German UI (FR-045):** `html lang="de"` (`index.html:2`), all visible labels,
the usage section (`index.html:166-192`), the credits footer (196-203), and
every dialog/label/error string in the modules are German (inventories in §4.9
and §5).

---

## 7. Test design

**Framework: Vitest + happy-dom** (`package.json:12,24`). Rationale: Vitest
shares the Vite toolchain and TypeScript config (zero extra build setup), and
happy-dom provides just enough browser surface for the three tested layers —
`localStorage`, `File`/`FileReader`, and the native `<dialog>` element — without
a real audio stack. The two DOM-based test files opt in per file with
`// @vitest-environment happy-dom` (`src/dialogs.test.ts:1`,
`src/DataModel.test.ts:1`); `src/utils.test.ts` needs no DOM at all.

### 7.1 `src/utils.test.ts` (58 lines, 11 tests)

Covers the pure helpers exactly at their requirement boundaries **why**: they
are the clamping/formatting contract reused by the normalizers and the UI, so
regressions here would corrupt every consumer.

- `formatTime`: `0 → "00:00.000"`, `75.5 → "01:15.500"` (FR-020 AC3),
  single-digit padding, millisecond truncation, and ≥ 1 hour rendered as
  minutes without an hours unit (`61:01.500`).
- `clampSpeed`: identity inside `[0.5, 2]`, `0.1 → 0.5`, `5 → 2` (FR-027 AC1).
- `clampWaitTime`: identity incl. fractional `4.7`, `-3 → 0`, `20 → 10`
  (FR-030/FR-031 clamping).

### 7.2 `src/dialogs.test.ts` (84 lines, 6 tests)

Covers the FR-049 helper contracts **why**: the promise semantics (`string |
null`) and DOM cleanup are the observable contract every call site depends on;
happy-dom implements enough of `<dialog>`/`HTMLFormElement` to exercise the real
code paths (no mocking of the module).

- `askText` resolves the edited input value on confirm (submit button click) —
  FR-049 AC1.
- `askText` resolves `null` on cancel (Abbrechen click) — the OBS-01 no-op
  behavior all call sites rely on.
- The dialog element is removed from the DOM after closing — FR-049 AC4.
- `showMessage` resolves (undefined) when OK is pressed — FR-049 AC2.
- `askChoice` resolves the clicked option's value and removes the dialog —
  FR-051 AC1/FR-049 AC3; cancelling resolves `null` with no state effect —
  FR-051 AC3.
- `afterEach` clears `document.body` so tests are order-independent.

### 7.3 `src/DataModel.test.ts` (372 lines, 22 tests)

Covers the defensive core — normalization for **both** load paths (NFR-006,
OBS-08) — **why**: the DataModel is the single persistence gateway; its
normalizer is the last line of defense against corrupted localStorage and
hand-edited session files, and it is the only non-trivial logic that is
fully unit-testable without a browser audio stack.

`loadFromLocalStorage` (10 tests):

- Valid persisted state is restored verbatim (happy path, FR-003/FR-004).
- Out-of-range `PlaybackSpeed`/`WaitTime` are clamped (`5 → 2`, `20 → 10`) —
  §3.3 items 7-8.
- Reversed region `{Start: 30, End: 12}` is swapped to `{12, 30}` — NFR-006 AC2.
- Region with non-numeric bounds is dropped to `null`.
- Marker list filtering: string `Time`, number `Label`, `Infinity` `Time`,
  non-object entry and entry missing `Label` are all dropped; the valid entry
  survives — FR-025 AC3 / §3.3 item 6.
- Corrupted JSON (`"{ nicht json"`) falls back to defaults without throwing —
  NFR-005 AC2.
- Fields missing from storage keep the current values (merge semantics) — §3.3
  item 3.
- Wrong-typed `File` members (`{ name: 5, type: true, size: "x", lastModified:
  null }`) normalize to `""` / `"audio/*"` / `0` / `0` — §3.3 item 4
  (`_toStoredFileMeta`).
- A non-object top level (seeded `42`) falls back to the default state instead
  of throwing — §3.3 item 1.
- Unknown top-level fields (`Extra: "x"`) are dropped from the loaded state —
  §3.3 item 2.

`importFromJson` (12 tests):

- Valid session merges and is persisted to localStorage (round-trip check).
- Missing fields keep current values (import merge).
- Import-side normalization/clamping (swap, marker filter, speed/wait clamps).
- Top-level non-object (`42`) and malformed JSON reject with
  `Ungültiges Session-Datei-Format.` — FR-037 AC1.
- Missing file rejects with `Keine Datei übergeben.`.
- A non-`data:` `Audio` value is ignored — asserted via a `vi.fn()` fetch spy
  that must **not** be called (FR-036 AC4, NFR-007).
- Embedded audio: `fetch` spy resolves a blob, `_putAudioBlob` is spied (keeps
  happy-dom free of real IndexedDB), and the session's `File` is preserved.
- Audio-only session (no `File`) derives the minimal metadata
  `{ name: "", type: "audio/mpeg", size, lastModified: 0 }` — FR-036 AC2.
- Undecodable embedded audio (rejecting `fetch`) rejects with
  `Die eingebettete Audiodatei konnte nicht geladen werden.`.
- `settings` mode applies the session's region/markers/speed/wait while keeping
  the current `File` metadata and ignoring embedded audio: both `fetch` and
  `_putAudioBlob` spies must stay unused, and the persisted state matches —
  FR-036 AC3, FR-051 AC2.
- `settings` mode keeps current values for fields missing from the session
  (merge semantics, now also for `File`) — NFR-006.

Testing technique notes: private state is read through a single typed cast
helper (`stateOf`, `src/DataModel.test.ts:17-19`) instead of widening the
production API; `fetch` is stubbed with `vi.stubGlobal` and always
`vi.unstubAllGlobals()`-ed; the private `_putAudioBlob` is mocked with
`vi.spyOn` for the embedded-audio cases — both confined to the tests, keeping
the production surface unchanged.

### 7.4 Explicitly out of scope (NFR-010)

Full DOM integration tests of `LoopPlayer`/`RegionsManager` (they would need
wavesurfer.js, Web Audio and canvas — unavailable in happy-dom and heavy to
stub for low defect-detection value), the service worker, and the startup
`main.ts` wiring are not tested; this exclusion is stated in the requirements
(NFR-010) and in `doc/architecture.md` §9.2.7. The CI workflow
(`.forgejo/workflows/ci.yml`) runs `npm ci`, `typecheck`, `build`, `test` on
push/PR for `main` and `typescript`.

---

## 8. Design decisions & trade-offs

Architecture-level decisions D1–D11 are recorded in `doc/architecture.md`
§7.1; the code-level decisions and trade-offs behind them:

| # | Decision | Rationale | Alternative rejected |
|---|---|---|---|
| DE-1 | **Native `<dialog>` helpers instead of Bootstrap modals** (`src/dialogs.ts`) | Modal focus trapping for free, promise-based ergonomics (`await askText(...)`), zero extra dependencies, fully styleable via `dialog.lp-dialog` (FR-049, D7/D9); Bootstrap JS stays unused | Bootstrap modal JS — rejected (unused-dependency payload, no promise API); `window.prompt`/`alert` — rejected (OBS-01, inaccessible) |
| DE-2 | **One normalizer for localStorage and import** (`_normalizeState`, §3.3) | Both sources are untrusted JSON of the same shape; a single gate cannot drift, is auditable in one place, and is unit-tested for both paths (OBS-08, NFR-006, D10) | Separate validation per load path — rejected: duplicated rules with drift risk |
| DE-3 | **Lazy singletons via the `Context` service locator** (§2.2) | Five modules don't justify a DI framework; the getters make the creation order DataModel → WaveSurfer → RegionsManager explicit and keep controllers cycle-free via `import type` (D8) | DI container/framework — rejected: speculative complexity for a single-view app |
| DE-4 | **Single `_applySpeed` writer with `SpeedSyncOptions`** (§4.6) | The slider and number input must stay in sync without feeding back into each other; one function with per-caller flags makes the data flow one-way and the restore path (`persist: false`) expressible (FR-026–FR-029) | Direct two-way `input` handlers on both controls — rejected: immediate feedback loop |
| DE-5 | **Event-driven button sync** (only WaveSurfer `play`/`pause`/`finish` update the button, §4.3) | The button then reflects the actual playback state for every transition source, including programmatic stops (FR-010 AC3) | Toggling the button inside `_onPlayPause` — rejected: drifts from real state on edge paths |
| DE-6 | **Double-clear countdown discipline** (`_clearWaitTimers` on every path, §4.5) | Restart-on-press, cancel-on-change and the timeout's own cleanup all funnel through one idempotent function, so the pending start timer can never double-fire or fire stale (FR-032) | Separate cancel/restart code paths — rejected: easy to miss one handle |
| DE-7 | **Page reload as the import application mechanism** (§4.9 step 8, D11) | Reuses the entire startup restore path instead of a second live-state propagation path through all controllers | In-place application — rejected: duplicates restore logic for no user-visible gain |
| DE-8 | **Hand-written 39-line service worker** (§4.11, D4) | Small auditable asset surface; stable-name pre-cache + first-use caching of hashed assets; no build dependency | `vite-plugin-pwa`/Workbox — rejected as speculative complexity; accepted cost: manual cache-name bump |
| DE-9 | **Full-snapshot marker persistence** (`_saveMarkersToStorage` replaces the list, §2.4) | Small marker counts; list and waveform cannot diverge; drag-to-delete and moves share one code path (FR-024/FR-025) | Per-marker add/update/delete storage ops — rejected: more states to keep consistent |
| DE-10 | **Duplicated `regionToPlay` reference** (`LoopPlayer` + `RegionsManager`, §2.3) | Looping logic and waveform widget ownership stay decoupled; kept in sync by creation return value + explicit clears (architecture §3.2 rule 7) — documented maintainability hotspot | A single owner with an accessor — possible future refactor, not required today |
| DE-11 | **Redundant second `loadFromLocalStorage()` at startup** (§4.1 step 5) | `_loadAudioFromStorage` re-reads to stay self-contained; normalization is idempotent for valid data, so it is harmless (architecture §9.2.2) | Threading loaded state through `createLoopPlayer` — rejected: couples the composition root to state details |
| DE-12 | **English storage warnings, German user-facing strings** (§5) | NFR-008 scopes German to user-facing feedback; console diagnostics for developers stay English in DataModel | German console warnings — cosmetic only |
| DE-13 | **No startup `console.log`** (design-stage change, §10) | OBS-05 resolution: all debug `console.log` statements removed from production paths; the hint text remains visibly rendered at `index.html:163`, so the console copy served no user | Keeping the hint log — rejected: contradicts the resolved OBS-05 and duplicates on-page text |

---

## 9. Requirements traceability (design element → requirements)

Function-level mapping (the inverse of `doc/requirements.md` §6). Every FR-001…
FR-054 and NFR-001…NFR-010 appears at least once; `index.html`,
`public/sw.js`, `public/manifest.webmanifest`, `public/region-handle.css`,
`tsconfig.json`, `vite.config.ts`, `package.json` and `.forgejo/workflows/ci.yml`
are cited where a requirement is realized by the static shell or tooling.

| Design element | Implements |
|---|---|
| `main.getRequiredElement` + `guiElements` record (§2.1) | FR-050 |
| `main` startup restore order (§4.1 steps 3-4) | FR-028, FR-034 (OBS-14) |
| `main.registerServiceWorker` (§2.1, §4.1 step 6) | FR-040, NFR-001 |
| `main.showUpdateBanner` + update detection (§2.1, §4.1 step 7) | FR-041 |
| `main.ts:1-2` CSS bundling imports | NFR-001, NFR-003, NFR-007 (OBS-09/13) |
| `Context.getWaveSurfer` (§2.2) | FR-008 |
| `Context` lazy singletons / `createLoopPlayer` (§2.2) | composition for all FRs (D8) |
| `LoopPlayer._init` wiring table (§2.3) | listener wiring for FR-001, FR-010, FR-014–016, FR-019–021, FR-026, FR-030–032, FR-035–036, FR-039; WaveSurfer events for FR-010–013 |
| `LoopPlayer._onAudioFileSelected` (§4.2) | FR-001, FR-006 |
| `LoopPlayer._loadAudioBlob` (§4.2) | FR-001, FR-005, FR-007 (OBS-07) |
| `LoopPlayer._onAudioReady` (§4.2 step 6) | FR-004, FR-013, FR-025, FR-028, FR-034 |
| `LoopPlayer._loadAudioFromStorage` (§2.3, §4.1 step 5) | FR-004, FR-005 |
| `LoopPlayer._isEditableTarget` + `_onKeyDown` (§4.10) | FR-039 (OBS-02), NFR-009 |
| `LoopPlayer._onPlayPause` (§4.3) | FR-010, FR-031, FR-032 |
| `LoopPlayer._onJumpToStart` (§4.4 step 4) | FR-014 |
| `LoopPlayer._onClearRegions` (§4.7 step 4) | FR-019 |
| `LoopPlayer._onAddRegion` (§4.7 step 1) | FR-015, FR-016 |
| `LoopPlayer._onAddMarker` (§4.8 step 1) | FR-016, FR-021 |
| `LoopPlayer._onSpeedChange/_onSpeedInputChange/_onSpeedInputCommit` (§4.6) | FR-026, FR-029 |
| `LoopPlayer._applySpeed` (§4.6) | FR-026, FR-027, FR-029 |
| `LoopPlayer._onWaitTimeChange` (§4.6, §4.5) | FR-030, FR-032 |
| `LoopPlayer._onExportJson` (§4.9) | FR-035 (AC4) |
| `LoopPlayer._onImportJson` (§4.9) | FR-036, FR-037, FR-038 |
| `LoopPlayer._onTimeUpdate` (§4.4 step 2) | FR-011, FR-033 |
| `LoopPlayer._onFinish` (§4.4 step 3, §4.3) | FR-012, FR-010 AC3 |
| `LoopPlayer._onPlay/_onPause/_updatePlayPauseButton` (§4.3) | FR-010 |
| `LoopPlayer._playRegion` (§4.4) | FR-011, FR-012, FR-013, FR-014 |
| `LoopPlayer._clearWaitTimers/_startWaitCountdown` (§4.5) | FR-031, FR-032 |
| `LoopPlayer._startPlaybackRespectingRegion` (§4.4 step 1) | FR-013, FR-031 |
| `RegionsManager` constructor / plugin registration (§2.4) | FR-008 (plugin), FR-022 context |
| `RegionsManager.clearRegions` (§4.7 step 4) | FR-006, FR-019 |
| `RegionsManager.clearAllMarkers` (§4.8 step 5) | FR-006 |
| `RegionsManager.addMarkerAtCurrentPosition` (§4.8 step 1) | FR-021, FR-022, FR-025 |
| `RegionsManager.createOrUsePlayRegion` (§4.7 step 2) | FR-015, FR-017, FR-018 |
| `RegionsManager.updateRegionInfo` (§2.4) | FR-020 |
| `RegionsManager._onRegionUpdated` (§4.7 step 3, §4.8 step 3) | FR-018, FR-024 |
| `RegionsManager._onRegionClicked` (§4.7 step 5) | FR-009 |
| `RegionsManager._onRegionDoubleClicked` (§4.8 step 2) | FR-023 |
| `RegionsManager._save*/\_clear*` persistence helpers (§2.4) | FR-018, FR-024, FR-025 |
| `DataModel` constants + state (§2.5, §3.2) | FR-002, FR-003 |
| `DataModel.saveToLocalStorage/loadFromLocalStorage` (§2.5, §3.3) | FR-003, FR-004, NFR-005, NFR-006 |
| `DataModel._normalizeState` + field normalizers (§3.3) | NFR-006 (OBS-08), FR-025, FR-036 |
| `DataModel._openDb/_putAudioBlob/_getAudioBlob` (§2.5) | FR-002, NFR-005 |
| `DataModel._readFileAsText/_blobToDataUrl` (§2.5) | FR-035, FR-036, FR-037 |
| `DataModel.setFile/getFile` (§2.5) | FR-002, FR-003, FR-004 |
| `DataModel` region/marker/speed/wait accessors (§2.5) | state model backing FR-018, FR-024, FR-025, FR-027, FR-030 |
| `DataModel.exportToJson` (§4.9) | FR-035, NFR-007 |
| `DataModel.importFromJson` + `_extractImportedAudio` (§4.9) | FR-036, FR-037, FR-051, NFR-006, NFR-007 (OBS-12) |
| `DataModel._snapshotState/isSessionDirty/_saveSessionMeta/_loadSessionMeta` (§2.5) | FR-052, FR-053, NFR-005/006 |
| `LoopPlayer._updateSessionStatus` + `STATE_CHANGE_EVENT` listener (§2.3) | FR-052, FR-053 |
| `types.ts` state model + `SessionImportMode` + `isRecord` + `STATE_CHANGE_EVENT` (§2.6, §3) | FR-002, FR-003, FR-025, FR-036, FR-051–053, NFR-006 |
| `utils.formatTime` (§2.7) | FR-020 |
| `utils.clampSpeed` (§2.7) | FR-027 |
| `utils.clampWaitTime` (§2.7) | FR-030, FR-031 |
| `dialogs.askText/askChoice/showMessage` + internals (§2.8) | FR-016, FR-021, FR-023, FR-037, FR-049, FR-051, NFR-008, NFR-009 (OBS-01) |
| `index.html` markup/styles (§2.1 element map, §6) | FR-001, FR-005, FR-008, FR-010, FR-015, FR-016, FR-019–021, FR-026, FR-030–031, FR-036, FR-039, FR-041 (styles), FR-044–047, FR-049 (styles), FR-045, FR-054 (`#privacy`), NFR-007/009 |
| `public/sw.js` (§4.11) | FR-042, FR-043, NFR-001 |
| `public/manifest.webmanifest` + HTML links (§4.11) | FR-044 |
| `public/region-handle.css` (§6) | FR-018 AC1, FR-048 |
| `tsconfig.json` strict flags/target (§7) | NFR-002, NFR-004 |
| `vite.config.ts` base/dev server (§1.2) | NFR-003 |
| `package.json` scripts/deps (§7) | NFR-003, NFR-004, NFR-010 |
| `src/utils.test.ts` (§7.1) | NFR-010 (pure helpers) |
| `src/dialogs.test.ts` (§7.2) | NFR-010, FR-049/FR-051 contracts |
| `src/DataModel.test.ts` (§7.3) | NFR-010, NFR-006, NFR-005, FR-036/037/051 contracts |
| `.forgejo/workflows/ci.yml` (§7.4) | NFR-010 |
| Module split + JSDoc + Prettier (`npm run format`) (§1.2, §2) | NFR-010 |
| Waveform mouse-only limitation (§6) | NFR-009 documented constraint (OBS-11) |
| First-visit offline limitation (§4.11) | NFR-001 documented constraint |

**Coverage check:** FR-001–FR-051 and NFR-001–NFR-010 are each mapped at least
once above (FR-045/FR-046/FR-047 via the `index.html` row; NFR-002/003/004 via
the tooling rows; NFR-005/006 via the DataModel rows; NFR-007 via the
export/import and bundling rows; NFR-008/009 via the dialogs/markup rows;
NFR-010 via the test/tooling rows).

---

## 10. Record of design-stage changes and known drift

Changes applied while writing this document (both verified with
`npm run typecheck && npm run build && npm run test` — typecheck ✓, build ✓,
32/32 tests ✓, Prettier ✓):

1. **`public/sw.js:22` comment fixed** (comment-only): the line still said
   "…also caches bundled assets and **CDN assets (Bootstrap)** on first use"
   although Bootstrap and the icon fonts are bundled npm dependencies since
   OBS-09/OBS-13. It now reads "…also caches bundled assets (JS bundle, CSS,
   icon fonts) on first use." Behavior unchanged; resolves the drift recorded in
   `doc/architecture.md` §9.2.6.
2. **`src/LoopPlayer.ts` startup `console.log` removed** (was lines 118-120):
   an unconditional `console.log("Lade eine Audiodatei, …")` at the end of
   `_init()` contradicted the resolved OBS-05 ("all debug `console.log`
   statements were removed from production paths; `console.warn` inside catch
   blocks kept") and duplicated the hint that is visibly rendered at
   `index.html:163`. `src/LoopPlayer.ts` became 642 lines at that point; all
   LoopPlayer line references in this document were re-verified against the
   final code after the review-fix round below (657 lines).

**Review-fix round (2026-10-17, code review verdict PASS WITH FINDINGS; verified
with `npm run typecheck && npm run build && npm run test` — typecheck ✓, build ✓,
35/35 tests ✓, Prettier ✓):**

3. **R-02 — `regionToPlay` nulled on file selection**
   (`src/LoopPlayer.ts:141`): `_onAudioFileSelected` called
   `regionsManager.clearRegions()` but left the stale `LoopPlayer.regionToPlay`
   reference alive until `_onAudioReady` (or forever on a load error); it is now
   nulled directly next to the `clearRegions()` call, mirroring
   `_onClearRegions`.
4. **R-03 — zero-width restore region dropped and persisted entry wiped**
   (`src/LoopPlayer.ts:204-211`): a persisted/imported region entirely beyond
   the loaded audio's duration clamped to `[duration, duration]` and combined
   with the `timeupdate` wrap and the `finish` restart into a rapid
   play/restart cycle. After clamping, a region with `end <= start` is no
   longer created: `regionToPlay` is nulled, `regionsManager.clearRegions()` is
   invoked, and the stale persisted entry is actively wiped via
   `dataModel.deletePlayRegion()` + `saveToLocalStorage()` — the same two-step
   the RegionsManager uses in `_clearStoredRegionForCurrentAudio` — mirroring
   the marker restore filter (`0 ≤ Time ≤ duration`).
5. **R-04 — `setFile` persistence failure logged** (`src/LoopPlayer.ts:135-137`):
   the `setFile(file).then(() => saveToLocalStorage())` chain now has a
   `.catch((err: unknown) => console.warn("Konnte die Audiodatei nicht
   speichern.", err))`, matching the NFR-005 storage-failure warning pattern.
6. **R-07 — three new normalization unit tests** (`src/DataModel.test.ts`, now
   311 lines / 20 tests): wrong-typed `File` members normalize to
   `""`/`"audio/*"`/`0`/`0`; a non-object top level falls back to the default
   state instead of throwing; unknown top-level fields are dropped.
7. **R-08 — distinct restore-path label fallback**
   (`src/LoopPlayer.ts:243`): restoring a stored blob without file metadata
   (audio-only session import, FR-036) now shows `Gespeicherte Audiodatei`
   instead of the misleading `Keine Datei geladen`; the selected-file and
   load-failure paths are unchanged.
8. **R-01 refuted (no change):** marker labels ARE persisted — direct inspection
   of the installed wavesurfer.js 7.12.12 shows `getContent(asHTML=false)`
   returns `this.content?.innerHTML || undefined` (a string), so the existing
   `typeof content === "string"` check in
   `RegionsManager._saveMarkersToStorage` works as designed.
9. **R-09 decided keep-as-is (no change):** clearing the wait-time field is a
   transient typing state, not a value change; `_onWaitTimeChange` keeps
   ignoring `NaN`.
10. **R-05/R-06 — documentation-only:** the `ready` handler order was corrected
    here (§2.3, §4.2 step 6) and in `doc/architecture.md` flow 4a — the
    permanent `_onAudioReady` (registered in `_init()`) fires **before** the
    per-load one-shot revoke/label handler (wavesurfer.js 7.12.12 fires
    listeners in registration order); `doc/architecture.md` §9.2.6 (stale SW
    comment) was rewritten as resolved. All `LoopPlayer.ts` line references in
    both documents were re-verified against the final 657-line file.
11. **R-03 product-owner follow-up — drop branch also wipes the persisted
    region** (`src/LoopPlayer.ts:209-210`): the zero-width restore drop now
    additionally calls `dataModel.deletePlayRegion()` + `saveToLocalStorage()`
    — after the no-op `regionsManager.clearRegions()` on the restore path — so
    localStorage holds no stale region. `src/LoopPlayer.ts` grew from 657 to 661
    lines; all LoopPlayer line citations in this document were re-verified
    against the final 661-line file (verified with `npm run typecheck && npm run
    build && npm run test` — typecheck ✓, build ✓, 35/35 tests ✓).
12. **Import mode choice (FR-051, 2026-11-22):** `_onImportJson` now asks via
    `askChoice` whether to replace the current song or only apply the session's
    region/markers/settings; `DataModel.importFromJson` accepts a
    `SessionImportMode` and skips `_extractImportedAudio` and `File` replacement
    in `settings` mode. Added `askChoice`, four unit tests and the `SessionImportMode`
    type. File sizes: `LoopPlayer.ts` 678, `DataModel.ts` 570, `dialogs.ts` 205,
    `types.ts` 81 lines (verified with `npm run typecheck && npm run build &&
    npm test` — build ✓, 39/39 tests ✓, Prettier ✓). The missing source
    `index.html` and `public/*` assets were restored from `dist/index.html` and
    the tracked build outputs; the service-worker cache name was bumped to
    `loopplayer-v4` so cached clients drop the old hashed bundle.

Known drift recorded during the review — resolved on 2026-10-17:

- The "Related documents" header rows of `doc/requirements.md` and
  `doc/architecture.md` originally stated that `doc/design.md` "does not exist
  yet"; both headers now cross-reference all three documents (v1.0.0).