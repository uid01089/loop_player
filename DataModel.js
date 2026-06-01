export class DataModel {
    constructor(context) {
        this.STORAGE_KEY = 'loopPlayer';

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
            const dataString = JSON.stringify(this.data);
            localStorage.setItem(this.STORAGE_KEY, dataString);
        } catch (error) {
            console.warn('Could not save data model to localStorage.', error);
        }
    }

    loadFromLocalStorage() {
        try {
            const dataString = localStorage.getItem(this.STORAGE_KEY);
            if (dataString) {
                this.data = JSON.parse(dataString);
            }
        } catch (error) {
            console.warn('Could not load data model from localStorage.', error);
        }
    }

    setFile(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
                const dataUrl = reader.result;
                const json = {
                    name: file.name,
                    type: file.type,
                    dataUrl: dataUrl
                };
                this.data.File = json;
                resolve(json); // Signalisiert: Fertig!
            };
            reader.onerror = reject;
            reader.readAsDataURL(file);
        });
    }

    getFile() {
        return this.data.File;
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
};