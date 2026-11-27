/**
 * Shared type definitions for the LoopPlayer application.
 */

/**
 * Event dispatched whenever persisted application state changes.
 */
export const STATE_CHANGE_EVENT = "loopplayer:statechange";

/**
 * References to all DOM elements the player interacts with.
 */
export interface GuiElements {
  audioFile: HTMLInputElement;
  loadedFileName: HTMLSpanElement;
  sessionFileName: HTMLSpanElement;
  sessionStatus: HTMLSpanElement;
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

/**
 * Serializable metadata about the currently selected audio file.
 */
export interface StoredFileMeta {
  name: string;
  type: string;
  size: number;
  lastModified: number;
}

/**
 * A play region as persisted in the data model.
 */
export interface PlayRegionData {
  Start: number;
  End: number;
}

/**
 * A marker as persisted in the data model.
 */
export interface MarkerData {
  Time: number;
  Label: string;
}

/**
 * The complete persisted application state.
 */
export interface LoopPlayerData {
  File: StoredFileMeta | null;
  PlayRegion: PlayRegionData | null;
  Markers: MarkerData[];
  PlaybackSpeed: number;
  WaitTime: number;
}

/**
 * The stored audio file metadata together with its blob from IndexedDB.
 */
export type AudioFile = StoredFileMeta & { blob: Blob };

/**
 * Scope of a session import: replace everything or apply settings only.
 */
export type SessionImportMode = "full" | "settings";

/**
 * Type guard that checks whether a value is a non-null object.
 *
 * @param value - The value to check.
 * @returns True if the value is a record-like object.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
