/** Bundle the browser half into one ESM file the DSH client module loader can run. */
import { build } from 'esbuild'

const shared = {
  bundle: true,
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
