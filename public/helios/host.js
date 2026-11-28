'use strict';

/**
 * Standalone host for the vendored Helios scene engine (engine.js, built
 * from ../../vendor/helios-src — see NOTICE.md there for provenance).
 * Wires it to this project's own PHP API instead of Home Assistant's
 * `hass`/WebSocket — the engine itself needs no HA awareness at all (it
 * fetches buildings/weather straight from OpenFreeMap/Open-Meteo), only
 * home coordinates and a couple of display options.
 *
 * app.js dynamically imports this module only when the tablet first
 * enters 'helios' mode, and calls pause()/resume() on every mode
 * transition so its rAF loop and timers never run while off-screen.
 */

import { HeliosEngine } from './engine.js';
import * as hud from './hud.js';

let engine = null;

export function init(hostEl, viewConfig) {
  if (engine) return; // already initialized — app.js only calls init() once per page life

  const profile = viewConfig.profile === 'full' ? 'full' : 'lite';
  const engineConfig = buildEngineConfig(viewConfig, profile);
  const coords = [viewConfig.location.longitude, viewConfig.location.latitude];

  engine = new HeliosEngine(hostEl, engineConfig, coords, undefined, false, 'walltablet');
  hud.init(hostEl);

  // Keeps the sun arc/chips glued to the scene on every repaint the engine
  // itself triggers (drag-rotate, resize, its own periodic data refresh) —
  // exactly the hook renderer.ts's onAfterDraw comment describes for a host
  // HUD. updateLive() below also calls this directly so the sun keeps
  // moving through the day on our normal poll cadence even with zero
  // interaction (no separate timer needed).
  engine.onMapTransform = reprojectHud;
  reprojectHud();
}

function reprojectHud() {
  if (!engine) return;
  hud.reproject(engine.projectSunScene(new Date()), engine.projectHomeLabelLayout(), engine.getSunArcScale());
}

function buildEngineConfig(viewConfig, profile) {
  const lite = profile === 'lite';
  const display = viewConfig.display || {};

  return {
    'display-update-frequency-per-hour': lite ? 1 : (display.display_update_frequency_per_hour || 4),
    'auto-rotate-enabled': lite ? false : !!display.auto_rotate,
    'building-cluster-radius': display.building_cluster_radius_m ?? 24,
    'building-color': display.building_color || 'blue-grey',
    'building-count': lite ? 20 : 50,
    // Explicitly requested even in lite profile — the cast-shadow pass is
    // cheap relative to the sun-arc/chip HUD it visually anchors.
    'shadows-enabled': true,
    // The original chip/leader-line HUD (src/hud/*) isn't vendored, so
    // nothing in this build actually reads these flags — kept false/off
    // for documentation: our own hud.js draws its own arc + chips
    // (via projectSunScene()/projectHomeLabelLayout(), see reprojectHud()
    // below), not the engine's native ones.
    'chip-irradiance-visible': false,
    'chip-production-visible': false,
    'chip-grid-visible': false,
    'chip-battery-visible': false,
    'chip-home-visible': false,
  };
}

export function pause() {
  engine?.setPaused(true);
  hud.pause();
}

export function resume() {
  engine?.setPaused(false);
  hud.resume();
}

export function updateLive(liveEnergy) {
  hud.update(liveEnergy);
  reprojectHud();
}

export function destroy() {
  engine?.cleanup();
  engine = null;
  hud.destroy();
}
