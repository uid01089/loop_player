import WaveSurfer from 'https://unpkg.com/wavesurfer.js@7/dist/wavesurfer.esm.js';
import RegionsPlugin from 'https://unpkg.com/wavesurfer.js@7/dist/plugins/regions.esm.js';
import {RegionsManager} from './RegionsManager.js';
import {LoopPlayer} from './LoopPlayer.js';
import {DataModel} from './DataModel.js';

export class Context {
  constructor(guiElements) {
    this.guiElements = guiElements;
    this.wavesurfer = null;
    this.regionsManager = null;
    this.dataModel = null;
  };

  createLoopPlayer() {
    return new LoopPlayer(this.guiElements, this);

  };

  getWaveSurfer(){
    if (!this.wavesurfer) {
      this.wavesurfer = new WaveSurfer({
        container: '#waveform',
        waveColor: '#a0c4ff',
        progressColor: '#4361ee'
      });
    }
    return this.wavesurfer;
  }

  getRegionsManager() {
    if (!this.regionsManager) {
      this.regionsManager = new RegionsManager( this.guiElements, this);
    }
    return this.regionsManager;
  }

  getDataModel() {
    if (!this.dataModel) {
      this.dataModel = new DataModel(this);
    }
    return this.dataModel;
  }
};