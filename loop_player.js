
import  {Context}  from './Context.js';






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
  regionInfo: document.getElementById('regionTimes'),
  addMarker: document.getElementById('addMarker'),
  exportJson: document.getElementById('exportJson'),
  importJsonFile: document.getElementById('importJsonFile')
};

console.log('GUI Elements:', guiElements);

if (guiElements.speed && guiElements.speedInput) {
  guiElements.speedInput.value = Number.parseFloat(guiElements.speed.value).toFixed(2);
}

const context = new Context(guiElements);

context.createLoopPlayer();
