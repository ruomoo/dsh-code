/**
 * The document body: renderer lifecycle, host requests, and chrome state.
 *
 * One body serves both renderers; `createCodeView` binds it to an engine
 * (CodeMirror or Monaco). The component owns orchestration only — rendering of
 * the breadcrumb, menus, hover tip, and references lives in their own modules.
 */
import { React, ReactDOM } from './context.js'
import { languageFor } from './codemirror.js'
import { createMonacoEngine } from './monaco.js'
import { fileAddress, hoverAt, listDirectory, navigate, parseAddress } from './requests.js'
import { Crumbs, DirectoryMenu, HoverTip, MenuShell, ReferencesPanel, SymbolMenu, TerminalButton } from './chrome.jsx'

/**
 * Build one document body bound to one renderer engine.
 * @param {(options: object) => object | Promise<object>} createEngine - CodeMirror or Monaco.
 * @param {object} ctx - client context for workspace listing.
 * @returns {Function} the React component for that renderer.
 */
export function createCodeView(createEngine, ctx, rendererLabels = []) {
  return function CodeView(props) {
    const { useCallback, useEffect, useRef, useState } = React
    const { content, wrap, resourceAddress, scrollportRef, t } = props
    const host = useRef(null)
    const engine = useRef(null)
    const timer = useRef(0)
    const crumbsRoot = useRef(null)
    const terminalRoots = useRef(null)
    const [crumbsMounted, setCrumbsMounted] = useState(false)
    const [tip, setTip] = useState(null)
    const [refs, setRefs] = useState(null)
    const [outline, setOutline] = useState([])
    const [menu, setMenu] = useState(null)
    const [engineError, setEngineError] = useState(null)

    const target = parseAddress(resourceAddress)
    const suffix = target?.path.split('.').pop()?.toLowerCase() ?? ''
    const info = props.useTabInfo()
    const navigation = info.tab.navigation
    const navLine = typeof navigation.params?.line === 'number' ? navigation.params.line : undefined
    const navColumn = typeof navigation.params?.character === 'number' ? navigation.params.character : undefined
    const appliedNav = useRef(-1)
    const loadedText = content.kind === 'text' ? content.text : ''
    const latest = useRef('')
    latest.current = loadedText

    /** Path segments shown in the bar; the last one is the file itself. */
    const segments = target === null || target.path.startsWith('/')
      ? []
      : target.path.split('/').filter(Boolean).map((label, index, all) => ({
        label,
        path: all.slice(0, index + 1).join('/'),
        isFile: index === all.length - 1,
      }))

    /** Read one workspace directory through the shared request helper. */
    const readDirectory = useCallback(
      path => listDirectory(ctx, target.sessionId, path),
      [target?.sessionId],
    )

    /**
     * Open the breadcrumb picker at one directory level: the entry list is the
     * parent's children (what VS Code shows), with the clicked segment selected.
     * @param {string} parent - workspace-relative directory whose children list.
     * @param {string} selected - segment path to highlight.
     * @param {number} x - viewport anchor left.
     * @param {number} y - viewport anchor top.
     */
    const openDirectoryMenu = useCallback(async (parent, selected, x, y) => {
      if (target === null) return
      setMenu({ kind: 'dir', parent, selected, x, y, entries: [], expanded: {}, loading: true })
      try {
        const entries = await readDirectory(parent)
        setMenu({ kind: 'dir', parent, selected, x, y, entries, expanded: {}, loading: false })
      } catch (error) {
        setMenu({ kind: 'dir', parent, selected, x, y, entries: [], expanded: {}, error: String(error?.message ?? error), loading: false })
      }
    }, [readDirectory, target?.sessionId])

    /** Expand or collapse one directory inside the picker without replacing it. */
    const toggleDirectory = useCallback(async (path) => {
      if (menu?.kind !== 'dir') return
      const current = menu.expanded[path]
      if (current !== undefined) {
        const expanded = { ...menu.expanded }
        delete expanded[path]
        setMenu({ ...menu, expanded })
        return
      }
      setMenu({ ...menu, expanded: { ...menu.expanded, [path]: { entries: [], loading: true } } })
      try {
        const entries = await readDirectory(path)
        setMenu(previous => previous?.kind !== 'dir' ? previous : {
          ...previous,
          expanded: { ...previous.expanded, [path]: { entries, loading: false } },
        })
      } catch (error) {
        setMenu(previous => previous?.kind !== 'dir' ? previous : {
          ...previous,
          expanded: { ...previous.expanded, [path]: { entries: [], error: String(error?.message ?? error), loading: false } },
        })
      }
    }, [readDirectory, menu])

    /** One breadcrumb segment: a directory shows its siblings, the file its symbols. */
    const onSegment = useCallback((event, segment) => {
      const rect = event.currentTarget.getBoundingClientRect()
      if (segment.isFile) {
        setMenu({ kind: 'symbols', x: rect.left, y: rect.bottom + 4 })
        return
      }
      const parent = segment.path.includes('/') ? segment.path.slice(0, segment.path.lastIndexOf('/')) : ''
      void openDirectoryMenu(parent, segment.path, rect.left, rect.bottom + 4)
    }, [openDirectoryMenu])

    /**
     * Open a terminal tab in this pane. The host's open API has no tab position:
     * a new tab always appends to the strip, and `preferNewPane` would split the
     * column instead of placing it beside the current tab.
     */
    const onTerminal = useCallback(() => {
      info.tab.actions.openTab('terminal', {})
    }, [info])

    /** The symbol menu trigger at the row's end. */
    const onSymbols = useCallback((event) => {
      const rect = event.currentTarget.getBoundingClientRect()
      setMenu({ kind: 'symbols', x: rect.left, y: rect.bottom + 4 })
    }, [])

    /**
     * Mount the breadcrumb in the preview header: the framework's path row is
     * hidden and its place reused, so the viewer shows one row instead of the
     * path plus a second breadcrumb row. Without a framework header (tests,
     * other hosts) the row stays inline.
     */
    useEffect(() => {
      const body = host.current
      if (body === null || ReactDOM === undefined) return undefined
      const frame = body.closest('[data-textpreview-content]')?.parentElement
      const pathEl = frame?.querySelector('[data-textpreview-path]')
      const header = pathEl?.parentElement
      if (header == null) return undefined
      const container = document.createElement('div')
      container.className = 'cv-crumbs-host'
      container.dataset.ideViewerCrumbs = ''
      pathEl.style.display = 'none'
      header.insertBefore(container, header.firstChild)
      const root = ReactDOM.createRoot(container)
      crumbsRoot.current = root
      // The terminal trigger sits beside the viewer selector: find the control
      // whose label is one of our renderers and insert right after it.
      const terminalHost = document.createElement('div')
      terminalHost.className = 'cv-term-host'
      const candidates = [...header.querySelectorAll('button, select, [role="combobox"], [role="button"]')]
      const matches = label => candidates.filter(node => node.textContent.trim() === label)
      const viewer = rendererLabels.map(matches).find(list => list.length > 0)?.[0]
      if (viewer !== undefined) viewer.insertAdjacentElement('afterend', terminalHost)
      else header.appendChild(terminalHost)
      const terminalHostRoot = ReactDOM.createRoot(terminalHost)
      terminalHostRoot.render(<TerminalButton t={t} onOpen={onTerminal} />)
      terminalRoots.current = terminalHostRoot
      setCrumbsMounted(true)
      return () => {
        root.unmount()
        container.remove()
        terminalHostRoot.unmount()
        terminalHost.remove()
        pathEl.style.display = ''
        crumbsRoot.current = null
        terminalRoots.current = null
        setCrumbsMounted(false)
      }
    }, [])

    // Keep the header row in step with the file; the body owns only the editor.
    useEffect(() => {
      crumbsRoot.current?.render(
        <Crumbs
          segments={segments}
          path={target === null ? null : target.path}
          onSegment={onSegment}
          onSymbols={onSymbols}
          t={t}
        />,
      )
    }, [crumbsMounted, resourceAddress])

    /** Open one file entry from the picker at its owning directory level. */
    const openEntry = useCallback((entry, basePath) => {
      if (target === null) return
      const path = basePath === '' ? entry.name : `${basePath}/${entry.name}`
      props.openResource?.(fileAddress(target.sessionId, path), {})
      setMenu(null)
    }, [target?.sessionId])

    /** Refresh the outline from the current renderer. */
    const refreshOutline = useCallback(() => {
      setOutline(engine.current?.outline() ?? [])
    }, [])

    /** Open one target in a new sidebar tab, at its line and column. */
    const go = useCallback((hit) => {
      if (target === null) return
      const address = hit.filePath.startsWith('/') || hit.filePath.startsWith('..')
        ? (hit.absolutePath ?? hit.filePath)
        : hit.filePath
      props.openResource?.(fileAddress(target.sessionId, address), { line: hit.line, character: hit.character })
    }, [target?.sessionId])

    /** Cmd/Ctrl click navigates; alt click lists references. */
    const onClick = useCallback(async (cursor, operation) => {
      if (target === null) return
      try {
        if (operation === 'references') {
          const result = await navigate(target, cursor, 'findReferences')
          setRefs(result?.targets ?? [])
          return
        }
        const result = await navigate(target, cursor, 'goToDefinition')
        const hit = result?.targets?.[0]
        if (hit === undefined) {
          setTip({ x: 24, y: 48, text: t('noDefinition') })
          return
        }
        go(hit)
      } catch (error) {
        setTip({ x: 24, y: 48, text: String(error.message ?? error) })
      }
    }, [go, t])

    // Create the renderer once; content and wrap arrive through props afterwards.
    useEffect(() => {
      if (host.current === null) return undefined
      let cancelled = false
      let handle = null
      const created = createEngine({
        text: content.kind === 'text' ? content.text : '',
        suffix,
        language: languageFor(suffix),
        wrap,
        onClick,
        onHover: (cursor, event) => {
          window.clearTimeout(timer.current)
          if (target === null) return
          timer.current = window.setTimeout(async () => {
            try {
              const body = await hoverAt(target, cursor)
              if (body?.contents) {
                const x = Math.min(event.clientX + 12, window.innerWidth - 660)
                const y = Math.min(event.clientY + 14, window.innerHeight - 320)
                setTip({ x: Math.max(8, x), y: Math.max(8, y), text: body.contents, markdown: true })
              } else setTip(null)
            } catch {
              setTip(null)
            }
          }, 350)
        },
      })
      Promise.resolve(created).then((next) => {
        if (cancelled) {
          next?.destroy?.()
          return
        }
        handle = next
        engine.current = next
        setEngineError(null)
        host.current?.appendChild(next.container)
        scrollportRef(next.scrollElement)
        setOutline(next.outline())
        next.appendText(latest.current)
      }).catch((error) => {
        setEngineError(String(error?.message ?? error))
        setTip({ x: 24, y: 48, text: String(error?.message ?? error) })
      })
      return () => {
        cancelled = true
        scrollportRef(null)
        window.clearTimeout(timer.current)
        handle?.destroy?.()
        engine.current = null
      }
    }, [])

    // Paged text accumulates; append only what is new.
    useEffect(() => {
      latest.current = content.kind === 'text' ? content.text : ''
      if (content.kind !== 'text') return
      engine.current?.appendText(content.text)
      refreshOutline()
    }, [content.kind === 'text' ? content.text : ''])

    useEffect(() => { engine.current?.setWrap(wrap) }, [wrap])

    // A virtualized body cannot expose source-line anchors, so it scrolls itself.
    // A target beyond the loaded pages asks the owner for the next page first.
    useEffect(() => {
      const handle = engine.current
      if (handle === null || navLine === undefined) return
      if (handle.lineCount() >= navLine) {
        if (appliedNav.current === navigation.revision) return
        appliedNav.current = navigation.revision
        handle.scrollToLine(navLine, navColumn)
        return
      }
      if (content.kind === 'text' && !content.eof) {
        handle.scrollElement.scrollTop = handle.scrollElement.scrollHeight
      }
    }, [navLine, navigation.revision, loadedText, content.kind, content.eof])

    // Dismiss transient UI on Escape.
    useEffect(() => {
      const onKey = (event) => { if (event.key === 'Escape') { setTip(null); setRefs(null) } }
      window.addEventListener('keydown', onKey)
      return () => window.removeEventListener('keydown', onKey)
    }, [])

    if (content.kind !== 'text') return null

    return (
      <div className="dsh-code-viewer" onMouseLeave={() => { window.clearTimeout(timer.current); setTip(null) }}>
        {crumbsMounted ? null : (
          <div className="cv-bar">
            <Crumbs
              segments={segments}
              path={target === null ? null : target.path}
              onSegment={onSegment}
              onSymbols={onSymbols}
              t={t}
            />
            <TerminalButton t={t} onOpen={onTerminal} />
          </div>
        )}
        <div className="cv-main">
          <div className="cv-editor" ref={host} />
          {engineError === null ? null : <div className="cv-empty">{engineError}</div>}
        </div>
        {refs === null ? null : (
          <ReferencesPanel
            refs={refs}
            t={t}
            onOpen={(hit) => { go(hit) }}
            onClose={() => setRefs(null)}
          />
        )}
        {menu === null ? null : (
          <MenuShell x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
            {menu.kind === 'symbols'
              ? (
                <SymbolMenu
                  title={target === null ? '' : target.path.split('/').pop()}
                  outline={outline}
                  t={t}
                  onPick={(symbol) => {
                    engine.current?.scrollToLine(symbol.line, symbol.column)
                    setMenu(null)
                  }}
                />
              )
              : (
                <DirectoryMenu
                  menu={menu}
                  t={t}
                  onToggle={toggleDirectory}
                  onOpenFile={openEntry}
                />
              )}
          </MenuShell>
        )}
        {tip === null ? null : <HoverTip tip={tip} />}
      </div>
    )
  }
}
