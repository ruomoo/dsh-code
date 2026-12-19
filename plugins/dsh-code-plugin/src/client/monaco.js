/**
 * Optional Monaco renderer.
 *
 * Monaco is served as its AMD build from the plugin's own host route
 * (`/plugin/code-viewer/monaco/vs`), so the page never depends on a CDN and the
 * main client bundle stays small: the loader script, the editor core, and the
 * language workers are fetched only when this renderer is first used.
 *
 * The engine exposes the same small surface the CodeMirror engine does, so the
 * preview chrome (breadcrumb, outline, references, hover, navigation) is shared.
 */
import { languageFor } from './codemirror.js'
import { breadcrumbOfText, outlineOfText } from './outline.js'

/** AMD build root served by the host half. */
const BASE = '/plugin/code-viewer/monaco/vs'

/** Monaco language id per suffix; unknown suffixes render as plain text. */
const MONACO_LANGUAGES = {
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  py: 'python',
  md: 'markdown',
  markdown: 'markdown',
  java: 'java',
  // Monaco ships an XML basic-language contribution.
  xml: 'xml',
  svg: 'xml',
  xsd: 'xml',
  xsl: 'xml',
  xslt: 'xml',
  plist: 'xml',
  json: 'json',
  jsonc: 'json',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  html: 'html',
  htm: 'html',
  css: 'css',
  scss: 'scss',
  less: 'less',
  yaml: 'yaml',
  yml: 'yaml',
  sql: 'sql',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  go: 'go',
  rs: 'rust',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  hpp: 'cpp',
  cc: 'cpp',
  hxx: 'cpp',
  php: 'php',
  vue: 'vue',
  less: 'less',
  svelte: 'html',
  sass: 'scss',
  rb: 'ruby',
  lua: 'lua',
  swift: 'swift',
  toml: 'toml',
  ini: 'ini',
  dockerfile: 'dockerfile',
  cs: 'csharp',
  kt: 'kotlin',
  env: 'ini',
  bashrc: 'shell',
  zshrc: 'shell',
  bash_profile: 'shell',
  profile: 'shell',
  jenkinsfile: 'shell',
  dart: 'dart',
  scala: 'scala',
  r: 'r',
  jl: 'julia',
  clj: 'clojure',
  fs: 'fsharp',
  vb: 'vb',
  pl: 'perl',
  ps1: 'powershell',
  proto: 'proto',
  m: 'objective-c',
  mm: 'objective-c',
  ex: 'elixir',
  exs: 'elixir',
  hcl: 'hcl',
  tf: 'hcl',
  tfvars: 'hcl',
  wgsl: 'wgsl',
  bat: 'bat',
  cmd: 'bat',
  json5: 'json',
  mdx: 'mdx',
  astro: 'html',
  graphql: 'graphql',
  gql: 'graphql',
}

/** One shared loader promise: the first Monaco body pays for the runtime. */
let loading

/**
 * Load the AMD loader and the editor core once.
 * @returns {Promise<object>} the `monaco` namespace.
 */
async function loadMonaco() {
  if (window.monaco?.editor !== undefined) return window.monaco
  loading ??= new Promise((resolve, reject) => {
    // Another page script may already own an AMD loader (`define.amd`). Monaco's
    // loader refuses to initialize in that case and the editor stays blank, so
    // hide the foreign globals until Monaco has registered its modules.
    const savedDefine = window.define
    const savedRequire = window.require
    const conflict = typeof savedDefine === 'function' && savedDefine.amd !== undefined
    if (conflict) {
      delete window.define
      delete window.require
    }
    const restore = () => {
      if (!conflict) return
      window.define = savedDefine
      window.require = savedRequire
    }
    const script = document.createElement('script')
    script.src = `${BASE}/loader.js`
    script.async = true
    script.onerror = () => { restore(); reject(new Error('monaco: loader script failed')) }
    script.onload = () => {
      // Workers stay same-origin, so the default worker bootstrap resolves
      // `vs/...` modules against this base.
      window.MonacoEnvironment = { getWorkerUrl: () => `${BASE}/base/worker/workerMain.js` }
      window.require.config({ paths: { vs: BASE } })
      window.require(
        ['vs/editor/editor.main'],
        () => { restore(); resolve(window.monaco) },
        (error) => { restore(); reject(error) },
      )
    }
    document.head.appendChild(script)
  })
  return loading
}

/** @returns {boolean} whether the page currently shows the dark theme. */
function isDark() {
  return document.body.hasAttribute('data-ds-dark-theme')
}

/**
 * Resolve one host design token to a concrete color.
 *
 * Custom properties can carry a `var(...)` token stream, which Monaco's color
 * parser rejects (an invalid color can paint a white or red editor). A probe
 * element makes the browser resolve the value for us.
 * @param {string} token - CSS custom property name.
 * @param {string} fallback - color used when the token is missing or invalid.
 * @returns {string} a concrete rgb()/hex color.
 */
/** Normalize any CSS color to the #rrggbb form Monaco's parser accepts. */
function hexColor(value, fallback) {
  if (typeof value !== 'string' || value.length === 0) return fallback
  const probe = document.createElement('span')
  probe.style.display = 'none'
  probe.style.color = value
  document.body.appendChild(probe)
  const computed = getComputedStyle(probe).color
  probe.remove()
  const match = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(computed)
  if (match === null) return fallback
  return `#${[1, 2, 3].map(index => Number(match[index]).toString(16).padStart(2, '0')).join('')}`
}

function resolveColor(token, fallback) {
  const raw = getComputedStyle(document.body).getPropertyValue(token).trim()
  if (raw === '') return fallback
  if (!raw.startsWith('var(')) return /^#|^rgba?\(/.test(raw) ? raw : fallback
  const probe = document.createElement('span')
  probe.style.display = 'none'
  probe.style.color = raw
  document.body.appendChild(probe)
  const value = getComputedStyle(probe).color
  probe.remove()
  return /^rgba?\(|^#/.test(value) ? value : fallback
}

/**
 * Define one taskbar theme per mode from the host's design tokens.
 * @param {object} monaco - the monaco namespace.
 * @param {boolean} dark - which base to inherit.
 * @returns {string} the theme id.
 */
function themeFor(monaco, dark) {
  const id = dark ? 'dsh-code-dark' : 'dsh-code-light'
  monaco.editor.defineTheme(id, {
    base: dark ? 'vs-dark' : 'vs',
    inherit: true,
    rules: [],
    colors: {
      // Only host-derived colors are set: inherited theme colors are always valid,
      // while Monaco rejects keywords like `transparent`.
      // Light mode sits on the white card layer, like the host's own surfaces;
      // dark mode keeps the document-preview tone.
      // Monaco rejects shorthand hex such as `#fff`, so normalize every value.
      'editor.background': hexColor(
        dark
          ? resolveColor('--dsw-alias-bg-document-preview', '#151517')
          : resolveColor('--dsw-alias-bg-layer-1', '#ffffff'),
        dark ? '#151517' : '#ffffff',
      ),
      'editor.foreground': hexColor(
        resolveColor('--dsw-alias-label-document-preview', dark ? '#d4d4d4' : '#1f1f1f'),
        dark ? '#d4d4d4' : '#1f1f1f',
      ),
      // Monaco needs literal alpha colours; keep the slider readable on our surface.
      'scrollbarSlider.background': dark ? '#ffffff26' : '#1b1b1d2e',
      'scrollbarSlider.hoverBackground': dark ? '#ffffff40' : '#1b1b1d4d',
      'scrollbarSlider.activeBackground': dark ? '#ffffff59' : '#1b1b1d66',
    },
  })
  return id
}

/**
 * Create one read-only Monaco view.
 * @param {object} options - initial text, suffix, wrap preference, and gesture callbacks.
 * @returns {Promise<object>} the engine handle shared with the CodeMirror one.
 */
/** Read the plugin's code size as a number; Monaco only accepts numbers. */
function codeFontSize() {
  // DSH defines its tokens on <body>, so read there — the document root has none.
  const style = getComputedStyle(document.body)
  const codeValue = Number.parseFloat(style.getPropertyValue('--dsh-code-font-size'))
  const contentValue = Number.parseFloat(style.getPropertyValue('--dsh-content-font-size'))
  const base = Number.isFinite(codeValue) ? codeValue : 11
  const content = Number.isFinite(contentValue) ? contentValue : 14
  // Mirrors --cv-font-code: the code setting, but never far below body text.
  return Math.max(Math.max(10, Math.min(16, base)) + 1, content - 2)
}

export async function createMonacoEngine({ text, suffix, wrap, onClick, onHover, onSelection, onSelect }) {
  const monaco = await loadMonaco()
  const container = document.createElement('div')
  // Monaco sizes its editor from the host element; in the preview's flex column
  // an auto-width child collapses to a few pixels, so pin both axes.
  container.style.width = '100%'
  container.style.height = '100%'
  container.style.minWidth = '0'
  container.style.position = 'relative'

  let dark = isDark()
  container.style.backgroundColor = resolveColor('--dsw-alias-bg-document-preview', dark ? '#151517' : '#ffffff')
  const editor = monaco.editor.create(container, {
    value: text,
    language: MONACO_LANGUAGES[suffix] ?? 'plaintext',
    theme: themeFor(monaco, dark),
    readOnly: true,
    domReadOnly: true,
    automaticLayout: true,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    lineNumbers: 'on',
    glyphMargin: false,
    folding: true,
    renderLineHighlight: 'line',
    wordWrap: wrap ? 'on' : 'off',
    fontSize: codeFontSize(),
    scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
  })
  const model = editor.getModel()
  // The first layout runs against the not-yet-mounted container; re-layout once
  // it is attached and the preview has taken its final size.
  let disposed = false
  requestAnimationFrame(() => { if (!disposed) editor.layout() })
  // The preview may take its final width after mount; one delayed pass avoids a
  // zero-width editor when the first frame measured a transitioning pane.


  // Follow the host's theme and code-size settings without reopening the file.
  let currentSize = codeFontSize()
  const observer = new MutationObserver(() => {
    const next = isDark()
    if (next !== dark) {
      dark = next
      monaco.editor.setTheme(themeFor(monaco, dark))
    }
    const size = codeFontSize()
    if (size !== currentSize) {
      currentSize = size
      editor.updateOptions({ fontSize: size })
      editor.layout()
    }
  })
  observer.observe(document.body, {
    attributes: true,
    attributeFilter: ['data-ds-dark-theme', 'style', 'class'],
  })

  editor.onMouseDown((event) => {
    const position = event.target.position
    if (position === null) return
    const cursor = { line: position.lineNumber, character: position.column }
    if (event.event.metaKey || event.event.ctrlKey) {
      event.event.preventDefault()
      onClick?.(cursor, 'definition')
    } else if (event.event.altKey) {
      event.event.preventDefault()
      onClick?.(cursor, 'references')
    }
  })

  // Cmd/Ctrl hover: underline the symbol and show a link cursor, like VS Code.
  let linkIds = []
  let metaHeld = false
  /** Last position under the pointer, used when the modifier is pressed without moving. */
  let pointerPosition = null
  const updateLink = (position) => {
    if (!metaHeld || position === null) {
      linkIds = editor.deltaDecorations(linkIds, [])
      editor.updateOptions({ mouseStyle: 'default' })
      return
    }
    const word = model.getWordAtPosition(position)
    linkIds = editor.deltaDecorations(linkIds, word === null ? [] : [{
      range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn),
      options: { inlineClassName: 'cv-link' },
    }])
    editor.updateOptions({ mouseStyle: word === null ? 'default' : 'pointer' })
  }
  const onModifier = (event) => {
    const held = event.metaKey || event.ctrlKey
    if (held === metaHeld) return
    metaHeld = held
    updateLink(held ? pointerPosition : null)
  }
  window.addEventListener('keydown', onModifier)
  window.addEventListener('keyup', onModifier)

  // Changed-line decorations reported by the host (added / modified / deleted).
  let changeIds = []
  const setChanges = (marks) => {
    const lines = model?.getLineCount?.() ?? 0
    if (lines === 0) return
    const decorations = []
    for (const mark of marks ?? []) {
      if (mark.kind === 'deleted') {
        const line = Math.min(Math.max(mark.line, 1), lines)
        decorations.push({
          range: new monaco.Range(line, 1, line, 1),
          options: {
            linesDecorationsClassName: 'chg-deleted-bar',
            hoverMessage: { value: `${mark.count} line${mark.count === 1 ? '' : 's'} deleted` },
          },
        })
        continue
      }
      const first = Math.max(1, mark.line)
      const last = Math.min(lines, mark.line + mark.count - 1)
      decorations.push({
        range: new monaco.Range(first, 1, last, 1),
        options: {
          isWholeLine: true,
          className: mark.kind === 'added' ? 'chg-added' : 'chg-modified',
          linesDecorationsClassName: mark.kind === 'added' ? 'chg-added-bar' : 'chg-modified-bar',
        },
      })
    }
    changeIds = editor.deltaDecorations(changeIds, decorations)
  }

  let hoverTimer = 0
  editor.onMouseMove((event) => {
    const position = event.target.position
    pointerPosition = position
    window.clearTimeout(hoverTimer)
    updateLink(position)
    if (position === null || metaHeld || onHover === undefined) return
    const cursor = { line: position.lineNumber, character: position.column }
    const point = { clientX: event.event.posx, clientY: event.event.posy }
    hoverTimer = window.setTimeout(() => onHover(cursor, point), 350)
  })

  editor.onDidChangeCursorSelection(() => {
    const offset = model.getOffsetAt(editor.getPosition())
    onSelection?.(offset)
    if (onSelect === undefined) return
    const selection = editor.getSelection()
    if (selection === null || selection.isEmpty()) {
      onSelect(null)
      return
    }
    const point = editor.getScrolledVisiblePosition({
      lineNumber: selection.endLineNumber,
      column: selection.endColumn,
    })
    const box = container.getBoundingClientRect()
    if (point === null || point === undefined) {
      onSelect(null)
      return
    }
    const toLine = selection.endColumn === 1 && selection.endLineNumber > selection.startLineNumber
      ? selection.endLineNumber - 1
      : selection.endLineNumber
    onSelect({
      text: model.getValueInRange(selection).replace(/\s+$/, ''),
      fromLine: selection.startLineNumber,
      toLine,
      x: box.left + point.left,
      y: box.top + point.top + point.height,
    })
  })

  let rendered = text.length
  const scroller = editor.getDomNode()?.querySelector('.monaco-scrollable-element') ?? editor.getDomNode()

  return {
    kind: 'monaco',
    container,
    scrollElement: scroller,
    lineCount: () => model.getLineCount(),
    /** Append only the part of the accumulated text the view has not shown yet. */
    appendText(accumulated) {
      if (accumulated.length <= rendered) return
      const added = accumulated.slice(rendered)
      rendered = accumulated.length
      const line = model.getLineCount()
      const column = model.getLineMaxColumn(line)
      model.applyEdits([{ range: new monaco.Range(line, column, line, column), text: added }])
    },
    setChanges,
    setWrap(next) {
      editor.updateOptions({ wordWrap: next ? 'on' : 'off' })
    },
    /**
     * Put the caret on a 1-based line/column without changing scroll.
     * Used for same-file Cmd+Click so the viewport stays put.
     * @param {number} line - target line.
     * @param {number} [column] - 1-based column, e.g. the symbol's name.
     */
    placeCaret(line, column = 1) {
      const clamped = Math.min(Math.max(1, line), model.getLineCount())
      const col = Math.min(Math.max(1, column), model.getLineMaxColumn(clamped))
      editor.setPosition({ lineNumber: clamped, column: col })
      editor.focus()
    },
    /**
     * Put the caret on a 1-based line/column and bring that line near the top.
     * Selects the word under the column when there is one, so a Cmd+Click
     * landing paints the target symbol instead of an invisible caret.
     * @param {number} line - target line.
     * @param {number} [column] - 1-based column, e.g. the symbol's name.
     */
    scrollToLine(line, column = 1) {
      const clamped = Math.min(Math.max(1, line), model.getLineCount())
      const col = Math.min(Math.max(1, column), model.getLineMaxColumn(clamped))
      const lineText = model.getLineContent(clamped)
      let from = col
      let to = col
      while (from > 1 && /[\w$]/.test(lineText.charAt(from - 2))) from -= 1
      while (to <= lineText.length && /[\w$]/.test(lineText.charAt(to - 1))) to += 1
      if (to > from) editor.setSelection({ startLineNumber: clamped, startColumn: from, endLineNumber: clamped, endColumn: to })
      else editor.setPosition({ lineNumber: clamped, column: col })
      editor.setScrollPosition({ scrollTop: Math.max(0, editor.getTopForLineNumber(clamped) - 8) })
      editor.revealLineInCenterIfOutsideViewport(clamped)
      editor.focus()
    },
    /** Symbols for the toolbar outline; parsed from text, not from an editor state. */
    outline() {
      return outlineOfText(model.getValue(), languageFor(suffix))
    },
    /** Enclosing symbols at one offset, for the breadcrumb. */
    breadcrumb(offset) {
      return breadcrumbOfText(model.getValue(), languageFor(suffix), offset)
    },
    destroy() {
      disposed = true
      window.clearTimeout(hoverTimer)
      window.removeEventListener('keydown', onModifier)
      window.removeEventListener('keyup', onModifier)
      observer.disconnect()
      editor.dispose()
      model?.dispose()
    },
  }
}
