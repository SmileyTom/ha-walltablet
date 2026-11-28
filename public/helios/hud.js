'use strict';

/**
 * Vanilla-JS energy HUD for the standalone Helios view: golden sun arc,
 * sun disc + sunrise/sunset markers, and four value chips with leader
 * lines back to their scene anchor.
 *
 * This is local code, NOT ported from upstream Helios's src/hud/* (that
 * layer reads Home Assistant's `hass` object directly and is built with
 * Lit — see ../../vendor/helios-src/NOTICE.md for the full reuse
 * boundary). It draws using only the plain screen-space geometry
 * host.js already gets back from the vendored engine's public
 * projectSunScene()/projectHomeLabelLayout()/getSunArcScale() — no
 * additional vendoring needed for that math.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
// Matches vendor/helios-src/core/config/constants.ts SUN_COLOR_HEX /
// SUN_ARC_NIGHT_OPACITY — not importable from the built engine.js (only
// HeliosEngine itself is exported from that bundle), so duplicated here.
const SUN_COLOR = '#ffc107';
const NIGHT_OPACITY = 0.25;

let root = null;
let svg = null;
let live = null;
let ready = false; // true once the first real reproject() with non-null data has happened

const el = {}; // tag name -> created SVG/HTML elements, filled in init()

const CHIPS = [
  // anchor: 'sun' | 'home' — which reproject() point the leader line starts from.
  // dx/dy: pixel offset from the anchor to the chip's own centre.
  { key: 'irradiance', icon: '☀️', anchor: 'sun', dx: 0, dy: -58, color: SUN_COLOR },
  { key: 'production', icon: '🔆', anchor: 'pvLabel', dx: 0, dy: 0, color: '#f4f6f8' },
  { key: 'grid', icon: '⚡', anchor: 'gridLabel', dx: 0, dy: 0, color: '#f4f6f8' },
  { key: 'consumption', icon: '🏠', anchor: 'homeAbove', dx: 0, dy: -36, color: '#f4f6f8' },
];

export function init(hostEl) {
  root = document.createElement('div');
  root.className = 'helios-hud';

  svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'helios-hud-svg');
  root.appendChild(svg);

  el.arcAbove = svgEl('path', { class: 'helios-arc-path' });
  el.arcBelow = svgEl('path', { class: 'helios-arc-path below' });
  el.sunHalo = svgEl('circle', { class: 'helios-sun-halo' });
  el.sunDisc = svgEl('circle', { class: 'helios-sun-disc' });
  el.sunrise = svgEl('circle', { class: 'helios-sun-ring' });
  el.sunset = svgEl('circle', { class: 'helios-sun-ring' });
  for (const n of ['arcAbove', 'arcBelow', 'sunHalo', 'sunDisc', 'sunrise', 'sunset']) {
    svg.appendChild(el[n]);
  }

  // Sunrise/sunset times as opaque chip pills, not SVG text: a stroked
  // outline on bare text still lost readability against some map colours
  // (light roads/buildings) — a real background guarantees contrast
  // everywhere, like every other label in this app already does.
  el.sunTimes = {};
  for (const key of ['sunrise', 'sunset']) {
    const pill = document.createElement('div');
    pill.className = 'helios-hud-chip helios-sun-time-chip';
    pill.innerHTML = `
      <span class="helios-hud-icon">${key === 'sunrise' ? '🌅' : '🌇'}</span>
      <span class="helios-hud-value">&ndash;</span>
    `;
    root.appendChild(pill);
    el.sunTimes[key] = { pill, valueEl: pill.querySelector('.helios-hud-value') };
  }

  el.chips = {};
  for (const chip of CHIPS) {
    const leader = svgEl('line', { class: 'helios-leader-line' });
    leader.style.stroke = chip.color;
    svg.appendChild(leader);

    const pill = document.createElement('div');
    pill.className = 'helios-hud-chip';
    pill.id = `helios-chip-${chip.key}`;
    pill.innerHTML = `
      <span class="helios-hud-icon">${chip.icon}</span>
      <span class="helios-hud-value">&ndash;</span>
    `;
    root.appendChild(pill);

    el.chips[chip.key] = {
      leader,
      pill,
      valueEl: pill.querySelector('.helios-hud-value'),
    };
  }

  injectStyles();
  hostEl.appendChild(root);
}

function svgEl(tag, attrs) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

/** Chip + arc + sun VALUES only — positions are reproject()'s job. */
export function update(liveEnergy) {
  live = liveEnergy;
  if (!root || !live || !live.power) return;

  setChipText('production', formatPower(live.power.solar_w));
  setChipText('consumption', formatPower(live.power.home_consumption_w));

  const importW = live.power.grid_import_w || 0;
  const exportW = live.power.grid_export_w || 0;
  setChipText('grid', exportW > importW ? `↑ ${formatPower(exportW)}` : `↓ ${formatPower(importW)}`);

  root.classList.toggle('stale', !!live.stale);
}

function setChipText(key, text) {
  const c = el.chips[key];
  if (c) c.valueEl.textContent = text;
}

function formatPower(w) {
  const abs = Math.abs(w || 0);
  return abs >= 1000 ? `${(abs / 1000).toFixed(2)} kW` : `${Math.round(abs)} W`;
}

/**
 * Screen-space geometry only — arc shape, sun/sunrise/sunset position,
 * chip anchor points. Called on every engine onMapTransform (drag/rotate,
 * so the overlay stays glued to the rotating basemap) and once per
 * state.php poll (so the sun keeps moving through the day even with no
 * interaction). sunScene/homeLayout are null until the renderer has done
 * its first paint — everything just stays hidden until then.
 */
export function reproject(sunScene, homeLayout, arcScale) {
  if (!root) return;
  if (!sunScene || !homeLayout) {
    if (!ready) setSceneVisible(false);
    return;
  }
  ready = true;
  setSceneVisible(true);

  const { abovePath, belowPath } = buildArcPaths(sunScene.arc);
  el.arcAbove.setAttribute('d', abovePath);
  el.arcBelow.setAttribute('d', belowPath);

  setChipText('irradiance', `${Math.round(Math.max(0, sunScene.sun.irradiance || 0))} W/m²`);

  const scale = typeof arcScale === 'number' && arcScale > 0 ? arcScale : 1;
  setCircle(el.sunHalo, sunScene.sun.x, sunScene.sun.y, 22 * scale);
  setCircle(el.sunDisc, sunScene.sun.x, sunScene.sun.y, 10 * scale);
  el.sunHalo.style.opacity = String(0.15 + 0.25 * sunScene.daylight);
  el.sunDisc.style.opacity = String(Math.max(0.35, sunScene.daylight));

  setRing('sunrise', sunScene.sunrise);
  setRing('sunset', sunScene.sunset);

  const anchors = {
    sun: sunScene.sun,
    home: sunScene.home,
    pvLabel: homeLayout.pvLabel,
    gridLabel: homeLayout.gridLabel,
    homeAbove: homeLayout.home,
  };
  for (const chip of CHIPS) {
    const anchor = anchors[chip.anchor];
    if (!anchor) continue;
    // Leader lines always start at the physical point they're explaining
    // (the sun itself, or the home) — pvLabel/gridLabel are already the
    // intended chip centres per the engine's own cluster layout.
    const leaderFrom = chip.anchor === 'sun' ? sunScene.sun : sunScene.home;
    const cx = anchor.x + chip.dx;
    const cy = anchor.y + chip.dy;

    const c = el.chips[chip.key];
    c.leader.setAttribute('x1', leaderFrom.x);
    c.leader.setAttribute('y1', leaderFrom.y);
    c.leader.setAttribute('x2', cx);
    c.leader.setAttribute('y2', cy);
    c.pill.style.left = `${cx}px`;
    c.pill.style.top = `${cy}px`;
  }
}

function setCircle(circleEl, x, y, r) {
  circleEl.setAttribute('cx', x);
  circleEl.setAttribute('cy', y);
  circleEl.setAttribute('r', r);
}

function setRing(key, point) {
  const circleEl = el[key];
  const { pill, valueEl } = el.sunTimes[key];
  if (!point) {
    circleEl.style.display = 'none';
    pill.style.opacity = '0';
    return;
  }
  circleEl.style.display = '';
  setCircle(circleEl, point.x, point.y, 6);
  pill.style.opacity = '1';
  pill.style.left = `${point.x}px`;
  pill.style.top = `${point.y + 32}px`;
  valueEl.textContent = formatTime(point.time);
}

function formatTime(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function setSceneVisible(v) {
  svg.style.display = v ? '' : 'none';
  for (const chip of CHIPS) el.chips[chip.key].pill.style.opacity = v ? '1' : '0';
  if (!v) {
    for (const key of ['sunrise', 'sunset']) el.sunTimes[key].pill.style.opacity = '0';
  }
}

/**
 * Splits the day's arc into above-/below-horizon runs and returns one SVG
 * path per group (each run becomes its own `M..L..` segment so a run of
 * just one point, which can't be a line, is skipped).
 */
function buildArcPaths(points) {
  const runs = { above: [[]], below: [[]] };
  let bucket = null;
  for (const p of points || []) {
    const key = p.belowHorizon ? 'below' : 'above';
    if (key !== bucket) {
      runs[key].push([]);
      bucket = key;
    }
    runs[key][runs[key].length - 1].push(p);
  }
  const toPath = (segs) =>
    segs
      .filter((seg) => seg.length > 1)
      .map((seg) => 'M' + seg.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join('L'))
      .join(' ');
  return { abovePath: toPath(runs.above), belowPath: toPath(runs.below) };
}

export function pause() {
  if (root) root.style.opacity = '0.3';
}

export function resume() {
  if (root) root.style.opacity = '1';
}

export function destroy() {
  root?.remove();
  root = null;
  svg = null;
  ready = false;
}

function injectStyles() {
  if (document.getElementById('helios-hud-styles')) return;
  const style = document.createElement('style');
  style.id = 'helios-hud-styles';
  style.textContent = `
    .helios-hud {
      position: absolute;
      inset: 0;
      pointer-events: none;
      transition: opacity 500ms ease;
    }
    .helios-hud-svg {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      overflow: visible;
    }
    .helios-arc-path {
      fill: none;
      stroke: ${SUN_COLOR};
      stroke-width: 3;
      stroke-linecap: round;
      opacity: 0.9;
    }
    .helios-arc-path.below { opacity: ${NIGHT_OPACITY}; }
    .helios-sun-halo { fill: ${SUN_COLOR}; }
    .helios-sun-disc { fill: ${SUN_COLOR}; stroke: #fff8e1; stroke-width: 1; }
    .helios-sun-ring { fill: none; stroke: ${SUN_COLOR}; stroke-width: 2; opacity: 0.8; }
    .helios-leader-line {
      stroke-width: 1.5;
      stroke-dasharray: 3 3;
      opacity: 0.55;
    }
    .helios-hud-chip {
      position: absolute;
      transform: translate(-50%, -50%);
      background: rgba(10, 14, 20, 0.62);
      backdrop-filter: blur(6px);
      border-radius: 14px;
      padding: 6px 12px;
      font-size: 1rem;
      color: #f4f6f8;
      display: flex;
      align-items: center;
      gap: 7px;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      transition: left 200ms linear, top 200ms linear, opacity 300ms ease;
    }
    .helios-hud.stale .helios-hud-chip { opacity: 0.5; }
    .helios-sun-time-chip {
      padding: 4px 10px;
      font-size: 0.85rem;
      border: 1px solid rgba(255, 193, 7, 0.4);
      opacity: 0;
    }
  `;
  document.head.appendChild(style);
}
