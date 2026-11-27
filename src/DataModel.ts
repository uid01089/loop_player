import { clampSpeed, clampWaitTime } from "./utils";
import type {
  AudioFile,
  LoopPlayerData,
  MarkerData,
  PlayRegionData,
  SessionImportMode,
  StoredFileMeta,
} from "./types";
import { STATE_CHANGE_EVENT, isRecord } from "./types";

/**
 * Holds the application state (play region, markers, playback settings) and
 * persists it to localStorage, plus the audio file blob in IndexedDB.
 */
export class DataModel {
  private readonly STORAGE_KEY = "loopPlayer";
  private readonly SESSION_KEY = "loopPlayerSession";
  private readonly DB_NAME = "loopPlayerDb";
  private readonly DB_VERSION = 1;
  private readonly AUDIO_STORE = "audioFiles";
  private readonly AUDIO_KEY = "currentAudio";

  private data: LoopPlayerData;
  private sessionFileName: string | null = null;
  private sessionBaseline: LoopPlayerData | null = null;
  private sessionNeedsRebaseline = false;

  /**
   * Creates an empty data model with default playback settings.
   */
  constructor() {
    this.data = this._defaultState();
  }

  /**
   * Creates a fresh default state.
   *
   * @returns The default persisted state.
   */
  private _defaultState(): LoopPlayerData {
    return {
      File: null,
      PlayRegion: null,
      Markers: [],
      PlaybackSpeed: 1,
      WaitTime: 0,
    };
  }

  /**
   * Persists the current state to localStorage.
   */
  saveToLocalStorage(): void {
    try {
      const dataToStore = {
        ...this.data,
        File: this._toStoredFileMeta(this.data.File),
      };
      const dataString = JSON.stringify(dataToStore);
      localStorage.setItem(this.STORAGE_KEY, dataString);
    } catch (error) {
      console.warn("Could not save data model to localStorage.", error);
    }
    this._saveSessionMeta();
    this._notifyStateChange();
  }

  /**
   * Restores previously persisted state from localStorage. The parsed state
   * is normalized field-by-field, keeping current values for missing fields.
   */
  loadFromLocalStorage(): void {
    try {
      const dataString = localStorage.getItem(this.STORAGE_KEY);
      if (!dataString) {
        return;
      }
      const parsed: unknown = JSON.parse(dataString);
      this.data = this._normalizeState(parsed, this.data);
    } catch (error) {
      console.warn("Could not load data model from localStorage.", error);
    }
    this._loadSessionMeta();
    this._notifyStateChange();
  }

  /**
   * Persists the name of the last imported/exported session file and the
   * state snapshot it contained.
   */
  private _saveSessionMeta(): void {
    try {
      localStorage.setItem(
        this.SESSION_KEY,
        JSON.stringify({
          fileName: this.sessionFileName,
          baseline: this.sessionBaseline,
          needsRebaseline: this.sessionNeedsRebaseline,
        }),
      );
    } catch (error) {
      console.warn("Could not save session metadata to localStorage.", error);
    }
  }

  /**
   * Restores and normalizes the session metadata from localStorage.
   */
  private _loadSessionMeta(): void {
    try {
      const stored = localStorage.getItem(this.SESSION_KEY);
      if (!stored) {
        return;
      }
      const parsed: unknown = JSON.parse(stored);
      if (!isRecord(parsed)) {
        return;
      }
      this.sessionBaseline = isRecord(parsed["baseline"])
        ? this._normalizeState(parsed["baseline"], this._defaultState())
        : null;
      const fileName =
        typeof parsed["fileName"] === "string" &&
        parsed["fileName"].trim() !== ""
          ? parsed["fileName"]
          : null;
      this.sessionFileName = this.sessionBaseline !== null ? fileName : null;
      this.sessionNeedsRebaseline = parsed["needsRebaseline"] === true;
    } catch (error) {
      console.warn("Could not load session metadata from localStorage.", error);
    }
  }

  /**
   * Notifies listeners that state relevant to the GUI has changed.
   */
  private _notifyStateChange(): void {
    window.dispatchEvent(new Event(STATE_CHANGE_EVENT));
  }

  /**
   * Creates a detached copy of the current session content.
   *
   * @returns A snapshot of the five persisted state fields.
   */
  private _snapshotState(): LoopPlayerData {
    return {
      File: this.data.File ? { ...this.data.File } : null,
      PlayRegion: this.data.PlayRegion ? { ...this.data.PlayRegion } : null,
      Markers: this.data.Markers.map((marker) => ({ ...marker })),
      PlaybackSpeed: this.data.PlaybackSpeed,
      WaitTime: this.data.WaitTime,
    };
  }

  /**
   * Gets the name of the last imported or exported session file.
   *
   * @returns The file name, or null if no session file is tracked.
   */
  getSessionFileName(): string | null {
    return this.sessionFileName;
  }

  /**
   * Refreshes the clean baseline once after an import, when the audio-ready
   * restore has normalized region and marker values to the loaded duration.
   */
  rebaselineSession(): void {
    if (!this.sessionNeedsRebaseline) {
      return;
    }
    this.sessionBaseline = this._snapshotState();
    this.sessionNeedsRebaseline = false;
    this._saveSessionMeta();
    this._notifyStateChange();
  }

  /**
   * Cancels a pending post-import rebaseline when the user loads new audio
   * before the imported audio became ready.
   */
  cancelPendingRebaseline(): void {
    this.sessionNeedsRebaseline = false;
    this._saveSessionMeta();
  }

  /**
   * Checks whether the current state differs from the tracked session file.
   *
   * @returns True if a session is tracked and its content changed.
   */
  isSessionDirty(): boolean {
    return (
      this.sessionFileName !== null &&
      this.sessionBaseline !== null &&
      JSON.stringify(this._snapshotState()) !==
        JSON.stringify(this.sessionBaseline)
    );
  }

  /**
   * Normalizes an arbitrary parsed state object into a valid
   * {@link LoopPlayerData} record. Fields missing from the input keep the
   * values from `base`; present-but-invalid values fall back to defaults.
   * Unknown fields are dropped.
   *
   * @param parsed - The parsed JSON value.
   * @param base - The state providing defaults for missing fields.
   * @returns The normalized state.
   */
  private _normalizeState(
    parsed: unknown,
    base: LoopPlayerData,
  ): LoopPlayerData {
    if (!isRecord(parsed)) {
      return { ...base };
    }
    return {
      File:
        "File" in parsed ? this._toStoredFileMeta(parsed["File"]) : base.File,
      PlayRegion:
        "PlayRegion" in parsed
          ? this._normalizePlayRegion(parsed["PlayRegion"])
          : base.PlayRegion,
      Markers:
        "Markers" in parsed
          ? this._normalizeMarkers(parsed["Markers"])
          : base.Markers,
      PlaybackSpeed:
        "PlaybackSpeed" in parsed
          ? this._normalizePlaybackSpeed(parsed["PlaybackSpeed"])
          : base.PlaybackSpeed,
      WaitTime:
        "WaitTime" in parsed
          ? this._normalizeWaitTime(parsed["WaitTime"])
          : base.WaitTime,
    };
  }

  /**
   * Normalizes an arbitrary file metadata value into {@link StoredFileMeta}.
   *
   * @param fileMeta - File metadata, a File-like object, or anything else.
   * @returns The normalized metadata, or null if input is not an object.
   */
  private _toStoredFileMeta(fileMeta: unknown): StoredFileMeta | null {
    if (!isRecord(fileMeta)) {
      return null;
    }

    return {
      name: typeof fileMeta["name"] === "string" ? fileMeta["name"] : "",
      type: typeof fileMeta["type"] === "string" ? fileMeta["type"] : "audio/*",
      size: typeof fileMeta["size"] === "number" ? fileMeta["size"] : 0,
      lastModified:
        typeof fileMeta["lastModified"] === "number"
          ? fileMeta["lastModified"]
          : 0,
    };
  }

  /**
   * Normalizes a persisted/imported play region. Degenerate regions
   * (End before Start) are swapped; invalid values are dropped.
   *
   * @param value - The raw region value.
   * @returns The normalized region, or null if it is not a valid region.
   */
  private _normalizePlayRegion(value: unknown): PlayRegionData | null {
    if (!isRecord(value)) {
      return null;
    }
    const start = value["Start"];
    const end = value["End"];
    if (
      typeof start !== "number" ||
      !Number.isFinite(start) ||
      typeof end !== "number" ||
      !Number.isFinite(end)
    ) {
      return null;
    }
    return end < start
      ? { Start: end, End: start }
      : { Start: start, End: end };
  }

  /**
   * Normalizes a persisted/imported marker list, keeping only entries with
   * a finite-number `Time` and a string `Label`.
   *
   * @param value - The raw marker list value.
   * @returns The normalized marker list (empty if the input is not an array).
   */
  private _normalizeMarkers(value: unknown): MarkerData[] {
    if (!Array.isArray(value)) {
      return [];
    }
    const markers: MarkerData[] = [];
    for (const entry of value) {
      if (!isRecord(entry)) {
        continue;
      }
      const time = entry["Time"];
      const label = entry["Label"];
      if (
        typeof time === "number" &&
        Number.isFinite(time) &&
        typeof label === "string"
      ) {
        markers.push({ Time: time, Label: label });
      }
    }
    return markers;
  }

  /**
   * Normalizes a playback speed value, clamping finite numbers to
   * [0.5, 2] and falling back to the default 1 otherwise.
   *
   * @param value - The raw speed value.
   * @returns The normalized playback speed.
   */
  private _normalizePlaybackSpeed(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value)
      ? clampSpeed(value)
      : 1;
  }

  /**
   * Normalizes a wait time value, clamping finite numbers to [0, 10] and
   * falling back to the default 0 otherwise.
   *
   * @param value - The raw wait time value.
   * @returns The normalized wait time.
   */
  private _normalizeWaitTime(value: unknown): number {
    return typeof value === "number" && Number.isFinite(value)
      ? clampWaitTime(value)
      : 0;
  }

  /**
   * Opens the IndexedDB database, creating the audio store if needed.
   *
   * @returns A promise resolving to the database connection.
   */
  private _openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.DB_NAME, this.DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(this.AUDIO_STORE)) {
          db.createObjectStore(this.AUDIO_STORE);
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  /**
   * Stores an audio blob in IndexedDB.
   *
   * @param blob - The audio file blob to store.
   * @returns A promise resolving when the write completes.
   */
  private async _putAudioBlob(blob: Blob): Promise<void> {
    const db = await this._openDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(this.AUDIO_STORE, "readwrite");
        tx.objectStore(this.AUDIO_STORE).put(blob, this.AUDIO_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }

  /**
   * Reads the stored audio blob from IndexedDB.
   *
   * @returns A promise resolving to the blob, or null if none is stored.
   */
  private async _getAudioBlob(): Promise<Blob | null> {
    const db = await this._openDb();
    try {
      return await new Promise<Blob | null>((resolve, reject) => {
        const tx = db.transaction(this.AUDIO_STORE, "readonly");
        const request = tx.objectStore(this.AUDIO_STORE).get(this.AUDIO_KEY);
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  }

  /**
   * Reads the given file's content as text.
   *
   * @param file - The file to read.
   * @returns A promise resolving to the file text.
   */
  private _readFileAsText(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();

      reader.onload = (event) => {
        const text = event?.target?.result;
        if (typeof text !== "string") {
          reject(new Error("Datei konnte nicht als Text gelesen werden."));
          return;
        }
        resolve(text);
      };

      reader.onerror = () => {
        reject(new Error("Datei konnte nicht gelesen werden."));
      };

      reader.readAsText(file);
    });
  }

  /**
   * Reads the given blob as a base64 data URL.
   *
   * @param blob - The blob to encode.
   * @returns A promise resolving to the data URL.
   */
  private _blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();

      reader.onload = () => {
        const result = reader.result;
        if (typeof result !== "string") {
          reject(
            new Error(
              "Audiodaten konnten nicht in die Session-Datei übernommen werden.",
            ),
          );
          return;
        }
        resolve(result);
      };

      reader.onerror = () => {
        reject(new Error("Audiodaten konnten nicht gelesen werden."));
      };

      reader.readAsDataURL(blob);
    });
  }

  /**
   * Stores the audio file blob and remembers its metadata.
   *
   * @param file - The selected audio file, or null to do nothing.
   * @returns A promise resolving to the stored metadata, or null.
   */
  async setFile(file: File | null): Promise<StoredFileMeta | null> {
    if (!file) {
      return null;
    }

    await this._putAudioBlob(file);

    const fileMeta: StoredFileMeta = {
      name: file.name,
      type: file.type || "audio/*",
      size: file.size,
      lastModified: file.lastModified,
    };

    this.data.File = fileMeta;
    return fileMeta;
  }

  /**
   * Loads the previously stored audio file.
   *
   * @returns A promise resolving to the metadata and blob, or null if absent.
   */
  async getFile(): Promise<AudioFile | null> {
    if (!this.data.File) {
      return null;
    }

    const blob = await this._getAudioBlob();
    if (!blob) {
      return null;
    }

    return {
      ...this.data.File,
      blob,
    };
  }

  /**
   * Sets the current play region.
   *
   * @param start - Region start time in seconds.
   * @param end - Region end time in seconds.
   */
  setPlayRegion(start: number, end: number): void {
    this.data.PlayRegion = { Start: start, End: end };
  }

  /**
   * Gets the current play region.
   *
   * @returns The play region, or null if none is set.
   */
  getPlayRegion(): PlayRegionData | null {
    return this.data.PlayRegion;
  }

  /**
   * Removes the current play region.
   */
  deletePlayRegion(): void {
    this.data.PlayRegion = null;
  }

  /**
   * Replaces all markers.
   *
   * @param markers - The new marker list.
   */
  setMarkers(markers: MarkerData[]): void {
    this.data.Markers = [...markers];
  }

  /**
   * Gets all markers.
   *
   * @returns The marker list.
   */
  getMarkers(): MarkerData[] {
    return this.data.Markers;
  }

  /**
   * Sets the playback speed.
   *
   * @param speed - The playback rate.
   */
  setPlaybackSpeed(speed: number): void {
    this.data.PlaybackSpeed = speed;
  }

  /**
   * Gets the playback speed.
   *
   * @returns The playback rate.
   */
  getPlaybackSpeed(): number {
    return this.data.PlaybackSpeed;
  }

  /**
   * Sets the wait time before playback starts.
   *
   * @param waitTime - The delay in seconds.
   */
  setWaitTime(waitTime: number): void {
    this.data.WaitTime = waitTime;
  }

  /**
   * Gets the wait time before playback starts.
   *
   * @returns The delay in seconds.
   */
  getWaitTime(): number {
    return this.data.WaitTime;
  }

  /**
   * Removes all markers.
   */
  clearAllMarkers(): void {
    this.data.Markers = [];
  }

  /**
   * Decodes the optional embedded audio of an imported session (an
   * `Audio` base64 data URL) and stores it in IndexedDB.
   *
   * @param parsed - The parsed session object.
   * @returns A promise resolving to the decoded audio blob, or null if the
   *   session contains no embedded audio.
   */
  private async _extractImportedAudio(
    parsed: Record<string, unknown>,
  ): Promise<Blob | null> {
    const audioDataUrl = parsed["Audio"];
    if (typeof audioDataUrl !== "string" || !audioDataUrl.startsWith("data:")) {
      return null;
    }

    try {
      const response = await fetch(audioDataUrl);
      const blob = await response.blob();
      await this._putAudioBlob(blob);
      return blob;
    } catch {
      throw new Error(
        "Die eingebettete Audiodatei konnte nicht geladen werden.",
      );
    }
  }

  /**
   * Exports the current state as a downloadable JSON session file. If an
   * audio blob is stored, it is embedded as a base64 data URL under the
   * top-level `Audio` key so the session is self-contained. A successful
   * export becomes the new clean session baseline.
   */
  async exportToJson(): Promise<void> {
    const snapshot = this._snapshotState();
    const session: LoopPlayerData & { Audio?: string } = snapshot;
    const audioBlob = await this._getAudioBlob();
    if (audioBlob) {
      session.Audio = await this._blobToDataUrl(audioBlob);
    }

    const jsonString = JSON.stringify(session, null, 2);
    const fileBlob = new Blob([jsonString], { type: "application/json" });
    const url = URL.createObjectURL(fileBlob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "loop_player_session.json";
    a.click();
    URL.revokeObjectURL(url);

    this.sessionFileName = a.download;
    this.sessionBaseline = snapshot;
    this.sessionNeedsRebaseline = false;
    this.saveToLocalStorage();
  }

  /**
   * Imports a JSON session file, merging it into the current state. In `full`
   * mode an embedded `Audio` data URL is decoded into IndexedDB and all five
   * state fields are taken from the session. In `settings` mode the current
   * audio and `File` metadata are kept, and only play region, markers,
   * playback speed and wait time are taken from the session. The imported
   * file becomes the tracked session and the new clean baseline. The baseline
   * is refreshed once after the audio-ready restore normalizes values.
   *
   * @param file - The session file to import.
   * @param mode - Whether to replace the audio as well or only apply settings.
   * @returns A promise resolving to the merged state, or rejecting on failure.
   */
  async importFromJson(
    file: File | null,
    mode: SessionImportMode = "full",
  ): Promise<LoopPlayerData> {
    if (!file) {
      throw new Error("Keine Datei übergeben.");
    }

    const text = await this._readFileAsText(file);

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error("Ungültiges Session-Datei-Format.");
    }
    if (!isRecord(parsed)) {
      throw new Error("Ungültiges Session-Datei-Format.");
    }

    const imported = this._normalizeState(parsed, this.data);
    if (mode === "settings") {
      this.data = {
        ...this.data,
        PlayRegion: imported.PlayRegion,
        Markers: imported.Markers,
        PlaybackSpeed: imported.PlaybackSpeed,
        WaitTime: imported.WaitTime,
      };
    } else {
      const audioBlob = await this._extractImportedAudio(parsed);
      this.data = imported;
      if (audioBlob && !("File" in parsed)) {
        this.data.File = {
          name: "",
          type: audioBlob.type || "audio/*",
          size: audioBlob.size,
          lastModified: 0,
        };
      }
    }

    this.sessionFileName = file.name;
    this.sessionBaseline = this._snapshotState();
    this.sessionNeedsRebaseline = true;
    this.saveToLocalStorage();
    return this.data;
  }
}
