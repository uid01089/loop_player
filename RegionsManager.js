import RegionsPlugin from 'https://unpkg.com/wavesurfer.js@7/dist/plugins/regions.esm.js';

export class RegionsManager {
  constructor(guiElements, context) {
    this.context = context;
    this.dataModel = context.getDataModel();
    this.regions = context.getWaveSurfer().registerPlugin(RegionsPlugin.create());
    this.regionToPlay = null;
    this.guiElements = guiElements;
    this._init();
  }

  clearRegions() {
    if (this.regionToPlay) {
      this.regionToPlay.remove();
      this.regionToPlay = null;
    }
    this.updateRegionInfo();
  }

  createOrUsePlayRegion(start, end) {

    if (!this.regionToPlay) {
      this.regionToPlay = this.regions.addRegion({
        start,
        end,
        color: 'rgba(67,97,238,0.3)',
        drag: true,
        resize: true
      });
    } else {
      this.regionToPlay.setOptions({
        start,
        end,
        color: 'rgba(67,97,238,0.3)',
        drag: true,
        resize: true
      });
    }

    return this.regionToPlay;
  }

  updateRegionInfo() {
    if (!this.regionToPlay) {
      this.guiElements.regionInfo.textContent = 'Kein Bereich ausgewählt';
      return;
    }

    const startFormatted = this.formatTime(this.regionToPlay.start);
    const endFormatted = this.formatTime(this.regionToPlay.end);
    this.guiElements.regionInfo.innerHTML =
      `Start: <span class="region-time">${startFormatted}</span> | ` +
      `Ende: <span class="region-time">${endFormatted}</span> | ` +
      `Dauer: <span class="region-time">${this.formatTime(this.regionToPlay.end - this.regionToPlay.start)}</span>`;
  }


  _init() {
    this.regions.on('region-created', this._onRegionCreated.bind(this));
    this.regions.on('region-updated', this._onRegionUpdated.bind(this));
    this.regions.on('region-clicked', this._onRegionClicked.bind(this));

    this.guiElements.clearRegions.addEventListener('click', this._onClearRegions.bind(this));

  }

  _onRegionCreated(region) {
    this.regionToPlay = region;
    this._saveRegionToStorage(region);
    this.updateRegionInfo();
  }

  _onRegionUpdated(region) {
    this.regionToPlay = region;
    this._saveRegionToStorage(region);
    this.updateRegionInfo();
  }

  _onRegionClicked(region, e) {
    e.stopPropagation();
    this.regionToPlay = region;
    this._saveRegionToStorage(region);
    this.updateRegionInfo();
    this._playRegion(region);
  }



  _onClearRegions() {
    this.clearRegions();
    this._clearStoredRegionForCurrentAudio();

  }

  _clearStoredRegionForCurrentAudio() {
        this.dataModel.deletePlayRegion();
        this.dataModel.saveToLocalStorage();
  }

  _saveRegionToStorage(region) {
        this.dataModel.setPlayRegion(region.start, region.end);
        this.dataModel.saveToLocalStorage();
  }

  formatTime(seconds) {
    const minutes = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    const ms = Math.floor((seconds % 1) * 1000);
    return `${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${ms.toString().padStart(3, '0')}`;
  }

};