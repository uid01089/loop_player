import RegionsPlugin from 'https://unpkg.com/wavesurfer.js@7/dist/plugins/regions.esm.js';

export class RegionsManager {
  constructor(guiElements, context) {
    this.context = context;
    this.dataModel = context.getDataModel();
    this.regions = context.getWaveSurfer().registerPlugin(RegionsPlugin.create());
    this.regionToPlay = null;
    this.guiElements = guiElements;
    this.markers = [];

    this._init();
  }

  clearRegions() {
    if (this.regionToPlay) {
      this.regionToPlay.remove();
      this.regionToPlay = null;
      this._clearStoredRegionForCurrentAudio();
      this.updateRegionInfo();
    }
  }

  clearAllMarkers() {
    this.markers.forEach(marker => marker.remove());
    this.markers = [];
    this._clearStoredMarkersForCurrentAudio();
  }

  addMarkerAtCurrentPosition(label, time) {
    const marker = this.regions.addRegion({
      start: time,
      end: time,
      color: 'rgba(255, 0, 0, 0.5)',
      drag: true,
      resize: false,
      content: label,
      contentEditable: false
    });
    this.markers.push(marker);

    this._saveMarkersToStorage();

    return marker;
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
    this._saveRegionToStorage(this.regionToPlay);
    this.updateRegionInfo();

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
    this.regions.on('region-double-clicked', this._onRegionDoubleClicked.bind(this));




  }

  _onRegionCreated(region) {

  }

  _onRegionUpdated(region) {
    if (region === this.regionToPlay) {
      this._saveRegionToStorage(region);
      this.updateRegionInfo();
    } else {
      // If region is part of markers, update its content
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

  _onRegionClicked(region, e) {
    e.stopPropagation();
  }

  _onRegionDoubleClicked(region, e) {
    e.stopPropagation();
    const markerIndex = this.markers.indexOf(region);
    if (markerIndex !== -1) {
      const label = prompt('Gib eine Bezeichnung für den Marker ein:', `Marker bei ${this.formatTime(region.start)}`);
      region.setOptions({ content: label });
      this._saveMarkersToStorage();
    }

  }

 
  _clearStoredRegionForCurrentAudio() {
    this.dataModel.deletePlayRegion();
    this.dataModel.saveToLocalStorage();
  }

  _clearStoredMarkersForCurrentAudio() {
    this.dataModel.clearAllMarkers();
    this.dataModel.saveToLocalStorage();
  }

  _saveRegionToStorage(region) {
    this.dataModel.setPlayRegion(region.start, region.end);
    this.dataModel.saveToLocalStorage();
  }

  _saveMarkersToStorage() {
    console.log('Saving markers to storage:', this.markers);
    const markersData = this.markers.map(marker => ({
      Time: marker.start,
      Label: marker.getContent()
    }));
    this.dataModel.setMarkers(markersData);
    this.dataModel.saveToLocalStorage();
  }

  formatTime(seconds) {
    const minutes = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    const ms = Math.floor((seconds % 1) * 1000);
    return `${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${ms.toString().padStart(3, '0')}`;
  }


};