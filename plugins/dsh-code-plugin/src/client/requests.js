/**
 * Host requests and resource addresses.
 *
 * One place owns the wire vocabulary: route paths, query encoding, the
 * `dsh-resource://` address grammar, and workspace directory listing. UI code
 * never builds a URL or parses an address.
 */

import { filesRemote } from './files/remote.js'

/** Server routes this client calls. */
export const ROUTES = {
  definition: '/plugin/code-viewer/definition',
  hover: '/plugin/code-viewer/hover',
  gitStatus: '/plugin/code-viewer/git-status',
  diff: '/plugin/code-viewer/diff',
  changes: '/plugin/code-viewer/changes',
  read: '/plugin/code-viewer/read',
  commits: '/plugin/code-viewer/commits',
  commitFiles: '/plugin/code-viewer/commit-files',
  commitDiff: '/plugin/code-viewer/commit-diff',
  reveal: '/plugin/code-viewer/reveal',
  diffText: '/plugin/code-viewer/diff-text',
  branches: '/plugin/code-viewer/branches',
  checkout: '/plugin/code-viewer/checkout',
  commit: '/plugin/code-viewer/commit',
}

/**
 * Split a document resource address into its session and file path.
 * Accepts `dsh-resource://file/session/<sessionId>/<path>` where `<path>` may
 * keep a leading slash for absolute targets.
 * @param {string} address - the resource address.
 * @returns {{ sessionId: string, path: string } | null} the parts, or null when the address is not a session file.
 */
export function parseAddress(address) {
  const prefix = 'dsh-resource://file/session/'
  if (!address.startsWith(prefix)) return null
  // Query and fragment are not part of the address content.
  const rest = address.slice(prefix.length).split(/[?#]/)[0]
  const slash = rest.indexOf('/')
  if (slash <= 0) return null
  try {
    const sessionId = decodeURIComponent(rest.slice(0, slash))
    const raw = rest.slice(slash + 1)
    if (raw.length === 0) return null
    // A workspace-relative path arrives bare; an absolute one keeps its leading
    // slash, which shows up as an empty first segment.
    const path = raw.split('/').map(decodeURIComponent).join('/')
    return { sessionId, path }
  } catch {
    // A malformed escape has no address; the body still renders plain content.
    return null
  }
}

/**
 * Build a session file address for a target path.
 * @param {string} sessionId - the owning session.
 * @param {string} path - workspace-relative or absolute path.
 * @returns {string} the address the preview opens.
 */
export function fileAddress(sessionId, path) {
  const encodedPath = path.split('/').map(encodeURIComponent).join('/')
  return `dsh-resource://file/session/${encodeURIComponent(sessionId)}/${encodedPath}`
}

/**
 * Call one host route.
 * @param {string} route - the route path.
 * @param {Record<string, string | number>} params - query parameters.
 * @returns {Promise<object>} the decoded JSON body.
 */
async function queryHost(route, params) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) search.set(key, String(value))
  const url = `${route}?${search}`
  const response = await fetch(url)
  let body = {}
  let raw = ''
  if (typeof response.text === 'function') {
    raw = await response.text().catch(() => '')
    try { body = raw.length > 0 ? JSON.parse(raw) : {} } catch { body = {} }
  } else {
    body = await response.json().catch(() => ({}))
  }
  if (!response.ok) {
    // A bare status (no JSON message) means the host's request layer failed
    // before our route answered; surface what it sent so the cause is visible.
    const detail = body.message ?? body.error ?? `request failed (${response.status})${raw.length > 0 ? `: ${raw.slice(0, 200)}` : ''}`
    console.warn('[dsh-code-plugin] request failed', route, response.status, raw.slice(0, 300))
    throw new Error(detail)
  }
  return body
}

/**
 * List one workspace directory through the Client Remote.
 * @param {object} ctx - client context with `remote.workspaceFiles`.
 * @param {string} sessionId - session that owns the workspace.
 * @param {string} path - workspace-relative directory path ('' for the root).
 * @returns {Promise<Array<{ name: string, type: string }>>} entries, directories first.
 */
/** @returns {object | null} the workspace-files remote from any source. */
function workspaceFilesOf(ctx) {
  try {
    if (ctx?.remote?.workspaceFiles !== undefined) return ctx.remote.workspaceFiles
  } catch {
    // `ctx.remote` throws when this context did not inject it; the child scope
    // that did injects hands the service over through `files/remote.js`.
  }
  return filesRemote()?.workspaceFiles ?? null
}

export async function listDirectory(ctx, sessionId, path) {
  const files = workspaceFilesOf(ctx)
  if (typeof files?.list !== 'function') throw new Error('workspace listing is unavailable')
  // The generated client takes a request lifetime, exactly like the host tree.
  // The host refuses an empty path, so the workspace root is addressed as '.'.
  const signal = typeof AbortController === 'function' ? new AbortController().signal : undefined
  const result = await files.list(sessionId, path === '' ? '.' : path, signal)
  if (result?.ok !== true) {
    const reason = result?.error?.message ?? result?.error?.code ?? 'cannot list this directory'
    throw new Error(reason)
  }
  return [...result.value.entries].sort((left, right) => {
    const leftDir = left.type === 'directory' ? 0 : 1
    const rightDir = right.type === 'directory' ? 0 : 1
    return leftDir - rightDir || left.name.localeCompare(right.name)
  })
}

/**
 * Ask the host for one navigation result at a cursor.
 * @param {object} target - parsed session/file address.
 * @param {object} cursor - 1-based line and character.
 * @param {string} [operation] - defaults to goToDefinition on the host.
 * @returns {Promise<{ targets: Array<object> }>} the host answer.
 */
export function navigate(target, cursor, operation) {
  return queryHost(ROUTES.definition, {
    sessionId: target.sessionId,
    filePath: target.path,
    line: cursor.line,
    character: cursor.character,
    ...operation === undefined ? {} : { operation },
  })
}

/**
 * Ask the host for the hover payload at a cursor.
 * @param {object} target - parsed session/file address.
 * @param {object} cursor - 1-based line and character.
 * @returns {Promise<{ contents: string | null }>} the host answer.
 */
export function hoverAt(target, cursor) {
  return queryHost(ROUTES.hover, {
    sessionId: target.sessionId,
    filePath: target.path,
    line: cursor.line,
    character: cursor.character,
  })
}

/**
 * Read the changed line ranges of one file against HEAD.
 * @param {object} target - parsed session/file address.
 * @returns {Promise<{ managed: boolean, untracked: boolean, hunks: object[] }>} the host answer.
 */
export function diffOf(target) {
  return queryHost(ROUTES.diff, {
    sessionId: target.sessionId,
    filePath: target.path,
  })
}

/**
 * Read the session's working-tree changes.
 * @param {string} sessionId - session that owns the workspace.
 * @returns {Promise<{ managed: boolean, branch: string | null, files: object[] }>} the host answer.
 */
export function changesOf(sessionId) {
  return queryHost(ROUTES.changes, { sessionId })
}

/**
 * Read one file's unified diff against HEAD.
 * @param {string} sessionId - session that owns the workspace.
 * @param {string} filePath - workspace-relative or absolute file path.
 * @returns {Promise<{ managed: boolean, untracked: boolean, path: string, text: string }>} the host answer.
 */
export function diffTextOf(sessionId, filePath) {
  return queryHost(ROUTES.diffText, { sessionId, filePath })
}

/**
 * Read the workspace's local branches.
 * @param {string} sessionId - session that owns the workspace.
 * @returns {Promise<{ managed: boolean, current: string | null, branches: string[] }>} the host answer.
 */
export function branchesOf(sessionId) {
  return queryHost(ROUTES.branches, { sessionId })
}

/**
 * Switch the workspace to one local branch.
 * @param {string} sessionId - session that owns the workspace.
 * @param {string} branch - the local branch to check out.
 * @returns {Promise<{ ok: boolean, branch: string, message?: string }>} the host answer.
 */
export function checkout(sessionId, branch) {
  return queryHost(ROUTES.checkout, { sessionId, branch })
}

/**
 * Stage all changes and commit; optionally create the branch first and push after.
 * @param {string} sessionId - session that owns the workspace.
 * @param {object} options - message, branch (empty for current), push flag.
 * @returns {Promise<{ ok: boolean, steps: string[], message?: string }>} the host answer.
 */
export function commitChanges(sessionId, { message = '', mode = 'commit', push = false, files = [] }) {
  return queryHost(ROUTES.commit, {
    sessionId,
    mode,
    client: 'v2',
    ...message.length === 0 ? {} : { message },
    ...push ? { push: '1' } : {},
    ...files.length === 0 ? {} : { files: JSON.stringify(files) },
  })
}

/**
 * Read one workspace file.
 * @param {string} sessionId - session that owns the workspace.
 * @param {string} filePath - workspace-relative path.
 * @returns {Promise<{ text: string, absolutePath: string }>} the host answer.
 */
export function readFileOf(sessionId, filePath) {
  return queryHost(ROUTES.read, { sessionId, filePath })
}

/**
 * Reveal one workspace file in the platform file manager.
 * @param {string} sessionId - session that owns the workspace.
 * @param {string} filePath - workspace-relative path.
 * @returns {Promise<{ ok: boolean, reason?: string }>} the host answer.
 */
export function revealFileOf(sessionId, filePath) {
  return queryHost(ROUTES.reveal, { sessionId, filePath })
}

/**
 * Read a page of recent commits.
 * @param {string} sessionId - session that owns the workspace.
 * @param {{ limit?: number, skip?: number }} options - page window.
 * @returns {Promise<{ managed: boolean, commits: object[], hasMore: boolean }>} the page.
 */
export function commitsOf(sessionId, { limit = 10, skip = 0 } = {}) {
  return queryHost(ROUTES.commits, { sessionId, limit, skip })
}

/**
 * Files changed by one commit.
 * @param {string} sessionId - session that owns the workspace.
 * @param {string} hash - commit hash.
 * @returns {Promise<{ files: object[] }>} the commit's files.
 */
export function commitFilesOf(sessionId, hash) {
  return queryHost(ROUTES.commitFiles, { sessionId, hash })
}

/**
 * One file's patch inside a commit.
 * @param {string} sessionId - session that owns the workspace.
 * @param {string} hash - commit hash.
 * @param {string} filePath - workspace-relative path.
 * @returns {Promise<{ text: string }>} the patch text.
 */
export function commitDiffOf(sessionId, hash, filePath) {
  return queryHost(ROUTES.commitDiff, { sessionId, hash, filePath })
}
