import RegionsPlugin from "wavesurfer.js/dist/plugins/regions.esm.js";
import type { Region } from "wavesurfer.js/dist/plugins/regions.esm.js";
import { askText } from "./dialogs";
import { formatTime } from "./utils";
import type { Context } from "./Context";
import type { DataModel } from "./DataModel";
import type { GuiElements, MarkerData } from "./types";

/**
 * Manages the play region and markers on the waveform, and persists
 * changes through the data model.
 */
export class RegionsManager {
  private readonly context: Context;
  private readonly dataModel: DataModel;
  private readonly regions: RegionsPlugin;
  private readonly guiElements: GuiElements;
  private regionToPlay: Region | null = null;
  private markers: Region[] = [];

  /**
   * Creates a regions manager and registers the regions plugin on the
   * shared WaveSurfer instance.
   *
   * @param guiElements - References to all interactive DOM elements.
   * @param context - The shared application context.
   */
  constructor(guiElements: GuiElements, context: Context) {
    this.context = context;
    this.dataModel = context.getDataModel();
    this.regions = context
      .getWaveSurfer()
      .registerPlugin(RegionsPlugin.create());
    this.guiElements = guiElements;

    this._init();
  }

  /**
   * Removes the current play region and clears it from storage.
   */
  clearRegions(): void {
    if (this.regionToPlay) {
      this.regionToPlay.remove();
      this.regionToPlay = null;
      this._clearStoredRegionForCurrentAudio();
      this.updateRegionInfo();
    }
  }

  /**
   * Removes all markers and clears them from storage.
   */
  clearAllMarkers(): void {
    this.markers.forEach((marker) => marker.remove());
    this.markers = [];
    this._clearStoredMarkersForCurrentAudio();
  }

  /**
   * Adds a labeled marker at the given time.
   *
   * @param label - The marker label shown on the waveform.
   * @param time - The marker position in seconds.
   * @returns The created region.
   */
  addMarkerAtCurrentPosition(label: string, time: number): Region {
    const marker = this.regions.addRegion({
      start: time,
      end: time,
      color: "rgba(255, 0, 0, 0.5)",
      drag: true,
      resize: false,
      content: label,
      contentEditable: false,
    });
    this.markers.push(marker);

    this._saveMarkersToStorage();

    return marker;
  }

  /**
   * Creates the play region, or updates it if it already exists.
   *
   * @param start - Region start time in seconds.
   * @param end - Region end time in seconds.
   * @returns The play region.
   */
  createOrUsePlayRegion(start: number, end: number): Region {
    if (!this.regionToPlay) {
      this.regionToPlay = this.regions.addRegion({
        start,
        end,
        color: "rgba(67,97,238,0.3)",
        drag: true,
        resize: true,
      });
    } else {
      this.regionToPlay.setOptions({
        start,
        end,
        color: "rgba(67,97,238,0.3)",
        drag: true,
        resize: true,
      });
    }
    this._saveRegionToStorage(this.regionToPlay);
    this.updateRegionInfo();

    return this.regionToPlay;
  }

  /**
   * Renders the current play region's times into the info element.
   */
  updateRegionInfo(): void {
    if (!this.regionToPlay) {
      this.guiElements.regionInfo.textContent = "Kein Bereich ausgewählt";
      return;
    }

    const startFormatted = formatTime(this.regionToPlay.start);
    const endFormatted = formatTime(this.regionToPlay.end);
    this.guiElements.regionInfo.innerHTML =
      `Start: <span class="region-time">${startFormatted}</span> | ` +
      `Ende: <span class="region-time">${endFormatted}</span> | ` +
      `Dauer: <span class="region-time">${formatTime(this.regionToPlay.end - this.regionToPlay.start)}</span>`;
  }

  /**
   * Subscribes to the regions plugin events.
   */
  private _init(): void {
    this.regions.on("region-updated", this._onRegionUpdated.bind(this));
    this.regions.on("region-clicked", this._onRegionClicked.bind(this));
    this.regions.on(
      "region-double-clicked",
      this._onRegionDoubleClicked.bind(this),
    );
  }

  /**
   * Handles region updates: persists play region changes and removes
   * markers dragged to the start of the waveform.
   *
   * @param region - The updated region.
   */
  private _onRegionUpdated(region: Region): void {
    if (region === this.regionToPlay) {
      this._saveRegionToStorage(region);
      this.updateRegionInfo();
    } else {
      const markerIndex = this.markers.indexOf(region);
      if (markerIndex !== -1) {
        // Remove Marker if it is moved to startpoint 0
        if (region.start < this.context.getWaveSurfer().getDuration() * 0.01) {
          this.markers.splice(markerIndex, 1);
          region.remove();
        }

        this._saveMarkersToStorage();
      }
    }
  }

  /**
   * Stops event propagation for region clicks.
   *
   * @param _region - The clicked region (unused).
   * @param e - The mouse event.
   */
  private _onRegionClicked(_region: Region, e: MouseEvent): void {
    e.stopPropagation();
  }

  /**
   * Lets the user rename a marker via double click. Cancelling the dialog
   * or submitting an empty label keeps the existing label.
   *
   * @param region - The double-clicked region.
   * @param e - The mouse event.
   */
  private async _onRegionDoubleClicked(
    region: Region,
    e: MouseEvent,
  ): Promise<void> {
    e.stopPropagation();
    const markerIndex = this.markers.indexOf(region);
    if (markerIndex === -1) {
      return;
    }

    const label = await askText(
      "Gib eine Bezeichnung für den Marker ein:",
      `Marker bei ${formatTime(region.start)}`,
    );
    if (label === null || label.trim() === "") {
      return;
    }

    region.setOptions({ content: label });
    this._saveMarkersToStorage();
  }

  /**
   * Deletes the persisted play region for the current audio.
   */
  private _clearStoredRegionForCurrentAudio(): void {
    this.dataModel.deletePlayRegion();
    this.dataModel.saveToLocalStorage();
  }

  /**
   * Deletes all persisted markers for the current audio.
   */
  private _clearStoredMarkersForCurrentAudio(): void {
    this.dataModel.clearAllMarkers();
    this.dataModel.saveToLocalStorage();
  }

  /**
   * Persists the given play region.
   *
   * @param region - The play region to persist.
   */
  private _saveRegionToStorage(region: Region): void {
    this.dataModel.setPlayRegion(region.start, region.end);
    this.dataModel.saveToLocalStorage();
  }

  /**
   * Persists all current markers.
   */
  private _saveMarkersToStorage(): void {
    const markersData: MarkerData[] = this.markers.map((marker) => {
      const content = marker.getContent();
      return {
        Time: marker.start,
        Label: typeof content === "string" ? content : "",
      };
    });
    this.dataModel.setMarkers(markersData);
    this.dataModel.saveToLocalStorage();
  }
}
