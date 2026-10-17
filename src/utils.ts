/**
 * Pure helper functions shared by the player controllers.
 */

/**
 * Formats a duration in seconds as `mm:ss.mmm` (minutes may exceed 59).
 *
 * @param seconds - The duration in seconds.
 * @returns The formatted time string, e.g. `01:15.500` for 75.5 seconds.
 */
export function formatTime(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const ms = Math.floor((seconds % 1) * 1000);
  return `${minutes.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}.${ms.toString().padStart(3, "0")}`;
}

/**
 * Clamps a playback rate to the supported range [0.5, 2]. The input is
 * assumed to be a finite number.
 *
 * @param rate - The requested playback rate.
 * @returns The rate bounded to [0.5, 2].
 */
export function clampSpeed(rate: number): number {
  return Math.min(2, Math.max(0.5, rate));
}

/**
 * Clamps a wait time to the supported range [0, 10] seconds. The input is
 * assumed to be a finite number.
 *
 * @param seconds - The requested wait time in seconds.
 * @returns The wait time bounded to [0, 10].
 */
export function clampWaitTime(seconds: number): number {
  return Math.min(10, Math.max(0, seconds));
}
