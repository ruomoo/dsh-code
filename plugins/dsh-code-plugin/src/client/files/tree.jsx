/**
 * Workspace file tree, rendered through the host's reusable `sidebar.files.tree`
 * Component Factory (DSH 0.3+).
 *
 * The factory owns row drawing, ordering, icons, empty/loading copy, current-row
 * marking and the per-row accessory slot. This module keeps the parts the host
 * tree does not provide: git status badges (via the accessory slot), the
 * temporary-preview marker, and our single/double click → preview/pin policy.
 */
import { React } from '../context.js'
import { gitBadge } from './git.js'

/**
 * Git/preview state for the accessory slot: locals receive only `{ entry }`.
 * Created lazily — this module is imported before the host React is installed.
 */
let accessoryContext = null
const ACCESSORY_DEFAULT = { marks: {}, managed: false, previewPath: null, previewLabel: '' }
function getAccessoryContext() {
  if (accessoryContext === null) accessoryContext = React.createContext(ACCESSORY_DEFAULT)
  return accessoryContext
}

/**
 * Row accessory: git status badge and the temporary-preview marker.
 * @param {object} props - `{ entry }` from the factory's local slot.
 * @returns {object | null} the trailing content.
 */
function TreeAccessory({ entry }) {
  const info = React.useContext(getAccessoryContext())
  let mark = null
  if (info.managed) {
    const direct = info.marks[entry.path]
    if (direct) {
      mark = gitBadge(direct)
    } else {
      const prefix = `${entry.path}/`
      for (const key of Object.keys(info.marks)) {
        if (key.startsWith(prefix)) { mark = '•'; break }
      }
    }
  }
  const isPreview = info.previewPath === entry.path
  if (mark === null && !isPreview) return null
  return (
    <span className="cv-files-accessory">
      {isPreview ? <span className="cv-files-preview-dot" title={info.previewLabel} aria-hidden="true">●</span> : null}
      {mark === null
        ? null
        : <span className={`cv-files-git cv-files-git-${mark === '•' ? 'dir' : mark}`}>{mark}</span>}
    </span>
  )
}

/** Stable occurrence options: a fresh `slots` object would redraw the tree every render. */
const TREE_OPTIONS = { slots: { accessory: TreeAccessory }, fallback: null }

/** Remembered scrollTop per session, so reopening a file does not jump to top. */
const scrollMemory = new Map()

/**
 * @param {object} props
 * @param {Array<{ name: string, type: string, path: string }>} props.entries - every known entry (flat).
 * @param {Record<string, { entries?: object[], loading?: boolean, error?: string }>} props.expanded
 * @param {Record<string, string>} props.gitMarks
 * @param {boolean} props.gitManaged
 * @param {string | null} props.previewPath
 * @param {string | null} props.currentPath
 * @param {(path: string) => void} props.onToggle
 * @param {(path: string, mode: 'preview' | 'permanent' | 'toggle') => void} props.onOpen
 * @param {(entry: object, event: object) => void} props.onContextMenu
 * @param {(key: string) => string} props.t
 * @param {string} [props.query] - filter text.
 * @param {string | null} [props.sessionId]
 * @param {(name: string, input: object, options: object) => object} props.renderFactorySlot
 */
export function FileTree({
  entries,
  expanded,
  gitMarks,
  gitManaged,
  previewPath,
  currentPath,
  onToggle,
  onOpen,
  onContextMenu,
  t,
  query = '',
  sessionId = null,
  renderFactorySlot,
}) {
  const { useEffect, useRef } = React
  const treeRef = useRef(null)
  const currentRow = useRef(null)
  const scrolledFor = useRef(null)
  const lastOpen = useRef({ path: '', time: 0 })
  const restoreKey = sessionId ?? ''

  const needle = query.trim().toLowerCase()
  let shown = entries
  let shownExpanded = Object.keys(expanded)
  if (needle.length > 0) {
    const matches = entries.filter(entry => entry.name.toLowerCase().includes(needle))
    // Matches plus their ancestor directories; expanding the ancestors lets the
    // factory draw each match at its own depth.
    const byPath = new Map(entries.map(entry => [entry.path, entry]))
    const withParents = new Map()
    const expandedSet = new Set()
    for (const entry of matches) {
      withParents.set(entry.path, entry)
      let parent = entry.path
      while (parent.includes('/')) {
        parent = parent.slice(0, parent.lastIndexOf('/'))
        expandedSet.add(parent)
        if (!withParents.has(parent)) {
          const known = byPath.get(parent)
          withParents.set(parent, known ?? {
            name: parent.slice(parent.lastIndexOf('/') + 1),
            type: 'directory',
            path: parent,
          })
        }
      }
    }
    shown = [...withParents.values()]
    shownExpanded = [...expandedSet]
  }

  // Factory input entries: path + name + standard meta.
  const treeEntries = shown.map(entry => ({
    path: entry.path,
    name: entry.name,
    meta: {
      kind: entry.type === 'directory' ? 'directory' : entry.type === 'other' ? 'other' : 'file',
      ...(entry.hidden === true ? { hidden: true } : {}),
    },
  }))

  const directories = {}
  if (needle.length === 0) {
    for (const path of Object.keys(expanded)) {
      const node = expanded[path]
      if (node === undefined) continue
      if (node.loading === true) directories[path] = { loading: true }
      else if (node.error !== undefined) directories[path] = { failure: String(node.error) }
    }
  }

  const expandedKey = shownExpanded.join('|')

  // Restore scroll after the rows exist (empty on the first render after remount).
  // Depend on primitive keys only: `entries`/`expanded` are new objects each
  // render after the factory migration, which made this effect run on EVERY
  // render and reset the scroll position the scroll-to-current had just set.
  useEffect(() => {
    const node = treeRef.current
    if (node === null || treeEntries.length === 0) return
    const saved = scrollMemory.get(restoreKey)
    if (saved === undefined || Math.abs(node.scrollTop - saved) < 1) return
    node.scrollTop = saved
  }, [expandedKey, treeEntries.length, restoreKey])

  // Keep the current row in view when the active file changes. The row is
  // often not drawn yet: switching tabs expands its ancestor directories
  // asynchronously, so re-run when the expansion / entry count changes too
  // (the pre-factory version had the same deps).
  useEffect(() => {
    if (currentPath !== null && currentRow.current !== null) {
      scrolledFor.current = currentPath
      currentRow.current.scrollIntoView?.({ block: 'nearest' })
      scrollMemory.set(restoreKey, treeRef.current?.scrollTop ?? 0)
    }
    console.info('[dsh-code-plugin] scroll current row', {
      currentPath,
      hasRow: currentRow.current !== null,
      expandedKey,
      entries: treeEntries.length,
    })
  }, [currentPath, expandedKey, treeEntries.length])

  /** First click opens a preview; a second click on the same row toggles pin. */
  const handleOpen = (entry) => {
    const now = Date.now()
    const previous = lastOpen.current
    if (previous.path === entry.path && now - previous.time < 400) {
      lastOpen.current = { path: '', time: 0 }
      onOpen(entry.path, 'toggle')
    } else {
      lastOpen.current = { path: entry.path, time: now }
      onOpen(entry.path, 'preview')
    }
  }

  const input = {
    root: '',
    entries: treeEntries,
    expanded: shownExpanded,
    directories,
    highlight: needle.length > 0 ? query.trim() : undefined,
    current: currentPath ?? undefined,
    currentRef: (node) => {
      currentRow.current = node
      // The effect above can miss the moment the row is first drawn (after an
      // async ancestor expansion). The ref callback runs exactly when the
      // factory attaches the current row, so scroll here too.
      if (node !== null && scrolledFor.current !== currentPath) {
        scrolledFor.current = currentPath
        node.scrollIntoView?.({ block: 'nearest' })
        scrollMemory.set(restoreKey, treeRef.current?.scrollTop ?? 0)
      }
    },
    onToggle: (entry) => { onToggle(entry.path) },
    onOpen: handleOpen,
    rowTriggerProps: (entry) => ({
      onContextMenu: (event) => { onContextMenu?.(entry, event) },
    }),
  }

  if (treeEntries.length === 0) {
    return <div className="cv-files-note">{t('emptyDirectory')}</div>
  }

  const AccessoryContext = getAccessoryContext()
  const body = typeof renderFactorySlot === 'function'
    ? renderFactorySlot('sidebar.files.tree', input, TREE_OPTIONS)
    : null

  return (
    <AccessoryContext.Provider value={{ marks: gitMarks, managed: gitManaged, previewPath, previewLabel: t('mdPreview') }}>
      <div className="cv-files-tree" ref={treeRef}
        onScroll={(event) => { scrollMemory.set(restoreKey, event.currentTarget.scrollTop) }}>
        {body ?? <div className="cv-files-note">{t('emptyDirectory')}</div>}
      </div>
    </AccessoryContext.Provider>
  )
}
