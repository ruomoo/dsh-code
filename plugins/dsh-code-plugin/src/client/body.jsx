/**
 * The document body: renderer lifecycle, host requests, and chrome state.
 *
 * One body for the CodeMirror renderer; `createCodeView` binds it to an engine.
 * The component owns orchestration only — rendering of the breadcrumb, menus,
 * hover tip, and references lives in their own modules.
 */
import { React, ReactDOM } from './context.js'
import { languageFor } from './codemirror.js'
import { markdownOutline, renderMarkdown } from './markdown.js'
import { createFilesPanel } from './files/panel.jsx'
import { diffOf, fileAddress, hoverAt, listDirectory, navigate, parseAddress } from './requests.js'
import { ChangesButton, Crumbs, DirectoryMenu, HoverTip, MarkdownViewMenu, MenuShell, ReferencesPanel, SymbolMenu, TerminalButton } from './chrome.jsx'

/**
 * Coerce a navigation coordinate from the host. Some hosts pass numbers; others
 * stringify params, and a strict `typeof === 'number'` check would skip the jump.
 * @param {unknown} value - raw `line` or `character` from tab navigation params.
 * @returns {number | undefined} a 1-based integer, or undefined when absent/invalid.
 */
function asPositiveInt(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 1) return Math.floor(value)
  if (typeof value === 'string' && /^\d+$/.test(value)) {
    const parsed = Number(value)
    return parsed >= 1 ? parsed : undefined
  }
  return undefined
}

/**
 * Turn the host's diff hunks into editor marks.
 * @param {{ managed: boolean, untracked: boolean, hunks: object[] }} diff - host answer.
 * @param {number} lineCount - lines currently loaded.
 * @returns {object[]} added / modified / deleted ranges.
 */
function marksOf(diff, lineCount) {
  if (diff?.managed !== true) return []
  if (diff.untracked === true) return [{ kind: 'added', line: 1, count: Math.max(lineCount, 1) }]
  const marks = []
  for (const hunk of diff.hunks ?? []) {
    if (hunk.oldCount === 0 && hunk.newCount > 0) marks.push({ kind: 'added', line: hunk.newStart, count: hunk.newCount })
    else if (hunk.newCount === 0 && hunk.oldCount > 0) marks.push({ kind: 'deleted', line: Math.max(hunk.newStart, 1), count: hunk.oldCount })
    else if (hunk.newCount > 0) marks.push({ kind: 'modified', line: hunk.newStart, count: hunk.newCount })
  }
  return marks
}

/**
 * Build one document body bound to one renderer engine.
 * @param {(options: object) => object} createEngine - the CodeMirror engine factory.
 * @param {object} ctx - client context for workspace listing.
 * @returns {Function} the React component for that renderer.
 */
export function createCodeView(createEngine, ctx, rendererLabels = []) {
  // One panel component per engine binding; closes over ctx for listing/opens.
  const FilesPanel = createFilesPanel({ ctx, page: false })

  return function CodeView(props) {
    const { useCallback, useEffect, useLayoutEffect, useRef, useState } = React
    const { content, wrap, resourceAddress, scrollportRef, t } = props
    /** Prefer host sidebarRight; harness tests still pass props.openResource. */
    const openDocument = (address, params = {}) => {
      if (typeof props.openResource === 'function') {
        props.openResource(address, params)
        return
      }
      ctx.sidebarRight.openResource(address, {
        params,
        destination: 'sidebar',
        revealIfOpened: true,
      })
    }
    const host = useRef(null)
    const mdRef = useRef(null)
    const engine = useRef(null)
    const timer = useRef(0)
    const crumbsRoot = useRef(null)
    const terminalRoots = useRef(null)
    const mdHostRef = useRef(null)
    const [crumbsMounted, setCrumbsMounted] = useState(false)
    const [tip, setTip] = useState(null)
    const [selected, setSelected] = useState(null)
    const [mdSource, setMdSource] = useState(false)
    const [refs, setRefs] = useState(null)
    const [outline, setOutline] = useState([])
    const [menu, setMenu] = useState(null)
    const [engineError, setEngineError] = useState(null)
    const [engineReady, setEngineReady] = useState(false)
    /** Bumps when the renderer finishes mounting so pending line jumps can retry. */
    const [engineGen, setEngineGen] = useState(0)

    const target = parseAddress(resourceAddress)
    const suffix = target?.path.split('.').pop()?.toLowerCase() ?? ''
    const isMarkdown = suffix === 'md' || suffix === 'markdown'
    const info = props.useTabInfo()
    const navigation = info.tab.navigation
    const navLine = asPositiveInt(navigation.params?.line)
    const navColumn = asPositiveInt(navigation.params?.character)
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
     * parent's children (what VS Code shows), with the clicked segment selected
     * and already expanded so its children are visible without an extra click.
     * @param {string} parent - workspace-relative directory whose children list.
     * @param {string} selected - segment path to highlight and pre-expand.
     * @param {number} x - viewport anchor left.
     * @param {number} y - viewport anchor top.
     */
    const openDirectoryMenu = useCallback(async (parent, selected, x, y) => {
      if (target === null) return
      setMenu({ kind: 'dir', parent, selected, x, y, entries: [], expanded: {}, loading: true })
      try {
        const shouldExpand = typeof selected === 'string' && selected.length > 0 && selected !== parent
        const [entries, child] = await Promise.all([
          readDirectory(parent),
          shouldExpand
            ? readDirectory(selected).then(
              childEntries => ({ entries: childEntries, loading: false }),
              error => ({ entries: [], error: String(error?.message ?? error), loading: false }),
            )
            : Promise.resolve(null),
        ])
        const expanded = child === null ? {} : { [selected]: child }
        setMenu({ kind: 'dir', parent, selected, x, y, entries, expanded, loading: false })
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

    /** Open the read-only Changes tab for this session. */
    const onChanges = useCallback(() => {
      if (target === null) return
      ctx.sidebarRight.openTabIn(target.sessionId, 'code-changes', {})
    }, [target?.sessionId])

    /**
     * Mount the breadcrumb in the preview header: the framework's path row is
     * hidden and its place reused, so the viewer shows one row instead of the
     * path plus a second breadcrumb row. Without a framework header (tests,
     * other hosts) the row stays inline.
     */
    useLayoutEffect(() => {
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
      const mdHost = document.createElement('div')
      mdHost.className = 'cv-md-host'
      // Right next to the viewer selector: the markdown switch reads as part of it.
      terminalHost.insertAdjacentElement('beforebegin', mdHost)
      const mdHostRoot = ReactDOM.createRoot(mdHost)
      mdHostRef.current = mdHostRoot
      const terminalHostRoot = ReactDOM.createRoot(terminalHost)
      terminalHostRoot.render(<>
        <ChangesButton t={t} onOpen={onChanges} />
        <TerminalButton t={t} onOpen={onTerminal} />
      </>)
      terminalRoots.current = terminalHostRoot
      setCrumbsMounted(true)
      return () => {
        root.unmount()
        container.remove()
        terminalHostRoot.unmount()
        terminalHost.remove()
        mdHostRoot.unmount()
        mdHost.remove()
        mdHostRef.current = null
        pathEl.style.display = ''
        crumbsRoot.current = null
        terminalRoots.current = null
        setCrumbsMounted(false)
      }
    }, [])

    // Markdown view switch lives in the header, right after the viewer controls.
    useEffect(() => {
      mdHostRef.current?.render(isMarkdown
        ? <MarkdownViewMenu t={t} value={mdSource ? 'source' : 'preview'} onChange={setMdSource} />
        : null)
    }, [crumbsMounted, isMarkdown, mdSource, t])

    // Keep the header row in step with the file; the body owns only the editor.
    useLayoutEffect(() => {
      crumbsRoot.current?.render(
        <Crumbs
          segments={segments}
          path={target === null ? null : target.path}
          onSegment={onSegment}
          t={t}
        />,
      )
    }, [crumbsMounted, resourceAddress])

    /** Open one file entry from the picker at its owning directory level. */
    const openEntry = useCallback((entry, basePath) => {
      if (target === null) return
      const path = basePath === '' ? entry.name : `${basePath}/${entry.name}`
      openDocument(fileAddress(target.sessionId, path))
      setMenu(null)
    }, [target?.sessionId, props.openResource])

    /** Refresh the outline from the current renderer. */
    const refreshOutline = useCallback(() => {
      setOutline(engine.current?.outline() ?? [])
    }, [])

    /** Resolve the path a navigation hit would open. */
    const pathOfHit = (hit) => (
      hit.filePath.startsWith('/') || hit.filePath.startsWith('..')
        ? (hit.absolutePath ?? hit.filePath)
        : hit.filePath
    )

    /** True when the hit lands in the file already shown in this tab. */
    const isSameFile = (hit) => {
      if (target === null) return false
      const next = pathOfHit(hit).replace(/\\/g, '/')
      const current = target.path.replace(/\\/g, '/')
      return next === current || next.endsWith(`/${current}`)
    }

    /** Open one target in a new sidebar tab, at its line and column. */
    const go = useCallback((hit) => {
      if (target === null) return
      openDocument(fileAddress(target.sessionId, pathOfHit(hit)), {
        line: hit.line,
        character: hit.character,
      })
    }, [target?.sessionId, target?.path, props.openResource])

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
        // Same-file definitions: no new tab, but DO scroll to the definition
        // line and select its name so the jump is visible. (placeCaret alone
        // only dispatched a selection, which did not move the viewport.)
        if (isSameFile(hit)) {
          const handle = engine.current
          if (typeof handle?.scrollToLine === 'function') handle.scrollToLine(hit.line, hit.character)
          else handle?.placeCaret?.(hit.line, hit.character)
          return
        }
        go(hit)
      } catch (error) {
        setTip({ x: 24, y: 48, text: String(error.message ?? error) })
      }
    }, [go, t, target?.sessionId, target?.path])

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
        onSelect: (next) => setSelected(next),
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
        setEngineReady(true)
        // Cmd+Click opens the tab with params.line before the engine exists;
        // bump so the navigation effect retries against a live handle.
        setEngineGen(value => value + 1)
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
        setEngineReady(false)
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

    // The rendered Markdown preview is its own scroll container (CodeMirror is
    // display:none behind it). Tell the host's document body which element is
    // the live scrollport, otherwise it records the hidden CodeMirror's top and
    // tab switches restore the preview to 0.
    useEffect(() => {
      if (!isMarkdown) return undefined
      const element = mdSource ? engine.current?.scrollElement : mdRef.current
      if (element !== undefined && element !== null) scrollportRef(element)
      return undefined
    }, [isMarkdown, mdSource, engineReady])

    // Changed lines against HEAD, refreshed whenever the file (re)loads.
    useEffect(() => {
      const handle = engine.current
      if (!engineReady || handle === null || target === null) return undefined
      let cancelled = false
      diffOf(target).then((diff) => {
        if (!cancelled) handle.setChanges?.(marksOf(diff, handle.lineCount()))
      }).catch(() => {})
      return () => { cancelled = true }
    }, [engineReady, resourceAddress, loadedText])

    // A virtualized body cannot expose source-line anchors, so it scrolls itself.
    // A target beyond the loaded pages asks the owner for the next page first.
    // engineGen matters: openResource lands params before createEngine resolves.
    useEffect(() => {
      const handle = engine.current
      if (handle === null || navLine === undefined) return
      const lines = typeof handle.lineCount === 'function' ? handle.lineCount() : 0
      if (lines >= navLine) {
        if (appliedNav.current === navigation.revision) return
        // Wait one frame so the scroller has a real height after mount/append.
        // Mark applied only after the frame runs; a cancelled rAF must retry.
        const jump = () => {
          appliedNav.current = navigation.revision
          handle.scrollToLine(navLine, navColumn)
        }
        const raf = window.requestAnimationFrame(jump)
        return () => window.cancelAnimationFrame(raf)
      }
      if (content.kind === 'text' && !content.eof) {
        handle.scrollElement.scrollTop = handle.scrollElement.scrollHeight
      }
      return undefined
    }, [navLine, navColumn, navigation.revision, loadedText, content.kind, content.eof, engineGen])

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
              t={t}
            />
            {props.headerLeading === undefined
              ? (
                <>
                  <ChangesButton t={t} onOpen={onChanges} />
                  <TerminalButton t={t} onOpen={onTerminal} />
                </>
              )
              : (
                <span className="cv-viewer-group">
                  {props.headerLeading}
                  <ChangesButton t={t} onOpen={onChanges} />
                  <TerminalButton t={t} onOpen={onTerminal} />
                </span>
              )}
            {props.headerTools}
          </div>
        )}
        <div className="cv-main">
          <div className="cv-editor" ref={host} style={(isMarkdown && !mdSource) || props.viewerNode != null ? { display: 'none' } : undefined} />
          {props.viewerNode == null ? null : <div className="cv-alt">{props.viewerNode}</div>}
          {isMarkdown && !mdSource
            ? (
              <div
                ref={mdRef}
                className="cv-md markdown-body"
                onMouseUp={(event) => {
                  const text = window.getSelection()?.toString() ?? ''
                  if (text.trim().length === 0) {
                    setSelected(null)
                    return
                  }
                  setSelected({ text, x: event.clientX, y: event.clientY, fromLine: null, toLine: null })
                }}
                dangerouslySetInnerHTML={{ __html: renderMarkdown(content.kind === 'text' ? content.text : '') }}
              />
              )
            : null}
          {engineError === null ? null : <div className="cv-empty">{engineError}</div>}
          <FilesPanel
            useTabInfo={props.useTabInfo}
            t={t}
            sessionId={target?.sessionId ?? null}
            renderFactorySlot={props.renderFactorySlot}
            onAddToChat={(text) => { props.inputActions?.insertQuote?.(text) }}
          />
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
        {selected === null || typeof props.inputActions?.insertQuote !== 'function'
          ? null
          : (
            <button
              type="button"
              className="cv-add-chat"
              style={{
                left: `${Math.max(8, Math.min(selected.x, window.innerWidth - 170))}px`,
                top: `${Math.max(8, selected.y + 6)}px`,
              }}
              onMouseDown={event => event.preventDefault()}
              onClick={() => {
                // Source first: the host serializes only the quote text, so the
                // file and line range must live inside it to reach the model.
                const source = target === null
                  ? null
                  : selected.fromLine === null || selected.fromLine === undefined
                    ? target.path
                    : `${target.path}:${selected.fromLine}-${selected.toLine}`
                const text = source === null ? selected.text : `${source}\n${selected.text}`
                if (props.inputActions.insertQuote(text) !== true) return
                setSelected(null)
              }}
            >
              {t('addToChat')}
            </button>
            )}
        {tip === null ? null : <HoverTip tip={tip} />}
      </div>
    )
  }
}
