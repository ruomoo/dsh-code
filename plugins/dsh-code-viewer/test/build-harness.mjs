import { build } from 'esbuild'

await build({
  bundle: true,
  format: 'iife',
  target: 'es2022',
  minify: false,
  entryPoints: ['test/react-entry.js'],
  outfile: 'test/react.bundle.js',
})
