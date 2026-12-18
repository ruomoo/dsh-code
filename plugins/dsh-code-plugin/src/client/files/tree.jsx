/**
 * Workspace file tree rows, mirroring the host navigator's tree: nested lists
 * with an 18px indent, 5px/10px rows, folder glyphs, and a right-edge accessory
 * carrying the git mark.
 */
import { React } from '../context.js'
import { categorySvgOf } from './category-icons.js'
import { FILE_TYPE_SVG, FOLDER_CLOSED_SVG, FOLDER_OPEN_SVG, fileTypeOf } from './file-icons.js'
import { gitBadge } from './git.js'

/** Badge colours by suffix, matching the host's type sheet colours. */
const TYPE_BADGES = {
  ts: ['#3178c6', '#ffffff'], tsx: ['#3178c6', '#ffffff'], js: ['#f1e05a', '#1f1f1f'],
  mjs: ['#f1e05a', '#1f1f1f'], cjs: ['#f1e05a', '#1f1f1f'], jsx: ['#61dafb', '#1f1f1f'],
  py: ['#3572A5', '#ffffff'], java: ['#b07219', '#ffffff'], json: ['#cbcb41', '#1f1f1f'],
  md: ['#519aba', '#ffffff'], css: ['#563d7c', '#ffffff'], scss: ['#c6538c', '#ffffff'],
  html: ['#e34c26', '#ffffff'], yml: ['#cb171e', '#ffffff'], yaml: ['#cb171e', '#ffffff'],
  sh: ['#89e051', '#1f1f1f'], go: ['#00ADD8', '#1f1f1f'], rs: ['#dea584', '#1f1f1f'],
  rb: ['#701516', '#ffffff'], php: ['#4F5D95', '#ffffff'], c: ['#555555', '#ffffff'],
  h: ['#555555', '#ffffff'], cpp: ['#f34b7d', '#ffffff'], sql: ['#e38c00', '#1f1f1f'],
  toml: ['#9c4221', '#ffffff'],
}

/** @param {string} name - file name. @returns {{ color: string, ink: string, label: string }} its badge. */
function badgeOf(name) {
  const dot = name.lastIndexOf('.')
  const suffix = dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
  const [color, ink] = TYPE_BADGES[suffix] ?? ['#8a8f98', '#ffffff']
  const label = suffix === '' ? name.slice(0, 1).toUpperCase() : suffix.toUpperCase().slice(0, 3)
  return { color, ink, label }
}

/** 16px folder glyph, exactly the host's folder-open / folder-close artwork. */
function FolderIcon({ open }) {
  return (
    <span
      className="cv-files-glyph"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: open ? FOLDER_OPEN_SVG : FOLDER_CLOSED_SVG }}
    />
  )
}

/** 16px type badge: host artwork for known types, a coloured suffix square otherwise. */
function FileIcon({ name }) {
  const type = fileTypeOf(name)
  const artwork = type === null ? undefined : FILE_TYPE_SVG[type]
  if (artwork !== undefined) {
    return (
      <svg
        width="16" height="16" viewBox="0 0 20 20" aria-hidden="true"
        dangerouslySetInnerHTML={{ __html: artwork }}
      />
    )
  }
  const category = categorySvgOf(name)
  if (category !== null) {
    return <span className="cv-files-glyph" aria-hidden="true" dangerouslySetInnerHTML={{ __html: category }} />
  }
  const { color, ink, label } = badgeOf(name)
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <rect x="1" y="1" width="14" height="14" rx="3" fill={color} />
      <text x="8" y="10.7" textAnchor="middle" fontSize={label.length > 2 ? '6' : '7'} fontWeight="700"
        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace" fill={ink}>{label}</text>
    </svg>
  )
}

/**
 * @param {object} props
 * @param {Array<{ name: string, type: string, path: string }>} props.entries
 * @param {Record<string, { entries?: object[], loading?: boolean, error?: string }>} props.expanded
 * @param {Record<string, string>} props.gitMarks
 * @param {boolean} props.gitManaged
 * @param {string | null} props.previewPath
 * @param {string | null} props.currentPath
 * @param {(path: string) => void} props.onToggle
 * @param {(path: string, mode: 'preview' | 'permanent') => void} props.onOpen
 * @param {(key: string) => string} props.t
 */
/** Remembered scrollTop per session, so reopening a file does not jump to top. */
const scrollMemory = new Map()

export function FileTree({ onContextMenu,
  entries,
  expanded,
  gitMarks,
  gitManaged,
  previewPath,
  currentPath,
  onToggle,
  onOpen,
  t,
  sessionId = null,
}) {
  const { useEffect, useRef } = React
  const treeRef = useRef(null)
  const restoreKey = sessionId ?? ''
  // Restore after the rows exist (the tree is empty on the first render after a
  // remount), and keep saving whenever the user scrolls.
  useEffect(() => {
    const node = treeRef.current
    if (node === null || entries.length === 0) return
    const saved = scrollMemory.get(restoreKey)
    if (saved === undefined || Math.abs(node.scrollTop - saved) < 1) return
    node.scrollTop = saved
  }, [entries, expanded, restoreKey])
  const markOf = (path) => {
    if (!gitManaged) return null
    const direct = gitMarks[path]
    if (direct) return gitBadge(direct)
    const prefix = `${path}/`
    for (const key of Object.keys(gitMarks)) {
      if (key.startsWith(prefix)) return '•'
    }
    return null
  }

  const level = (list, depth) => (
    <ul className="cv-files-level">
      {list.map((entry) => {
        const isDir = entry.type === 'directory'
        const open = expanded[entry.path]
        const mark = markOf(entry.path)
        const isPreview = !isDir && previewPath === entry.path
        const isCurrent = !isDir && currentPath === entry.path
        const children = isDir && open !== undefined && open.loading !== true && open.error === undefined && Array.isArray(open.entries)
        return (
          <li key={entry.path} className="cv-files-item">
            <div
              onContextMenuCapture={(event) => onContextMenu?.(entry, event)}
              className={[
              'cv-files-row',
              isCurrent ? 'cv-files-current' : '',
              isPreview ? 'cv-files-preview' : '',
              entry.hidden === true ? 'cv-files-hidden' : '',
            ].filter(Boolean).join(' ')}>
              <button
                type="button"
                className="cv-files-action"
                title={entry.path}
                aria-expanded={isDir ? open !== undefined : undefined}
                onClick={(event) => {
                  if (isDir) {
                    onToggle(entry.path)
                    return
                  }
                  // The second click of a double click is ignored; onDoubleClick
                  // then pins the already-opened file permanently.
                  if (event.detail >= 2) return
                  onOpen(entry.path, 'preview')
                }}
                onDoubleClick={(event) => {
                  if (isDir) return
                  event.preventDefault()
                  // Toggle: preview → pinned, pinned → preview.
                  onOpen(entry.path, 'toggle')
                }}
              >
                <span className="cv-files-icon">
                  {isDir ? <FolderIcon open={open !== undefined} /> : <FileIcon name={entry.name} />}
                </span>
                <span className={`cv-files-name${isPreview ? ' cv-files-name-preview' : ''}`}>{entry.name}</span>
              </button>
              {mark === null ? null : (
                <span className="cv-files-accessory">
                  <span className={`cv-files-git cv-files-git-${mark === '•' ? 'dir' : mark}`}>{mark}</span>
                </span>
              )}
            </div>
            {children ? level(open.entries, depth + 1) : null}
            {isDir && open !== undefined && open.loading === true
              ? <div className="cv-files-note">{t('loading')}</div>
              : null}
            {isDir && open !== undefined && open.error !== undefined
              ? <div className="cv-files-note">{open.error}</div>
              : null}
          </li>
        )
      })}
    </ul>
  )

  if (entries.length === 0) return <div className="cv-files-note">{t('emptyDirectory')}</div>
  return (
    <div className="cv-files-tree" ref={treeRef}
      onScroll={(event) => { scrollMemory.set(restoreKey, event.currentTarget.scrollTop) }}>
      {level(entries, 0)}
    </div>
  )
}
