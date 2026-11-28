# Provenance — vendored Helios engine sources

These 23 TypeScript files are copied **verbatim, unmodified** from:

- Project: [Helios](https://github.com/ReikanYsora/Helios) — "Make your energy
  visible, in 2.5D" — a Home Assistant Lovelace card.
- Author: ReikanYsora
- Version tag: `2026.8.0`
- Commit: `583787395dd54e3872db2b12def6ed49406051fd`
- License: GNU GPL-3.0-or-later (see `LICENSE` in this directory, copied
  from the same commit).

## Why only these files

Helios's own architecture separates a framework/Home-Assistant-independent
2.5D scene engine from its Lovelace card wrapper and HUD. This subset —
`scene/*`, the `core/config`, `core/format`, `core/render-kit`, `core/time`
modules it uses, and `data/weather.ts` + `data/weather-resolve.ts` (which
fetch weather directly from the public Open-Meteo API, not from Home
Assistant) — is the complete transitive dependency closure of
`scene/helios-engine.ts`. It was verified by tracing every `import` from
that entry point.

This closure contains **zero** references to Home Assistant's `hass`
object and **zero** imports of `lit`/LitElement — confirmed by grepping the
full closure before vendoring. It needs no adaptation to run outside Home
Assistant.

Deliberately **not** vendored: `src/hud/*` (the chip/value overlay, which
does read `hass` for live energy values) and `src/helios-card.ts` +
`src/card/*` (the Lovelace wrapper). The walltablet project replaces both
with its own minimal, vanilla-JS HUD (`public/helios/hud.js`) and host
(`public/helios/host.js`) that read energy data from this project's own
`/walltablet/api/helios/*` endpoints instead — see
`../../THIRD_PARTY_NOTICES.md` for the full reuse/local-code breakdown.

## Build

`../../build-helios/` bundles `scene/helios-engine.ts` (and everything it
pulls in from this directory) into a single standalone ES module,
`public/helios/engine.js`, via Vite. This is a **build-time-only** step —
the Apache/PHP container never runs Node; only the built `engine.js` is
shipped.

## Updating to a newer Helios version

1. Check the new tag's license is still GPL-3.0-or-later compatible with
   this local, non-redistributed use.
2. Re-run the same dependency trace from `scene/helios-engine.ts` at the
   new tag — the file set may have changed. `build-helios/` has no
   Home-Assistant-specific patches to reapply; if the trace still comes
   back `hass`/`lit`-free, a straight file replace is safe.
3. Replace the files in this directory, update the tag/commit above, and
   re-run `npm run build` (Vite bundles the same files exactly the same
   way regardless of upstream version).
4. Re-check `public/helios/hud.js` against the new `helios_live`/history
   shapes your PHP endpoints emit — it's local code, not upstream's, so it
   only needs updating if the API contract changes.
