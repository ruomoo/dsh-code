/**
 * The Changes tab: every working-tree change of the session in file-tree order,
 * with the git status letter, added/removed counts, and an inline diff under the
 * selected row.
 */
import { React, primitives } from '../context.js'
import { branchesOf, changesOf, checkout, commitDiffOf, commitFilesOf, commitsOf, commitChanges, diffTextOf, fileAddress, readFileOf, revealFileOf } from '../requests.js'

/** Default width of the changed-files tree, also used by the reset gesture. */
const DEFAULT_TREE_WIDTH = 260
/** Shared resize bounds for both file trees. */
const MIN_TREE_WIDTH = 160
const MAX_TREE_WIDTH = 720

/** Diff text per session:path, so switching tabs back does not refetch. */
const diffCache = new Map()

/** Drop cached diffs whose file stats changed, so the next mount refetches them. */
function pruneDiffCache(sessionId, files) {
  const seen = new Set(files.map(file => `${sessionId}:${file.path}`))
  for (const key of [...diffCache.keys()]) {
    if (!key.startsWith(`${sessionId}:`)) continue
    const path = key.slice(String(sessionId).length + 1)
    const file = files.find(item => item.path === path)
    const cached = diffCache.get(key)
    const stale = file === undefined
      || cached.added !== file.added
      || cached.removed !== file.removed
      || cached.mtime !== file.mtime
    if (stale) diffCache.delete(key)
    seen.delete(key)
  }
}

/** Stable keys: layout memories survive rebuilds and page reloads. */
const WIDTH_KEY = 'dsh-code-viewer.changesFilesWidth'
const COLLAPSED_KEY = 'dsh-code-viewer.collapsedDiffs'

/** @returns {Set<string>} the paths whose diffs were left collapsed. */
function readCollapsedDiffs(sessionId) {
  try {
    const all = JSON.parse(window.localStorage.getItem(COLLAPSED_KEY) ?? '{}')
    const list = all?.[String(sessionId)] ?? []
    return new Set(Array.isArray(list) ? list.filter(path => typeof path === 'string') : [])
  } catch {
    return new Set()
  }
}

/** Persist one session's collapsed paths without disturbing the others. */
function writeCollapsedDiffs(sessionId, collapsed) {
  try {
    const all = JSON.parse(window.localStorage.getItem(COLLAPSED_KEY) ?? '{}')
    all[String(sessionId)] = [...collapsed]
    window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify(all))
  } catch {
    // Storage may be denied; collapsing still works for this mount.
  }
}

/** Natural, case-insensitive order over path segments, like the file tree. */
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/**
 * Compare two workspace paths segment by segment, so a directory's files stay
 * together in tree order rather than plain string order.
 * @param {string} left - one path.
 * @param {string} right - the other.
 * @returns {number} sort order.
 */
function byTreeOrder(left, right) {
  const a = left.split('/')
  const b = right.split('/')
  for (let index = 0; index < Math.min(a.length, b.length); index += 1) {
    if (a[index] === b[index]) continue
    // A segment that has more path below it is a directory: directories come first.
    const aDir = index < a.length - 1
    const bDir = index < b.length - 1
    if (aDir !== bDir) return aDir ? -1 : 1
    return collator.compare(a[index], b[index])
  }
  return a.length - b.length
}

/**
 * Build a directory tree from changed file paths.
 * @param {object[]} files - changed files, each with a path.
 * @returns {object[]} root nodes, directories before files, tree order.
 */
function buildTree(files) {
  const root = { children: new Map() }
  for (const file of files) {
    const parts = file.path.split('/')
    let node = root
    let walked = ''
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index]
      walked = walked === '' ? part : `${walked}/${part}`
      const last = index === parts.length - 1
      if (!node.children.has(part)) {
        node.children.set(part, { name: part, path: walked, children: new Map(), file: last ? file : null })
      } else if (last) {
        node.children.get(part).file = file
      }
      node = node.children.get(part)
    }
  }
  const toList = (node) => [...node.children.values()]
    .sort((left, right) => {
      const leftDir = left.children.size > 0 ? 0 : 1
      const rightDir = right.children.size > 0 ? 0 : 1
      return leftDir - rightDir || collator.compare(left.name, right.name)
    })
  const convert = (node) => ({
    ...node,
    entries: node.children.size === 0 ? [] : convertChildren(node),
  })
  const convertChildren = (node) => toList(node).map(child => convert(child))
  return convertChildren(root)
}

/** Lines of a patch that are git bookkeeping rather than content. */
const PATCH_HEADERS = [
  'diff --git ', 'index ', 'new file mode ', 'deleted file mode ', 'old mode ', 'new mode ',
  'similarity index ', 'rename from ', 'rename to ', '--- ', '+++ ', '\\ No newline',
]

/** @param {string} text - a unified patch. @returns {string[]} its content lines. */
function contentLines(text) {
  return text.split('\n').filter(line => !PATCH_HEADERS.some(prefix => line.startsWith(prefix)))
}

/**
 * Commit timestamp, formatted with Intl so it follows the host language:
 * today → "10:23", this week → "周三 10:23", this year → "12-06", older → "2025-12-06".
 * @param {number} ms - commit time in milliseconds.
 * @returns {{ text: string, full: string }} compact label plus the full value.
 */
function formatCommitTime(ms) {
  const locale = document.documentElement.lang || navigator.language || 'en'
  const then = new Date(ms)
  const now = new Date()
  const monthDay = new Intl.DateTimeFormat(locale, { month: '2-digit', day: '2-digit' })
  const withYear = new Intl.DateTimeFormat(locale, { year: 'numeric', month: '2-digit', day: '2-digit' })
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' })
  const full = new Intl.DateTimeFormat(locale, {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(then)
  const sameDay = then.toDateString() === now.toDateString()
  if (sameDay) return { text: time.format(then), full }
  const days = (now.getTime() - ms) / 86400000
  if (days < 7) {
    const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(then)
    return { text: `${weekday} ${time.format(then)}`, full }
  }
  if (then.getFullYear() === now.getFullYear()) return { text: monthDay.format(then), full }
  return { text: withYear.format(then), full }
}

/** Status letter to the class that colours it like VS Code. */
function statusClass(status) {
  return `cv-changes-status cv-changes-${status === 'U' ? 'U' : status}`
}

/**
 * One file's diff, drawn under its row.
 * @param {object} props - session, path, and copy.
 * @returns {object} the diff block.
 */
function DiffBlock({ sessionId, path, t, added = null, removed = null, mtime = null, reloadToken = 0, commitHash = null }) {
  const { useEffect, useState } = React
  const key = `${sessionId}:${commitHash ?? ''}:${path}`
  const cached = diffCache.get(key)
  const [state, setState] = useState(() => (cached === undefined
    ? { loading: true, lines: [], error: null }
    : { loading: false, lines: cached.lines, error: null }))
  useEffect(() => {
    if (reloadToken === 0 && diffCache.has(key)) return undefined
    let cancelled = false
    const load = commitHash === null
      ? diffTextOf(sessionId, path)
      : commitDiffOf(sessionId, commitHash, path)
    load.then((result) => {
      if (cancelled) return
      if (commitHash !== null) {
        console.info('[dsh-code-plugin] commit diff result', {
          hash: commitHash,
          path,
          length: (result.text ?? '').length,
          hunks: (result.text ?? '').includes('@@'),
        })
      }
      const lines = contentLines(result.text ?? '')
      if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
      diffCache.set(key, { lines, added, removed, mtime })
      setState({ loading: false, lines, error: null })
    }).catch((error) => {
      if (!cancelled) setState({ loading: false, lines: [], error: String(error?.message ?? error) })
    })
    return () => { cancelled = true }
  }, [key, sessionId, path, added, removed, mtime, reloadToken, commitHash])

  if (state.loading) return <div className="cv-diff-inline"><div className="cv-files-note">{t('loading')}</div></div>
  if (state.error !== null) return <div className="cv-diff-inline"><div className="cv-files-note">{state.error}</div></div>
  if (state.lines.length === 0) return <div className="cv-diff-inline"><div className="cv-files-note">{t('noChanges')}</div></div>
  let newLine = 0
  return (
    <div className="cv-diff-inline">
      {state.lines.map((line, index) => {
        const kind = line.startsWith('@@') ? 'hunk' : line.startsWith('+') ? 'add' : line.startsWith('-') ? 'del' : 'ctx'
        let number = null
        if (kind === 'hunk') {
          const match = /@@ -\d+(?:,\d+)? \+(\d+)/.exec(line)
          if (match !== null) newLine = Number(match[1])
        } else if (kind === 'add' || kind === 'ctx') {
          number = newLine
          newLine += 1
        }
        return (
          <div key={index} className={`cv-diff-line cv-diff-${kind}`}>
            <span className="cv-diff-num">{number === null ? '' : number}</span>
            <span className="cv-diff-text">{line === '' ? ' ' : line}</span>
          </div>
        )
      })}
    </div>
  )
}

/**
 * @param {object} props - slot props: the session and the sidebar face.
 * @returns {object} the changes list.
 */
export function ChangesPanel(props) {
  const { useCallback, useEffect, useRef, useState } = React
  // `useTabInfo` is a real React hook: it must run during render, never in an
  // effect (calling it there throws React error #321).
  const tabInfo = props.useTabInfo?.() ?? null
  const tabActions = tabInfo?.tab?.actions ?? null
  const sessionId = props.sessionId ?? tabInfo?.sidebar?.sessionId ?? null
  const t = props.t ?? (key => key)
  const [state, setState] = useState({ loading: true, managed: true, branch: null, files: [], error: null })
  const [collapsed, setCollapsed] = useState(() => readCollapsedDiffs(sessionId))
  const [branches, setBranches] = useState({ current: null, list: [] })
  const [menuOpen, setMenuOpen] = useState(false)
  const [branchError, setBranchError] = useState(null)
  const [scope, setScope] = useState('all')
  const [scopeOpen, setScopeOpen] = useState(false)
  const [copiedPath, setCopiedPath] = useState(null)
  const [commitOpen, setCommitOpen] = useState(false)
  const [commitBusy, setCommitBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)
  const [fileMenu, setFileMenu] = useState(null)
  const [history, setHistory] = useState({ items: [], hasMore: false, loading: false })
  // Placement of the hover submenu: it flips left when the pane is narrow.
  const [submenu, setSubmenu] = useState({ side: 'right', width: 420, left: 0, top: 0 })
  // Hover-intent: a short grace period keeps the submenu alive while the pointer
  // crosses the gap, without requiring a click to pin it.
  const [historyOpen, setHistoryOpen] = useState(false)
  // The commit being inspected: its files replace the work-tree view.
  const [commitView, setCommitView] = useState(null)
  const historyTimer = useRef(0)
  const [toast, setToast] = useState(null)
  const HostToast = primitives?.Toast
  const HostTooltip = primitives?.Tooltip
  /** Wrap one control in the host tooltip when the primitive is available. */
  const withTooltip = (label, node) => (HostTooltip === undefined
    ? node
    : <HostTooltip label={label} side="bottom" delayMs={400}>{node}</HostTooltip>)
  const RefreshIcon = primitives?.IconRefreshOutlineRegular
  const [closedDirs, setClosedDirs] = useState(() => new Set())
  const [unchecked, setUnchecked] = useState(() => new Set())
  const [flashPath, setFlashPath] = useState(null)
  const listRef = useRef(null)
  const splitRef = useRef(null)
  const draggingRef = useRef(false)
  const [treeWidth, setTreeWidth] = useState(() => {
    const saved = Number(window.localStorage.getItem(WIDTH_KEY))
    return Number.isFinite(saved) && saved >= MIN_TREE_WIDTH ? saved : DEFAULT_TREE_WIDTH
  })

  useEffect(() => {
    window.localStorage.setItem(WIDTH_KEY, String(Math.round(treeWidth)))
  }, [treeWidth])

  useEffect(() => {
    writeCollapsedDiffs(sessionId, collapsed)
  }, [sessionId, collapsed])


  // Window-level listeners keep the drag alive outside the thin handle.
  const resizeMove = (event) => {
    if (!draggingRef.current) return
    const box = splitRef.current?.getBoundingClientRect()
    if (box === undefined || box === null) return
    const max = Math.min(MAX_TREE_WIDTH, Math.max(box.width * 0.6, MIN_TREE_WIDTH))
    setTreeWidth(Math.min(Math.max(box.right - event.clientX, MIN_TREE_WIDTH), max))
  }

  const endResize = () => {
    if (!draggingRef.current) return
    draggingRef.current = false
    window.removeEventListener('pointermove', resizeMove)
    window.removeEventListener('pointerup', endResize)
    window.removeEventListener('pointercancel', endResize)
    document.body.style.userSelect = ''
    document.body.style.cursor = ''
  }

  /** Double-click the divider to restore the default width. */
  const resetResize = () => {
    setTreeWidth(DEFAULT_TREE_WIDTH)
    window.localStorage.removeItem(WIDTH_KEY)
  }

  /** Drag the divider to resize the changed-files tree. */
  const startResize = (event) => {
    event.preventDefault()
    if (draggingRef.current) return
    draggingRef.current = true
    window.addEventListener('pointermove', resizeMove)
    window.addEventListener('pointerup', endResize, true)
    window.addEventListener('pointercancel', endResize, true)
    document.body.style.userSelect = 'none'
    document.body.style.cursor = 'col-resize'
  }

  useEffect(() => () => {
    window.removeEventListener('pointermove', resizeMove)
    window.removeEventListener('pointerup', endResize)
    window.removeEventListener('pointercancel', endResize)
    document.body.style.userSelect = ''
    document.body.style.cursor = ''
  }, [])
  const timer = useRef(0)

  const load = useCallback(async () => {
    if (sessionId === null) return
    try {
      const result = await changesOf(sessionId)
      pruneDiffCache(sessionId, result.files)
      setState({ loading: false, managed: result.managed, branch: result.branch, files: result.files, ahead: result.ahead ?? 0, error: null })
    } catch (error) {
      setState(previous => ({ ...previous, loading: false, error: String(error?.message ?? error) }))
    }
  }, [sessionId])

  useEffect(() => {
    if (sessionId === null) return
    branchesOf(sessionId).then((result) => {
      setBranches({ current: result.current, list: result.branches })
    }).catch(() => {})
  }, [sessionId])

  const switchBranch = async (branch) => {
    setMenuOpen(false)
    if (sessionId === null) return
    try {
      const result = await checkout(sessionId, branch)
      if (result.ok !== true) {
        setBranchError(result.message ?? 'checkout failed')
        return
      }
      setBranchError(null)
      const next = await branchesOf(sessionId)
      setBranches({ current: next.current, list: next.branches })
      await load()
    } catch (error) {
      setBranchError(String(error?.message ?? error))
    }
  }

  useEffect(() => {
    void load()
    timer.current = window.setInterval(() => { void load() }, 10000)
    return () => window.clearInterval(timer.current)
  }, [load])

  const openFile = (path) => {
    if (sessionId === null) return
    props.sidebarRight?.openResource?.(fileAddress(sessionId, path), { revealIfOpened: true })
  }

  const toggleDiff = (path) => {
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  /** Files of one scope: everything uncommitted, staged, worktree edits, or untracked. */
  const filesFor = (value) => state.files.filter((file) => {
    if (value === 'unstaged') return file.unstaged === true || file.untracked === true
    if (value === 'staged') return file.staged === true
    if (value === 'untracked') return file.untracked === true
    return true
  })
  const scoped = filesFor(scope)
  /**
   * Place the submenu with fixed coordinates so it escapes the menu's own box
   * (no clipping, no dependency on the pane's width) and flip left when the
   * right edge of the window is close.
   */
  const placeSubmenu = (anchor) => {
    const rect = anchor.getBoundingClientRect()
    const gap = 10
    const rightSpace = window.innerWidth - rect.right - gap
    const leftSpace = rect.left - gap
    const side = rightSpace >= 280 || rightSpace >= leftSpace ? 'right' : 'left'
    const available = Math.max(side === 'right' ? rightSpace : leftSpace, 220)
    const width = Math.min(480, available)
    const left = side === 'right' ? rect.right + gap : rect.left - width - gap
    setSubmenu({ side, width, left, top: rect.top - 4 })
  }

  /** Copy text, falling back to a hidden textarea when the clipboard is denied. */
  const copyText = async (text) => {
    try {
      if (navigator.clipboard?.writeText !== undefined) {
        await navigator.clipboard.writeText(text)
        return
      }
    } catch {
      // Fall through to the manual path.
    }
    const area = document.createElement('textarea')
    area.value = text
    document.body.appendChild(area)
    area.select()
    document.execCommand('copy')
    area.remove()
  }

  /** Run one context action for a changed file. */
  const runFileAction = async (action, path) => {
    setFileMenu(null)
    console.info('[dsh-code-plugin] file action', {
      action,
      path,
      hasCallback: typeof props.onAddToChat === 'function',
      hasInsert: typeof props.inputActions?.insertQuote === 'function',
    })
    if (sessionId === null) return
    try {
      if (action === 'relative') {
        await copyText(path)
        return
      }
      // A path reference is enough for the chat: the model reads the file itself.
      if (action === 'chat') {
        const insert = props.onAddToChat ?? (text => props.inputActions?.insertQuote?.(text))
        const applied = insert?.(path)
        console.info('[dsh-code-plugin] quoted path', { path, applied })
        return
      }
      const file = await readFileOf(sessionId, path)
      if (action === 'path') await copyText(file.absolutePath)
      else if (action === 'content') await copyText(file.text)
      else if (action === 'reveal') await revealFileOf(sessionId, path)
    } catch (error) {
      console.warn('[dsh-code-plugin] changes file action failed', action, error)
    }
  }

  // Copy the same content the row shows: the patch without git's own headers.
  const copyDiff = async (path) => {
    if (sessionId === null) return
    // Immediate feedback; the clipboard write settles afterwards.
    setCopiedPath(path)
    window.setTimeout(() => setCopiedPath(current => current === path ? null : current), 700)
    try {
      const result = await diffTextOf(sessionId, path)
      const text = contentLines(result.text ?? '').join('\n').trimEnd()
      if (navigator.clipboard?.writeText !== undefined) {
        await navigator.clipboard.writeText(text)
      } else {
        const area = document.createElement('textarea')
        area.value = text
        document.body.appendChild(area)
        area.select()
        document.execCommand('copy')
        area.remove()
      }
    } catch {
      setCopiedPath(null)
    }
  }

  /** Inspect one commit: its files replace the work-tree lists, read-only. */
  const openCommit = async (commit) => {
    if (sessionId === null) return
    setHistoryOpen(false)
    setScopeOpen(false)
    try {
      const result = await commitFilesOf(sessionId, commit.hash)
      setCommitView({ hash: commit.hash, subject: commit.subject, files: result.files })
    } catch (error) {
      console.warn('[dsh-code-plugin] commit inspection failed', error)
    }
  }

  const closeCommit = () => setCommitView(null)

  /** Refetch the whole panel: list, branch, and every diff. */
  // Committed history is paged: ten per page, "more" appends the next window.
  const loadHistory = useCallback(async (skip) => {
    if (sessionId === null) return
    setHistory(previous => ({ ...previous, loading: true }))
    try {
      const page = await commitsOf(sessionId, { limit: 10, skip })
      setHistory(previous => ({
        items: skip === 0 ? page.commits : [...previous.items, ...page.commits],
        hasMore: page.hasMore,
        loading: false,
      }))
    } catch {
      setHistory(previous => ({ ...previous, loading: false }))
    }
  }, [sessionId])

  const refreshAll = async () => {
    if (sessionId === null || refreshing) return
    setRefreshing(true)
    diffCache.clear()
    // Blank the pane first, like the host's own refresh: empty list, empty tree,
    // then everything is fetched and drawn again.
    setState({ loading: true, managed: true, branch: null, files: [], ahead: 0, error: null })
    try {
      const next = await branchesOf(sessionId)
      setBranches({ current: next.current, list: next.branches })
    } catch {
      // Branch refresh is best effort.
    }
    setReloadToken(token => token + 1)
    await load()
    window.setTimeout(() => setRefreshing(false), 160)
  }

  // The host's Cmd+R (page.refresh) invokes a sidebar tab's bound refresh
  // command; the callback reads through a ref so the binding registers once.
  const refreshRef = useRef(refreshAll)
  refreshRef.current = refreshAll
  useEffect(() => {
    if (typeof tabActions?.bindCommands !== 'function') return undefined
    return tabActions.bindCommands({ refresh: () => { void refreshRef.current() } })
  }, [tabActions])

  /** Show the host's own toast; it handles placement, timing, and dismissal. */
  const showToast = (message, ok) => {
    setToast({ message, ok })
  }

  /** Commit the work tree, optionally on a new branch and/or pushed. */
  const runCommit = async ({ mode = 'commit' }) => {
    setCommitOpen(false)
    if (sessionId === null) return
    setCommitBusy(true)
    try {
      const files = scoped.filter(file => !unchecked.has(file.path)).map(file => file.path)
      // "push" only sends existing commits, so an empty work tree is expected.
      if (mode !== 'push' && files.length === 0) {
        showToast(t('needSelection'), false)
        return
      }
      // No message: the host summarises the staged diff itself.
      const result = await commitChanges(sessionId, { mode, files })
      console.info('[dsh-code-plugin] commit result', result)
      if (result.ok === true) {
        if (result.warning !== null && result.warning !== undefined) {
          console.warn('[dsh-code-plugin] push failed', result.warning, result.pushError ?? null)
          console.warn('[dsh-code-plugin] commit steps', result.steps ?? [])
        }
        const doneKey = mode === 'push' ? 'pushed' : mode === 'commit-push' ? 'committedAndPushed' : 'committed'
        const warning = result.warning === null || result.warning === undefined
          ? null
          : `${t(result.warning.code)}：${result.warning.detail}`.replace('：', t('reasonSeparator'))
        showToast(warning ?? t(doneKey), warning === null)
        const next = await branchesOf(sessionId)
        setBranches({ current: next.current, list: next.branches })
        await load()
      } else {
        console.warn('[dsh-code-plugin] commit failed', result)
        const text = t(result.code ?? 'commitFailed')
        const detail = result.detail ?? result.stepError ?? null
        showToast(detail === null ? text : `${text}${t('reasonSeparator')}${detail}`, false)
      }
    } catch (error) {
      showToast(String(error?.message ?? error), false)
    } finally {
      setCommitBusy(false)
    }
  }

  const added = scoped.reduce((total, file) => total + (file.added ?? 0), 0)
  const removed = scoped.reduce((total, file) => total + (file.removed ?? 0), 0)
  const ordered = [...scoped].sort((left, right) => byTreeOrder(left.path, right.path))
  const viewFiles = commitView === null ? ordered : [...commitView.files].sort((a, b) => byTreeOrder(a.path, b.path))
  const tree = buildTree(viewFiles)
  const selectedCount = scoped.filter(file => !unchecked.has(file.path)).length
  // "All" follows what the list currently shows: a commit's files while
  // inspecting one, the scoped work-tree files otherwise.
  const allCollapsed = viewFiles.length > 0 && viewFiles.every(file => collapsed.has(file.path))

  /** Expand or collapse every file's diff at once. */
  const toggleAll = () => {
    setCollapsed(allCollapsed ? new Set() : new Set(viewFiles.map(file => file.path)))
  }

  /** One file row: chevron for its diff, the path, stats, and the copy button. */
  /** Paths under one directory node. */
  const pathsUnder = (node) => (node.children.size > 0
    ? [...node.children.values()].flatMap(child => pathsUnder(child))
    : [node.file.path])

  /** Toggle one file's selection. */
  const toggleFile = (path) => setUnchecked((current) => {
    const next = new Set(current)
    if (next.has(path)) next.delete(path)
    else next.add(path)
    return next
  })

  /** Toggle every file under a directory at once. */
  const toggleDir = (node) => setUnchecked((current) => {
    const paths = pathsUnder(node)
    const allChecked = paths.every(path => !current.has(path))
    const next = new Set(current)
    for (const path of paths) {
      if (allChecked) next.add(path)
      else next.delete(path)
    }
    return next
  })

  /** Scroll the left list to one file and flash it. */
  const focusRow = (path) => {
    const list = listRef.current
    const row = list?.querySelector(`[data-cv-path="${CSS.escape(path)}"]`)
    if (list !== null && list !== undefined && row !== null && row !== undefined) {
      // Put the file's own row at the top of the list viewport, not its diff.
      const offset = row.getBoundingClientRect().top - list.getBoundingClientRect().top
      list.scrollTo({ top: list.scrollTop + offset, behavior: 'smooth' })
    }
    setFlashPath(path)
    window.setTimeout(() => setFlashPath(current => current === path ? null : current), 1200)
  }

  /** One directory row of the changed-files tree, with its children when open. */
  const renderTreeDir = (node, depth) => {
    const open = !closedDirs.has(node.path)
    return (
      <div key={node.path}>
        <div className="cv-changes-tree-dir" style={{ paddingLeft: `${8 + depth * 14}px` }}>
        <input type="checkbox" className="cv-changes-tree-check"
          checked={commitView === null ? pathsUnder(node).every(path => !unchecked.has(path)) : true}
          disabled={commitView !== null}
          onChange={() => toggleDir(node)} aria-label={node.path} />
        <button type="button" className="cv-changes-tree-dirbtn"
          aria-expanded={open} onClick={() => setClosedDirs((current) => {
            const next = new Set(current)
            if (next.has(node.path)) next.delete(node.path)
            else next.add(node.path)
            return next
          })}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true"
            style={{ transform: open ? 'rotate(90deg)' : 'none', transition: 'transform .12s ease' }}>
            <path d="m6.5 4.5 3.5 3.5-3.5 3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="cv-changes-tree-name">{node.name}</span>
        </button>
        </div>
        {open ? node.entries.map(child => renderTreeNode(child, depth + 1)) : null}
      </div>
    )
  }

  /** One file row of the changed-files tree. */
  const renderTreeFile = (file, depth) => (
    <div key={file.path} className="cv-changes-tree-file" style={{ paddingLeft: `${22 + depth * 14}px` }}
      onContextMenuCapture={(event) => {
        event.preventDefault()
        event.stopPropagation()
        setFileMenu({
          path: file.path,
          x: Math.min(event.clientX, window.innerWidth - 220),
          y: Math.min(event.clientY, window.innerHeight - 220),
        })
      }}>
      <input type="checkbox" className="cv-changes-tree-check"
        checked={commitView === null ? !unchecked.has(file.path) : true}
        disabled={commitView !== null}
        onChange={() => toggleFile(file.path)} aria-label={file.path} />
      <button type="button" className="cv-changes-tree-open" title={file.path} onClick={() => focusRow(file.path)}>
        <span className={statusClass(file.status)}>{file.status}</span>
        <span className="cv-changes-tree-name">{file.path.slice(file.path.lastIndexOf('/') + 1)}</span>
      </button>
    </div>
  )

  const renderTreeNode = (node, depth) => (node.children.size > 0 ? renderTreeDir(node, depth) : renderTreeFile(node.file, depth))

  const renderFile = (file, commitHash = null) => {
    const expanded = !collapsed.has(file.path)
    return (
      <div key={file.path} className="cv-changes-entry">
        <div data-cv-path={file.path}
          className={`cv-changes-row${flashPath === file.path ? ' cv-changes-row-flash' : ''}`}>
          <button type="button" className={`cv-changes-toggle${expanded ? ' cv-changes-toggle-open' : ''}`}
            title={expanded ? t('collapseDiff') : t('expandDiff')} aria-expanded={expanded}
            onClick={() => toggleDiff(file.path)}>
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="m6.5 4.5 3.5 3.5-3.5 3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <button type="button" className="cv-changes-open" title={file.path} onClick={() => openFile(file.path)}>
            <span className={statusClass(file.status)}>{file.status}</span>
            <span className="cv-changes-path">{file.path}</span>
          </button>
          {file.added === null ? null : <span className="cv-changes-add">+{file.added}</span>}
          {file.removed === null ? null : <span className="cv-changes-del">−{file.removed}</span>}
          <button type="button" className={`cv-changes-copy${copiedPath === file.path ? ' cv-changes-copy-done' : ''}`}
            title={t('copyDiff')} aria-label={t('copyDiff')} onClick={() => { void copyDiff(file.path) }}>
            {copiedPath === file.path
              ? (
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="m3.5 8.5 3 3 6-7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                )
              : (
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.2" />
                  <path d="M10.5 3.5v-1a1 1 0 0 0-1-1h-7a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h1" stroke="currentColor" strokeWidth="1.2" />
                </svg>
                )}
          </button>
        </div>
        {expanded && sessionId !== null
          ? <DiffBlock key={`${file.path}:${reloadToken}:${commitHash ?? ''}`} sessionId={sessionId} path={file.path} t={t}
              added={file.added} removed={file.removed} mtime={file.mtime} reloadToken={reloadToken}
              commitHash={commitHash} />
          : null}
      </div>
    )
  }

  return (
    <div className="cv-changes">
      <header className="cv-changes-head">
        <button type="button" className={`cv-changes-toggle-all${allCollapsed ? '' : ' cv-changes-toggle-all-open'}`}
          title={allCollapsed ? t('expandAll') : t('collapseAll')} aria-expanded={!allCollapsed} onClick={toggleAll}>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path d="m6.5 4.5 3.5 3.5-3.5 3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
                    <span className="cv-changes-scope-wrap">
          <button type="button" className={`cv-changes-scope${commitView === null ? '' : ' cv-changes-scope-commit'}`}
            title={commitView === null ? undefined : commitView.subject}
            onClick={() => setScopeOpen(open => !open)}>
            <span className="cv-changes-scope-label">
              {commitView === null ? t(scope === 'all' ? 'uncommitted' : scope) : commitView.subject}
            </span>
            <span className="cv-changes-scope-count">{commitView === null ? scoped.length : commitView.files.length}</span>
            {(commitView === null ? added : commitView.files.reduce((total, file) => total + (file.added ?? 0), 0)) > 0
              ? <span className="cv-changes-add">+{commitView === null ? added : commitView.files.reduce((total, file) => total + (file.added ?? 0), 0)}</span>
              : null}
            {(commitView === null ? removed : commitView.files.reduce((total, file) => total + (file.removed ?? 0), 0)) > 0
              ? <span className="cv-changes-del">−{commitView === null ? removed : commitView.files.reduce((total, file) => total + (file.removed ?? 0), 0)}</span>
              : null}
            <svg width="10" height="10" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="m4.5 6.5 3.5 3.5 3.5-3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          {scopeOpen
            ? (
              <>
                <div className="cv-changes-backdrop" onClick={() => setScopeOpen(false)} />
                <div className="cv-changes-menu cv-changes-scope-menu">
                  {[['all', 'uncommitted'], ['staged', 'staged'], ['unstaged', 'unstaged'], ['untracked', 'untracked']].map(([value, key]) => {
                    const files = filesFor(value)
                    const plus = files.reduce((total, file) => total + (file.added ?? 0), 0)
                    const minus = files.reduce((total, file) => total + (file.removed ?? 0), 0)
                    return (
                      <button key={value} type="button"
                        className={`cv-changes-menu-item${scope === value && commitView === null ? ' cv-changes-menu-current' : ''}`}
                        onClick={() => { setCommitView(null); setScope(value); setScopeOpen(false) }}>
                        <span className="cv-changes-menu-label">{t(key)}</span>
                        <span className="cv-changes-menu-count">{files.length}</span>
                        {plus > 0 ? <span className="cv-changes-add">+{plus}</span> : null}
                        {minus > 0 ? <span className="cv-changes-del">−{minus}</span> : null}
                      </button>
                    )
                  })}
                  <div className="cv-changes-menu-divider" role="separator" />
                  <div className={`cv-changes-sub-wrap${historyOpen ? ' cv-submenu-open' : ''}`}
                    onPointerEnter={(event) => {
                      window.clearTimeout(historyTimer.current)
                      // Coordinates first: the submenu must never render at 0,0.
                      placeSubmenu(event.currentTarget)
                      setHistoryOpen(true)
                      if (history.items.length === 0) void loadHistory(0)
                    }}
                    onPointerLeave={() => {
                      window.clearTimeout(historyTimer.current)
                      historyTimer.current = window.setTimeout(() => setHistoryOpen(false), 260)
                    }}>
                    <button type="button" className="cv-changes-menu-item cv-changes-menu-parent"
                      onClick={() => { if (history.items.length === 0) void loadHistory(0) }}>
                      <span className="cv-changes-menu-label">{t('committed')}</span>
                      <svg width="10" height="10" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <path d="m6.5 4.5 3.5 3.5-3.5 3.5" stroke="currentColor" strokeWidth="1.5"
                          strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                    <div className={`cv-changes-submenu${submenu.side === 'left' ? ' cv-submenu-left' : ''}`} role="menu"
                      style={{ left: `${submenu.left}px`, top: `${submenu.top}px`, width: `${submenu.width}px` }}>
                      {history.items.map(commit => (
                        <button key={commit.hash} type="button"
                          className={`cv-commit${commitView?.hash === commit.hash ? ' cv-commit-current' : ''}`}
                          title={`${commit.hash} · ${commit.subject}`}
                          onClick={() => { void openCommit(commit) }}>
                          <span className="cv-commit-subject">{commit.subject}</span>
                          <span className="cv-commit-time" title={formatCommitTime(commit.time).full}>
                            {formatCommitTime(commit.time).text}
                          </span>
                        </button>
                      ))}
                      {history.items.length === 0 && !history.loading
                        ? <div className="cv-commit-empty">{t('noChanges')}</div>
                        : null}
                      {history.hasMore
                        ? (
                          <button type="button" className="cv-commit-more" disabled={history.loading}
                            onClick={() => { void loadHistory(history.items.length) }}>
                            {history.loading ? t('loading') : t('loadMore')}
                          </button>
                          )
                        : null}
                    </div>
                  </div>
                </div>
              </>
            )
            : null}
        </span>
        {state.branch === null
          ? null
          : (
            <span className="cv-changes-branch-wrap">
              <button type="button" className="cv-changes-branch" onClick={() => setMenuOpen(open => !open)}>
                {state.branch}
                <svg width="10" height="10" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                  <path d="m4.5 6.5 3.5 3.5 3.5-3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              {menuOpen
                ? (
                  <>
                    <div className="cv-changes-backdrop" onClick={() => setMenuOpen(false)} />
                    <div className="cv-changes-menu">
                      {branches.list.map(branch => (
                        <button key={branch} type="button"
                          className={`cv-changes-menu-item${branch === branches.current ? ' cv-changes-menu-current' : ''}`}
                          onClick={() => { void switchBranch(branch) }}>
                          {branch}
                        </button>
                      ))}
                    </div>
                  </>
                )
                : null}
            </span>
          )}
        <div className="cv-changes-commit-actions">
          {withTooltip(t('reloadHint'), (
            <button type="button" className={`cv-changes-refresh${refreshing ? ' cv-changes-refresh-busy' : ''}`}
              title={t('reloadHint')} aria-label={t('reload')} disabled={refreshing}
              onClick={() => { void refreshAll() }}>
              {RefreshIcon === undefined
                ? (
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="M13 8a5 5 0 1 1-1.6-3.7M13 3.2V6h-2.8" stroke="currentColor" strokeWidth="1.4"
                      strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  )
                : <RefreshIcon />}
            </button>
          ))}
          {(() => {
            // A clean tree with unpushed commits means the useful action is push.
            const pushOnly = selectedCount === 0 && (state.ahead ?? 0) > 0 && commitView === null
            const disabled = commitBusy || commitView !== null || (selectedCount === 0 && !pushOnly)
            return (
              <button type="button" className="cv-changes-commit-main" disabled={disabled}
                title={pushOnly ? t('pushOnly') : selectedCount === 0 ? t('needSelection') : t('commitAndPush')}
                onClick={() => { void runCommit({ mode: pushOnly ? 'push' : 'commit-push' }) }}>
                {pushOnly ? t('pushOnly') : t('commitAndPush')}
              </button>
            )
          })()}
          <button type="button" className="cv-changes-commit-more"
            disabled={commitBusy || commitView !== null || (selectedCount === 0 && (state.ahead ?? 0) === 0)}
            title={t('moreActions')} onClick={() => setCommitOpen(open => !open)}>
            <svg width="10" height="10" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="m4.5 6.5 3.5 3.5 3.5-3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          {commitOpen
            ? (
              <>
                <div className="cv-changes-backdrop" onClick={() => setCommitOpen(false)} />
                <div className="cv-changes-menu cv-changes-commit-menu">
                  <button type="button" className="cv-changes-menu-item" onClick={() => { void runCommit({ mode: 'commit-push' }) }}>
                    {t('commitAndPush')}
                  </button>
                  <button type="button" className="cv-changes-menu-item" onClick={() => { void runCommit({ mode: 'push' }) }}>
                    {t('pushOnly')}
                  </button>
                  <button type="button" className="cv-changes-menu-item" onClick={() => { void runCommit({ mode: 'commit' }) }}>
                    {t('commitOnly')}
                  </button>
                </div>
              </>
            )
            : null}
        </div>
      </header>
      {branchError !== null ? <div className="cv-files-note">{branchError}</div> : null}
      {state.error !== null ? <div className="cv-files-note">{state.error}</div> : null}
      {!state.managed && !state.loading
        ? <div className="cv-files-note">{t('notGitWorkspace')}</div>
        : null}
      {state.files.length === 0 && state.managed && !state.loading
        ? <div className="cv-files-note">{t('noChanges')}</div>
        : null}
      <div className="cv-changes-split" ref={splitRef}>
        <div className="cv-changes-list" ref={listRef}>
          {commitView === null
            ? ordered.map(file => renderFile(file))
            : commitView.files.map(file => renderFile(file, commitView.hash))}
        </div>
        <aside className="cv-changes-tree" style={{ flex: `0 0 ${Math.round(treeWidth)}px` }}>
          {/* Overlay handle on the tree's left edge: a reliable drag target. */}
          <div className="cv-changes-splitter" role="separator" aria-orientation="vertical"
            title={t('resizeTree')} onPointerDown={startResize} onDoubleClick={resetResize} />
          <div className="cv-changes-tree-head">{scoped.length} {t('filesChanged')}</div>
          <div className="cv-changes-tree-body">
            {tree.map(node => renderTreeNode(node, 0))}
          </div>
        </aside>
      </div>
      {refreshing
        ? (
          <div className="cv-changes-overlay" role="status" aria-live="polite">
            <span className="cv-changes-spinner" aria-hidden="true" />
          </div>
          )
        : null}
      {fileMenu === null
        ? null
        : (
          <>
            <div className="cv-files-menu-backdrop" onClick={() => setFileMenu(null)} />
            <div className="cv-files-menu" style={{ left: `${fileMenu.x}px`, top: `${fileMenu.y}px` }} role="menu">
              {[
                ['chat', t('addToChat')],
                ['reveal', t('revealInFinder')],
                ['path', t('copyPath')],
                ['relative', t('copyRelativePath')],
                ['content', t('copyFileContent')],
              ].map(([action, label]) => (
                <button key={action} type="button" className="cv-files-menu-item" role="menuitem"
                  onPointerDown={(event) => { event.preventDefault(); event.stopPropagation() }}
                  onClick={(event) => { event.stopPropagation(); void runFileAction(action, fileMenu.path) }}>{label}</button>
              ))}
            </div>
          </>
          )}
      {toast === null
        ? null
        : primitives?.Toast === undefined
          ? <div className="cv-toast" role="status">{toast.message}</div>
          : <HostToast
            text={toast.message}
            tone={toast.ok ? 'success' : undefined}
            holdMs={3200}
            onDone={() => setToast(null)}
          />}
    </div>
  )
}
