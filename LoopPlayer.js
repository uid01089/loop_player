export class LoopPlayer {
    constructor(guiElements, context) {
        this.context = context;
        this.dataModel = context.getDataModel();

        this.STORAGE_KEY = 'loopPlayerSelectedAudio';
        this.REGION_STORAGE_KEY = 'loopPlayerSelectedRegion';
        this.PLAYBACK_SETTINGS_STORAGE_KEY = 'loopPlayerPlaybackSettings';
        this.guiElements = guiElements;
        this.wavesurfer = context.getWaveSurfer();
        this.regionsManager = context.getRegionsManager();

        this.regionToPlay = null;
        this.currentAudioName = null;
        this.pendingRegionRestore = null;
        this.hasLoadedAudio = false;
        this.waitTimeout = null;
        this.waitInterval = null;

        this._init();
    }

    _init() {
        // Register event listeners for GUI elements
        console.log(this.guiElements);
        this.guiElements.audioFile.addEventListener('change', this._onAudioFileSelected.bind(this));

        this.guiElements.playPause.addEventListener('click', this._onPlayPause.bind(this));
        this.guiElements.jumpToStart.addEventListener('click', this._onJumpToStart.bind(this));
        this.guiElements.addRegion.addEventListener('click', this._onAddRegion.bind(this));
        this.guiElements.clearRegions.addEventListener('click', this._onClearRegions.bind(this));
        this.guiElements.addMarker.addEventListener('click', this._onAddMarker.bind(this));
        this.guiElements.speed.addEventListener('input', this._onSpeedChange.bind(this));
        this.guiElements.speedInput.addEventListener('input', this._onSpeedInputChange.bind(this));
        this.guiElements.speedInput.addEventListener('change', this._onSpeedInputCommit.bind(this));
        this.guiElements.waitTime.addEventListener('change', this._onWaitTimeChange.bind(this));
        this.guiElements.waitTime.addEventListener('input', this._onWaitTimeChange.bind(this));

        this.guiElements.exportJson.addEventListener('click', this._onExportJson.bind(this));
        this.guiElements.importJsonFile.addEventListener('change', this._onImportJson.bind(this));



        window.addEventListener('keydown', this._onKeyDown.bind(this));

        // Register Wavesurfer events
        this.wavesurfer.on('timeupdate', this._onTimeUpdate.bind(this));
        this.wavesurfer.on('ready', this._onAudioReady.bind(this));
        this.wavesurfer.on('play', this._onPlay.bind(this));
        this.wavesurfer.on('finish', this._onFinish.bind(this));
        this.wavesurfer.on('pause', this._onPause.bind(this));


        //this._updatePlayPauseButton(false);

        this._loadAudioFromStorage();

        console.log('LoopPlayer ready - load an audio file, add a region, then click the region to play');
    }

    // Event handler for when a new audio file is selected
    _onAudioFileSelected(e) {
        const file = e.target.files[0];
        if (file) {
            this.hasLoadedAudio = false;



            const url = URL.createObjectURL(file);
            console.log('Loading audio file...');
            this.wavesurfer.load(url);

            this.wavesurfer.once('ready', () => {
                URL.revokeObjectURL(url);
            });

            this.dataModel.setFile(file).then(() => { this.dataModel.saveToLocalStorage(); });


            this.guiElements.loadedFileName.textContent = file.name || 'Keine Datei geladen';

            // Clear existing regions and markers when a new file is loaded
            this.regionsManager.clearRegions();
            this.regionsManager.clearAllMarkers();


        }
        e.target.value = '';
    }

    // Event handler for when the audio file has finished loading and is ready to play
    _onAudioReady() {
        this.hasLoadedAudio = true;

        // Restore speed
        const clampedSpeed = Math.min(2, Math.max(0.5, this.dataModel.getPlaybackSpeed()));
        this._applySpeed(clampedSpeed, { syncSlider: true, syncInput: true, persist: false, formatInput: true });

        // Restore wait time
        const clampedWaitTime = Math.min(10, Math.max(0, this.dataModel.getWaitTime()));
        this.guiElements.waitTime.value = clampedWaitTime.toString();

        // Restore region
        const region = this.dataModel.getPlayRegion();
        if (region) {
            const duration = this.wavesurfer.getDuration();
            const start = Math.max(0, Math.min(region.Start, duration));
            const end = Math.max(0, Math.min(region.End, duration));
            this.regionToPlay = this.regionsManager.createOrUsePlayRegion(start, end);
            console.log('Restored play region from data model:', this.regionToPlay);
        } else
        {
            this.regionToPlay = null;
        }

        // Restore markers
        const markers = this.dataModel.getMarkers();
        if (markers && Array.isArray(markers)) {
            markers.forEach(marker => {
                if (marker.Time >= 0 && marker.Time <= this.wavesurfer.getDuration()) {
                    this.regionsManager.addMarkerAtCurrentPosition(marker.Label, marker.Time);
                }
            });
            console.log('Restored markers from data model:', markers);
        }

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

    async _loadAudioFromStorage() {

        this.context.getDataModel().loadFromLocalStorage();
        const file = await this.context.getDataModel().getFile();

        if (file && file.blob) {
            console.log('Loading previously selected audio file from data model...');
            const url = URL.createObjectURL(file.blob);
            this.wavesurfer.load(url);
            this.wavesurfer.once('ready', () => {
                URL.revokeObjectURL(url);
            });
            this.guiElements.loadedFileName.textContent = file.name;
        } else {
            this.guiElements.loadedFileName.textContent = 'Keine Datei geladen';
        }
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
    _onClearRegions() {
        this.regionsManager.clearRegions();
        this.regionToPlay = null;
    }

    _onAddRegion() {
        if (this.wavesurfer.getDuration() <= 0) {
            alert('Bitte lade zuerst eine Audiodatei');
            return;
        }



        const duration = this.wavesurfer.getDuration();
        const currentTime = this.wavesurfer.getCurrentTime();
        const regionStart = Math.max(0, currentTime - 1);
        const regionEnd = Math.min(duration, currentTime + 2);

        this.regionToPlay = this.regionsManager.createOrUsePlayRegion(regionStart, regionEnd);

    }

    _onAddMarker() {
        if (this.wavesurfer.getDuration() <= 0) {
            alert('Bitte lade zuerst eine Audiodatei');
            return;
        }
        const currentTime = this.wavesurfer.getCurrentTime();
        const label = prompt('Gib eine Bezeichnung für den Marker ein:', `Marker bei ${this.regionsManager.formatTime(currentTime)}`);
        this.regionsManager.addMarkerAtCurrentPosition(label, currentTime);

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
            this.dataModel.setPlaybackSpeed(clampedRate);
            this.dataModel.saveToLocalStorage();
        }
    }

    _onWaitTimeChange() {
        const waitTime = parseFloat(this.guiElements.waitTime.value);
        if (Number.isNaN(waitTime)) {
            return;
        }
        this.dataModel.setWaitTime(waitTime);
        this.dataModel.saveToLocalStorage();
    }

    _onExportJson() {
        this.dataModel.exportToJson();
    }

    _onImportJson(e) {
        const file = e.target.files[0];
        if (!file) return;

        this.dataModel
            .importFromJson(file)
            .then(() => {
                location.reload();
            })
            .catch((err) => {
                alert('Fehler beim Importieren der JSON-Datei: ' + err.message);
            })
            .finally(() => {
                e.target.value = '';
            });
    }




    // Event handler for when the audio playback position updates
    // This is necessary in case the curser is running into the region
    _onTimeUpdate() {
        if (this.regionToPlay) {

            console.log(this.regionToPlay);
            // RegionToPlay. We have to handle it spicially
            // Is currently playing?
            if (this.wavesurfer.isPlaying()) {

                const currentTime = this.wavesurfer.getCurrentTime();
                if (currentTime >= this.regionToPlay.end) {
                    this.wavesurfer.play(this.regionToPlay.start, this.regionToPlay.end);
                }
            }
        }
    }

    // Event handler for when audio playback finishes
    _onFinish() {
        if (this.regionToPlay) {
            this.wavesurfer.play(this.regionToPlay.start, this.regionToPlay.end);
            return;
        }

        this._updatePlayPauseButton(false);
    }

    _onPlay() {
        this._updatePlayPauseButton(true);
    }

    _onPause() {

        this._updatePlayPauseButton(false);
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
        if (this.regionToPlay) {
            console.log('Starting playback of selected region:', this.regionToPlay);
            const pos = this.wavesurfer.getCurrentTime();
            if (pos >= this.regionToPlay.start && pos < this.regionToPlay.end) {
                this.wavesurfer.play(this.regionToPlay.start, this.regionToPlay.end);


            } else {
                this.wavesurfer.play();

            }
        } else {
            this.wavesurfer.play();
        }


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







};