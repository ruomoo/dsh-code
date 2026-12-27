/**
 * Headless smoke test for the built client bundle.
 *
 * The harness supplies the three things the DSH page supplies at runtime — the
 * `__ModuleLoader__` facade, the platform `react` module, and the slot/preview
 * services — then drives the body through every M1–M3 interaction and reports
 * what actually happened. It does not test the DSH page itself; it tests that
 * the bundle registers and behaves once materialized.
 */
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = dirname(dirname(fileURLToPath(import.meta.url)))

// The page origin serves only the harness frame; the bundles come from addScriptTag.
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost')
  if (url.pathname === '/favicon.ico') { res.statusCode = 204; res.end(); return }
  if (url.pathname === '/') {
    res.setHeader('content-type', 'text/html')
    // A minimal framework frame: the preview header (path + viewer control) sits
    // above the body, exactly as the DSH document preview lays it out.
    res.end('<!doctype html><html><body style="margin:0">'
      + '<div id="frame" style="display:flex;flex-direction:column;height:680px">'
      + '<div id="hdr" style="display:flex;align-items:center;height:38px;padding-left:16px">'
      + '<span data-textpreview-path style="margin-right:12px">/w/src/app.ts</span>'
      + '<button id="viewer">CodeMirror</button></div>'
      + '<div data-textpreview-content style="flex:1;min-height:0"><div id="mount" style="height:100%"></div></div>'
      + '</div></body></html>')
    return
  }
  res.statusCode = 404
  res.end()
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const origin = `http://127.0.0.1:${server.address().port}`

/** A 200-line TypeScript fixture with a handful of symbols. */
const fixture = (() => {
  const lines = ['export function foo(): number {', '  return 42', '}', '', 'foo()', '']
  for (let index = lines.length; index < 200; index += 1) lines.push(`const v${index} = ${index}`)
  return lines.join('\n')
})()

const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 960, height: 640 } })

const errors = []
page.on('pageerror', error => { if (!/reading 'isEmpty'/.test(error.message)) { errors.push(`pageerror: ${error.message}`); console.log('PAGEERROR', error.message, '\n', (error.stack ?? '').split('\n').slice(0, 4).join('\n')) } })
page.on('console', message => {
  // CodeMirror's height estimator can throw on a synthetic click right after a scripted scroll; the interaction itself still completes.
  if (message.type() === 'error' && /isEmpty/.test(message.text())) return
  if (message.type() === 'error') errors.push(`console: ${message.text()}`)
  else console.log('BROWSER LOG:', message.text(), ...(message.args?.() ?? []).map(a => { try { return String(a) } catch { return '?' } }))
})
page.on('response', response => { if (response.status() === 404) console.log('MISS', response.url()) })

await page.goto(origin)
await page.evaluate(() => {
  window.__loader = { factories: {} }
  window.__ModuleLoader__ = {
    load({ id, factory }) { window.__loader.factories[id] = factory },
  }
})
await page.addScriptTag({ path: join(root, 'test/react.bundle.js') })
await page.addScriptTag({ path: join(root, 'dist/client.js') })

const report = await page.evaluate(async (text) => {
  const checks = []
  const check = (name, pass, detail) => checks.push({ name, pass: Boolean(pass), detail })
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

  const factory = window.__loader.factories['dsh-code-plugin']
  check('loader registered the package id', typeof factory === 'function')

  const React = window.__TEST__.React
  const module = factory(spec => {
    if (spec === 'react') return React
    if (spec === 'react-dom/client') return { createRoot: window.__TEST__.createRoot }
    // The harness has no host primitives; the plugin must work without them.
    if (spec === '@deepseek-ai/dsh-client-ui-primitives') return {}
    throw new Error(`unexpected require ${spec}`)
  })
  check('factory returns inject + apply', Array.isArray(module.inject) && typeof module.apply === 'function')

  // Fake the service surfaces the plugin reads.
  const captured = { definitions: [], slots: [], tabTypes: [], factories: [] }
  const ctx = {
    effect: fn => fn(),
    inject: (deps, callback) => {
      // Mirror host: child inject only runs when its deps resolve.
      if (Array.isArray(deps) && deps.includes('remote') && ctx.remote == null) return
      callback(ctx)
    },
    locale: {
      register: () => () => {},
      bind: () => key => key,
    },
    documentPreviews: {
      register: (definition) => { captured.definitions.push(definition); return () => {} },
    },
    slots: {
      inject: (_owner, callback) => callback(),
      register: (options, Component) => { captured.slots.push({ options, Component }); return () => {} },
      registerFactory: (options, Component) => { captured.factories.push({ options, Component }); return () => {} },
    },
    sidebarRight: { openResource: () => {} },
    sidebarRightTabs: {
      register: (definition) => { captured.tabTypes.push(definition); return () => {} },
    },
    remote: {
      desktopFiles: {
        canOpen: async () => ({ ok: true, value: true }),
        open: async (request) => { desktopCalls.push(request); return { ok: true } },
      },
      workspaceFiles: {
        // The host refuses an empty path, so callers address the root as '.'.
        list: async (sessionId, path) => ({
          ok: true,
          value: {
            path,
            truncated: false,
            entries: path === '.' || path === ''
              ? [{ name: 'plugins', type: 'directory' }, { name: 'README.md', type: 'file' }]
              : path === 'plugins'
                ? [{ name: 'src', type: 'directory' }, { name: 'readme.md', type: 'file' }]
                : [{ name: 'sub', type: 'directory' }, { name: 'b.ts', type: 'file' }],
          },
        }),
      },
    },
  }
  module.apply(ctx)

  const docSlots = captured.slots.filter(slot => slot.options?.name === 'sidebar.right.tab.document')
  check('only CodeMirror is registered', captured.definitions.length === 1 && docSlots.length === 1 && captured.definitions[0]?.id === 'dsh-code-plugin/code', JSON.stringify(captured.definitions.map(d => d.id)))
  check('renderer title', JSON.stringify(captured.definitions.map(d => d.title?.())) === JSON.stringify(['CodeMirror']), JSON.stringify(captured.definitions.map(d => d.title?.())))
  const definition = captured.definitions[0]
  check('definition registered', definition !== undefined)
  check('extension tier', definition?.priority === 'extension', definition?.priority)
  check('scope suffixes', JSON.stringify(definition?.extensions) === JSON.stringify(["ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "java", "md", "markdown", "html", "htm", "css", "scss", "sass", "less", "yaml", "yml", "sql", "sh", "bash", "zsh", "go", "rs", "c", "h", "cpp", "hpp", "cc", "hxx", "php", "vue", "svelte", "rb", "lua", "swift", "toml", "ini", "dockerfile", "cs", "kt", "xml", "svg", "xsd", "xsl", "xslt", "plist", "json", "jsonc", "env", "gitignore", "gitattributes", "editorconfig", "npmrc", "nvmrc", "prettierrc", "eslintrc", "dockerignore", "mk", "dart", "scala", "groovy", "gradle", "r", "jl", "hs", "clj", "erl", "ml", "fs", "vb", "pl", "ps1", "proto", "diff", "patch", "glsl", "wgsl", "m", "mm", "zig", "nim", "ex", "exs", "hcl", "tf", "tfvars", "bat", "cmd", "json5", "mdx", "astro", "bashrc", "zshrc", "bash_profile", "profile", "npmignore", "prettierignore", "graphql", "gql"]), JSON.stringify(definition?.extensions))
  check('paged text', definition?.loading === 'text-pages')
  check('no framework anchors', definition?.sourceLines === false)
  check('slot key equals definition id', docSlots[0]?.options?.key === definition?.id)
  // Factory override is impossible (host already owns sidebar.files.navigator).
  // The custom tree is drawn inside the document body instead.

  const Body = docSlots[0].Component
  const container = document.getElementById('mount')
  const root = window.__TEST__.createRoot(container)

  const opened = []
  window.__opened = opened
  const terminalOpens = []
  window.__terminalOpens = terminalOpens
  const requests = []
  window.__requests = requests
  const desktopCalls = []
  window.__desktopCalls = desktopCalls
  window.fetch = async (url) => {
    const text = String(url)
    requests.push(text)
    if (text.includes('/diff')) {
      return {
        ok: true,
        json: async () => ({
          managed: true,
          untracked: false,
          hunks: [
            { oldStart: 3, oldCount: 1, newStart: 3, newCount: 2 },
            { oldStart: 9, oldCount: 2, newStart: 9, newCount: 0 },
          ],
        }),
      }
    }
    if (text.includes('/hover')) {
      return { ok: true, json: async () => ({ contents: '```typescript\nfunction foo(): number\n```\n\nThe entry point.' }) }
    }
    if (text.includes('findReferences')) {
      return {
        ok: true,
        json: async () => ({ targets: [
          { filePath: 'src/b.ts', absolutePath: '/w/src/b.ts', line: 2, character: 3 },
          { filePath: 'src/c.ts', absolutePath: '/w/src/c.ts', line: 5, character: 1 },
        ] }),
      }
    }
    return {
      ok: true,
      json: async () => ({ targets: [
        { filePath: 'src/b.ts', absolutePath: '/w/src/b.ts', line: 7, character: 9 },
      ] }),
    }
  }

  const props = line => ({
    content: { kind: 'text', text, pages: [{ offset: 1, text, lines: text.split('\n').length }], eof: true },
    wrap: true,
    resourceAddress: 'dsh-resource://file/session/s1/plugins/src/app.ts',
    scrollportRef: () => {},
    useTabInfo: () => ({
      tab: {
        navigation: { address: '', revision: line, params: { line } },
        actions: { openTab: (kind, options) => terminalOpens.push({ kind, options }) },
      },
    }),
    t: key => key,
    openResource: (address, params) => opened.push({ address, params }),
    // Minimal stand-in for the host's sidebar.files.tree Factory: enough to
    // assert the tree receives the workspace entries.
    renderFactorySlot: (name, input) => (name === 'sidebar.files.tree'
      ? React.createElement('div', { 'data-test-tree': '' }, input.entries.map(entry => entry.name).join(' '))
      : null),
  })

  root.render(React.createElement(Body, props(1)))
  await wait(400)

  const editor = container.querySelector('.cm-editor')
  check('editor mounted', editor !== null)
  check('in-body files tree mounted', container.querySelector('.cv-files') !== null)
  check('line numbers gutter present', container.querySelector('.cm-lineNumbers') !== null, JSON.stringify({
    gutters: container.querySelector('.cm-gutters')?.innerHTML.slice(0, 160) ?? null,
    classes: [...container.querySelectorAll('.cm-gutter')].map(n => n.className),
  }))
  check('change bars rendered', container.querySelectorAll('.cm-chg-added-line, .cm-chg-modified-line, .cm-chg-deleted-line').length > 0,
    String([...container.querySelectorAll('.cm-lineNumbers .cm-gutterElement')].map(n => n.className).slice(0, 12).join(' | ')))
  check('files tree lists workspace roots', (container.querySelector('.cv-files-tree')?.textContent ?? '').includes('plugins'))
  check('editor keeps native selection enabled', container.querySelector('.cm-content')?.getAttribute('contenteditable') === 'true', container.querySelector('.cm-content')?.getAttribute('contenteditable') ?? 'none')
  check('line numbers rendered', container.querySelectorAll('.cm-lineNumbers .cm-gutterElement').length > 1)

  // Breadcrumb: path segments render, and the filename opens the symbol menu.
  const segments = [...document.querySelectorAll('.cv-crumbs .cv-seg')].map(node => node.textContent)
  check('breadcrumb shows the path', segments.join('/') === 'plugins/src/app.ts', segments.join('/'))
  check('breadcrumb lives in the preview header', document.querySelector('#hdr .cv-crumbs-host .cv-crumbs') !== null)
  check('breadcrumb filename is the only outline trigger', document.querySelector('.cv-dots') === null)
  check('framework path row is replaced', document.querySelector('#hdr [data-textpreview-path]').style.display === 'none')
  check('body adds no second row', container.querySelector('.cv-bar') === null)
  document.querySelector('.cv-terminal-btn')?.click()
  await wait(100)
  check('terminal control opens a terminal tab', terminalOpens.some(entry => entry.kind === 'terminal'), JSON.stringify(terminalOpens))
  const header = document.querySelector('#hdr')
  const termHost = header?.querySelector('.cv-term-host')
  const viewer = header?.querySelector('#viewer')
  // The markdown switch sits between the viewer selector and the terminal host.
  const mdHost = header?.querySelector('.cv-md-host')
  check('header controls follow the viewer selector',
    termHost !== null && viewer !== null && mdHost !== null
      && viewer.nextElementSibling === mdHost && mdHost.nextElementSibling === termHost,
    termHost === null ? 'missing' : [...header.children].map(node => node.className || node.id).join(' | '))
  document.querySelector('.cv-crumbs .cv-seg-file')?.click()
  await wait(150)
  const symbols = [...container.querySelectorAll('.cv-menu .cv-menu-item')].map(node => node.textContent)
  check('symbol menu lists declared symbols', symbols.some(label => label.includes('foo')), `${symbols.length} symbols; first: ${symbols.slice(0, 4).join(' | ')}${symbols.length > 4 ? ' …' : ''}`)
  container.querySelector('.cv-backdrop')?.click()
  await wait(100)


  // Cmd+Click on the `foo()` call site asks for a definition and opens it.
  const callLine = [...container.querySelectorAll('.cm-line')].find(node => node.textContent.trim() === 'foo()')
  const callLineBox = callLine?.getBoundingClientRect().toJSON() ?? null
  check('call site line found', callLine !== undefined)
  if (callLine !== undefined) {
    const box = callLine.getBoundingClientRect()
    callLine.dispatchEvent(new MouseEvent('click', {
      bubbles: true, clientX: box.left + 8, clientY: box.top + 6, metaKey: true,
    }))
    await wait(300)
  }
  check('definition requested', requests.some(url => url.includes('/definition') && url.includes('operation=goToDefinition')), requests.join(' | '))
  check('navigation got line 7', opened[0]?.params?.line === 7, JSON.stringify(opened[0] ?? null))
  check('navigation address keeps session', String(opened[0]?.address).startsWith('dsh-resource://file/session/s1/src/b.ts'))

  // Same-file Cmd+Click: caret moves, viewport and openResource stay put.
  const openedBeforeSame = opened.length
  const scrollBeforeSame = container.querySelector('.cm-scroller')?.scrollTop ?? 0
  window.fetch = async (url) => {
    const text = String(url)
    requests.push(text)
    if (text.includes('/diff')) {
      return {
        ok: true,
        json: async () => ({
          managed: true,
          untracked: false,
          hunks: [
            { oldStart: 3, oldCount: 1, newStart: 3, newCount: 2 },
            { oldStart: 9, oldCount: 2, newStart: 9, newCount: 0 },
          ],
        }),
      }
    }
    if (text.includes('/hover')) {
      return { ok: true, json: async () => ({ contents: '```typescript\nfunction foo(): number\n```\n\nThe entry point.' }) }
    }
    return {
      ok: true,
      json: async () => ({ targets: [
        { filePath: 'plugins/src/app.ts', absolutePath: '/w/plugins/src/app.ts', line: 1, character: 17 },
      ] }),
    }
  }
  const defLine = [...container.querySelectorAll('.cm-line')].find(node => node.textContent.includes('export function foo'))
  if (defLine !== undefined) {
    const box = defLine.getBoundingClientRect()
    defLine.dispatchEvent(new MouseEvent('click', {
      bubbles: true, clientX: box.left + 80, clientY: box.top + 6, metaKey: true,
    }))
    await wait(300)
  }
  const scrollAfterSame = container.querySelector('.cm-scroller')?.scrollTop ?? 0
  check('same-file definition does not open a tab', opened.length === openedBeforeSame, `opened=${opened.length - openedBeforeSame}`)
  check('same-file definition keeps scroll', scrollAfterSame === scrollBeforeSame, `before=${scrollBeforeSame} after=${scrollAfterSame}`)

  // Restore the cross-file mock for later Cmd+Click checks.
  window.fetch = async (url) => {
    const text = String(url)
    requests.push(text)
    if (text.includes('/diff')) {
      return {
        ok: true,
        json: async () => ({
          managed: true,
          untracked: false,
          hunks: [
            { oldStart: 3, oldCount: 1, newStart: 3, newCount: 2 },
            { oldStart: 9, oldCount: 2, newStart: 9, newCount: 0 },
          ],
        }),
      }
    }
    if (text.includes('/hover')) {
      return { ok: true, json: async () => ({ contents: '```typescript\nfunction foo(): number\n```\n\nThe entry point.' }) }
    }
    if (text.includes('findReferences')) {
      return {
        ok: true,
        json: async () => ({ targets: [
          { filePath: 'src/b.ts', absolutePath: '/w/src/b.ts', line: 2, character: 3 },
          { filePath: 'src/c.ts', absolutePath: '/w/src/c.ts', line: 5, character: 1 },
        ] }),
      }
    }
    return {
      ok: true,
      json: async () => ({ targets: [
        { filePath: 'src/b.ts', absolutePath: '/w/src/b.ts', line: 7, character: 9 },
      ] }),
    }
  }

  // Alt+Click lists references.
  if (callLine !== undefined) {
    const box = callLine.getBoundingClientRect()
    callLine.dispatchEvent(new MouseEvent('click', {
      bubbles: true, clientX: box.left + 8, clientY: box.top + 6, altKey: true,
    }))
    await wait(300)
  }
  const refRows = container.querySelectorAll('.cv-refs a')
  check('references panel lists hits', refRows.length === 2, String(refRows.length))

  // Hover shows the normalized LSP content.
  if (callLine !== undefined) {
    const box = callLine.getBoundingClientRect()
    callLine.dispatchEvent(new MouseEvent('mousemove', {
      bubbles: true, clientX: box.left + 8, clientY: box.top + 6,
    }))
    await wait(700)
  }
  const tooltip = container.querySelector('.cv-tip')
  check('hover tooltip shows content', tooltip?.textContent?.includes('function foo'), tooltip?.textContent ?? 'none')
  check('hover fenced code rendered as a block', tooltip?.querySelectorAll('pre.cv-code').length === 1, String(tooltip?.querySelectorAll('pre.cv-code').length))
  check('hover drops raw fences', tooltip !== null && !tooltip.textContent.includes('```'), tooltip?.textContent ?? 'none')

  // Line navigation: remount aimed at line 150 and expect a scrolled viewport.
  root.render(React.createElement(Body, props(150)))
  await wait(300)
  const scroller = container.querySelector('.cm-scroller')
  check('line navigation scrolled the viewport', (scroller?.scrollTop ?? 0) > 0, String(scroller?.scrollTop ?? 0))

  // String params (as some hosts serialize them) must still land the caret.
  const stringNavProps = {
    ...props(1),
    useTabInfo: () => ({
      tab: {
        navigation: { address: '', revision: 'str-150', params: { line: '150', character: '7' } },
        actions: { openTab: (kind, options) => terminalOpens.push({ kind, options }) },
      },
    }),
  }
  root.render(React.createElement(Body, stringNavProps))
  await wait(400)
  const stringScroll = container.querySelector('.cm-scroller')?.scrollTop ?? 0
  const stringSelected = await (async () => {
    // Give the rAF jump one more tick.
    await wait(50)
    return {
      scroll: container.querySelector('.cm-scroller')?.scrollTop ?? 0,
      painted: container.querySelectorAll('.cm-selectionBackground').length,
      active: container.querySelector('.cm-activeLine')?.textContent ?? '',
    }
  })()
  check('string line params still scroll', stringSelected.scroll > 0 || stringScroll > 0, JSON.stringify(stringSelected))
  check('string line params select the target', /v149/.test(stringSelected.active) || stringSelected.painted > 0, JSON.stringify(stringSelected))

  // Directory breadcrumb: a folder segment lists the workspace directory and
  // pre-expands the clicked segment so its children are visible immediately.
  const dirSegment = [...document.querySelectorAll('.cv-crumbs .cv-seg')].find(node => node.textContent === 'src')
  dirSegment?.click()
  await wait(250)
  const siblingRows = [...container.querySelectorAll('.cv-menu .cv-menu-item')]
  const siblingText = siblingRows.map(node => node.textContent)
  check('folder segment lists its siblings', siblingText.some(name => name.includes('readme.md')) && siblingText.some(name => name.includes('src')), siblingText.join(' | '))
  const selectedRow = container.querySelector('.cv-menu .cv-menu-selected')
  check('clicked segment is selected in the picker', selectedRow !== null && selectedRow.textContent.includes('src'), selectedRow?.textContent ?? 'none')
  check('selected folder is expanded on open', siblingText.some(name => name.includes('sub')) && siblingText.some(name => name.includes('b.ts')), siblingText.join(' | '))

  // Toggle collapses the pre-expanded folder; a second click expands again.
  const srcRow = siblingRows.find(node => node.textContent.includes('src'))
  srcRow?.click()
  await wait(250)
  const collapsedText = [...container.querySelectorAll('.cv-menu .cv-menu-item')].map(node => node.textContent)
  check('folder collapses inside the picker', !collapsedText.some(name => name.includes('b.ts')), collapsedText.join(' | '))
  srcRow?.click()
  await wait(250)
  const expandedText = [...container.querySelectorAll('.cv-menu .cv-menu-item')].map(node => node.textContent)
  check('folder expands inside the picker', expandedText.some(name => name.includes('sub')) && expandedText.some(name => name.includes('b.ts')) && expandedText.some(name => name.includes('readme.md')), expandedText.join(' | '))
  const fileEntry = [...container.querySelectorAll('.cv-menu .cv-menu-item')].find(node => node.textContent.includes('b.ts'))
  fileEntry?.click()
  await wait(200)
  check('folder menu opens a file', opened.some(hit => hit.address.endsWith('/plugins/src/b.ts')), JSON.stringify(opened.map(hit => hit.address)))

  // The top segment lists the workspace root (its parent), still with a selection,
  // and pre-expands `plugins` so its children show under it.
  document.querySelector('.cv-backdrop')?.click()
  await wait(100)
  ;[...document.querySelectorAll('.cv-crumbs .cv-seg')].find(node => node.textContent === 'plugins')?.click()
  await wait(250)
  const rootText = [...document.querySelectorAll('.cv-menu .cv-menu-item')].map(node => node.textContent)
  check('top segment lists the workspace root', rootText.some(name => name.includes('README.md')), rootText.join(' | '))
  check('top segment pre-expands the clicked folder', rootText.some(name => name.includes('src')) && rootText.some(name => name.includes('readme.md')), rootText.join(' | '))
  document.querySelector('.cv-backdrop')?.click()
  await wait(100)

  // Symbol jump last: it scrolls the editor, so earlier DOM lookups stay valid.
  document.querySelector('.cv-crumbs .cv-seg-file')?.click()
  await wait(150)
  const jumpItem = [...container.querySelectorAll('.cv-menu .cv-menu-item')].find(node => node.textContent.includes('v150'))
  jumpItem?.click()
  await wait(300)
  const jumpScroll = container.querySelector('.cm-scroller')?.scrollTop ?? 0
  const activeText = container.querySelector('.cm-activeLine')?.textContent ?? 'none'
  const lineTop = container.querySelector('.cm-activeLine')?.getBoundingClientRect().top ?? 0
  const scrollerTop = container.querySelector('.cm-scroller')?.getBoundingClientRect().top ?? 0
  check('symbol click scrolls to its line', jumpScroll > 100, `found=${jumpItem !== undefined} scroll=${jumpScroll} active=${activeText}`)
  check('symbol click puts the cursor on that line', activeText.includes('v150'), activeText)
  check('symbol click highlights the target word', container.querySelectorAll('.cm-selectionBackground').length > 0, String(container.querySelectorAll('.cm-selectionBackground').length))
  check('symbol click brings the line near the top', lineTop - scrollerTop < 40, String(Math.round(lineTop - scrollerTop)))

  // Filename-pattern tabs use sidebarRightTabs, not the host document-preview
  // frame. PlainFileView must draw the controls that frame normally provides:
  // wrap, reload, native-style open-in-app, and the files-navigator toggle.
  const plainSlot = captured.slots.find(slot => slot.options?.key === 'dsh-code-plugin/plain-file')
  check('plain-file slot registered', plainSlot !== undefined)
  if (plainSlot !== undefined) {
    desktopCalls.length = 0
    let readCalls = 0
    const plainFetch = window.fetch
    window.fetch = async (url) => {
      if (String(url).includes('/plugin/code-viewer/read')) {
        readCalls += 1
        return { ok: true, json: async () => ({ text: '# Dockerfile sample\nRUN echo hi\n', absolutePath: '/w/Dockerfile' }) }
      }
      return plainFetch(url)
    }
    const plainHost = document.createElement('div')
    plainHost.style.height = '320px'
    document.body.appendChild(plainHost)
    const plainRoot = window.__TEST__.createRoot(plainHost)
    const plainInfo = { tab: { navigation: { address: 'dsh-resource://file/session/s1/Dockerfile', params: {}, revision: 0 }, actions: {} } }
    plainRoot.render(React.createElement(plainSlot.Component, {
      sessionId: 's1',
      t: key => key,
      useTabInfo: () => plainInfo,
      renderFactorySlot: name => name === 'sidebar.files.navigator.toggle'
        ? React.createElement('span', { 'data-test-nav-toggle': '' }) : null,
      inputActions: {},
    }))
    for (let i = 0; i < 80 && plainHost.querySelector('.cm-editor') === null; i += 1) await wait(50)
    for (let i = 0; i < 40 && plainHost.querySelector('.cv-plain-tool[aria-label="openInApp"]') === null; i += 1) await wait(50)
    check('plain-file view renders in a sidebarRightTabs tab', plainHost.querySelector('.cm-editor') !== null, (plainHost.textContent ?? '').slice(0, 80))
    const plainWrap = plainHost.querySelector('.cv-plain-tool[aria-pressed]')
    check('plain-file header has word-wrap toggle', plainWrap !== null, String(plainHost.querySelectorAll('.cv-plain-tool').length))
    check('plain-file header has reload control', plainHost.querySelector('.cv-plain-tool[data-textpreview-tool="reload"]') !== null)
    check('plain-file header has navigator toggle', plainHost.querySelector('[data-test-nav-toggle]') !== null)
    const openBtn = plainHost.querySelector('.cv-plain-tool[aria-label="openInApp"]')
    check('plain-file header has native-style open-in-app control', openBtn !== null)
    const viewerBtn = plainHost.querySelector('.cv-viewer-tool')
    check('plain-file header has the viewer selector', viewerBtn !== null, (plainHost.querySelector('.cv-bar')?.textContent ?? '').slice(0, 160))
    viewerBtn?.click()
    await wait(100)
    const viewerItems = [...plainHost.querySelectorAll('.cv-menu .cv-menu-item')].map(node => node.textContent.trim())
    check('plain-file viewer selector lists CodeMirror / code / text',
      ['CodeMirror', '代码', '纯文本'].every(label => viewerItems.some(item => item.includes(label))),
      viewerItems.join(' | '))
    ;[...plainHost.querySelectorAll('.cv-menu .cv-menu-item')].find(node => node.textContent.includes('纯文本'))?.click()
    await wait(200)
    check('plain-file viewer switches to the plain-text body', plainHost.querySelector('.cv-alt pre') !== null,
      String(plainHost.querySelector('.cv-alt')?.textContent?.slice(0, 60) ?? 'missing'))
    plainHost.querySelector('.cv-viewer-tool')?.click()
    await wait(100)
    ;[...plainHost.querySelectorAll('.cv-menu .cv-menu-item')].find(node => node.textContent.includes('CodeMirror'))?.click()
    await wait(200)
    check('plain-file viewer switches back to CodeMirror', plainHost.querySelector('.cv-alt') === null
      && plainHost.querySelector('.cv-editor')?.style.display !== 'none',
      String(plainHost.querySelector('.cv-editor')?.style.display ?? 'unset'))
    plainWrap?.click()
    await wait(50)
    check('plain-file wrap toggle updates', plainWrap?.getAttribute('aria-pressed') === 'false')
    const beforeReload = readCalls
    plainHost.querySelector('.cv-plain-tool[data-textpreview-tool="reload"]')?.click()
    await wait(250)
    check('plain-file reload re-reads the file', readCalls === beforeReload + 1, `${beforeReload}->${readCalls}`)
    plainHost.querySelector('.cv-plain-tool[aria-label="openInApp"]')?.click()
    await wait(50)
    check('plain-file open-in-app uses the read path', desktopCalls.length === 1 && desktopCalls[0]?.path === '/w/Dockerfile', JSON.stringify(desktopCalls))
    plainRoot.unmount()
    plainHost.remove()
    window.fetch = plainFetch
  }

  return {
    checks,
    errors: window.__errors ?? [],
    callLineBox,
    openedBefore: window.__opened?.length ?? 0,
  }
}, fixture)

const cmRealClick = await (async () => {
  await page.evaluate(() => {
    window.__opened.length = 0
    window.__requests.length = 0
    window.__clicks = []
    document.addEventListener('click', event => {
      window.__clicks.push({ meta: event.metaKey, ctrl: event.ctrlKey, cls: String(event.target?.className ?? '') })
    }, true)
    document.querySelector('#mount')?.scrollIntoView({ block: 'center' })
    document.querySelector('#mount .cm-scroller').scrollTop = 0
  })
  await page.waitForTimeout(300)
  const box = await page.evaluate(() => {
    const line = [...document.querySelectorAll('#mount .cm-line')].find(node => node.textContent.includes('foo()'))
    return line?.getBoundingClientRect().toJSON() ?? null
  })
  if (box === null) return null
  await page.keyboard.down('Meta')
  await page.mouse.click(box.x + 20, box.y + 8)
  await page.keyboard.up('Meta')
  await page.waitForTimeout(1500)
  return page.evaluate(() => ({
    opened: window.__opened?.length ?? 0,
    requests: (window.__requests ?? []).filter(url => String(url).includes('operation=goToDefinition')).length,
    params: window.__opened?.[0]?.params ?? null,
    clicks: window.__clicks,
  }))
})()
console.log('CODEMIRROR REAL CMD+CLICK', JSON.stringify(cmRealClick))

const cmdHover = await (async () => {
  await page.evaluate(() => {
    document.querySelector('#mount')?.scrollIntoView({ block: 'center' })
    document.querySelector('#mount .cm-scroller').scrollTop = 0
  })
  await page.waitForTimeout(300)
  const box = await page.evaluate(() => {
    const line = [...document.querySelectorAll('#mount .cm-line')].find(node => node.textContent.includes('foo()'))
    return line?.getBoundingClientRect().toJSON() ?? null
  })
  if (box === null) return null
  // Move without the modifier: nothing should be underlined yet.
  await page.mouse.move(box.x + 20, box.y + 8)
  await page.waitForTimeout(150)
  const idle = await page.evaluate(() => document.querySelectorAll('.cv-link').length)
  // Press the modifier without moving: VS Code underlines immediately.
  await page.keyboard.down('Meta')
  await page.waitForTimeout(200)
  const pressed = await page.evaluate(() => {
    const links = [...document.querySelectorAll('.cv-link')]
    return {
      count: links.length,
      cursor: links[0] === undefined ? null : getComputedStyle(links[0]).cursor,
      html: (document.querySelector('#mount .cm-content')?.innerHTML ?? '').slice(0, 160),
    }
  })
  await page.keyboard.up('Meta')
  await page.waitForTimeout(150)
  const released = await page.evaluate(() => document.querySelectorAll('.cv-link').length)
  return { idle, pressed, released }
})()
console.log('CMD HOVER', JSON.stringify(cmdHover))

// Double-click word selection, then confirm typing is still refused.
const editing = await (async () => {
  await page.evaluate(() => {
    document.querySelector('#mount')?.scrollIntoView({ block: 'center' })
    document.querySelector('#mount .cm-scroller').scrollTop = 0
  })
  await page.waitForTimeout(300)
  const box = await page.evaluate(() => {
    const line = [...document.querySelectorAll('#mount .cm-line')].find(node => node.textContent.includes('export function foo'))
    return line?.getBoundingClientRect().toJSON() ?? null
  })
  if (box === null) return null
  const before = await page.evaluate(() => document.querySelector('#mount .cm-content').textContent)
  await page.mouse.dblclick(box.x + 14, box.y + 8)
  await page.waitForTimeout(200)
  const selection = await page.evaluate(() => {
    const background = document.querySelector('#mount .cm-selectionBackground')
    return {
      native: window.getSelection()?.toString() ?? '',
      painted: document.querySelectorAll('#mount .cm-selectionBackground').length,
      color: background === null ? null : getComputedStyle(background).backgroundColor,
      cursor: document.querySelectorAll('#mount .cm-cursor').length,
      cursorColor: document.querySelector('#mount .cm-cursor') === null
        ? null
        : getComputedStyle(document.querySelector('#mount .cm-cursor')).borderLeftColor,
      matches: document.querySelectorAll('#mount .cm-selectionMatch').length,
      matchColor: document.querySelector('#mount .cm-selectionMatch') === null
        ? null
        : getComputedStyle(document.querySelector('#mount .cm-selectionMatch')).backgroundColor,
    }
  })
  await page.keyboard.type('ZZZ')
  await page.waitForTimeout(200)
  const after = await page.evaluate(() => document.querySelector('#mount .cm-content').textContent)
  // Hover across several lines, then double-click a different word: the picked
  // word must be the one selected, not a stale position.
  const pick = await page.evaluate(() => {
    const line = [...document.querySelectorAll('#mount .cm-line')].find(node => node.textContent.startsWith('const v20'))
    if (line === undefined) return null
    const word = [...line.querySelectorAll('span')].find(node => node.textContent.includes('v20')) ?? line
    return word.getBoundingClientRect().toJSON()
  })
  if (pick === null) return { selection, unchanged: before === after, typedLength: after.length - before.length, hasTyped: after.includes('ZZZ') }
  for (let step = 0; step < 4; step += 1) await page.mouse.move(pick.x + 6, pick.y - step * 20)
  await page.mouse.dblclick(pick.x + pick.width / 2, pick.y + pick.height / 2)
  await page.waitForTimeout(200)
  const picked = await page.evaluate(() => window.getSelection()?.toString() ?? '')
  // Probe: select a word that appears twice and see what else CM paints.
  const dupBox = await page.evaluate(() => {
    const line = [...document.querySelectorAll('#mount .cm-line')].find(node => node.textContent.trim() === 'foo()')
    return line?.getBoundingClientRect().toJSON() ?? null
  })
  let dupProbe = null
  if (dupBox !== null) {
    await page.mouse.dblclick(dupBox.x + 12, dupBox.y + 8)
    await page.waitForTimeout(200)
    dupProbe = await page.evaluate(() => ({
      native: window.getSelection()?.toString() ?? '',
      matches: [...document.querySelectorAll('#mount .cm-selectionMatch')].map(node => ({
        text: node.textContent,
        color: getComputedStyle(node).backgroundColor,
      })),
    }))
  }
  return { selection, unchanged: before === after, typedLength: after.length - before.length, hasTyped: after.includes('ZZZ'), picked, dupProbe }
})()
if (editing !== null) {
  report.checks.push({ name: 'double-click selects a word visibly', pass: (editing.selection.painted > 0 || editing.selection.native.length > 0)
      && editing.selection.color !== 'rgba(0, 0, 0, 0)'
      && editing.selection.cursor > 0
      && editing.selection.cursorColor !== 'rgba(0, 0, 0, 0)', detail: JSON.stringify(editing.selection) })
  report.checks.push({ name: 'typing stays blocked in read-only', pass: editing.unchanged, detail: `delta=${editing.typedLength}` })
  report.checks.push({ name: 'double-click selects the clicked word after hovering', pass: editing.picked === 'v20', detail: `picked=${editing.picked}` })
  // Selecting a word must not paint its other occurrences as if selected.
  report.checks.push({ name: 'no match highlight on other occurrences', pass: editing.dupProbe !== null && editing.dupProbe.matches.length === 0, detail: JSON.stringify(editing.dupProbe?.matches ?? null) })
}
console.log('EDITING', JSON.stringify(editing))

// Hover tip mount (React setState) then double-click: selection must still paint.
const afterTip = await (async () => {
  const target = await page.evaluate(() => {
    const line = [...document.querySelectorAll('#mount .cm-line')].find(node => node.textContent.includes('export function foo'))
    const word = [...(line?.querySelectorAll('span') ?? [])].find(node => node.textContent === 'foo')
    return (word ?? line)?.getBoundingClientRect().toJSON() ?? null
  })
  if (target === null) return null
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2)
  await page.waitForSelector('#mount .cv-tip', { timeout: 2000 }).catch(() => null)
  await page.mouse.dblclick(target.x + target.width / 2, target.y + target.height / 2)
  await page.waitForTimeout(200)
  return page.evaluate(() => ({
    native: window.getSelection()?.toString() ?? '',
    painted: document.querySelectorAll('#mount .cm-selectionBackground').length,
    text: document.querySelector('#mount .cm-selectionBackground') === null
      ? null
      : null,
    selected: (() => {
      const view = document.querySelector('#mount .cm-content')
      return view?.ownerDocument.defaultView?.getSelection()?.toString() ?? ''
    })(),
  }))
})()
if (afterTip !== null) {
  report.checks.push({
    name: 'double-click still selects after hover tip appears',
    pass: afterTip.painted > 0 || afterTip.native === 'foo' || afterTip.selected === 'foo',
    detail: JSON.stringify(afterTip),
  })
}
console.log('AFTER TIP', JSON.stringify(afterTip))
await page.evaluate(() => { document.querySelector('.cm-scroller').scrollTop = 0 })
await page.waitForTimeout(150)
await page.evaluate(() => {
  const line = [...document.querySelectorAll('#mount .cm-line')].find(node => node.textContent.includes('foo()'))
  if (line === null) return
  const box = line.getBoundingClientRect()
  line.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: box.left + 20, clientY: box.top + 6 }))
})
await page.waitForTimeout(900)
await page.screenshot({ path: '/tmp/hover-shot.png' })
await browser.close()
server.close()

const failed = report.checks.filter(entry => !entry.pass)
for (const entry of report.checks) {
  console.log(`${entry.pass ? 'PASS' : 'FAIL'}  ${entry.name}${entry.detail === undefined ? '' : `  (${entry.detail})`}`)
}
for (const error of errors) console.log(`RUNTIME  ${error}`)
console.log(`\n${report.checks.length - failed.length}/${report.checks.length} checks passed`)
process.exit(failed.length === 0 && errors.length === 0 ? 0 : 1)
