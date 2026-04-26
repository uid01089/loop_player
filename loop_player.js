import WaveSurfer from 'https://unpkg.com/wavesurfer.js@7/dist/wavesurfer.esm.js';
import RegionsPlugin from 'https://unpkg.com/wavesurfer.js@7/dist/plugins/regions.esm.js';

// Initialize Wavesurfer
const wavesurfer = new WaveSurfer({
  container: '#waveform',
  waveColor: '#a0c4ff',
  progressColor: '#4361ee'
});

// Initialize Regions plugin (without drag selection)
const regions = wavesurfer.registerPlugin(RegionsPlugin.create());

let currentRegion = null;
let isLooping = false;
const regionInfoElement = document.getElementById('regionTimes');

// Load audio file
document.getElementById('audioFile').addEventListener('change', function(e) {
  const file = e.target.files[0];
  if (file) {
    const url = URL.createObjectURL(file);
    console.log('Loading audio file...');
    wavesurfer.load(url);
    // Clear regions when new file is loaded
    setTimeout(() => {
      regions.clearRegions();
      currentRegion = null;
      updateRegionInfo();
    }, 100);
  }
});
// Key binding: Cursor-Links (ArrowLeft) -> jumpToStart
window.addEventListener('keydown', function(e) {
  if (e.code === 'ArrowLeft' && !e.repeat) {
    const btn = document.getElementById('jumpToStart');
    if (btn) btn.click();
    e.preventDefault();
  }
});
// Key binding: Cursor-Rechts (ArrowRight) -> playPause
window.addEventListener('keydown', function(e) {
  if (e.code === 'ArrowRight' && !e.repeat) {
    const btn = document.getElementById('playPause');
    if (btn) btn.click();
    e.preventDefault();
  }
});
// Play/Pause
let waitTimeout = null;
let waitInterval = null;
document.getElementById('playPause').addEventListener('click', function() {
  console.log('Play/Pause clicked');
  const waitInput = document.getElementById('waitTime');
  const waitCountdown = document.getElementById('waitCountdown');
  const waitSeconds = parseFloat(waitInput.value) || 0;
  // Wenn gerade läuft: sofort pausieren
  if (wavesurfer.isPlaying()) {
    if (waitTimeout) { clearTimeout(waitTimeout); waitTimeout = null; }
    if (waitInterval) { clearInterval(waitInterval); waitInterval = null; waitCountdown.textContent = ''; }
    wavesurfer.pause();
    return;
  }
  // Wenn Wartezeit > 0, dann Countdown anzeigen und erst nach Ablauf starten (immer, egal ob Region oder nicht)
  if (waitSeconds > 0) {
    let remaining = Math.round(waitSeconds);
    waitCountdown.textContent = `Warte: ${remaining}s`;
    waitInterval = setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        waitCountdown.textContent = '';
        clearInterval(waitInterval);
        waitInterval = null;
      } else {
        waitCountdown.textContent = `Warte: ${remaining}s`;
      }
    }, 1000);
    waitTimeout = setTimeout(() => {
      waitCountdown.textContent = '';
      if (waitInterval) { clearInterval(waitInterval); waitInterval = null; }
      // Playback immer erst nach Wartezeit, egal ob Region oder nicht
      if (currentRegion) {
        const pos = wavesurfer.getCurrentTime();
        if (pos >= currentRegion.start && pos < currentRegion.end) {
          wavesurfer.play();
          isLooping = true;
        } else {
          playRegion(currentRegion);
        }
      } else {
        wavesurfer.play();
      }
      waitTimeout = null;
    }, Math.round(waitSeconds) * 1000);
    return;
  }
  // Keine Wartezeit: sofort abspielen wie bisher
  if (currentRegion) {
    const pos = wavesurfer.getCurrentTime();
    if (pos >= currentRegion.start && pos < currentRegion.end) {
      wavesurfer.play();
      isLooping = true;
    } else {
      playRegion(currentRegion);
    }
  } else {
    wavesurfer.play();
  }
});
// Jump to start button
document.getElementById('jumpToStart').addEventListener('click', function() {
  if (currentRegion) {
    // Mit Region: Zum Anfang der Region springen
    wavesurfer.setTime(currentRegion.start);
    // Optional: Wenn gerade abgespielt wird, direkt weiterspielen
    if (wavesurfer.isPlaying()) {
      playRegion(currentRegion);
    }
  } else {
    // Ohne Region: Zurück auf Position 0
    wavesurfer.setTime(0);
    if (wavesurfer.isPlaying()) {
      wavesurfer.play();
    }
  }
});
// Add region button - creates region around current playback position (no auto-play)
document.getElementById('addRegion').addEventListener('click', function() {
  if (wavesurfer.getDuration() > 0) {
    // Remove previous region if exists
    if (currentRegion) {
      currentRegion.remove();
    }
    const duration = wavesurfer.getDuration();
    const currentTime = wavesurfer.getCurrentTime();
    const regionStart = Math.max(0, currentTime - 1);
    const regionEnd = Math.min(duration, currentTime + 2);
    const region = regions.addRegion({
      start: regionStart,
      end: regionEnd,
      color: 'rgba(67,97,238,0.3)',
      drag: true,
      resize: true
    });
    console.log('Region added:', region);
    currentRegion = region;
    // DON'T auto-play - just update the info
    updateRegionInfo();
    console.log('Region created - click on it to play');
  } else {
    alert('Bitte lade zuerst eine Audiodatei');
  }
});
// Clear all regions
document.getElementById('clearRegions').addEventListener('click', function() {
  console.log('Clearing all regions...');
  regions.clearRegions();
  currentRegion = null;
  isLooping = false;
  updateRegionInfo();
});
// Speed control
const speedInput = document.getElementById('speed');
const speedValue = document.getElementById('speedValue');
speedInput.addEventListener('input', function() {
  const rate = parseFloat(this.value);
  wavesurfer.setPlaybackRate(rate);
  speedValue.textContent = rate.toFixed(2) + 'x';
  console.log('Speed set to:', rate);
});
// Function to play a specific region
function playRegion(region) {
  if (region) {
    console.log('Playing region:', region.start, 'to', region.end);
    wavesurfer.play(region.start, region.end);
    isLooping = true;
  }
}
// Function to format time in MM:SS.mmm format
function formatTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 1000);
  return `${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}.${ms.toString().padStart(3, '0')}`;
}
// Function to update region info display
function updateRegionInfo() {
  if (currentRegion) {
    const startFormatted = formatTime(currentRegion.start);
    const endFormatted = formatTime(currentRegion.end);
    regionInfoElement.innerHTML = 
      `Start: <span class="region-time">${startFormatted}</span> | ` +
      `Ende: <span class="region-time">${endFormatted}</span> | ` +
      `Dauer: <span class="region-time">${formatTime(currentRegion.end - currentRegion.start)}</span>`;
  } else {
    regionInfoElement.textContent = 'Kein Bereich ausgewählt';
  }
}
// Region events
regions.on('region-created', function(region) {
  console.log('Region created:', region);
  currentRegion = region;
  updateRegionInfo();
  // No auto-play here
});
// Handle region updates (resize/move)
regions.on('region-updated', function(region) {
  console.log('Region updated:', region);
  currentRegion = region;
  updateRegionInfo();
  // No auto-play here
});
// Handle region clicks - THIS is where playback starts
regions.on('region-clicked', function(region, e) {
  console.log('Region clicked:', region);
  e.stopPropagation();
  currentRegion = region;
  updateRegionInfo();
  playRegion(region); // Only play when clicked
});
// Loop logic - check time during playback
wavesurfer.on('timeupdate', function() {
  if (currentRegion && isLooping && wavesurfer.isPlaying()) {
    const currentTime = wavesurfer.getCurrentTime();
    // If we've reached or passed the end of the region, loop back
    if (currentTime >= currentRegion.end) {
      console.log('Looping back to start of region');
      playRegion(currentRegion);
    }
  }
});
// Handle when audio naturally finishes
wavesurfer.on('finish', function() {
  console.log('Audio finished');
  if (currentRegion && isLooping) {
    // Continue looping the region
    playRegion(currentRegion);
  }
});
// Stop looping when manually paused
wavesurfer.on('pause', function() {
  console.log('Playback paused');
  isLooping = false;
});
console.log('LoopPlayer ready - load an audio file, add a region, then click the region to play');
