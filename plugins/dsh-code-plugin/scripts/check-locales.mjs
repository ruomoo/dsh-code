/**
 * Fail the build when the plugin's locale dictionaries drift apart.
 *
 * Every locale must carry exactly the same keys as `en`; a missing key would
 * silently fall back to English at runtime, which the p01 language rules forbid.
 */
import { readFileSync } from 'node:fs'

const SOURCE = new URL('../src/client/plugin.jsx', import.meta.url)
const LOCALES = ['en', 'zh', 'de', 'es', 'fr', 'ja', 'pt', 'ru']

const text = readFileSync(SOURCE, 'utf8')

/** @param {string} name - dictionary constant name. @returns {string[]} its keys. */
function keysOf(name) {
  const block = new RegExp(`^const ${name} = \\{([\\s\\S]*?)^\\}`, 'm').exec(text)
  if (block === null) throw new Error(`locale dictionary "${name}" not found`)
  return [...block[1].matchAll(/^ {2}([A-Za-z0-9_]+):/gm)].map(match => match[1])
}

const reference = keysOf('en')
const problems = []
for (const locale of LOCALES) {
  const keys = keysOf(locale)
  const missing = reference.filter(key => !keys.includes(key))
  const extra = keys.filter(key => !reference.includes(key))
  if (missing.length > 0) problems.push(`${locale}: missing ${missing.join(', ')}`)
  if (extra.length > 0) problems.push(`${locale}: unexpected ${extra.join(', ')}`)
  if (new Set(keys).size !== keys.length) problems.push(`${locale}: duplicate keys`)
}

if (problems.length > 0) {
  console.error('locale dictionaries disagree:\n', problems.join('\n'))
  process.exit(1)
}
console.log(`locales ok: ${LOCALES.length} dictionaries × ${reference.length} keys`)
