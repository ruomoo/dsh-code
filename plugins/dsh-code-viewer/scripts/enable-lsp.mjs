/**
 * Enable the LSP layer a profile needs for Cmd+Click, hover, and references.
 *
 * Idempotent: existing `lsp` entries in the profile patch are left untouched, and
 * the generated stanza points at the language servers installed in that profile.
 *
 * Usage: node scripts/enable-lsp.mjs [profileDir]
 */
import { existsSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Language servers ship as plugin dependencies; older installs may still have
// them in the profile, so both locations are considered.
const pluginDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const roots = [pluginDir, null]   // null is filled with the profile dir below

const profileDir = resolve(process.argv[2] ?? join(homedir(), '.dsh/profiles/desktop'))
const patchFile = join(profileDir, 'cordis.patch.yml')

if (!existsSync(profileDir)) {
  console.error(`profile not found: ${profileDir}`)
  process.exit(1)
}

/** Read the DSH version this profile runs, so the lsp packages match it exactly. */
function hostVersion() {
  try {
    const profile = JSON.parse(readFileSync(join(profileDir, 'package.json'), 'utf8'))
    const deps = { ...profile.dependencies, ...profile.devDependencies }
    const names = ['@deepseek-ai/dsh-lsp', '@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']
    for (const name of names) {
      if (typeof deps[name] === 'string' && /^[0-9]/.test(deps[name])) return deps[name]
    }
  } catch {
    // Fall through to the unknown case.
  }
  return null
}

const current = existsSync(patchFile) ? readFileSync(patchFile, 'utf8') : ''
if (current.includes('"@deepseek-ai/dsh-lsp"') || current.includes("name: '@deepseek-ai/dsh-lsp'")) {
  console.log('lsp entries already present in the profile patch — nothing to do')
  process.exit(0)
}

roots[1] = profileDir
/** Resolve a binary from the plugin first, then the profile. */
function resolveBin(root, name) {
  const candidate = join(root, 'node_modules', '.bin', name)
  return existsSync(candidate) ? candidate : null
}
/** Resolve a file inside a package, plugin first then profile. */
function resolveIn(root, rel) {
  const candidate = join(root, 'node_modules', rel)
  return existsSync(candidate) ? candidate : null
}
const tsBin = roots.map(root => resolveBin(root, 'typescript-language-server')).find(Boolean) ?? null
const tsServer = roots.map(root => resolveIn(root, join('typescript', 'lib', 'tsserver.js'))).find(Boolean) ?? null
const pyBin = roots.map(root => resolveBin(root, 'pyright-langserver')).find(Boolean) ?? null
const hasTs = tsBin !== null
const hasTsServer = tsServer !== null
const hasPy = pyBin !== null

const servers = []
if (hasTs) {
  servers.push(`          typescript:
            command: ${tsBin}
            args:
              - --stdio${hasTsServer ? `
            initializationOptions:
              tsserver:
                path: ${tsServer}` : ''}
            extensionToLanguage:
              ".ts": typescript
              ".tsx": typescriptreact
              ".js": javascript`)
}
if (hasPy) {
  servers.push(`          python:
            command: ${pyBin}
            args:
              - --stdio
            extensionToLanguage:
              ".py": python`)
}

if (servers.length === 0) {
  console.error('no language server found in the profile; install typescript-language-server and/or pyright first')
  process.exit(1)
}

// The lsp packages must match the host exactly; report the command rather than
// pinning a version the plugin cannot know.
const version = hostVersion()
if (!current.includes('"@deepseek-ai/dsh-lsp"') && version !== null) {
  console.log(`lsp packages are missing; install them for this DSH version:\n` +
    `  pnpm add @deepseek-ai/dsh-lsp@${version} @deepseek-ai/dsh-lsp-stdio@${version} @deepseek-ai/dsh-tool-lsp@${version}`)
}

const stanza = `
- insert:
    - id: lsp
      name: "@deepseek-ai/dsh-lsp"
    - id: lsp-stdio
      name: "@deepseek-ai/dsh-lsp-stdio"
      config:
        servers:
${servers.join('\n')}
    - id: lsp-tools
      name: "@deepseek-ai/dsh-tool-lsp"
`

if (existsSync(patchFile)) copyFileSync(patchFile, `${patchFile}.bak`)
const next = `${current.trimEnd()}\n${stanza}`
writeFileSync(patchFile, next)
console.log(`added lsp entries to ${patchFile}`)
console.log('restart DSH to load them')
