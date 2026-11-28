import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const resolveHere = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * Build-time-only config. Bundles the vendored, HA-independent Helios
 * scene/core engine (vendor/helios-src) into a single standalone ES
 * module consumed by public/helios/host.js. Re-run `npm run build` here
 * after re-vendoring a newer upstream tag — see vendor/helios-src/NOTICE.
 */
export default defineConfig({
  resolve: {
    // vendor/helios-src is outside build-helios/, so Node's normal upward
    // node_modules walk from buildings.ts never reaches build-helios/node_modules.
    // Point the one external dependency straight at it instead of installing
    // a second copy inside the vendored (pinned, upstream-verbatim) tree.
    alias: {
      // Point straight at the CJS build: its `module.exports = {union, ...}`
      // object-literal shape is exactly what Rollup's commonjs plugin
      // synthesizes named exports from. The package's own ESM build
      // (dist/polygon-clipping.esm.js, what the bare package name resolves
      // to via the "module" field) only re-exports that object as `default`
      // with no named bindings, which breaks buildings.ts's
      // `import * as polygonClipping from 'polygon-clipping'` +
      // `polygonClipping.union(...)` usage (silently becomes undefined).
      'polygon-clipping': resolveHere('node_modules/polygon-clipping/dist/polygon-clipping.cjs.js'),
    },
  },
  build: {
    outDir: '../public/helios',
    emptyOutDir: false,
    sourcemap: false,
    target: 'es2020',
    lib: {
      entry: '../vendor/helios-src/scene/helios-engine.ts',
      formats: ['es'],
      fileName: () => 'engine.js',
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
      },
    },
    minify: 'esbuild',
  },
});
