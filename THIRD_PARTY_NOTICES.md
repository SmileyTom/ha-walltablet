# Third-party notices

## Helios (scene engine)

- **Files:** `vendor/helios-src/**` (23 TypeScript files, copied verbatim)
- **Project:** [Helios](https://github.com/ReikanYsora/Helios) by ReikanYsora
- **Version / commit:** tag `2026.8.0`, commit
  `583787395dd54e3872db2b12def6ed49406051fd`
- **License:** GNU General Public License v3.0 or later (GPL-3.0-or-later).
  Full text: [`LICENSE-HELIOS-GPL-3.0.txt`](LICENSE-HELIOS-GPL-3.0.txt)
  (identical copy of the `LICENSE` file at the pinned commit).
- **What was taken:** only `scene/*`, the `core/config`, `core/format`,
  `core/render-kit`, `core/time` modules, and `data/weather.ts` +
  `data/weather-resolve.ts` — the complete, unmodified, Home-Assistant-
  independent dependency closure of `scene/helios-engine.ts`. See
  `vendor/helios-src/NOTICE.md` for how that closure was determined and
  the full update procedure.
- **What was NOT taken:** `src/hud/*` (chip/value overlay, reads Home
  Assistant's `hass` object) and `src/helios-card.ts` + `src/card/*` (the
  Lovelace card wrapper, built on Lit). Both are replaced by this
  project's own code (below).
- **Build:** `build-helios/` (this project's own Vite config, not
  upstream's) bundles the vendored files into `public/helios/engine.js`.
  Build-time-only — the runtime container never executes Node.
- **Local-use note:** this is a private, non-redistributed local
  deployment. GPL-3.0's copyleft obligations (source disclosure,
  same-license derivative) are triggered by *conveying/distributing* the
  work, not by private use or modification — see the license text §5/§6.
  If this project is ever shared, published, or deployed for others
  beyond this household's own tablet, re-check those obligations before
  doing so.

## polygon-clipping

- **Used by:** `vendor/helios-src/scene/buildings.ts` (upstream Helios
  code, unmodified), bundled in by `build-helios/` at build time.
- **License:** MIT.
- Not shipped as source in this repo — pulled from npm during the
  build-helios build step only; see `build-helios/package.json`.

## Everything else

All other code in this project (`public/index.html`, `public/app.js`,
`public/styles.css`, `public/helios/host.js`, `public/helios/hud.js`,
every file under `src/`, `config/`, `public/api/`) is original, written
for this project, with no third-party license obligations.
