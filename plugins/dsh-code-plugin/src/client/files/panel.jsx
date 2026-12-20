/**
 * Shared files panel used by the `files` page body and the preview navigator.
 */
import { React } from '../context.js'
import { fileAddress, listDirectory, parseAddress } from '../requests.js'
import { EYE_OFF_SVG, EYE_SVG } from './eye-icons.js'
import { gitStatus } from './git.js'
import { currentPreview, openFile, toggleFilePreviewMode } from './open.js'
import { readFileOf, revealFileOf } from '../requests.js'
import { whenRemote } from './remote.js'
import { FileTree } from './tree.jsx'

/**
 * Follow the pane's navigator preference.
 *
 * The host keeps "is the tree drawn" per pane and its header button is the only
 * control for it. That button stays in place, so the tree mirrors
 * `aria-expanded` instead of ignoring the click.
 * @returns {boolean} whether the tree should be drawn.
 */
function useNavigatorOpen(rootRef) {
  const [open, setOpen] = React.useState(true)
  React.useEffect(() => {
    // Resolve the toggle of *this* preview frame: two panes each have one.
    const resolve = () => {
      const frame = rootRef.current?.closest('[data-textpreview-content]')?.parentElement
      return frame?.querySelector('[data-files-navigator-toggle]')
        ?? document.querySelector('[data-files-navigator-toggle]')
    }
    let button = resolve()
    let observer = null
    const sync = () => {
      const state = button?.getAttribute('aria-expanded')
      if (state === 'true' || state === 'false') setOpen(state === 'true')
    }
    const watch = () => {
      observer?.disconnect()
      if (button === null) return
      observer = new MutationObserver(sync)
      observer.observe(button, { attributes: true, attributeFilter: ['aria-expanded'] })
      sync()
    }
    watch()
    // The header (and its toggle) can render after the body.
    const timer = window.setInterval(() => {
      const next = resolve()
      if (next === button) return
      button = next
      watch()
    }, 500)
    return () => {
      window.clearInterval(timer)
      observer?.disconnect()
    }
  }, [])
  return open
}

/**
 * One pane's tree survives tab switches, like the host navigator keyed by pane.
 * The body unmounts on every tab change; without this the tree would reset.
 */
const paneCache = new Map()

/** @param {string} key - pane (or session) key. @returns {object} its cached tree. */
function cacheFor(key) {
  let entry = paneCache.get(key)
  if (entry === undefined) {
    entry = { sessionId: null, rootEntries: [], expanded: {}, gitManaged: false, gitMarks: {}, showHidden: false }
    paneCache.set(key, entry)
  }
  return entry
}

const HIDDEN = new Set(['.git', '.hg', '.svn', 'node_modules', '.DS_Store'])

/**
 * Normalize remote list entries into tree rows with workspace-relative paths.
 * @param {string} base - parent directory path ('' for root).
 * @param {Array<{ name: string, type: string }>} entries - remote listing.
 */
function isHiddenName(name) {
  return HIDDEN.has(name) || name.startsWith('.')
}

const MIN_TREE_WIDTH = 160
const MAX_TREE_WIDTH = 720

const FILES_WIDTH_KEY = 'dsh-code-viewer.filesWidth'

/** Restore the tree width, or fall back to the host-like default. */
function readFilesWidth() {
  try {
    const saved = Number(window.localStorage.getItem(FILES_WIDTH_KEY))
    if (Number.isFinite(saved) && saved >= MIN_TREE_WIDTH) return saved
  } catch {
    // Storage may be denied; the default still works.
  }
  return 260
}

function rowsOf(base, entries, showHidden = false) {
  return entries
    .filter(entry => showHidden || !isHiddenName(entry.name))
    .map(entry => ({
      name: entry.name,
      type: entry.type,
      path: base === '' ? entry.name : `${base}/${entry.name}`,
      hidden: isHiddenName(entry.name),
    }))
}

/**
 * Resolve the Session id for listings and opens.
 * @param {object} props - factory/body props.
 * @param {object} info - useTabInfo() snapshot.
 */
function sessionIdOf(props, info) {
  if (typeof props.sessionId === 'string' && props.sessionId.length > 0) return props.sessionId
  const address = info?.tab?.navigation?.address
    ?? info?.tab?.contentId
    ?? info?.tab?.address
    ?? ''
  const parsed = parseAddress(String(address))
  if (parsed?.sessionId) return parsed.sessionId
  if (typeof props.scopeKey === 'string') return props.scopeKey
  return null
}

/**
 * Path of the file shown in the active document tab, when known.
 * @param {object} info - useTabInfo() snapshot.
 */
function currentPathOf(info) {
  const address = info?.tab?.navigation?.address ?? info?.tab?.contentId ?? ''
  return parseAddress(String(address))?.path ?? null
}

/**
 * @param {object} options
 * @param {object} options.ctx - client context with sidebarRight + remote.
 * @param {boolean} [options.page] - true on the standalone files page.
 */
export function createFilesPanel({ ctx, page = false }) {
  return function FilesPanel(props) {
    const { useCallback, useEffect, useRef, useState } = React
    const info = props.useTabInfo?.() ?? {}
    const t = props.t ?? ((key) => key)
    const sessionId = sessionIdOf(props, info)
    const paneKey = info?.panel?.id ?? sessionId ?? 'default'
    const cache = cacheFor(paneKey)
    const sameSession = cache.sessionId === sessionId
    const rootRef = useRef(null)
    const revealedFor = useRef('')
    const drawn = page || useNavigatorOpen(rootRef)
    const [rootEntries, setRootEntries] = useState(() => (sameSession ? cache.rootEntries : []))
    const [expanded, setExpanded] = useState(() => (sameSession ? cache.expanded : {}))
    const [gitManaged, setGitManaged] = useState(() => (sameSession ? cache.gitManaged : false))
    const [gitMarks, setGitMarks] = useState(() => (sameSession ? cache.gitMarks : {}))
    const [query, setQuery] = useState('')
    const [menu, setMenu] = useState(null)
    const [width, setWidth] = useState(readFilesWidth)
    const widthRef = useRef(width)
    widthRef.current = width
    const dragRef = useRef(false)
    const dragStart = useRef({ x: 0, width: 0 })

    useEffect(() => {
      try { window.localStorage.setItem(FILES_WIDTH_KEY, String(Math.round(width))) } catch { /* storage may be denied */ }
    }, [width])

    // Window-level move/up so the drag survives leaving the thin handle.
    useEffect(() => {
      const move = (event) => {
        if (!dragRef.current) return
        const parent = rootRef.current?.parentElement
        const room = parent === undefined || parent === null ? MAX_TREE_WIDTH : parent.clientWidth * 0.6
        const max = Math.min(MAX_TREE_WIDTH, Math.max(room, MIN_TREE_WIDTH))
        const next = Math.min(Math.max(dragStart.current.width + (dragStart.current.x - event.clientX), MIN_TREE_WIDTH), max)
        setWidth(next)
      }
      // Any pointer release or focus loss ends the drag and restores the cursor,
      // so a missed event can never leave the page stuck in col-resize.
      const stop = () => {
        if (!dragRef.current) return
        dragRef.current = false
        document.body.style.userSelect = ''
        document.body.style.cursor = ''
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', stop, true)
      window.addEventListener('pointercancel', stop, true)
      window.addEventListener('blur', stop)
      return () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', stop, true)
        window.removeEventListener('pointercancel', stop, true)
        window.removeEventListener('blur', stop)
        document.body.style.userSelect = ''
        document.body.style.cursor = ''
      }
    }, [])

    const startResize = (event) => {
      event.preventDefault()
      dragRef.current = true
      dragStart.current = { x: event.clientX, width: widthRef.current }
      document.body.style.userSelect = 'none'
      document.body.style.cursor = 'col-resize'
    }

    const resetResize = () => setWidth(260)

    const [showHidden, setShowHidden] = useState(() => {
      if (sameSession) return cache.showHidden
      try { return window.localStorage.getItem(`dsh-code-viewer.showHidden.${sessionId ?? ''}`) === '1' } catch { return false }
    })
    const showHiddenRef = useRef(showHidden)
    showHiddenRef.current = showHidden
    const [error, setError] = useState(null)
    const [previewPath, setPreviewPath] = useState(null)
    const expandedRef = useRef(expanded)
    expandedRef.current = expanded

    useEffect(() => {
      cache.sessionId = sessionId
      cache.rootEntries = rootEntries
      cache.expanded = expanded
      cache.gitManaged = gitManaged
      cache.gitMarks = gitMarks
      cache.showHidden = showHidden
    }, [sessionId, rootEntries, expanded, gitManaged, gitMarks, showHidden, cache])

    const refreshGit = useCallback(async () => {
      if (sessionId === null) return
      try {
        const status = await gitStatus(sessionId)
        setGitManaged(status.managed)
        setGitMarks(status.entries)
      } catch {
        setGitManaged(false)
        setGitMarks({})
      }
    }, [sessionId])

    const loadRoot = useCallback(async () => {
      if (sessionId === null) return
      setError(null)
      try {
        const entries = await listDirectory(ctx, sessionId, '')
        setRootEntries(rowsOf('', entries, showHiddenRef.current))
      } catch (err) {
        setError(String(err?.message ?? err))
        setRootEntries([])
      }
    }, [ctx, sessionId])

    /** Reload the root and every expanded directory, keeping expanded state. */
    const refreshTree = useCallback(async () => {
      if (sessionId === null) return
      await loadRoot()
      const open = expandedRef.current
      for (const path of Object.keys(open)) {
        try {
          const entries = await listDirectory(ctx, sessionId, path)
          setExpanded(previous => (previous[path] === undefined
            ? previous
            : { ...previous, [path]: { entries: rowsOf(path, entries, showHiddenRef.current), loading: false } }))
        } catch {
          // A directory that vanished simply keeps its old rows until next toggle.
        }
      }
      void refreshGit()
    }, [ctx, sessionId, loadRoot, refreshGit])

    useEffect(() => {
      const onFocus = () => {
        if (rootRef.current?.offsetParent === null) return
        void refreshTree()
      }
      const onVisibility = () => { if (document.visibilityState === 'visible') onFocus() }
      window.addEventListener('focus', onFocus)
      document.addEventListener('visibilitychange', onVisibility)
      return () => {
        window.removeEventListener('focus', onFocus)
        document.removeEventListener('visibilitychange', onVisibility)
      }
    }, [refreshTree])

    // The host preview header's reload button reloads the file content only; use
    // the same click to refresh our file tree as well (we no longer have a
    // separate refresh button in the search field).
    useEffect(() => {
      const onReloadClick = (event) => {
        const target = event.target instanceof Element
          ? event.target.closest('[data-textpreview-tool="reload"], [data-textpreview-reload-now]')
          : null
        if (target === null) return
        window.setTimeout(() => { void refreshTree() }, 250)
      }
      document.addEventListener('click', onReloadClick, true)
      return () => document.removeEventListener('click', onReloadClick, true)
    }, [refreshTree])

    useEffect(() => {
      // A different workspace must not inherit the previous tree.
      if (cache.sessionId !== null && cache.sessionId !== sessionId) {
        setExpanded({})
        setRootEntries([])
        setGitMarks({})
      }
      // The Remote may still be acquiring; list again as soon as it exists.
      // Refresh the root AND every expanded directory: after a remount (e.g.
      // the host reload button re-rendering the preview) expanded state comes
      // from the module cache, so a root-only load would keep stale children.
      whenRemote(() => { void refreshTree() })
      void refreshTree()
      // `git status` walks the whole work tree, so poll slowly and only while
      // the navigator is actually on screen.
      const id = window.setInterval(() => {
        if (rootRef.current?.offsetParent === null) return
        void refreshGit()
      }, 15000)
      return () => window.clearInterval(id)
    }, [refreshTree, refreshGit])

    // Keep the preview highlight in sync with the open helper's memory.
    useEffect(() => {
      const id = window.setInterval(() => {
        if (sessionId === null) {
          setPreviewPath(null)
          return
        }
        const address = currentPreview(sessionId)
        const path = address === null ? null : (parseAddress(address)?.path ?? null)
        setPreviewPath(path)
      }, 400)
      return () => window.clearInterval(id)
    }, [sessionId])

    /** Toggle hidden entries and relist, so they appear or disappear everywhere. */
    const toggleHidden = useCallback(() => {
      setShowHidden(previous => {
        const next = !previous
        try { window.localStorage.setItem(`dsh-code-viewer.showHidden.${sessionId ?? ''}`, next ? '1' : '0') } catch { /* storage may be denied */ }
        return next
      })
      setExpanded({})
      void loadRoot()
    }, [loadRoot, sessionId])

    const onToggle = useCallback(async (path) => {
      if (expandedRef.current[path] !== undefined) {
        setExpanded((previous) => {
          const next = { ...previous }
          delete next[path]
          return next
        })
        return
      }
      setExpanded(previous => ({ ...previous, [path]: { entries: [], loading: true } }))
      if (sessionId === null) return
      try {
        const entries = await listDirectory(ctx, sessionId, path)
        setExpanded(previous => ({
          ...previous,
          [path]: { entries: rowsOf(path, entries, showHiddenRef.current), loading: false },
        }))
      } catch (err) {
        setExpanded(previous => ({
          ...previous,
          [path]: { entries: [], error: String(err?.message ?? err), loading: false },
        }))
      }
    }, [ctx, sessionId])

    /** Expand every ancestor of one file so its row can be shown selected. */
    const revealDirectory = useCallback(async (path) => {
      if (sessionId === null) return
      const parts = path.split('/').slice(0, -1)
      const additions = {}
      let base = ''
      for (const part of parts) {
        base = base === '' ? part : `${base}/${part}`
        if (expandedRef.current[base] !== undefined) continue
        try {
          additions[base] = { entries: rowsOf(base, await listDirectory(ctx, sessionId, base), showHiddenRef.current), loading: false }
        } catch (err) {
          additions[base] = { entries: [], error: String(err?.message ?? err), loading: false }
        }
      }
      if (Object.keys(additions).length > 0) setExpanded(previous => ({ ...previous, ...additions }))
    }, [ctx, sessionId])

    // Like the host navigator: open the tree down to the file this pane shows.
    useEffect(() => {
      const path = currentPathOf(info)
      if (path === null || path.length === 0 || rootEntries.length === 0) return
      if (revealedFor.current === path) return
      revealedFor.current = path
      void revealDirectory(path)
    }, [info, rootEntries.length, revealDirectory])

    const onOpen = useCallback((path, mode = 'preview') => {
      if (sessionId === null) return
      const address = fileAddress(sessionId, path)
      // Host navigator input supplies onOpen(address); prefer it so we stay in-pane.
      if (typeof props.onOpen === 'function') {
        props.onOpen(address)
        setPreviewPath(mode === 'preview' ? path : null)
        return
      }
      const panel = info?.panel
      const placement = page && panel?.isFloating !== true && typeof panel?.id === 'string'
        ? { paneId: panel.id }
        : {}
      // Single click opens temporary; double click toggles temporary ↔ pinned.
      const result = mode === 'toggle'
        ? toggleFilePreviewMode(ctx.sidebarRight, address, placement, sessionId ?? '')
        : openFile(ctx.sidebarRight, address, mode, placement, sessionId ?? '')
      setPreviewPath(result === 'preview' ? path : null)
    }, [ctx.sidebarRight, info?.panel, page, props.onOpen, sessionId])

    /** Copy one string, falling back to a hidden textarea when the API is denied. */
    const copyText = async (text) => {
      try {
        if (navigator.clipboard?.writeText !== undefined) {
          await navigator.clipboard.writeText(text)
          return true
        }
      } catch {
        // Fall through to the manual path.
      }
      const area = document.createElement('textarea')
      area.value = text
      document.body.appendChild(area)
      area.select()
      const ok = document.execCommand('copy')
      area.remove()
      return ok
    }

    /** Run one context-menu action for the clicked entry. */
    const runAction = async (action, entry) => {
      setMenu(null)
      if (sessionId === null) return
      try {
        if (action === 'relative') {
          await copyText(entry.path)
          return
        }
        if (action === 'chat') {
          props.onAddToChat?.(entry.path)
          return
        }
        // Reveal does not need the file's content. Reading it first broke
        // directories (readFileOf throws on a folder) and skipped the reveal.
        if (action === 'reveal') {
          const result = await revealFileOf(sessionId, entry.path)
          if (result?.ok === true) {
            setError(null)
          } else {
            console.warn('[dsh-code-plugin] reveal failed', result)
            setError(String(result?.reason ?? 'reveal failed'))
          }
          return
        }
        const file = await readFileOf(sessionId, entry.path)
        if (action === 'path') {
          await copyText(file.absolutePath)
        } else if (action === 'content') {
          await copyText(file.text)
        }
      } catch (error) {
        console.warn('[dsh-code-plugin] file action failed', action, error)
        setError(String(error?.message ?? error))
      }
    }

    // Every entry we know, flat: the host tree factory derives levels from paths.
    const allEntries = [...rootEntries]
    for (const node of Object.values(expanded)) {
      if (Array.isArray(node?.entries)) allEntries.push(...node.entries)
    }

    if (!drawn) return null
    if (sessionId === null) {
      return <div className="cv-files"><div className="cv-files-empty">{t('noSession')}</div></div>
    }

    return (
      <div className={`cv-files${page ? ' cv-files-page' : ''}`} ref={rootRef}
        style={page ? undefined : { width: `${Math.round(width)}px` }}>
        {page
          ? null
          : (
            <div className="cv-files-resize" role="separator" aria-orientation="vertical"
              title={t('resizeTree')} onPointerDown={startResize} onDoubleClick={resetResize} />
          )}
        <div className="cv-files-searchbar">
          <div className="cv-files-searchfield">
            <span className="cv-files-searchicon" aria-hidden="true">
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
                <circle cx="6.9" cy="6.9" r="5.0" stroke="currentColor" strokeWidth="1.4" />
                <path d="m10.8 10.8 3.9 3.9" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
              </svg>
            </span>
            <input
              className="cv-files-searchinput"
              value={query}
              placeholder={t('searchFiles')}
              onChange={event => setQuery(event.target.value)}
            />
            <button type="button" className="cv-files-searchtool"
              title={showHidden ? t('hideHidden') : t('showHidden')}
              aria-pressed={showHidden}
              onClick={toggleHidden}
              dangerouslySetInnerHTML={{ __html: showHidden ? EYE_SVG : EYE_OFF_SVG }}
            />
          </div>
        </div>
        {error !== null ? <div className="cv-files-note">{error}</div> : null}
        <FileTree
          entries={allEntries}
          expanded={expanded}
          query={query}
          gitMarks={gitMarks}
          gitManaged={gitManaged}
          previewPath={previewPath}
          currentPath={currentPathOf(info)}
          onToggle={onToggle}
          onOpen={onOpen}
          onContextMenu={(entry, event) => {
            event.preventDefault()
            event.stopPropagation()
            setMenu({
              entry,
              x: Math.min(event.clientX, window.innerWidth - 220),
              y: Math.min(event.clientY, window.innerHeight - 220),
            })
          }}
          t={t}
          sessionId={sessionId}
          renderFactorySlot={props.renderFactorySlot}
        />
        {menu === null
          ? null
          : (
            <>
              <div className="cv-files-menu-backdrop" onClick={() => setMenu(null)} />
              <div className="cv-files-menu" style={{ left: `${menu.x}px`, top: `${menu.y}px` }} role="menu">
                {[
                  ['chat', t('addToChat')],
                  ['reveal', t('revealInFinder')],
                  ['path', t('copyPath')],
                  ['relative', t('copyRelativePath')],
                  ['content', t('copyFileContent')],
                ].map(([action, label]) => (
                  <button key={action} type="button" className="cv-files-menu-item" role="menuitem"
                    onClick={() => { void runAction(action, menu.entry) }}>{label}</button>
                ))}
              </div>
            </>
            )}
      </div>
    )
  }
}
