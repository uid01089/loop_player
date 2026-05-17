import WaveSurfer from 'https://unpkg.com/wavesurfer.js@7/dist/wavesurfer.esm.js';
import RegionsPlugin from 'https://unpkg.com/wavesurfer.js@7/dist/plugins/regions.esm.js';


class LoopPlayer {
  constructor(guiElements) {
    this.STORAGE_KEY = 'loopPlayerSelectedAudio';
    this.REGION_STORAGE_KEY = 'loopPlayerSelectedRegion';
    this.PLAYBACK_SETTINGS_STORAGE_KEY = 'loopPlayerPlaybackSettings';
    this.guiElements = guiElements;
    this.wavesurfer = new WaveSurfer({
      container: '#waveform',
      waveColor: '#a0c4ff',
      progressColor: '#4361ee'
    });
    this.regions = this.wavesurfer.registerPlugin(RegionsPlugin.create());

    this.currentRegion = null;
    this.currentAudioName = null;
    this.pendingRegionRestore = null;
    this.hasLoadedAudio = false;
    this.isLooping = false;
    this.waitTimeout = null;
    this.waitInterval = null;

    this._init();
  }

  _init() {
    // Register event listeners for GUI elements
    this.guiElements.audioFile.addEventListener('change', this._onAudioFileSelected.bind(this));

    this.guiElements.playPause.addEventListener('click', this._onPlayPause.bind(this));
    this.guiElements.jumpToStart.addEventListener('click', this._onJumpToStart.bind(this));
    this.guiElements.addRegion.addEventListener('click', this._onAddRegion.bind(this));
    this.guiElements.clearRegions.addEventListener('click', this._onClearRegions.bind(this));
    this.guiElements.speed.addEventListener('input', this._onSpeedChange.bind(this));
    this.guiElements.speedInput.addEventListener('input', this._onSpeedInputChange.bind(this));
    this.guiElements.speedInput.addEventListener('change', this._onSpeedInputCommit.bind(this));
    this.guiElements.waitTime.addEventListener('change', this._onWaitTimeChange.bind(this));
    this.guiElements.waitTime.addEventListener('input', this._onWaitTimeChange.bind(this));

    window.addEventListener('keydown', this._onKeyDown.bind(this));

    // Register Wavesurfer events
    this.wavesurfer.on('timeupdate', this._onTimeUpdate.bind(this));
    this.wavesurfer.on('ready', this._onAudioReady.bind(this));
    this.wavesurfer.on('play', this._onPlay.bind(this));
    this.wavesurfer.on('finish', this._onFinish.bind(this));
    this.wavesurfer.on('pause', this._onPause.bind(this));
    this.regions.on('region-created', this._onRegionCreated.bind(this));
    this.regions.on('region-updated', this._onRegionUpdated.bind(this));
    this.regions.on('region-clicked', this._onRegionClicked.bind(this));

    this._updatePlayPauseButton(false);

    this._loadAudioFromStorage();

    console.log('LoopPlayer ready - load an audio file, add a region, then click the region to play');
  }

  _onAudioFileSelected(e) {
    const file = e.target.files[0];
    if (file) {
      this.hasLoadedAudio = false;
      this.currentAudioName = file.name;
      this.pendingRegionRestore = this._getStoredRegionForFile(file.name);
      this._loadAudioFile(file);
      this._saveAudioToStorage(file);
      this._setLoadedFileName(file.name);
    }
  }

  _setLoadedFileName(fileName) {
    if (!this.guiElements.loadedFileName) {
      return;
    }

    this.guiElements.loadedFileName.textContent = fileName || 'Keine Datei geladen';
  }

  _loadAudioFile(file) {
    this.regions.clearRegions();
    this.currentRegion = null;
    this.updateRegionInfo();

    const url = URL.createObjectURL(file);
    console.log('Loading audio file...');
    this.wavesurfer.load(url);

    this.wavesurfer.once('ready', () => {
      URL.revokeObjectURL(url);
    });
  }

  _saveAudioToStorage(file) {
    const reader = new FileReader();

    reader.onload = () => {
      try {
        const payload = {
          name: file.name,
          type: file.type || 'audio/*',
          dataUrl: reader.result
        };
        localStorage.setItem(this.STORAGE_KEY, JSON.stringify(payload));
      } catch (error) {
        console.warn('Could not persist selected audio file in localStorage:', error);
      }
    };

    reader.onerror = () => {
      console.warn('Could not read selected audio file for persistence.');
    };

    reader.readAsDataURL(file);
  }

  _loadAudioFromStorage() {
    const raw = localStorage.getItem(this.STORAGE_KEY);
    console.log('Checking for previously selected audio file in localStorage...');
    if (!raw) {
      console.log('No previously selected audio file found in localStorage.');
      return;
    }

    try {
      const saved = JSON.parse(raw);
      if (!saved || typeof saved.dataUrl !== 'string' || !saved.dataUrl.startsWith('data:audio')) {
        console.log('Saved audio file in localStorage is invalid.');
        return;
      }

      this.currentAudioName = saved.name || null;
      this.hasLoadedAudio = false;
      this.pendingRegionRestore = this._getStoredRegionForFile(this.currentAudioName);
      this.regions.clearRegions();
      this.currentRegion = null;
      this.updateRegionInfo();

      console.log(`Loading saved audio file from localStorage: ${saved.name || 'unknown'}`);
      this.wavesurfer.load(saved.dataUrl);
      this._setLoadedFileName(saved.name || 'Unbenannte Datei (localStorage)');
    } catch (error) {
      console.warn('Saved audio file in localStorage is invalid and will be ignored.', error);
    }
  }

  _getStoredRegionForFile(fileName) {
    if (!fileName) {
      return null;
    }

    const raw = localStorage.getItem(this.REGION_STORAGE_KEY);
    if (!raw) {
      return null;
    }

    try {
      const savedRegion = JSON.parse(raw);
      if (
        !savedRegion ||
        savedRegion.fileName !== fileName ||
        typeof savedRegion.start !== 'number' ||
        typeof savedRegion.end !== 'number'
      ) {
        return null;
      }

      return {
        start: savedRegion.start,
        end: savedRegion.end
      };
    } catch (error) {
      console.warn('Could not parse saved region from localStorage.', error);
      return null;
    }
  }

  _saveRegionToStorage(region) {
    if (!region || !this.currentAudioName) {
      return;
    }

    try {
      const payload = {
        fileName: this.currentAudioName,
        start: region.start,
        end: region.end
      };
      localStorage.setItem(this.REGION_STORAGE_KEY, JSON.stringify(payload));
    } catch (error) {
      console.warn('Could not persist selected region in localStorage.', error);
    }
  }

  _clearStoredRegionForCurrentAudio() {
    const raw = localStorage.getItem(this.REGION_STORAGE_KEY);
    if (!raw) {
      return;
    }

    try {
      const savedRegion = JSON.parse(raw);
      if (savedRegion && savedRegion.fileName === this.currentAudioName) {
        localStorage.removeItem(this.REGION_STORAGE_KEY);
      }
    } catch (error) {
      console.warn('Could not clear saved region from localStorage.', error);
    }
  }

  _onAudioReady() {
    this.hasLoadedAudio = true;
    this._restorePlaybackSettingsForCurrentAudio();

    if (!this.pendingRegionRestore) {
      return;
    }

    const duration = this.wavesurfer.getDuration();
    if (!duration || duration <= 0) {
      this.pendingRegionRestore = null;
      return;
    }

    const start = Math.max(0, Math.min(this.pendingRegionRestore.start, duration));
    const end = Math.max(0, Math.min(this.pendingRegionRestore.end, duration));

    if (end <= start) {
      this.pendingRegionRestore = null;
      return;
    }

    const region = this.regions.addRegion({
      start,
      end,
      color: 'rgba(67,97,238,0.3)',
      drag: true,
      resize: true
    });

    this.currentRegion = region;
    this.updateRegionInfo();
    this.pendingRegionRestore = null;
  }

  _onKeyDown(e) {
    if (e.code === 'ArrowLeft' && !e.repeat) {
      this.guiElements.jumpToStart.click();
      e.preventDefault();
      return;
    }

    if (e.code === 'ArrowRight' && !e.repeat) {
      this.guiElements.playPause.click();
      e.preventDefault();
    }
  }

  _onPlayPause() {
    const waitSeconds = parseFloat(this.guiElements.waitTime.value) || 0;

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

  _onJumpToStart() {
    if (this.currentRegion) {
      this.wavesurfer.setTime(this.currentRegion.start);
      if (this.wavesurfer.isPlaying()) {
        this._playRegion(this.currentRegion);
      }
      return;
    }

    this.wavesurfer.setTime(0);
    if (this.wavesurfer.isPlaying()) {
      this.wavesurfer.play();
    }
  }

  _onAddRegion() {
    if (this.wavesurfer.getDuration() <= 0) {
      alert('Bitte lade zuerst eine Audiodatei');
      return;
    }

    if (this.currentRegion) {
      this.currentRegion.remove();
    }

    const duration = this.wavesurfer.getDuration();
    const currentTime = this.wavesurfer.getCurrentTime();
    const regionStart = Math.max(0, currentTime - 1);
    const regionEnd = Math.min(duration, currentTime + 2);

    const region = this.regions.addRegion({
      start: regionStart,
      end: regionEnd,
      color: 'rgba(67,97,238,0.3)',
      drag: true,
      resize: true
    });

    this.currentRegion = region;
    this.updateRegionInfo();
  }

  _onClearRegions() {
    this._clearWaitTimers();
    this.regions.clearRegions();
    this.currentRegion = null;
    this.pendingRegionRestore = null;
    this.isLooping = false;
    this._clearStoredRegionForCurrentAudio();
    this.updateRegionInfo();
  }

  _onSpeedChange(e) {
    const rate = parseFloat(e.target.value);
    this._applySpeed(rate, { syncSlider: false, syncInput: true, persist: true, formatInput: true });
  }

  _onSpeedInputChange(e) {
    const rate = parseFloat(e.target.value);
    if (Number.isNaN(rate)) {
      return;
    }

    this._applySpeed(rate, { syncSlider: true, syncInput: false, persist: true, formatInput: false });
  }

  _onSpeedInputCommit(e) {
    const rate = parseFloat(e.target.value);
    if (Number.isNaN(rate)) {
      const sliderRate = parseFloat(this.guiElements.speed.value);
      this.guiElements.speedInput.value = sliderRate.toFixed(2);
      return;
    }

    this._applySpeed(rate, { syncSlider: true, syncInput: true, persist: true, formatInput: true });
  }

  _applySpeed(rate, { syncSlider = true, syncInput = true, persist = false, formatInput = false } = {}) {
    if (Number.isNaN(rate)) {
      return;
    }

    const clampedRate = Math.min(2, Math.max(0.5, rate));

    this.wavesurfer.setPlaybackRate(clampedRate);

    if (syncSlider) {
      this.guiElements.speed.value = clampedRate.toString();
    }

    if (syncInput) {
      this.guiElements.speedInput.value = formatInput ? clampedRate.toFixed(2) : clampedRate.toString();
    }

    this.guiElements.speedValue.textContent = `${clampedRate.toFixed(2)}x`;

    if (persist) {
      this._savePlaybackSettingsToStorage();
    }
  }

  _onWaitTimeChange() {
    this._savePlaybackSettingsToStorage();
  }

  _savePlaybackSettingsToStorage() {
    if (!this.hasLoadedAudio || !this.currentAudioName) {
      return;
    }

    const speed = parseFloat(this.guiElements.speed.value);
    const waitTime = parseFloat(this.guiElements.waitTime.value);
    if (Number.isNaN(speed) || Number.isNaN(waitTime)) {
      return;
    }

    try {
      const payload = {
        fileName: this.currentAudioName,
        speed,
        waitTime
      };
      localStorage.setItem(this.PLAYBACK_SETTINGS_STORAGE_KEY, JSON.stringify(payload));
    } catch (error) {
      console.warn('Could not persist playback settings in localStorage.', error);
    }
  }

  _restorePlaybackSettingsForCurrentAudio() {
    if (!this.currentAudioName) {
      return;
    }

    const raw = localStorage.getItem(this.PLAYBACK_SETTINGS_STORAGE_KEY);
    if (!raw) {
      return;
    }

    try {
      const savedSettings = JSON.parse(raw);
      if (
        !savedSettings ||
        savedSettings.fileName !== this.currentAudioName ||
        typeof savedSettings.speed !== 'number' ||
        typeof savedSettings.waitTime !== 'number'
      ) {
        return;
      }

      const clampedSpeed = Math.min(2, Math.max(0.5, savedSettings.speed));
      const clampedWaitTime = Math.min(10, Math.max(0, savedSettings.waitTime));

      this._applySpeed(clampedSpeed, { syncSlider: true, syncInput: true, persist: false, formatInput: true });
      this.guiElements.waitTime.value = clampedWaitTime.toString();
    } catch (error) {
      console.warn('Could not restore playback settings from localStorage.', error);
    }
  }

  _onTimeUpdate() {
    if (!this.currentRegion || !this.isLooping || !this.wavesurfer.isPlaying()) {
      return;
    }

    const currentTime = this.wavesurfer.getCurrentTime();
    if (currentTime >= this.currentRegion.end) {
      this._playRegion(this.currentRegion);
    }
  }

  _onFinish() {
    if (this.currentRegion && this.isLooping) {
      this._playRegion(this.currentRegion);
      return;
    }

    this._updatePlayPauseButton(false);
  }

  _onPlay() {
    this._updatePlayPauseButton(true);
  }

  _onPause() {
    this.isLooping = false;
    this._updatePlayPauseButton(false);
  }

  _onRegionCreated(region) {
    this.currentRegion = region;
    this._saveRegionToStorage(region);
    this.updateRegionInfo();
  }

  _onRegionUpdated(region) {
    this.currentRegion = region;
    this._saveRegionToStorage(region);
    this.updateRegionInfo();
  }

  _onRegionClicked(region, e) {
    e.stopPropagation();
    this.currentRegion = region;
    this._saveRegionToStorage(region);
    this.updateRegionInfo();
    this._playRegion(region);
  }

  _clearWaitTimers() {
    if (this.waitTimeout) {
      clearTimeout(this.waitTimeout);
      this.waitTimeout = null;
    }

    if (this.waitInterval) {
      clearInterval(this.waitInterval);
      this.waitInterval = null;
    }

    this.guiElements.waitCountdown.textContent = '';
  }

  _startWaitCountdown(waitSeconds) {
    this._clearWaitTimers();

    let remaining = Math.round(waitSeconds);
    this.guiElements.waitCountdown.textContent = `Warte: ${remaining}s`;

    this.waitInterval = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        this.guiElements.waitCountdown.textContent = '';
        clearInterval(this.waitInterval);
        this.waitInterval = null;
      } else {
        this.guiElements.waitCountdown.textContent = `Warte: ${remaining}s`;
      }
    }, 1000);

    this.waitTimeout = setTimeout(() => {
      this._clearWaitTimers();
      this._startPlaybackRespectingRegion();
    }, Math.round(waitSeconds) * 1000);
  }

  _startPlaybackRespectingRegion() {
    if (!this.currentRegion) {
      this.wavesurfer.play();
      return;
    }

    const pos = this.wavesurfer.getCurrentTime();
    if (pos >= this.currentRegion.start && pos < this.currentRegion.end) {
      this.wavesurfer.play();
      this.isLooping = true;
      return;
    }

    this._playRegion(this.currentRegion);
  }

  _playRegion(region) {
    if (!region) {
      return;
    }

    this.wavesurfer.play(region.start, region.end);
    this.isLooping = true;
  }

  _updatePlayPauseButton(isPlaying) {
    const icon = this.guiElements.playPause.querySelector('i');
    const label = this.guiElements.playPause.querySelector('span');

    if (icon) {
      icon.className = isPlaying ? 'bi bi-pause-circle-fill' : 'bi bi-play-circle-fill';
    }

    if (label) {
      label.textContent = isPlaying ? 'Pause' : 'Play';
    }
  }

  formatTime(seconds) {
    const minutes = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    const ms = Math.floor((seconds % 1) * 1000);
    return `${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${ms.toString().padStart(3, '0')}`;
  }

  updateRegionInfo() {
    if (!this.currentRegion) {
      this.guiElements.regionInfo.textContent = 'Kein Bereich ausgewählt';
      return;
    }

    const startFormatted = this.formatTime(this.currentRegion.start);
    const endFormatted = this.formatTime(this.currentRegion.end);
    this.guiElements.regionInfo.innerHTML =
      `Start: <span class="region-time">${startFormatted}</span> | ` +
      `Ende: <span class="region-time">${endFormatted}</span> | ` +
      `Dauer: <span class="region-time">${this.formatTime(this.currentRegion.end - this.currentRegion.start)}</span>`;
  }



}

const guiElements = {
  audioFile: document.getElementById('audioFile'),
  loadedFileName: document.getElementById('loadedFileName'),
  playPause: document.getElementById('playPause'),
  jumpToStart: document.getElementById('jumpToStart'),
  addRegion: document.getElementById('addRegion'),
  clearRegions: document.getElementById('clearRegions'),
  speed: document.getElementById('speed'),
  speedInput: document.getElementById('speedInput'),
  speedValue: document.getElementById('speedValue'),
  waitTime: document.getElementById('waitTime'),
  waitCountdown: document.getElementById('waitCountdown'),
  regionInfo: document.getElementById('regionTimes')
};

if (guiElements.speed && guiElements.speedInput) {
  guiElements.speedInput.value = Number.parseFloat(guiElements.speed.value).toFixed(2);
}

new LoopPlayer(guiElements);
