import WaveSurfer from "wavesurfer.js";
import { DataModel } from "./DataModel";
import { LoopPlayer } from "./LoopPlayer";
import { RegionsManager } from "./RegionsManager";
import type { GuiElements } from "./types";

/**
 * Lazy factory hub that owns the shared singletons: WaveSurfer instance,
 * regions manager, data model, and the GUI element references.
 */
export class Context {
  private readonly guiElements: GuiElements;
  private wavesurfer: WaveSurfer | null = null;
  private regionsManager: RegionsManager | null = null;
  private dataModel: DataModel | null = null;

  /**
   * Creates a context for the given GUI elements.
   *
   * @param guiElements - References to all interactive DOM elements.
   */
  constructor(guiElements: GuiElements) {
    this.guiElements = guiElements;
  }

  /**
   * Creates the main player instance.
   *
   * @returns A new LoopPlayer bound to this context.
   */
  createLoopPlayer(): LoopPlayer {
    return new LoopPlayer(this.guiElements, this);
  }

  /**
   * Lazily creates the shared WaveSurfer instance.
   *
   * @returns The WaveSurfer instance.
   */
  getWaveSurfer(): WaveSurfer {
    if (!this.wavesurfer) {
      this.wavesurfer = new WaveSurfer({
        container: "#waveform",
        waveColor: "#a0c4ff",
        progressColor: "#4361ee",
      });
    }
    return this.wavesurfer;
  }

  /**
   * Lazily creates the shared regions manager.
   *
   * @returns The RegionsManager instance.
   */
  getRegionsManager(): RegionsManager {
    if (!this.regionsManager) {
      this.regionsManager = new RegionsManager(this.guiElements, this);
    }
    return this.regionsManager;
  }

  /**
   * Lazily creates the shared data model.
   *
   * @returns The DataModel instance.
   */
  getDataModel(): DataModel {
    if (!this.dataModel) {
      this.dataModel = new DataModel();
    }
    return this.dataModel;
  }
}
