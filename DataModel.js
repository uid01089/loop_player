export class DataModel {
    constructor(context) {
        this.STORAGE_KEY = 'loopPlayer';
        this.DB_NAME = 'loopPlayerDb';
        this.DB_VERSION = 1;
        this.AUDIO_STORE = 'audioFiles';
        this.AUDIO_KEY = 'currentAudio';

        this.context = context;
        this.data = {
            'File': '',
            'PlayRegion': {
                'Start': 0,
                'End': 0
            },
            'Markers': [
                {
                    'Time': 0,
                    'Label': 'MyLabel'
                }
            ],
            'PlaybackSpeed': 1,
            'WaitTime': 0
        };

        this.data.PlayRegion = null;
        this.data.Markers = [];
    }

    saveToLocalStorage() {
        try {
            const dataToStore = {
                ...this.data,
                File: this._toStoredFileMeta(this.data.File)
            };
            const dataString = JSON.stringify(dataToStore);
            localStorage.setItem(this.STORAGE_KEY, dataString);
        } catch (error) {
            console.warn('Could not save data model to localStorage.', error);
        }
    }

    loadFromLocalStorage() {
        try {
            const dataString = localStorage.getItem(this.STORAGE_KEY);
            if (dataString) {
                const parsed = JSON.parse(dataString);
                this.data = {
                    ...this.data,
                    ...parsed,
                    File: this._toStoredFileMeta(parsed.File)
                };
            }
        } catch (error) {
            console.warn('Could not load data model from localStorage.', error);
        }
    }

    _toStoredFileMeta(fileMeta) {
        if (!fileMeta || typeof fileMeta !== 'object') {
            return null;
        }

        return {
            name: fileMeta.name || '',
            type: fileMeta.type || 'audio/*',
            size: fileMeta.size || 0,
            lastModified: fileMeta.lastModified || 0
        };
    }

    _openDb() {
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

    async _putAudioBlob(blob) {
        const db = await this._openDb();
        try {
            await new Promise((resolve, reject) => {
                const tx = db.transaction(this.AUDIO_STORE, 'readwrite');
                tx.objectStore(this.AUDIO_STORE).put(blob, this.AUDIO_KEY);
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error);
                tx.onabort = () => reject(tx.error);
            });
        } finally {
            db.close();
        }
    }

    async _getAudioBlob() {
        const db = await this._openDb();
        try {
            return await new Promise((resolve, reject) => {
                const tx = db.transaction(this.AUDIO_STORE, 'readonly');
                const request = tx.objectStore(this.AUDIO_STORE).get(this.AUDIO_KEY);
                request.onsuccess = () => resolve(request.result || null);
                request.onerror = () => reject(request.error);
            });
        } finally {
            db.close();
        }
    }

    async setFile(file) {
        if (!file) {
            return null;
        }

        await this._putAudioBlob(file);

        const fileMeta = {
            name: file.name,
            type: file.type || 'audio/*',
            size: file.size || 0,
            lastModified: file.lastModified || 0
        };

        this.data.File = fileMeta;
        return fileMeta;
    }

    async getFile() {
        if (!this.data.File) {
            return null;
        }

        const blob = await this._getAudioBlob();
        if (!blob) {
            return null;
        }

        return {
            ...this.data.File,
            blob
        };
    }

    setPlayRegion(start, end) {
        this.data.PlayRegion = {Start: start, End: end};
    }
    getPlayRegion() {
        return this.data.PlayRegion;
    }
    deletePlayRegion() {
        this.data.PlayRegion = null;
    }

    setMarkers(markers) {
        this.data.Markers = [...markers];
        console.log('Markers set in DataModel:', this.data.Markers);
    }
    getMarkers() {
        console.log('Retrieving markers from DataModel:', this.data);
        return this.data.Markers;
    }

    setPlaybackSpeed(speed) {
        this.data.PlaybackSpeed = speed;
    }
    getPlaybackSpeed() {
        return this.data.PlaybackSpeed;
    }

    setWaitTime(waitTime) {
        this.data.WaitTime = waitTime;
    }
    getWaitTime() {
        return this.data.WaitTime;
    }

    clearAllMarkers() {
        this.data.Markers = [];
    }

    clearAllRegions() {
        this.data.PlayRegion = null;
    }

    exportToJson() {
        const jsonString = JSON.stringify(this.data, null, 2);
        const blob = new Blob([jsonString], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'loop_player_session.json';
        a.click();
        URL.revokeObjectURL(url);
    }

    importFromJson(file) {
        return new Promise((resolve, reject) => {
            if (!file) {
                reject(new Error('Keine Datei übergeben.'));
                return;
            }

            const reader = new FileReader();

            reader.onload = (event) => {
                try {
                    const text = event?.target?.result;
                    if (typeof text !== 'string') {
                        throw new Error('Datei konnte nicht als Text gelesen werden.');
                    }

                    const parsed = JSON.parse(text);
                    this.data = {
                        ...this.data,
                        ...parsed,
                        File: this._toStoredFileMeta(parsed.File)
                    };
                    this.saveToLocalStorage();
                    resolve(parsed);
                } catch (err) {
                    reject(err);
                }
            };

            reader.onerror = () => {
                reject(new Error('Datei konnte nicht gelesen werden.'));
            };

            reader.readAsText(file);
        });
    }
};