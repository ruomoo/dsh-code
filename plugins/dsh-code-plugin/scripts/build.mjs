/** Bundle the browser half into one ESM file the DSH client module loader can run. */
import { execFileSync } from 'node:child_process'
import { build } from 'esbuild'

// Guard the p01 language rule before shipping: every locale carries every key.
execFileSync(process.execPath, ['scripts/check-locales.mjs'], { stdio: 'inherit' })

const shared = {
  bundle: true,
  format: 'iife',
  target: 'es2022',
  legalComments: 'none',
  logLevel: 'info',
  // Stylesheets are inlined as strings so the client bundle stays one file.
  loader: { '.css': 'text' },
  minify: process.env.MINIFY !== '0',
}

await build({
  ...shared,
  entryPoints: ['src/client/entry.js'],
  outfile: 'dist/client.js',
})
