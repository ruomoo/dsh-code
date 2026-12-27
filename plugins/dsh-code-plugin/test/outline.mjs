/**
 * Node-only outline smoke test.
 *
 * Bundles the client grammar modules with esbuild (the same way the plugin
 * bundle resolves codemirror-graphql's extensionless imports), then checks the
 * symbol names users see in the outline menu for every grammar family.
 */
import { build } from 'esbuild'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const temporary = await mkdtemp(join(tmpdir(), 'dsh-code-outline-'))
let failed = 0
let passed = 0

/** @param {string} label - what is being checked. @param {boolean} ok - result. @param {string} detail - context. */
function check(label, ok, detail) {
  if (ok) passed += 1
  else { failed += 1; console.log(`FAIL  ${label}  (${detail})`) }
}

try {
  const bundled = await build({
    stdin: {
      contents: [
        "export { languageFor } from './src/client/codemirror.js'",
        "export { outlineOfText } from './src/client/outline.js'",
      ].join('\n'),
      resolveDir: root,
      loader: 'js',
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false,
    loader: { '.css': 'text' },
    logLevel: 'silent',
  })
  const bundlePath = join(temporary, 'outline-bundle.mjs')
  await writeFile(bundlePath, bundled.outputFiles[0].text)
  const { languageFor, outlineOfText } = await import(pathToFileURL(bundlePath).href)

  /** @param {string} relative - example path below examples/. @returns {Promise<object>} outline. */
  const outlineOfExample = async (relative) => {
    const suffix = relative.split('/').pop().split('.').pop().toLowerCase()
    const text = await readFile(join(root, 'examples', relative), 'utf8')
    return outlineOfText(text, languageFor(suffix), suffix)
  }

  /** Examples that must produce each named symbol. */
  const expected = {
    'web/outline.ts': ['Repository', 'Identifier', 'Status', 'RepositoryUtil', 'UserService', 'createService'],
    'web/outline.tsx': ['Props', 'Greeting', 'Counter', 'useCounter'],
    'web/app.jsx': ['Counter', 'count'],
    'web/helper.mjs': ['VERSION', 'clamp', 'greet'],
    'web/style.css': [':root', 'body', '.button:hover', '@media (max-width: 600px)'],
    'web/theme.scss': ['.card', '&__title', '&:hover'],
    'p1b/theme.sass': ['.card'],
    'web/print.less': ['.button', '&:hover'],
    'web/index.html': ['html', 'head', 'body', 'h1'],
    'web/fragment.htm': ['nav', 'ul', 'a'],
    'p1/settings.yaml': ['service', 'database', 'host', 'features'],
    'p1/settings.yml': ['name', 'items', 'id', 'label'],
    'p1/schema.sql': ['users', 'idx_users_email', 'active_users', 'add_one'],
    'p1/query.sql': [],
    'p1b/Main.java': ['Main', 'main', 'NAME', 'Greeter', 'Mode', 'Point'],
    'p1b/Main.kt': [],
    'p1b/hello.c': ['main'],
    'p1b/hello.cpp': ['main'],
    'p1b/main.go': ['main'],
    'p1b/main.rs': ['fib', 'main'],
    'p1b/index.php': ['greet'],
    'p1b/App.vue': ['template', 'script', 'message'],
    'p1b/App.svelte': ['script', 'name', 'h1'],
    'p1b/app.dockerfile': [],
    'p1c/main.zig': ['std', 'main'],
    'p1c/main.nim': ['greet'],
    'p1c/hello.ex': ['Hello', 'greet'],
    'p1c/doc.mdx': ['Hello MDX'],
    'p1c/main.hcl': ['service "web"', 'port', 'retries'],
    'p1c/main.tf': ['resource "aws_s3_bucket" "demo"', 'bucket'],
    'p1c/shader.wgsl': ['main'],
    'p1c/config.json5': ['name', 'port', 'features'],
    'p1c/config.json': ['name', 'version', 'scripts', 'build', 'test', 'features'],
    'p1c/sample.xml': ['project', 'target', 'compile'],
    'p1c/build.bat': ['BUILD_DIR', 'greet'],
    'p1c/page.astro': ['h1', 'p'],
    'plain/Makefile': ['APP', 'build', 'test', 'clean'],
    'plain/build.mk': ['CC', 'CFLAGS', 'hello'],
    'python/service.py': ['BillingError', 'BillingService', 'charge', 'summary'],
  }

  for (const [file, names] of Object.entries(expected)) {
    const items = await outlineOfExample(file)
    if (names.length === 0) {
      check(`${file} has no outline yet`, items.length === 0, items.map(item => item.name).join(', '))
      continue
    }
    const namesInOutline = new Set(items.map(item => item.name))
    for (const name of names) check(`${file} includes ${name}`, namesInOutline.has(name), [...namesInOutline].join(', ').slice(0, 240))
  }

  // Unnamed function expressions used to be reported under their parameter
  // identifier; the C++ variable-init false positive is the same class of bug.
  const cpp = await outlineOfExample('p1b/hello.cpp')
  check('C++ variable initializer is not a function', cpp.length === 1 && cpp[0].name === 'main', JSON.stringify(cpp))
  const tsx = await outlineOfExample('web/outline.tsx')
  check('TS arrow parameter is not an outline symbol', !tsx.some(item => item.name === 'repo'), JSON.stringify(tsx.map(item => item.name)))

  // Markdown headings are structural symbols; depth follows heading level.
  const markdown = '# Top\n\n## Section\n\n### Sub\n'
  const headings = outlineOfText(markdown, languageFor('md'), 'md')
  check('Markdown headings are outlined', headings.length === 3 && headings.every(item => item.kind === 'heading'), JSON.stringify(headings))
  check('Markdown heading depth follows level', headings.map(item => item.depth).join(',') === '0,1,2', JSON.stringify(headings.map(item => [item.name, item.depth])))

  // StreamLanguage languages have no syntax tree, but must not throw when an
  // outline or breadcrumb is requested for them.
  const shell = outlineOfText('demo() { echo hi; }\n', languageFor('sh'), 'sh')
  check('StreamLanguage outline is empty, not an error', Array.isArray(shell) && shell.length === 0, String(shell))

  console.log(`${passed}/${passed + failed} outline checks passed`)
  if (failed > 0) process.exitCode = 1
} finally {
  await rm(temporary, { recursive: true, force: true })
}
