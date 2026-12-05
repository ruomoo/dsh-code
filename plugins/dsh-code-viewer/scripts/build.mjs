/** Bundle the browser half into one ESM file the DSH client module loader can run. */
import { build } from 'esbuild'

const shared = {
  bundle: true,
  // A per-build id: UI keys that should reset with every build (like a stored
  // layout width) can embed it instead of being bumped by hand.
  define: { __BUILD_ID__: JSON.stringify(String(Date.now())) },
  format: 'iife',
  target: 'es2022',
  legalComments: 'none',
  logLevel: 'info',
  minify: process.env.MINIFY !== '0',
}

await build({
  ...shared,
  entryPoints: ['src/client/entry.js'],
  outfile: 'dist/client.js',
})
