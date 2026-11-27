import type { Region } from "wavesurfer.js/dist/plugins/regions.esm.js";
import type WaveSurfer from "wavesurfer.js";
import { askChoice, askText, showMessage } from "./dialogs";
import { clampSpeed, clampWaitTime, formatTime } from "./utils";
import type { Context } from "./Context";
import type { DataModel } from "./DataModel";
import type { RegionsManager } from "./RegionsManager";
import { STATE_CHANGE_EVENT } from "./types";
import type { GuiElements, SessionImportMode } from "./types";

/**
 * Options controlling which UI elements and storage {@link LoopPlayer._applySpeed} touches.
 */
interface SpeedSyncOptions {
  syncSlider?: boolean;
  syncInput?: boolean;
  persist?: boolean;
  formatInput?: boolean;
}

/**
 * Main player controller: wires GUI events and WaveSurfer playback,
 * restores persisted state, and implements region looping.
 */
export class LoopPlayer {
  private readonly dataModel: DataModel;
  private readonly guiElements: GuiElements;
  private readonly wavesurfer: WaveSurfer;
  private readonly regionsManager: RegionsManager;
  private regionToPlay: Region | null = null;
  private waitTimeout: ReturnType<typeof setTimeout> | null = null;
  private waitInterval: ReturnType<typeof setInterval> | null = null;

  /**
   * Creates the player and initializes all event listeners.
   *
   * @param guiElements - References to all interactive DOM elements.
   * @param context - The shared application context.
   */
  constructor(guiElements: GuiElements, context: Context) {
    this.dataModel = context.getDataModel();
    this.guiElements = guiElements;
    this.wavesurfer = context.getWaveSurfer();
    this.regionsManager = context.getRegionsManager();

    this._init();
  }

  /**
   * Registers GUI and WaveSurfer event listeners and restores stored audio.
   */
  private _init(): void {
    this.guiElements.audioFile.addEventListener(
      "change",
      this._onAudioFileSelected.bind(this),
    );

    this.guiElements.playPause.addEventListener(
      "click",
      this._onPlayPause.bind(this),
    );
    this.guiElements.jumpToStart.addEventListener(
      "click",
      this._onJumpToStart.bind(this),
    );
    this.guiElements.addRegion.addEventListener(
      "click",
      this._onAddRegion.bind(this),
    );
    this.guiElements.clearRegions.addEventListener(
      "click",
      this._onClearRegions.bind(this),
    );
    this.guiElements.addMarker.addEventListener(
      "click",
      this._onAddMarker.bind(this),
    );
    this.guiElements.speed.addEventListener(
      "input",
      this._onSpeedChange.bind(this),
    );
    this.guiElements.speedInput.addEventListener(
      "input",
      this._onSpeedInputChange.bind(this),
    );
    this.guiElements.speedInput.addEventListener(
      "change",
      this._onSpeedInputCommit.bind(this),
    );
    this.guiElements.waitTime.addEventListener(
      "change",
      this._onWaitTimeChange.bind(this),
    );
    this.guiElements.waitTime.addEventListener(
      "input",
      this._onWaitTimeChange.bind(this),
    );

    this.guiElements.exportJson.addEventListener(
      "click",
      this._onExportJson.bind(this),
    );
    this.guiElements.importJsonFile.addEventListener(
      "change",
      this._onImportJson.bind(this),
    );

    window.addEventListener("keydown", this._onKeyDown.bind(this));
    window.addEventListener(
      STATE_CHANGE_EVENT,
      this._updateSessionStatus.bind(this),
    );

    // Register Wavesurfer events
    this.wavesurfer.on("timeupdate", this._onTimeUpdate.bind(this));
    this.wavesurfer.on("ready", this._onAudioReady.bind(this));
    this.wavesurfer.on("play", this._onPlay.bind(this));
    this.wavesurfer.on("finish", this._onFinish.bind(this));
    this.wavesurfer.on("pause", this._onPause.bind(this));

    this._updateSessionStatus();
    this._loadAudioFromStorage();
  }

  /**
   * Shows the tracked session file name and whether its content changed
   * since the last import or export.
   */
  private _updateSessionStatus(): void {
    this.guiElements.sessionFileName.textContent =
      this.dataModel.getSessionFileName() ?? "Keine Session-Datei geladen";
    this.guiElements.sessionStatus.classList.toggle(
      "d-none",
      !this.dataModel.isSessionDirty(),
    );
  }

  /**
   * Event handler for when a new audio file is selected.
   *
   * @param e - The change event from the file input.
   */
  private _onAudioFileSelected(e: Event): void {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) {
      this.dataModel.cancelPendingRebaseline();
      this._loadAudioBlob(file, file.name);

      this.dataModel
        .setFile(file)
        .then(() => {
          this.dataModel.saveToLocalStorage();
        })
        .catch((err: unknown) => {
          console.warn("Konnte die Audiodatei nicht speichern.", err);
        });

      // Clear existing regions and markers when a new file is loaded
      this.regionsManager.clearRegions();
      this.regionToPlay = null;
      this.regionsManager.clearAllMarkers();
    }
    input.value = "";
  }

  /**
   * Loads the given audio blob into the waveform. The temporary object URL
   * is revoked once loading finishes, successfully or not, and the loaded
   * file label is set accordingly.
   *
   * @param blob - The audio data to decode and play.
   * @param fileName - The name shown in the loaded-file label.
   * @param rebaselineAfterLoad - Whether to refresh the session baseline once
   *   the startup restore normalized region and marker values.
   */
  private _loadAudioBlob(
    blob: Blob,
    fileName: string,
    rebaselineAfterLoad = false,
  ): void {
    const url = URL.createObjectURL(blob);

    const onReady = (): void => {
      this.wavesurfer.un("error", onError);
      URL.revokeObjectURL(url);
      this.guiElements.loadedFileName.textContent =
        fileName || "Keine Datei geladen";
      if (rebaselineAfterLoad) {
        this.dataModel.rebaselineSession();
      }
    };
    const onError = (error: unknown): void => {
      this.wavesurfer.un("ready", onReady);
      URL.revokeObjectURL(url);
      console.warn("Fehler beim Laden der Audiodatei.", error);
      this.guiElements.loadedFileName.textContent =
        "Fehler beim Laden der Audiodatei";
      if (rebaselineAfterLoad) {
        this.dataModel.rebaselineSession();
      }
    };

    this.wavesurfer.once("ready", onReady);
    this.wavesurfer.once("error", onError);

    this.wavesurfer.load(url);
    this.guiElements.loadedFileName.textContent =
      fileName || "Keine Datei geladen";
  }

  /**
   * Event handler for when the audio file has finished loading and is ready
   * to play. Restores speed, wait time, region, and markers.
   */
  private _onAudioReady(): void {
    // Restore speed
    const clampedSpeed = clampSpeed(this.dataModel.getPlaybackSpeed());
    this._applySpeed(clampedSpeed, {
      syncSlider: true,
      syncInput: true,
      persist: false,
      formatInput: true,
    });

    // Restore wait time
    const clampedWaitTime = clampWaitTime(this.dataModel.getWaitTime());
    this.guiElements.waitTime.value = clampedWaitTime.toString();

    // Restore region
    const region = this.dataModel.getPlayRegion();
    if (region) {
      const duration = this.wavesurfer.getDuration();
      const start = Math.max(0, Math.min(region.Start, duration));
      const end = Math.max(0, Math.min(region.End, duration));
      if (end <= start) {
        // Zero width after clamping (e.g. region beyond the new audio): drop it
        // and wipe the stale persisted region (clearRegions() is a no-op here
        // because no region widget exists on the restore path).
        this.regionsManager.clearRegions();
        this.dataModel.deletePlayRegion();
        this.dataModel.saveToLocalStorage();
        this.regionToPlay = null;
      } else {
        this.regionToPlay = this.regionsManager.createOrUsePlayRegion(
          start,
          end,
        );
      }
    } else {
      this.regionToPlay = null;
    }

    // Restore markers
    const markers = this.dataModel.getMarkers();
    markers.forEach((marker) => {
      if (marker.Time >= 0 && marker.Time <= this.wavesurfer.getDuration()) {
        this.regionsManager.addMarkerAtCurrentPosition(
          marker.Label,
          marker.Time,
        );
      }
    });
  }

  /**
   * Restores the previously loaded audio file, playback state, and GUI
   * labels from the data model.
   */
  private async _loadAudioFromStorage(): Promise<void> {
    this.dataModel.loadFromLocalStorage();
    const file = await this.dataModel.getFile();

    if (file && file.blob) {
      this._loadAudioBlob(
        file.blob,
        file.name || "Gespeicherte Audiodatei",
        true,
      );
    } else {
      this.guiElements.loadedFileName.textContent = "Keine Datei geladen";
      this.dataModel.rebaselineSession();
    }
  }

  /**
   * Checks whether the given event target is an editable element whose
   * native arrow-key behavior must not be hijacked by the shortcuts.
   *
   * @param target - The event target to inspect.
   * @returns True if the target is an input, textarea, select or
   *   content-editable element.
   */
  private _isEditableTarget(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement)) {
      return false;
    }
    const editableTags = ["INPUT", "TEXTAREA", "SELECT"];
    return editableTags.includes(target.tagName) || target.isContentEditable;
  }

  /**
   * Event handler for keyboard shortcuts.
   *
   * @param e - The keydown event.
   */
  private _onKeyDown(e: KeyboardEvent): void {
    if (this._isEditableTarget(e.target)) {
      return;
    }

    if (e.code === "ArrowLeft" && !e.repeat) {
      this.guiElements.jumpToStart.click();
      e.preventDefault();
      return;
    }

    if (e.code === "ArrowRight" && !e.repeat) {
      this.guiElements.playPause.click();
      e.preventDefault();
    }
  }

  /**
   * Event handler for the play/pause button. Starts a wait countdown if a
   * wait time is configured.
   */
  private _onPlayPause(): void {
    const waitSeconds = clampWaitTime(
      Number.parseFloat(this.guiElements.waitTime.value) || 0,
    );

    if (this.wavesurfer.isPlaying()) {
      this._clearWaitTimers();
      this.wavesurfer.pause();
      return;
    }

    if (waitSeconds > 0) {
      this._startWaitCountdown(waitSeconds);
      return;
    }

    this._startPlaybackRespectingRegion();
  }

  /**
   * Event handler for the jump-to-start button.
   */
  private _onJumpToStart(): void {
    if (this.regionToPlay) {
      this.wavesurfer.setTime(this.regionToPlay.start);
      if (this.wavesurfer.isPlaying()) {
        this._playRegion(this.regionToPlay);
      }
      return;
    }

    this.wavesurfer.setTime(0);
    if (this.wavesurfer.isPlaying()) {
      this.wavesurfer.play();
    }
  }

  /**
   * Event handler for the clear-regions button.
   */
  private _onClearRegions(): void {
    this.regionsManager.clearRegions();
    this.regionToPlay = null;
  }

  /**
   * Event handler for the add-region button. Creates a small region around
   * the current playback position.
   */
  private async _onAddRegion(): Promise<void> {
    if (this.wavesurfer.getDuration() <= 0) {
      await showMessage("Bitte lade zuerst eine Audiodatei");
      return;
    }

    const duration = this.wavesurfer.getDuration();
    const currentTime = this.wavesurfer.getCurrentTime();
    const regionStart = Math.max(0, currentTime - 1);
    const regionEnd = Math.min(duration, currentTime + 2);

    this.regionToPlay = this.regionsManager.createOrUsePlayRegion(
      regionStart,
      regionEnd,
    );
  }

  /**
   * Event handler for the add-marker button. Adds a labeled marker at the
   * current playback position. Cancelling the dialog or submitting an empty
   * label adds no marker.
   */
  private async _onAddMarker(): Promise<void> {
    if (this.wavesurfer.getDuration() <= 0) {
      await showMessage("Bitte lade zuerst eine Audiodatei");
      return;
    }
    const currentTime = this.wavesurfer.getCurrentTime();
    const label = await askText(
      "Gib eine Bezeichnung für den Marker ein:",
      `Marker bei ${formatTime(currentTime)}`,
    );
    if (label === null || label.trim() === "") {
      return;
    }
    this.regionsManager.addMarkerAtCurrentPosition(label, currentTime);
  }

  /**
   * Event handler for the speed slider.
   *
   * @param e - The input event from the slider.
   */
  private _onSpeedChange(e: Event): void {
    const rate = Number.parseFloat((e.target as HTMLInputElement).value);
    this._applySpeed(rate, {
      syncSlider: false,
      syncInput: true,
      persist: true,
      formatInput: true,
    });
  }

  /**
   * Event handler for typing in the speed number input.
   *
   * @param e - The input event from the number input.
   */
  private _onSpeedInputChange(e: Event): void {
    const rate = Number.parseFloat((e.target as HTMLInputElement).value);
    if (Number.isNaN(rate)) {
      return;
    }

    this._applySpeed(rate, {
      syncSlider: true,
      syncInput: false,
      persist: true,
      formatInput: false,
    });
  }

  /**
   * Event handler for committing the speed number input.
   *
   * @param e - The change event from the number input.
   */
  private _onSpeedInputCommit(e: Event): void {
    const rate = Number.parseFloat((e.target as HTMLInputElement).value);
    if (Number.isNaN(rate)) {
      const sliderRate = Number.parseFloat(this.guiElements.speed.value);
      this.guiElements.speedInput.value = sliderRate.toFixed(2);
      return;
    }

    this._applySpeed(rate, {
      syncSlider: true,
      syncInput: true,
      persist: true,
      formatInput: true,
    });
  }

  /**
   * Applies a playback rate, optionally syncing UI elements and persisting.
   *
   * @param rate - The desired playback rate.
   * @param options - Which UI elements to sync and whether to persist.
   */
  private _applySpeed(
    rate: number,
    {
      syncSlider = true,
      syncInput = true,
      persist = false,
      formatInput = false,
    }: SpeedSyncOptions = {},
  ): void {
    if (Number.isNaN(rate)) {
      return;
    }

    const clampedRate = clampSpeed(rate);

    this.wavesurfer.setPlaybackRate(clampedRate);

    if (syncSlider) {
      this.guiElements.speed.value = clampedRate.toString();
    }

    if (syncInput) {
      this.guiElements.speedInput.value = formatInput
        ? clampedRate.toFixed(2)
        : clampedRate.toString();
    }

    this.guiElements.speedValue.textContent = `${clampedRate.toFixed(2)}x`;

    if (persist) {
      this.dataModel.setPlaybackSpeed(clampedRate);
      this.dataModel.saveToLocalStorage();
    }
  }

  /**
   * Event handler for wait time changes. Cancels a running countdown so the
   * pending start timer can never fire with the outdated setting, and
   * persists the new value clamped to the supported range.
   */
  private _onWaitTimeChange(): void {
    const waitTime = Number.parseFloat(this.guiElements.waitTime.value);
    if (Number.isNaN(waitTime)) {
      return;
    }
    this._clearWaitTimers();
    this.dataModel.setWaitTime(clampWaitTime(waitTime));
    this.dataModel.saveToLocalStorage();
  }

  /**
   * Event handler for the export button. Downloads the state as JSON.
   */
  private _onExportJson(): void {
    this.dataModel.exportToJson().catch((err: unknown) => {
      console.warn("Exportieren der Session-Datei fehlgeschlagen.", err);
    });
  }

  /**
   * Event handler for the JSON import file input. Asks whether to replace the
   * current audio or only apply the session settings, then reloads the page
   * after a successful import.
   *
   * @param e - The change event from the file input.
   */
  private async _onImportJson(e: Event): Promise<void> {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    try {
      const mode = await askChoice<SessionImportMode>(
        `Wie soll die Session-Datei „${file.name}“ importiert werden?`,
        [
          {
            value: "full",
            label: "Komplett importieren",
            description:
              "Ersetzt das aktuelle Lied und übernimmt Marker, Bereiche und Einstellungen aus der Datei.",
          },
          {
            value: "settings",
            label: "Nur Einstellungen übernehmen",
            description:
              "Behält das aktuelle Lied und wendet Marker, Bereiche und Einstellungen darauf an.",
          },
        ],
      );
      if (!mode) return;

      await this.dataModel.importFromJson(file, mode);
      location.reload();
    } catch (err: unknown) {
      await showMessage(
        "Fehler beim Importieren der JSON-Datei: " +
          (err instanceof Error ? err.message : String(err)),
      );
    } finally {
      input.value = "";
    }
  }

  /**
   * Event handler for when the audio playback position updates. Restarts
   * the region loop when the playback cursor reaches the region end.
   */
  private _onTimeUpdate(): void {
    if (this.regionToPlay) {
      if (this.wavesurfer.isPlaying()) {
        const currentTime = this.wavesurfer.getCurrentTime();
        if (currentTime >= this.regionToPlay.end) {
          this._playRegion(this.regionToPlay);
        }
      }
    }
  }

  /**
   * Event handler for when audio playback finishes. Restarts region
   * playback if a region is active.
   */
  private _onFinish(): void {
    if (this.regionToPlay) {
      this._playRegion(this.regionToPlay);
      return;
    }

    this._updatePlayPauseButton(false);
  }

  /**
   * Event handler for when playback starts. Updates the play/pause button.
   */
  private _onPlay(): void {
    this._updatePlayPauseButton(true);
  }

  /**
   * Event handler for when playback pauses. Updates the play/pause button.
   */
  private _onPause(): void {
    this._updatePlayPauseButton(false);
  }

  /**
   * Starts playback within the given region.
   *
   * @param region - The region to play.
   */
  private _playRegion(region: Region): void {
    this.wavesurfer.play(region.start, region.end);
  }

  /**
   * Clears any active wait countdown timers and the countdown display.
   */
  private _clearWaitTimers(): void {
    if (this.waitTimeout) {
      clearTimeout(this.waitTimeout);
      this.waitTimeout = null;
    }

    if (this.waitInterval) {
      clearInterval(this.waitInterval);
      this.waitInterval = null;
    }

    this.guiElements.waitCountdown.textContent = "";
  }

  /**
   * Runs the wait countdown in whole seconds, then starts playback.
   *
   * @param waitSeconds - The countdown duration in seconds.
   */
  private _startWaitCountdown(waitSeconds: number): void {
    this._clearWaitTimers();

    let remaining = Math.round(waitSeconds);
    this.guiElements.waitCountdown.textContent = `Warte: ${remaining}s`;

    const interval = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        this.guiElements.waitCountdown.textContent = "";
        clearInterval(interval);
        this.waitInterval = null;
      } else {
        this.guiElements.waitCountdown.textContent = `Warte: ${remaining}s`;
      }
    }, 1000);
    this.waitInterval = interval;

    this.waitTimeout = setTimeout(
      () => {
        this._clearWaitTimers();
        this._startPlaybackRespectingRegion();
      },
      Math.round(waitSeconds) * 1000,
    );
  }

  /**
   * Starts playback. If a region exists and the cursor is inside it, plays
   * the region instead of the whole track.
   */
  private _startPlaybackRespectingRegion(): void {
    if (this.regionToPlay) {
      const pos = this.wavesurfer.getCurrentTime();
      if (pos >= this.regionToPlay.start && pos < this.regionToPlay.end) {
        this._playRegion(this.regionToPlay);
      } else {
        this.wavesurfer.play();
      }
    } else {
      this.wavesurfer.play();
    }
  }

  /**
   * Updates the play/pause button icon and label.
   *
   * @param isPlaying - Whether audio is currently playing.
   */
  private _updatePlayPauseButton(isPlaying: boolean): void {
    const icon = this.guiElements.playPause.querySelector("i");
    const label = this.guiElements.playPause.querySelector("span");

    if (icon) {
      icon.className = isPlaying
        ? "bi bi-pause-circle-fill"
        : "bi bi-play-circle-fill";
    }

    if (label) {
      label.textContent = isPlaying ? "Pause" : "Play";
    }
  }
}
