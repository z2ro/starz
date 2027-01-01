export type PlanetVisualMode = 'image' | 'procedural';
export const PLANET_VISUAL_PREFERENCE_KEY = 'starz.planet.visual-mode.v1';

/** `first` is the view of who has chosen none yet. */
export function readPlanetVisualPreference(first: PlanetVisualMode = 'image'): PlanetVisualMode {
  try { const kept = window.localStorage.getItem(PLANET_VISUAL_PREFERENCE_KEY); return kept === 'procedural' || kept === 'image' ? kept : first; }
  catch { return first; }
}
export function savePlanetVisualPreference(mode: PlanetVisualMode) {
  try { window.localStorage.setItem(PLANET_VISUAL_PREFERENCE_KEY, mode); } catch { /* Storage may be unavailable; the current in-memory selection still works. */ }
}
