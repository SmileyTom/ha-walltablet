'use strict';

/**
 * Walltablet SPA — no framework, no build step. Polls state.php, diff-
 * renders only what changed, and switches between five full-screen
 * layers (slideshow / helios / overlay / message / blank) that stay
 * mounted and get paused rather than destroyed, so returning to a mode
 * is instant.
 */

const API_BASE = '/walltablet/api';
const POLL_BASE_MS = 4000;
const POLL_MAX_MS = 60000;
const SLIDE_INTERVAL_MS_FALLBACK = 45000; // used only until backgrounds.php's interval_ms is known
// 'random' or 'sequential'. No HA helper drives this yet (see README
// "Bekannte Einschränkungen") — flip this constant to change the default.
const SLIDESHOW_ORDER = 'random';
const MESSAGE_EXPIRY_CHECK_MS = 5000;
const BUTTON_BUSY_MS = 1500;
const MENU_AUTO_HIDE_MS_FALLBACK = 60000; // used only until state.php's menu_auto_hide_seconds is known
const CAMERA_SNAPSHOT_INTERVAL_MS_FALLBACK = 2000; // used only until state.php's camera_snapshot_interval_seconds is known
const CAMERA_GRID_MAX_CELLS = 6;
const VISIBILITY_TOGGLE_BUTTON_ID = '_buttons_visible_toggle'; // matches ActionRegistry::VISIBILITY_TOGGLE_ID
const MODE_TOGGLE_BUTTON_ID = '_mode_toggle'; // matches ActionRegistry::MODE_TOGGLE_ID
const CAMERA_MOTION_HOLD_MS_FALLBACK = 10000; // used only until state.php's camera_motion_hold_seconds is known

// 16-Punkt-Kompass (deutsche Bezeichnungen) → Grad. Pfeil zeigt zur Windquelle
// (meteorologische Konvention: "SW" = Wind kommt aus SW, Pfeil zeigt nach SW).
const WIND_DIR_DEGREES = {
  'N':0,'NNO':22.5,'NO':45,'ONO':67.5,
  'O':90,'OSO':112.5,'SO':135,'SSO':157.5,
  'S':180,'SSW':202.5,'SW':225,'WSW':247.5,
  'W':270,'WNW':292.5,'NW':315,'NNW':337.5,
};
const CALENDAR_POLL_MS = 15 * 60 * 1000; // decoupled from POLL_BASE_MS — a calendar range query is heavier than a plain state read
const CALENDAR_ROTATION_MS_FALLBACK = 5000; // used only until calendar.php's display.rotation_seconds is known
const CALENDAR_CHIP_MAX_CHARS_FALLBACK = 42; // used only until calendar.php's display.max_chars is known

const qs = (id) => document.getElementById(id);

// ---------------------------------------------------------------- state --

let lastEtag = null;
let lastState = null;
let lastRevision = null;
let pollDelay = POLL_BASE_MS;
let pollTimer = null;
let currentRenderedMode = null;
let modeBeforeMessage = 'dashboard';
let messageUntilMs = null;
let renderedButtonIds = null;
const busyButtons = new Set();
let menuExpanded = false;
let menuHideTimer = null;
let overlayWasVisible = false;
let menuAutoHideMs = MENU_AUTO_HIDE_MS_FALLBACK;
let cameraSnapshotIntervalMs = CAMERA_SNAPSHOT_INTERVAL_MS_FALLBACK;
let cameraMotionHoldMs = CAMERA_MOTION_HOLD_MS_FALLBACK;
let renderedCameraIds = null; // signature of the currently-built camera grid, for diffing (like renderedButtonIds)
const cameraRefreshTimers = new Map(); // camera id -> interval id
const cameraLastMotionAt = new Map(); // camera id -> timestamp (ms) this camera was last reported "on"
const manuallyActiveCameras = new Set(); // camera ids force-shown via the top-row toggle buttons, independent of motion
// Camera ids switched off by a tile tap, a group button or "Alle aus" while their
// motion sensor was still on: they stay hidden until that motion has ended, so
// the choice sticks instead of the camera popping straight back in.
const dismissedCameras = new Set();
let renderedCameraToggleIds = null; // signature of the currently-built toggle-button row, for diffing
let archiveOpen = false; // camera archive layer (iframe) shown — see openArchive()
let archiveCloseTimer = null;
let noteCenterLink = ''; // archive link part for the center note (see updateNotes)
let slideshowPaused = false; // tracks the unified pause reason (message/blank/camera motion) below

let calendarEtag = null;
let calendarEvents = [];
let calendarSignature = null; // dedupe re-applies that changed nothing, so rotation doesn't restart pointlessly
let calendarRotationIndex = 0;
let calendarRotationMs = CALENDAR_ROTATION_MS_FALLBACK;
let calendarChipMaxChars = CALENDAR_CHIP_MAX_CHARS_FALLBACK;
let calendarRotationTimer = null;
let calendarPollTimer = null;

let slideshowItems = [];
let slideshowIndex = 0;
let upcomingIndex = 0;
let slideshowTimer = null;
let slideIntervalMs = SLIDE_INTERVAL_MS_FALLBACK;
let imageBackground = 'black'; // black | blur | average — see slideUrl()
let currentSlotIsA = true;
let slideHistory = []; // indices shown before the current one, oldest first — "back" pops this
const SLIDE_HISTORY_MAX = 50;
const photoInfoCache = new Map(); // id -> {date, location} — avoids re-fetching EXIF for a revisited photo

let heliosModule = null;
let heliosLoading = null;

// ------------------------------------------------------------- polling --

async function pollState() {
  try {
    const headers = {};
    if (lastEtag) headers['If-None-Match'] = lastEtag;
    const res = await fetch(`${API_BASE}/state.php`, { headers, cache: 'no-store' });

    if (res.status === 304) {
      setOffline(false);
      pollDelay = POLL_BASE_MS;
      return;
    }
    if (!res.ok) throw new Error('http_' + res.status);

    lastEtag = res.headers.get('ETag');
    const data = await res.json();
    pollDelay = POLL_BASE_MS;
    setOffline(!!data.stale);
    applyState(data);
  } catch (err) {
    setOffline(true);
    pollDelay = Math.min(pollDelay * 2, POLL_MAX_MS);
  } finally {
    scheduleNextPoll();
  }
}

function scheduleNextPoll() {
  clearTimeout(pollTimer);
  if (document.hidden) return; // resumed by the visibilitychange listener below
  pollTimer = setTimeout(pollState, pollDelay);
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearTimeout(pollTimer);
    clearTimeout(calendarPollTimer);
  } else {
    pollDelay = POLL_BASE_MS;
    pollState();
    fetchCalendar();
  }
});

function setOffline(isOffline) {
  const badge = qs('offline-badge');
  const wasHidden = badge.hidden;
  badge.hidden = !isOffline;
  if (wasHidden !== badge.hidden) {
    // no-op beyond the attribute flip — kept as an explicit branch so a
    // future "last seen" timestamp can hook in without touching callers.
  }
}

// ---------------------------------------------------------- apply state --

function applyState(data) {
  lastState = data;

  if (typeof data.menu_auto_hide_seconds === 'number' && data.menu_auto_hide_seconds > 0) {
    menuAutoHideMs = data.menu_auto_hide_seconds * 1000;
  }
  if (typeof data.camera_snapshot_interval_seconds === 'number' && data.camera_snapshot_interval_seconds > 0) {
    cameraSnapshotIntervalMs = data.camera_snapshot_interval_seconds * 1000;
  }
  if (typeof data.camera_motion_hold_seconds === 'number' && data.camera_motion_hold_seconds > 0) {
    cameraMotionHoldMs = data.camera_motion_hold_seconds * 1000;
  }

  const background = typeof data.image_background === 'string' ? data.image_background : 'black';
  if (background !== imageBackground) {
    imageBackground = background;
    // applies from the next photo on: fetch that one again in the new look
    if (slideshowItems.length > 0) preloadNext(upcomingIndex);
  }

  const mode = data.mode || 'dashboard';
  const buttonsVisible = !!data.buttons_visible;
  // Same rule as applyMode()'s showOverlay: dashboard always shows the
  // overlay; slideshow/helios only show it (and thus the notes) while
  // buttons_visible is on. Keeps the three notes in lockstep with the
  // overlay they visually sit alongside instead of a separate on/off rule.
  const notesVisible = mode === 'dashboard' || ((mode === 'slideshow' || mode === 'helios') && buttonsVisible);

  updateChips(data.entities || {});
  renderButtons(data.buttons || [], data.button_categories || {});
  renderCameraToggleButtons(data.cameras || [], Array.isArray(data.camera_groups) ? data.camera_groups : []);
  qs('archive-open').hidden = !(data.archive && data.archive.url);
  if (archiveOpen && !(data.archive && data.archive.url)) closeArchive();
  updateMessage(data.message || {});
  updateNotes(data.notes || {}, notesVisible);
  updateVisibilityToggle(buttonsVisible);
  reapplyCameraMotion();

  if (currentRenderedMode === 'helios' && heliosModule) {
    heliosModule.updateLive(data.helios_live || null);
  }

  if (data.revision !== lastRevision) {
    lastRevision = data.revision;
    loadBackgrounds();
  }
}

// Three independent HA-driven notes (input_text.walltablet_note_*) — each
// shows whenever its helper is non-empty, entirely independent of the
// 'message' mode's full-screen takeover. See index.html for placement.
function updateNotes(notes, overlayVisible) {
  setNoteText('note-top', overlayVisible ? notes.top : '');
  setNoteText('note-bottom', overlayVisible ? notes.bottom : '');
  setNoteText('note-center', overlayVisible ? notes.center : '');
  // With an archive link the center note becomes a button into the archive.
  const linked = !!(notes.center && notes.center_link && lastState && lastState.archive && lastState.archive.url);
  noteCenterLink = linked ? notes.center_link : '';
  qs('note-center').classList.toggle('has-link', linked);
}

function openNoteCenterLink(event) {
  if (!noteCenterLink) return;
  event.stopPropagation(); // not a slideshow tap
  const base = lastState.archive.url.split('#')[0];
  openArchive(`${base}#archiv&${noteCenterLink}`);
}

function setNoteText(id, text) {
  const el = qs(id);
  const value = text || '';
  if (value === '') {
    el.hidden = true;
    return;
  }
  if (el.textContent !== value) el.textContent = value;
  el.hidden = false;
}

function updateChips(entities) {
  const temp = entities.outside_temperature || { available: false };
  const tempEl = qs('chip-temp-value');
  const tempText = temp.available ? `${Number(temp.state).toFixed(1)}${temp.unit || ''}` : '–';
  if (tempEl.textContent !== tempText) tempEl.textContent = tempText;
  tempEl.classList.toggle('unavailable', !temp.available);

  const windSpeed = entities.wind_speed || { available: false };
  const windDir   = entities.wind_direction || { available: false };
  const windSepEl   = qs('chip-wind-sep');
  const windIconEl  = qs('chip-wind-icon');
  const windValueEl = qs('chip-wind-value');
  if (windSpeed.available) {
    const speedNum = Math.round(Number(windSpeed.state));
    const unit = windSpeed.unit || 'km/h';
    const dirText = windDir.available ? ` ${windDir.state}` : '';
    const windText = `${speedNum}${unit}${dirText}`;
    if (windValueEl.textContent !== windText) windValueEl.textContent = windText;
    windValueEl.classList.remove('unavailable');
    if (windDir.available) {
      const deg = WIND_DIR_DEGREES[(windDir.state || '').trim().toUpperCase()];
      if (deg !== undefined) windIconEl.style.transform = `rotate(${deg}deg)`;
    }
    windSepEl.hidden = false;
    windIconEl.hidden = false;
  } else {
    windSepEl.hidden = true;
    windIconEl.hidden = true;
    windValueEl.textContent = '';
  }

  const powerGrid  = entities.power_grid  || { available: false };
  const powerSolar = entities.power_solar || { available: false };
  const gridEl  = qs('chip-power-grid-value');
  const solarEl = qs('chip-power-solar-value');

  function fmtPower(p) {
    if (!p.available) return '–';
    const w = Number(p.state);
    const abs = Math.abs(w);
    const s = abs >= 1000 ? `${(abs / 1000).toFixed(2)} kW` : `${Math.round(abs)} W`;
    return w < 0 ? '↑ ' + s : s; // negative = Einspeisung ins Netz
  }

  const gridText  = fmtPower(powerGrid);
  const solarText = fmtPower(powerSolar);
  if (gridEl.textContent  !== gridText)  gridEl.textContent  = gridText;
  if (solarEl.textContent !== solarText) solarEl.textContent = solarText;
  gridEl.classList.toggle('unavailable',  !powerGrid.available);
  solarEl.classList.toggle('unavailable', !powerSolar.available);

  const water = entities.water_today || { available: false };
  const waterSepEl   = qs('chip-water-sep');
  const waterIconEl  = qs('chip-water-icon');
  const waterValueEl = qs('chip-water-value');
  if (water.available) {
    const waterText = `${Number(water.state).toFixed(1)}${water.unit || 'L'}`;
    if (waterValueEl.textContent !== waterText) waterValueEl.textContent = waterText;
    waterSepEl.hidden = false;
    waterIconEl.hidden = false;
  } else {
    waterSepEl.hidden = true;
    waterIconEl.hidden = true;
    waterValueEl.textContent = '';
  }
}

function renderButtons(buttons, categoryLabels) {
  // Include category/kind in the rebuild signature, not just ids — either
  // changing (e.g. a config edit) needs a full re-group, not just a state sync.
  const signature = buttons.map((b) => `${b.id}:${b.category}:${b.kind}`).join(',');
  const container = qs('overlay-buttons');

  if (signature !== renderedButtonIds) {
    container.innerHTML = '';

    const byCategory = new Map();
    for (const b of buttons) {
      const cat = b.category || '';
      if (!byCategory.has(cat)) byCategory.set(cat, []);
      byCategory.get(cat).push(b);
    }

    // Configured order first (categoryLabels is a plain object — for..in
    // preserves string-key insertion order), then any leftover category
    // that has buttons but no label (shouldn't normally happen).
    const orderedCats = [
      ...Object.keys(categoryLabels || {}).filter((c) => byCategory.has(c)),
      ...[...byCategory.keys()].filter((c) => !(c in (categoryLabels || {}))),
    ];

    for (const cat of orderedCats) {
      const group = document.createElement('div');
      group.className = 'btn-group';

      const label = categoryLabels?.[cat];
      if (label) {
        const title = document.createElement('div');
        title.className = 'btn-group-title';
        title.textContent = label;
        group.appendChild(title);
      }

      for (const b of byCategory.get(cat)) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn';
        btn.id = 'btn-' + b.id;
        btn.textContent = b.label;
        // Automation triggers stay blue (reflects the automation's enabled
        // state, not a real toggle); everything else is green when "on".
        btn.dataset.onClass = b.kind === 'automation_trigger' ? 'state-on' : 'state-on-green';
        btn.addEventListener('click', () => onButtonTap(b.id, b.label, !!b.confirm));
        group.appendChild(btn);
      }

      container.appendChild(group);
    }

    renderedButtonIds = signature;
  }

  for (const b of buttons) {
    const btn = qs('btn-' + b.id);
    if (!btn) continue;
    btn.classList.toggle(btn.dataset.onClass, b.state === 'on');
    btn.classList.toggle('state-unavailable', !b.available);
    btn.disabled = !b.available;
  }
}

// Always-visible eye icon (outside the buttons_visible-gated overlay by
// design — see index.html/styles.css .btn-eye) that toggles
// input_boolean.walltablet_buttons_visible directly from the tablet.
function updateVisibilityToggle(visible) {
  const btn = qs('btn-' + VISIBILITY_TOGGLE_BUTTON_ID);
  btn.classList.toggle('eye-closed', !visible);
  btn.setAttribute('aria-pressed', String(visible));
  btn.setAttribute('aria-label', visible ? 'Anzeige ausblenden' : 'Anzeige einblenden');
}

// Buttons stay collapsed behind a menu toggle until tapped, then auto-hide
// again after menuAutoHideMs (from config.php, via state.php) of no interaction.
function toggleMenu() {
  menuExpanded = !menuExpanded;
  applyMenuState();
  resetMenuAutoHideTimer();
}

function collapseMenu() {
  if (!menuExpanded) return;
  menuExpanded = false;
  applyMenuState();
  clearTimeout(menuHideTimer);
}

function applyMenuState() {
  qs('overlay-buttons').classList.toggle('collapsed', !menuExpanded);
  qs('menu-toggle').setAttribute('aria-expanded', String(menuExpanded));
}

function resetMenuAutoHideTimer() {
  clearTimeout(menuHideTimer);
  if (menuExpanded) {
    menuHideTimer = setTimeout(collapseMenu, menuAutoHideMs);
  }
}

function onButtonTap(id, label, confirm) {
  resetMenuAutoHideTimer(); // tapping an action button counts as menu activity too
  if (busyButtons.has(id)) return;
  if (confirm) {
    showConfirm(`„${label}“ wirklich ausführen?`, () => executeButton(id));
  } else {
    executeButton(id);
  }
}

function showConfirm(text, onYes) {
  qs('confirm-text').textContent = text;
  const dialog = qs('confirm-dialog');
  const yes = qs('confirm-yes');
  const no = qs('confirm-no');
  const cleanup = () => {
    dialog.hidden = true;
    yes.onclick = null;
    no.onclick = null;
  };
  yes.onclick = () => { cleanup(); onYes(); };
  no.onclick = cleanup;
  dialog.hidden = false;
}

async function executeButton(id, btnOverride) {
  busyButtons.add(id);
  const btn = btnOverride || qs('btn-' + id);
  btn?.classList.add('state-pending');
  btn?.classList.remove('state-error');

  try {
    const res = await fetch(`${API_BASE}/action.php`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ button_id: id }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      flashError(btn);
    }
  } catch (err) {
    flashError(btn);
  } finally {
    btn?.classList.remove('state-pending');
    setTimeout(() => busyButtons.delete(id), BUTTON_BUSY_MS);
  }
}

function flashError(btn) {
  if (!btn) return;
  btn.classList.add('state-error');
  setTimeout(() => btn.classList.remove('state-error'), 2000);
}

// ------------------------------------------------------------- message --

function updateMessage(msg) {
  qs('message-title').textContent = msg.title || '';
  qs('message-text').textContent = msg.text || '';
  qs('message-icon').textContent = msg.icon || '';
  document.documentElement.style.setProperty('--accent', msg.color || '#4fb3ff');
  messageUntilMs = msg.until ? Date.parse(msg.until) : null;
}

setInterval(() => {
  // Defensive client-side fallback only: Home Assistant is the source of
  // truth for expiry (an automation flips walltablet_mode back). This just
  // stops rendering a stale full-screen message locally if that automation
  // is late or failed, without waiting for the next poll.
  if (currentRenderedMode === 'message' && messageUntilMs && Date.now() > messageUntilMs) {
    const buttonsVisible = lastState ? !!lastState.buttons_visible : true;
    const activeCameras = activeCamerasFrom(lastState);
    const cameraMotionActive = shouldShowCameraMotion(modeBeforeMessage, buttonsVisible, activeCameras);
    updateCameraMotion(activeCameras, cameraMotionActive);
    updateCameraToggleButtonStates(activeCameras);
    applyMode(modeBeforeMessage, buttonsVisible, cameraMotionActive);
  }
}, MESSAGE_EXPIRY_CHECK_MS);

// --------------------------------------------------------------- modes --

function setLayerVisible(el, visible, interactive) {
  el.classList.toggle('visible', visible);
  el.setAttribute('aria-hidden', visible ? 'false' : 'true');
  if (interactive !== undefined) el.classList.toggle('interactive', visible && interactive);
}

function applyMode(mode, buttonsVisible, cameraMotionActive) {
  const prevMode = currentRenderedMode;
  // A full-screen message or the blank screen always wins over the archive.
  if (archiveOpen && (mode === 'message' || mode === 'blank')) closeArchive(false);

  if (mode !== prevMode) {
    if (prevMode !== 'message' && mode === 'message') modeBeforeMessage = prevMode || 'dashboard';
    if (prevMode === 'helios' && mode !== 'helios') pauseHelios();
    if (mode === 'helios') ensureHeliosLoaded().then(resumeHelios);
    currentRenderedMode = mode;
  }

  const photoBlend = document.body.dataset.heliosPhotoBlend === 'on';
  const showCameraMotion = !!cameraMotionActive;
  const showSlideshow = !showCameraMotion && (mode === 'dashboard' || mode === 'slideshow' || mode === 'message'
    || (mode === 'helios' && photoBlend));
  const showHelios = mode === 'helios';
  const showOverlay = mode === 'dashboard' || ((mode === 'slideshow' || mode === 'helios') && buttonsVisible);
  const showMessage = mode === 'message';
  const showBlank = mode === 'blank';

  // Single source of truth for "why is the slideshow paused" — message/blank
  // (a full-screen takeover) and camera motion (replaces the background
  // outright) both want it paused, independent of each other and of mode
  // transitions, so this compares against tracked state rather than diffing
  // mode/cameraMotionActive separately (that produced races when motion
  // started/ended without a mode change alongside it).
  const shouldPauseSlideshow = mode === 'message' || mode === 'blank' || showCameraMotion || archiveOpen;
  if (shouldPauseSlideshow && !slideshowPaused) {
    pauseSlideshow();
    slideshowPaused = true;
  } else if (!shouldPauseSlideshow && slideshowPaused) {
    resumeSlideshow();
    slideshowPaused = false;
  }

  // The menu always starts collapsed whenever the overlay (re)appears —
  // never pop it open from a stale expanded state left over from before
  // the overlay was last hidden.
  if (showOverlay && !overlayWasVisible) collapseMenu();
  overlayWasVisible = showOverlay;

  // layer-slideshow is interactive whenever shown (tap-to-navigate); layer-overlay
  // itself stays click-through (pointer-events:none) — only .overlay-buttons is
  // clickable (see styles.css) so it doesn't blanket the whole screen and steal
  // slideshow taps in 'dashboard' mode, where the overlay is always visible.
  setLayerVisible(qs('layer-slideshow'), showSlideshow, showSlideshow);
  setLayerVisible(qs('layer-camera-motion'), showCameraMotion);
  setLayerVisible(qs('layer-helios'), showHelios);
  setLayerVisible(qs('layer-overlay'), showOverlay);
  setLayerVisible(qs('layer-message'), showMessage);
  setLayerVisible(qs('layer-blank'), showBlank);
  setLayerVisible(qs('layer-archive'), archiveOpen, archiveOpen);
  document.body.dataset.archive = archiveOpen ? 'on' : 'off';

  document.body.dataset.mode = mode;
  // Lets styles.css hide the top chip row (temperature/power/calendar) while
  // camera snapshots fill the screen; the eye button lives outside the
  // overlay and therefore stays visible.
  document.body.dataset.cameraMotion = showCameraMotion ? 'on' : 'off';
}

// ------------------------------------------------------------- archive --

// The cameras app's archive (?tablet) in an iframe. Created on open and
// removed on close, so the tablet only pays for it (memory, video decoder)
// while it is actually used. Touches inside the cross-origin iframe are
// invisible here, so it simply closes itself archive.auto_close_seconds
// after opening.
function openArchive(url) {
  const archive = lastState && lastState.archive;
  if (!archive || !archive.url) return;
  const target = typeof url === 'string' ? url : archive.url;
  if (archiveOpen) {
    // already open: a new link only changes the hash, which the archive follows
    const open = qs('archive-frame-wrap').querySelector('iframe');
    if (open && typeof url === 'string') open.src = target;
    return;
  }
  const frame = document.createElement('iframe');
  frame.src = target;
  frame.title = 'Kamera-Archiv';
  frame.allow = 'autoplay; fullscreen';
  qs('archive-frame-wrap').appendChild(frame);
  archiveOpen = true;
  collapseMenu();
  clearTimeout(archiveCloseTimer);
  archiveCloseTimer = setTimeout(() => closeArchive(), (archive.auto_close_seconds || 900) * 1000);
  reapplyCameraMotion();
}

function closeArchive(reapply = true) {
  if (!archiveOpen) return;
  archiveOpen = false;
  clearTimeout(archiveCloseTimer);
  const wrap = qs('archive-frame-wrap');
  // about:blank first: lets the WebView drop the playing video right away
  for (const frame of wrap.querySelectorAll('iframe')) frame.src = 'about:blank';
  wrap.innerHTML = '';
  if (reapply) reapplyCameraMotion();
}

// ----------------------------------------------------------- slideshow --

async function loadBackgrounds() {
  try {
    const res = await fetch(`${API_BASE}/backgrounds.php`);
    if (!res.ok) return;
    const data = await res.json();
    slideshowItems = Array.isArray(data.items) ? data.items : [];
    slideHistory = [];
    slideshowIndex = SLIDESHOW_ORDER === 'random' && slideshowItems.length > 0
      ? Math.floor(Math.random() * slideshowItems.length)
      : 0;

    if (typeof data.interval_ms === 'number' && data.interval_ms > 0 && data.interval_ms !== slideIntervalMs) {
      slideIntervalMs = data.interval_ms;
      if (slideshowTimer) startSlideshowTimer(); // re-arm with the new interval
    }

    if (slideshowItems.length > 0) showSlide(slideshowIndex);
  } catch (err) {
    // keep whatever was showing — a stale slideshow beats a blank one
  }
}

function slotElement(type, isA) {
  if (type === 'video') return isA ? qs('slide-video-a') : qs('slide-video-b');
  return isA ? qs('slide-img-a') : qs('slide-img-b');
}

function hideAllSlides() {
  for (const id of ['slide-img-a', 'slide-img-b', 'slide-video-a', 'slide-video-b']) {
    qs(id).classList.remove('showing');
  }
  qs('slide-video-a').pause();
  qs('slide-video-b').pause();
}

function showSlide(index) {
  if (slideshowItems.length === 0) return;
  const item = slideshowItems[index % slideshowItems.length];
  const nextIsA = !currentSlotIsA;
  const el = slotElement(item.type, nextIsA);

  const reveal = () => {
    hideAllSlides();
    el.classList.add('showing');
    currentSlotIsA = nextIsA;
    if (item.type === 'video') el.play().catch(() => {});
    updatePhotoInfo(item);
  };

  if (item.type === 'video') {
    el.oncanplay = reveal;
    el.src = item.url;
    el.load();
  } else {
    el.onload = reveal;
    el.src = slideUrl(item);
  }

  // Decide the *next* slide now (not at tick time) so the preloaded image and
  // the one actually shown next always match — random pick each time rather
  // than a single server-side shuffle replayed in a loop, so a tablet left
  // running for days never repeats the same sequence.
  upcomingIndex = pickNextIndex(index);
  preloadNext(upcomingIndex);
}

async function updatePhotoInfo(item) {
  const el = qs('photo-info');
  if (item.type !== 'image') {
    el.hidden = true;
    return;
  }

  const cached = photoInfoCache.get(item.id);
  if (cached !== undefined) {
    renderPhotoInfo(el, cached);
    return;
  }

  try {
    const res = await fetch(`${API_BASE}/photo_info.php?id=${encodeURIComponent(item.id)}`);
    const info = res.ok ? await res.json() : null;
    photoInfoCache.set(item.id, info);
    // The tablet may have already moved on to a different slide by the time
    // this resolves — only apply it if it's still the one being shown.
    if (el.dataset.forId === item.id || !el.dataset.forId) {
      renderPhotoInfo(el, info);
    }
  } catch (err) {
    el.hidden = true;
  }
}

function renderPhotoInfo(el, info) {
  if (!info?.date) {
    el.hidden = true;
    return;
  }
  el.textContent = info.relative ? `${info.relative} am ${info.date}` : info.date;
  el.hidden = false;
}

// Tap navigation: left half of the slideshow = previous, right half = next
// (manual next always advances to a *new* random pick, not the pre-picked
// upcomingIndex, so repeated taps don't ever feel stuck on one neighbour).
function handleSlideshowTap(clientX) {
  const layer = qs('layer-slideshow');
  const rect = layer.getBoundingClientRect();
  const isLeftHalf = (clientX - rect.left) < rect.width / 2;
  if (isLeftHalf) {
    goToPreviousSlide();
  } else {
    goToNextSlide();
  }
}

function goToNextSlide() {
  if (slideshowItems.length === 0) return;
  pushHistory(slideshowIndex);
  slideshowIndex = upcomingIndex;
  showSlide(slideshowIndex);
  startSlideshowTimer(); // manual nav resets the auto-advance countdown
}

function goToPreviousSlide() {
  if (slideHistory.length === 0) return; // nothing before the current slide yet
  slideshowIndex = slideHistory.pop();
  showSlide(slideshowIndex);
  startSlideshowTimer();
}

function pushHistory(index) {
  slideHistory.push(index);
  if (slideHistory.length > SLIDE_HISTORY_MAX) slideHistory.shift();
}

function pickNextIndex(currentIndex) {
  const count = slideshowItems.length;
  if (count <= 1) return 0;
  if (SLIDESHOW_ORDER !== 'random') return (currentIndex + 1) % count;

  let next;
  do {
    next = Math.floor(Math.random() * count);
  } while (next === currentIndex);
  return next;
}

// Photos that don't have the tablet's shape get their free area filled in on
// the server (state.php image_background, set in HA): the mode is part of
// the URL, the tablet itself still just shows one image.
function slideUrl(item) {
  if (item.type !== 'image' || imageBackground === 'black') return item.url;
  return item.url + (item.url.includes('?') ? '&' : '?') + 'bg=' + encodeURIComponent(imageBackground);
}

function preloadNext(index) {
  if (slideshowItems.length === 0) return;
  const item = slideshowItems[index % slideshowItems.length];
  if (item.type === 'image') {
    const preload = new Image();
    preload.src = slideUrl(item);
  }
  // Videos are small enough (per deployment) to fetch on demand when shown;
  // preloading a second <video> element would double decoder/memory pressure
  // on the tablet for little benefit at a 45s dwell time.
}

function startSlideshowTimer() {
  clearInterval(slideshowTimer);
  slideshowTimer = setInterval(() => {
    pushHistory(slideshowIndex);
    slideshowIndex = upcomingIndex;
    showSlide(slideshowIndex);
  }, slideIntervalMs);
}

function pauseSlideshow() {
  clearInterval(slideshowTimer);
  slideshowTimer = null;
  qs('slide-video-a').pause();
  qs('slide-video-b').pause();
}

function resumeSlideshow() {
  startSlideshowTimer();
  const playing = document.querySelector('.slide-video.showing');
  if (playing) playing.play().catch(() => {});
}

// ------------------------------------------------------ camera motion --

// Snapshot refresh, not a real video stream: the four UniFi cameras deliver
// native 4K/16Mbit — decoding that continuously (MJPEG/HLS) on the tablet's
// 1.8GB RAM risked stutter across the whole kiosk, not just the camera tile.
// Re-fetching a resized still every couple of seconds is far cheaper and
// good enough to notice "someone's there".

// A camera counts as "active" for camera_motion_hold_seconds after its last
// observed motion=true, not just while motion is literally true this poll —
// UniFi's sensors often flip back to "off" within a second or two, and
// without this the camera view would barely be visible before the slideshow
// resumed. Re-evaluated once per poll (~POLL_BASE_MS), so the effective hold
// is somewhere between cameraMotionHoldMs and +one poll interval — plenty
// precise for this purpose.
function activeCamerasFrom(data) {
  const cameras = data && Array.isArray(data.cameras) ? data.cameras : [];
  const now = Date.now();
  const active = [];
  for (const cam of cameras) {
    if (!cam.motion) dismissedCameras.delete(cam.id);
    if (cam.motion && dismissedCameras.has(cam.id) && !manuallyActiveCameras.has(cam.id)) continue;
    if (cam.motion) {
      cameraLastMotionAt.set(cam.id, now);
      active.push(cam);
    } else if (manuallyActiveCameras.has(cam.id)) {
      // Forced on via the top-row toggle button — stays shown regardless of
      // the motion-hold window until the user taps it off again.
      active.push(cam);
    } else {
      const lastAt = cameraLastMotionAt.get(cam.id);
      if (lastAt !== undefined && now - lastAt < cameraMotionHoldMs) {
        active.push(cam);
      }
    }
  }
  return active;
}

// Re-derives + re-applies everything camera-motion-related from lastState —
// shared by the normal poll path (applyState) and the toggle buttons, which
// need an immediate effect on tap rather than waiting for the next poll.
function reapplyCameraMotion() {
  if (!lastState) return;
  const mode = lastState.mode || 'dashboard';
  const buttonsVisible = !!lastState.buttons_visible;
  const activeCameras = activeCamerasFrom(lastState);
  const cameraMotionActive = shouldShowCameraMotion(mode, buttonsVisible, activeCameras);
  updateCameraMotion(activeCameras, cameraMotionActive);
  updateCameraToggleButtonStates(activeCameras);
  applyMode(mode, buttonsVisible, cameraMotionActive);
}

// One button per configured camera, top-left overlay row — lets the user
// force a camera's snapshot view on/off independent of motion (see
// manuallyActiveCameras above). Rebuilt only when the camera list itself
// changes, same signature-diff pattern as renderButtons().
function renderCameraToggleButtons(cameras, groups) {
  const signature = JSON.stringify([cameras.map((c) => [c.id, c.label, c.icon]), groups]);
  const container = qs('camera-toggle-row');
  if (signature === renderedCameraToggleIds) return;

  container.innerHTML = '';
  // "Alle aus" first, so showing/hiding it never shifts the buttons it
  // would otherwise sit between; only shown while more than one camera is on
  // screen (updateCameraToggleButtonStates).
  const off = document.createElement('button');
  off.type = 'button';
  off.className = 'camera-toggle-btn camera-group-btn camera-off-btn';
  off.textContent = '\u2715';
  off.title = 'Alle aus';
  off.setAttribute('aria-label', 'Alle Kameras aus');
  off.hidden = true;
  off.addEventListener('click', () => selectOnlyCameras([]));
  container.appendChild(off);
  // Group buttons (camera_motion.camera_groups): they
  // replace the whole selection in one tap.
  for (const group of groups) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'camera-toggle-btn camera-group-btn';
    btn.dataset.cameras = group.cameras.join(',');
    btn.textContent = group.label;
    if (group.title) {
      btn.title = group.title;
      btn.setAttribute('aria-label', group.title);
    }
    btn.addEventListener('click', () => selectOnlyCameras(group.cameras));
    container.appendChild(btn);
  }
  const groupButtons = container.querySelectorAll('.camera-group-btn:not(.camera-off-btn)');
  if (groupButtons.length) groupButtons[groupButtons.length - 1].classList.add('camera-group-last');
  for (const cam of cameras) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = cam.icon ? 'camera-toggle-btn camera-icon-btn' : 'camera-toggle-btn';
    btn.id = 'camera-toggle-' + cam.id;
    // icon only (same icons as the cameras app); the name stays as tooltip/label
    btn.textContent = cam.icon || cam.label;
    btn.title = cam.label;
    btn.setAttribute('aria-label', cam.label);
    btn.addEventListener('click', () => {
      if (manuallyActiveCameras.has(cam.id)) {
        manuallyActiveCameras.delete(cam.id);
      } else {
        manuallyActiveCameras.add(cam.id);
        dismissedCameras.delete(cam.id);
      }
      reapplyCameraMotion();
    });
    container.appendChild(btn);
  }
  renderedCameraToggleIds = signature;
}

// Shows exactly these cameras (a group, one tapped tile, or none = back to
// the slideshow): everything else is switched off, including cameras that
// are only shown because of (recent) motion.
function selectOnlyCameras(ids) {
  const keep = new Set(ids);
  manuallyActiveCameras.clear();
  for (const id of keep) {
    manuallyActiveCameras.add(id);
    dismissedCameras.delete(id);
  }
  const cameras = lastState && Array.isArray(lastState.cameras) ? lastState.cameras : [];
  for (const cam of cameras) {
    if (keep.has(cam.id)) continue;
    cameraLastMotionAt.delete(cam.id);
    if (cam.motion) dismissedCameras.add(cam.id);
  }
  reapplyCameraMotion();
}

// Highlights a toggle button whenever its camera is currently shown, for
// whatever reason (motion, hold window, or the manual override) — the
// button reflects "is this on screen right now", not just "did I tap it".
function updateCameraToggleButtonStates(activeCameras) {
  const activeIds = new Set(activeCameras.map((c) => c.id));
  for (const btn of qs('camera-toggle-row').children) {
    if (btn.classList.contains('camera-off-btn')) {
      btn.hidden = activeIds.size < 2;
      continue;
    }
    if (btn.dataset.cameras !== undefined) {
      const ids = btn.dataset.cameras.split(',');
      btn.classList.toggle('state-on', ids.length === activeIds.size && ids.every((id) => activeIds.has(id)));
      continue;
    }
    const id = btn.id.slice('camera-toggle-'.length);
    btn.classList.toggle('state-on', activeIds.has(id));
  }
  placeCameraOverlays(); // the ✕ button changes the bar's width
}

// Replaces the slideshow background specifically — not helios/message/blank,
// which don't show that background in the first place.
function shouldShowCameraMotion(mode, buttonsVisible, activeCameras) {
  // no snapshot polling behind the archive layer
  return !archiveOpen && buttonsVisible && activeCameras.length > 0 && (mode === 'dashboard' || mode === 'slideshow');
}

function updateCameraMotion(activeCameras, active) {
  const grid = qs('camera-grid');

  if (!active || activeCameras.length === 0) {
    if (renderedCameraIds !== null) {
      stopAllCameraRefreshTimers();
      grid.innerHTML = '';
      delete grid.dataset.count;
      renderedCameraIds = null;
    }
    return;
  }

  let shown = activeCameras.slice(0, CAMERA_GRID_MAX_CELLS);
  // A portrait camera ('tall' in config.php) gets two tiles stacked in the
  // first column — only with 3 or 5 tiles, where exactly one slot is free.
  const tallCam = shown.length % 2 === 1 && shown.length > 1 ? shown.find((c) => c.tall) : null;
  if (tallCam) shown = [tallCam, ...shown.filter((c) => c !== tallCam)];
  const signature = shown.map((c) => c.id).sort().join(',');
  if (signature === renderedCameraIds) return; // same set of active cameras — cells already refreshing themselves

  stopAllCameraRefreshTimers();
  clearTimeout(cameraPtzCloseTimer);
  grid.innerHTML = '';
  grid.dataset.count = String(shown.length);

  for (const cam of shown) {
    const cell = document.createElement('div');
    cell.className = cam === tallCam ? 'camera-cell tall' : 'camera-cell';

    const img = document.createElement('img');
    img.alt = cam.label;
    img.onerror = () => {
      // Camera temporarily unreachable — drop just this tile, not the
      // whole view (the others may well still be fine).
      cell.remove();
      const timerId = cameraRefreshTimers.get(cam.id);
      if (timerId) {
        clearInterval(timerId);
        cameraRefreshTimers.delete(cam.id);
      }
    };
    cell.appendChild(img);

    // With several cameras on screen, tapping one shows only that camera.
    cell.addEventListener('click', () => {
      // a tap next to an open position list only closes it
      if (closeCameraPtz()) return;
      if (qs('camera-grid').children.length > 1) selectOnlyCameras([cam.id]);
    });

    const label = document.createElement('span');
    label.className = 'camera-cell-label';
    label.textContent = cam.label;
    cell.appendChild(label);

    if (Array.isArray(cam.presets) && cam.presets.length > 0) {
      cell.classList.add('has-ptz');
      cell.appendChild(buildCameraPtz(cam, cell));
    }

    grid.appendChild(cell);

    refreshCameraImage(cam.id, img);
    cameraRefreshTimers.set(cam.id, setInterval(() => refreshCameraImage(cam.id, img), cameraSnapshotIntervalMs));
  }

  renderedCameraIds = signature;
  placeCameraOverlays();
}

// PTZ positions of cameras that have them (camera_motion.cameras.*.ptz in
// config.php) — a fixed slot number per button, never a freeform value, same
// allowlist model as everything else the client can trigger. Operated like
// in the cameras app: a single large tile shows them as one swipeable row,
// in a grid of several tiles they sit behind one small crosshair button.
const PTZ_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="6.5"/>'
  + '<circle cx="12" cy="12" r="1.6" class="dot"/><path d="M12 2v3.5M12 18.5V22M2 12h3.5M18.5 12H22"/></svg>';
const CAMERA_PTZ_AUTO_CLOSE_MS = 10000;
const CAMERA_PTZ_TIMEOUT_MS = 10000;
const lastCameraPreset = new Map(); // camera id -> slot last chosen on this tablet
let cameraPtzCloseTimer = null;

function buildCameraPtz(cam, cell) {
  const box = document.createElement('div');
  box.className = 'camera-ptz';

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'camera-ptz-toggle';
  toggle.innerHTML = PTZ_ICON;
  toggle.setAttribute('aria-label', 'Kameraposition ' + cam.label + ' wählen');
  toggle.setAttribute('aria-expanded', 'false');
  toggle.addEventListener('click', () => {
    const open = !('ptzOpen' in cell.dataset);
    closeCameraPtz();
    if (open) {
      cell.dataset.ptzOpen = '';
      toggle.setAttribute('aria-expanded', 'true');
      armCameraPtzAutoClose();
    }
  });

  const list = document.createElement('div');
  list.className = 'camera-ptz-list';
  for (const preset of cam.presets) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'camera-ptz-btn';
    btn.textContent = preset.label;
    btn.setAttribute('aria-pressed', String(lastCameraPreset.get(cam.id) === preset.slot));
    btn.addEventListener('click', () => {
      armCameraPtzAutoClose();
      gotoCameraPreset(cam.id, preset.slot, btn, list);
    });
    list.appendChild(btn);
  }
  list.addEventListener('scroll', armCameraPtzAutoClose, { passive: true });

  // a tap on the controls must not also show this camera alone or close the list
  box.addEventListener('click', (e) => e.stopPropagation());
  box.append(toggle, list);
  return box;
}

// Closes the open position list of a grid tile; true if there was one.
function closeCameraPtz() {
  clearTimeout(cameraPtzCloseTimer);
  let closed = false;
  for (const cell of qs('camera-grid').querySelectorAll('[data-ptz-open]')) {
    delete cell.dataset.ptzOpen;
    const toggle = cell.querySelector('.camera-ptz-toggle');
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
    closed = true;
  }
  return closed;
}

function armCameraPtzAutoClose() {
  clearTimeout(cameraPtzCloseTimer);
  cameraPtzCloseTimer = setTimeout(closeCameraPtz, CAMERA_PTZ_AUTO_CLOSE_MS);
}

// The camera button bar lies on top of the lower edge of the grid: tiles it
// covers move their label and position buttons up above it (--bar-lift).
function placeCameraOverlays() {
  const bar = qs('camera-toggle-row').parentElement.getBoundingClientRect();
  for (const cell of qs('camera-grid').children) {
    const box = cell.getBoundingClientRect();
    const covered = bar.width > 0 && bar.left < box.right && bar.right > box.left && bar.top < box.bottom;
    const lift = covered ? Math.max(0, box.bottom - bar.top) : 0;
    cell.style.setProperty('--bar-lift', Math.round(lift) + 'px');
  }
}

async function gotoCameraPreset(cameraId, slot, btn, list) {
  if (btn.classList.contains('state-pending')) return;
  btn.classList.add('state-pending');
  btn.classList.remove('state-error');
  const abort = new AbortController();
  const timeout = setTimeout(() => abort.abort(), CAMERA_PTZ_TIMEOUT_MS);
  let ok = false;
  try {
    const res = await fetch(`${API_BASE}/camera_ptz.php`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ camera_id: cameraId, slot }),
      signal: abort.signal,
    });
    const data = await res.json().catch(() => ({}));
    ok = res.ok && !!data.ok;
  } catch (err) {
    // shown as an error below
  } finally {
    clearTimeout(timeout);
    btn.classList.remove('state-pending');
  }
  if (!ok) {
    flashError(btn);
    return;
  }
  lastCameraPreset.set(cameraId, slot);
  for (const other of list.children) other.setAttribute('aria-pressed', String(other === btn));
}

function refreshCameraImage(id, img) {
  img.src = `${API_BASE}/camera_snapshot.php?id=${encodeURIComponent(id)}&_=${Date.now()}`;
}

function stopAllCameraRefreshTimers() {
  for (const timerId of cameraRefreshTimers.values()) clearInterval(timerId);
  cameraRefreshTimers.clear();
}

// ------------------------------------------------------------ calendar --

// Own slow poll loop, deliberately not folded into pollState()/state.php:
// a calendar range query is heavier than a plain entity-state read, and
// appointments/trash dates don't change minute to minute (see calendar.php).
async function fetchCalendar() {
  try {
    const headers = {};
    if (calendarEtag) headers['If-None-Match'] = calendarEtag;
    const res = await fetch(`${API_BASE}/calendar.php`, { headers, cache: 'no-store' });
    if (res.status === 304) return;
    if (!res.ok) throw new Error('http_' + res.status);
    calendarEtag = res.headers.get('ETag');
    applyCalendarData(await res.json());
  } catch (err) {
    // Keep showing the last known events; the next scheduled/visibility fetch retries.
  } finally {
    clearTimeout(calendarPollTimer);
    calendarPollTimer = setTimeout(fetchCalendar, CALENDAR_POLL_MS);
  }
}

function applyCalendarData(data) {
  calendarRotationMs = ((data.display && data.display.rotation_seconds) || 5) * 1000;
  calendarChipMaxChars = (data.display && data.display.max_chars) || CALENDAR_CHIP_MAX_CHARS_FALLBACK;

  const events = Array.isArray(data.events) ? data.events : [];
  const signature = events.map((e) => `${e.uid}:${e.start}`).join('|');
  if (signature === calendarSignature) return; // same events as before — don't reset the rotation mid-cycle

  calendarSignature = signature;
  calendarEvents = events;
  calendarRotationIndex = 0;
  renderCalendarChip();
  startCalendarRotation();
}

function renderCalendarChip() {
  const chip = qs('chip-calendar');
  if (calendarEvents.length === 0) {
    chip.hidden = true;
    return;
  }
  const ev = calendarEvents[calendarRotationIndex % calendarEvents.length];
  chip.hidden = false;
  chip.dataset.source = ev.source;
  // Per-event accent (category color for Müllabfuhr, source color for
  // everything else) — a border, not a background fill, so the chip's dark
  // blurred backdrop keeps doing the legibility work over bright photos.
  chip.style.setProperty('--calendar-accent', ev.color || 'transparent');
  qs('chip-calendar-icon').textContent = ev.icon || '📅';
  qs('chip-calendar-value').textContent = formatCalendarChipText(ev, calendarChipMaxChars);
}

function startCalendarRotation() {
  clearInterval(calendarRotationTimer);
  if (calendarEvents.length <= 1) return; // nothing to rotate through
  calendarRotationTimer = setInterval(() => {
    calendarRotationIndex = (calendarRotationIndex + 1) % calendarEvents.length;
    renderCalendarChip();
  }, calendarRotationMs);
}

// "Heute" / "Morgen" / short weekday — never a raw date, matches how the
// rest of the UI (photo-info, notes) reads at a glance on the tablet.
function formatCalendarDayLabel(startIso) {
  const eventDate = new Date(startIso);
  const now = new Date();
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diffDays = Math.round((startOfDay(eventDate) - startOfDay(now)) / 86400000);
  if (diffDays === 0) return 'Heute';
  if (diffDays === 1) return 'Morgen';
  return eventDate.toLocaleDateString('de-DE', { weekday: 'short' });
}

function formatCalendarChipText(ev, maxChars) {
  const day = formatCalendarDayLabel(ev.start);
  const time = ev.all_day ? '' : ' ' + new Date(ev.start).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  const location = ev.location ? `, ${ev.location}` : '';
  let text = `${day}${time} · ${ev.summary}${location}`;
  if (text.length > maxChars) text = text.slice(0, Math.max(0, maxChars - 1)).trimEnd() + '…';
  return text;
}

function openCalendarOverview() {
  renderCalendarOverview();
  qs('calendar-dialog').hidden = false;
}

function closeCalendarOverview() {
  qs('calendar-dialog').hidden = true;
}

function renderCalendarOverview() {
  const list = qs('calendar-dialog-list');
  list.innerHTML = '';

  if (calendarEvents.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'calendar-empty';
    empty.textContent = 'Keine Termine in den nächsten Tagen.';
    list.appendChild(empty);
    return;
  }

  let currentDay = null;
  for (const ev of calendarEvents) {
    const day = formatCalendarDayLabel(ev.start);
    if (day !== currentDay) {
      currentDay = day;
      const heading = document.createElement('h3');
      heading.className = 'calendar-day-heading';
      heading.textContent = day;
      list.appendChild(heading);
    }

    const row = document.createElement('div');
    row.className = 'calendar-row';
    row.dataset.source = ev.source;
    row.style.setProperty('--calendar-accent', ev.color || 'transparent');

    const time = document.createElement('span');
    time.className = 'calendar-row-time';
    time.textContent = ev.all_day ? 'ganztägig' : new Date(ev.start).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    row.appendChild(time);

    const icon = document.createElement('span');
    icon.className = 'calendar-row-icon';
    icon.textContent = ev.icon || '📅';
    row.appendChild(icon);

    const text = document.createElement('span');
    text.className = 'calendar-row-text';
    // location is server-side-omitted for sources with show_location=false
    // (e.g. Müllabfuhr) — see CalendarDataMapper::normalizeEvents().
    text.textContent = ev.location ? `${ev.summary} · ${ev.location}` : ev.summary;
    row.appendChild(text);

    list.appendChild(row);
  }
}

// ------------------------------------------------------------- helios --

function ensureHeliosLoaded() {
  if (heliosModule) return Promise.resolve(heliosModule);
  if (heliosLoading) return heliosLoading;

  heliosLoading = (async () => {
    const [mod, configRes] = await Promise.all([
      import('./helios/host.js'),
      fetch(`${API_BASE}/helios/config.php`),
    ]);
    const config = await configRes.json();
    mod.init(qs('helios-host'), config);
    heliosModule = mod;
    return mod;
  })();

  return heliosLoading;
}

function resumeHelios() {
  heliosModule?.resume();
}

function pauseHelios() {
  heliosModule?.pause();
}

// --------------------------------------------------------------- init --

document.addEventListener('DOMContentLoaded', () => {
  loadBackgrounds();
  startSlideshowTimer();
  pollState();
  fetchCalendar();
  qs('layer-slideshow').addEventListener('click', (e) => handleSlideshowTap(e.clientX));
  qs('menu-toggle').addEventListener('click', toggleMenu);
  // a tap anywhere else closes an open list of camera positions
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.camera-ptz')) closeCameraPtz();
  });
  window.addEventListener('resize', placeCameraOverlays);
  if ('ResizeObserver' in window) {
    const observer = new ResizeObserver(placeCameraOverlays);
    observer.observe(qs('camera-grid'));
    observer.observe(qs('camera-toggle-row').parentElement);
  }
  qs('archive-open').addEventListener('click', () => openArchive());
  qs('note-center').addEventListener('click', openNoteCenterLink);
  qs('archive-close').addEventListener('click', () => closeArchive());
  qs('btn-' + VISIBILITY_TOGGLE_BUTTON_ID).addEventListener('click', () => executeButton(VISIBILITY_TOGGLE_BUTTON_ID));
  qs('chip-power').addEventListener('click', () => executeButton(MODE_TOGGLE_BUTTON_ID, qs('chip-power')));
  qs('chip-calendar').addEventListener('click', openCalendarOverview);
  qs('calendar-dialog-close').addEventListener('click', closeCalendarOverview);
  qs('calendar-dialog').addEventListener('click', (e) => {
    if (e.target.id === 'calendar-dialog') closeCalendarOverview();
  });
});
