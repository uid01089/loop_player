import "bootstrap/dist/css/bootstrap.min.css";
import "bootstrap-icons/font/bootstrap-icons.css";
import { Context } from "./Context";
import { clampSpeed, clampWaitTime } from "./utils";
import type { GuiElements } from "./types";

/**
 * Returns the DOM element with the given id, or throws if it is missing.
 *
 * @param id - The element id.
 * @returns The element, typed as the expected element class.
 */
function getRequiredElement<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) {
    throw new Error(`Missing required GUI element: #${id}`);
  }
  return element as T;
}

const guiElements: GuiElements = {
  audioFile: getRequiredElement<HTMLInputElement>("audioFile"),
  loadedFileName: getRequiredElement<HTMLSpanElement>("loadedFileName"),
  sessionFileName: getRequiredElement<HTMLSpanElement>("sessionFileName"),
  sessionStatus: getRequiredElement<HTMLSpanElement>("sessionStatus"),
  playPause: getRequiredElement<HTMLButtonElement>("playPause"),
  jumpToStart: getRequiredElement<HTMLButtonElement>("jumpToStart"),
  addRegion: getRequiredElement<HTMLButtonElement>("addRegion"),
  clearRegions: getRequiredElement<HTMLButtonElement>("clearRegions"),
  speed: getRequiredElement<HTMLInputElement>("speed"),
  speedInput: getRequiredElement<HTMLInputElement>("speedInput"),
  speedValue: getRequiredElement<HTMLSpanElement>("speedValue"),
  waitTime: getRequiredElement<HTMLInputElement>("waitTime"),
  waitCountdown: getRequiredElement<HTMLSpanElement>("waitCountdown"),
  regionInfo: getRequiredElement<HTMLSpanElement>("regionTimes"),
  addMarker: getRequiredElement<HTMLButtonElement>("addMarker"),
  exportJson: getRequiredElement<HTMLButtonElement>("exportJson"),
  importJsonFile: getRequiredElement<HTMLInputElement>("importJsonFile"),
};

const context = new Context(guiElements);
const dataModel = context.getDataModel();
dataModel.loadFromLocalStorage();

// Apply the persisted speed and wait time to the controls before the player
// is created, so the UI never flashes the HTML defaults.
const persistedSpeed = clampSpeed(dataModel.getPlaybackSpeed());
guiElements.speed.value = persistedSpeed.toString();
guiElements.speedInput.value = persistedSpeed.toFixed(2);
guiElements.speedValue.textContent = `${persistedSpeed.toFixed(2)}x`;
guiElements.waitTime.value = clampWaitTime(dataModel.getWaitTime()).toString();

context.createLoopPlayer();

/**
 * Registers the service worker and shows an update banner when a new
 * version is waiting to be activated.
 */
function registerServiceWorker(): void {
  if (!("serviceWorker" in navigator)) {
    return;
  }

  navigator.serviceWorker
    .register("./sw.js")
    .then((registration) => {
      if (registration.waiting && navigator.serviceWorker.controller) {
        showUpdateBanner();
      }
      registration.addEventListener("updatefound", () => {
        const installingWorker = registration.installing;
        installingWorker?.addEventListener("statechange", () => {
          if (
            installingWorker.state === "installed" &&
            navigator.serviceWorker.controller
          ) {
            showUpdateBanner();
          }
        });
      });
    })
    .catch((error: unknown) => {
      console.warn("Service Worker konnte nicht registriert werden.", error);
    });
}

/**
 * Shows a fixed banner offering to reload the page so the new service
 * worker version takes effect.
 */
function showUpdateBanner(): void {
  if (document.getElementById("swUpdateBanner")) {
    return;
  }

  const banner = document.createElement("div");
  banner.id = "swUpdateBanner";
  banner.className = "sw-update-banner";
  banner.setAttribute("role", "status");

  const text = document.createElement("span");
  text.textContent = "Neue Version verfügbar";

  const reloadButton = document.createElement("button");
  reloadButton.type = "button";
  reloadButton.textContent = "Neu laden";
  reloadButton.className = "btn btn-sm btn-light";
  reloadButton.addEventListener("click", () => {
    location.reload();
  });

  banner.append(text, reloadButton);
  document.body.append(banner);
}

registerServiceWorker();
