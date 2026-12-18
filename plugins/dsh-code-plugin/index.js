/**
 * Host half of the DSH code viewer (M0): expose the LSP seam (`ctx.lsp`) to the
 * browser over the composition's `webServer`, behind the same connection trust
 * fence every other route uses.
 *
 * Security: DSH 0.3's `webServer` admits requests (default `auth: required`,
 * live Peer, Host/Origin source checks) before a handler runs; pre-0.3 it was
 * the `connection.requestRejection` call this module still tries when that
 * method exists. On top of admission each query resolves the session on the
 * host — the workspace root comes from the session's working directory, never
 * from the request — so a caller cannot aim the language server at a path
 * outside its own workspace.
 *
 * Coordinates cross the wire one-based (UTF-16), matching the model tool; the
 * seam is zero-based, so this module converts both ways. Locations are
 * relativized against the provider's `resolvedWorkspaceUri`, never the request's
 * possibly symlinked process path.
 *
 * Namespace plugin: named exports, no default export. Plain ESM: the host bundle
 * needs no build step.
 */

import { execFile } from 'node:child_process'
import { tmpdir, userInfo } from 'node:os'
import { readFile, rm, stat } from 'node:fs/promises'
import { promisify } from 'node:util'
import { dirname, extname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const execFileAsync = promisify(execFile)

/** Cordis function-plugin name. */
export const name = 'code-viewer'

/** Route carrier, trust fence, the LSP seam, session agents, and directory truth. */
export const inject = ['webServer', 'connection', 'sessions', 'sessionQuery', 'workingDirectory', 'clientModules']

/** @type {object | null} the host's LSP service, when the profile mounts one. */
let lspService = null

/** Every route lives under this prefix. */
const PREFIX = '/plugin/code-viewer'

/** The seam's closed operation set; the routes expose three of them. */
const NAVIGATION_OPERATIONS = new Set(['goToDefinition', 'findReferences', 'goToImplementation'])

/** Query-parameter names accepted by the definition / git routes. */
const PARAMS = [
  'sessionId', 'filePath', 'line', 'character', 'operation',
  // Commit requests carry their intent, target paths, and client version here.
  'mode', 'message', 'files', 'branch', 'push', 'client',
  // Paged commit history for the Changes tab.
  'limit', 'skip',
  // Commit inspection.
  'hash',
]

/**
 * Map one porcelain XY pair to a single badge class for the tree.
 * @param {string} x - index status char.
 * @param {string} y - worktree status char.
 */
function porcelainMark(x, y) {
  if (x === '?' || y === '?') return '?'
  if (x === 'U' || y === 'U' || (x === 'A' && y === 'A')) return 'U'
  if (x === 'D' || y === 'D') return 'D'
  if (x === 'A' || y === 'A') return 'A'
  if (x === 'M' || y === 'M' || x === 'R' || y === 'R' || x === 'C' || y === 'C') return 'M'
  if (x !== ' ' && x !== '?') return 'M'
  if (y !== ' ' && y !== '?') return 'M'
  return 'M'
}

/**
 * Read git status for a session workspace when it is inside a work tree.
 * @param {object} ctx - host context.
 * @param {Map<string, string>} params - must include sessionId.
 * @param {AbortSignal} signal - request lifetime.
 */
async function gitStatusOf(ctx, params, signal) {
  const sessionId = params.get('sessionId')
  if (sessionId === undefined) throw new BadRequest('parameter "sessionId" is required')
  const { workspaceRoot } = await workspaceOf(ctx, sessionId, signal)
  try {
    await execFileAsync('git', ['-C', workspaceRoot, 'rev-parse', '--is-inside-work-tree'], {
      signal,
      timeout: 5000,
    })
  } catch {
    return { managed: false, entries: {} }
  }
  let stdout = ''
  try {
    const result = await execFileAsync(
      'git',
      ['-C', workspaceRoot, 'status', '--porcelain', '-u', '--no-renames'],
      { signal, timeout: 15000, maxBuffer: 8 * 1024 * 1024 },
    )
    stdout = result.stdout
  } catch (error) {
    throw new Unavailable(`git status failed: ${error instanceof Error ? error.message : String(error)}`)
  }
  const entries = {}
  for (const line of stdout.split('\n')) {
    if (line.length < 4) continue
    const mark = porcelainMark(line[0], line[1])
    const indexMark = line[0]
    const workMark = line[1]
    const untracked = indexMark === '?' || workMark === '?'
    const staged = !untracked && indexMark !== ' '
    const unstaged = !untracked && workMark !== ' '
    let path = line.slice(3)
    // Rename lines are `R  old -> new`; --no-renames avoids that. Still strip quotes.
    if (path.startsWith('"') && path.endsWith('"')) {
      try { path = JSON.parse(path) } catch { path = path.slice(1, -1) }
    }
    if (path.length === 0) continue
    entries[path] = mark
  }
  // Unpushed commits let the UI offer "push" even with a clean work tree.
  let ahead = 0
  try {
    const count = await gitIn(workspaceRoot, ['rev-list', '--count', '@{u}..HEAD'], signal, 8000)
    ahead = Number(count.trim()) || 0
  } catch {
    // No upstream configured: nothing to push against.
  }
  return { managed: true, entries, ahead }
}

/**
 * Changed line ranges between the working tree and HEAD for one file.
 *
 * `--unified=0` keeps only the hunk headers, which is all the editor needs:
 * added and modified ranges come from the new side, a pure deletion from the
 * old side pinned to the line it sits after.
 * @param {object} ctx - host context.
 * @param {Map<string, string>} params - sessionId and filePath.
 * @param {AbortSignal} signal - request lifetime.
 */
async function diffOf(ctx, params, signal) {
  const sessionId = params.get('sessionId')
  const filePath = params.get('filePath')
  if (sessionId === undefined) throw new BadRequest('parameter "sessionId" is required')
  if (filePath === undefined) throw new BadRequest('parameter "filePath" is required')
  const { workspaceRoot } = await workspaceOf(ctx, sessionId, signal)
  try {
    await execFileAsync('git', ['-C', workspaceRoot, 'rev-parse', '--is-inside-work-tree'], { signal, timeout: 5000 })
  } catch {
    return { managed: false, untracked: false, hunks: [] }
  }
  let untracked = false
  try {
    await execFileAsync('git', ['-C', workspaceRoot, 'ls-files', '--error-unmatch', '--', filePath], { signal, timeout: 5000 })
  } catch {
    untracked = true
  }
  if (untracked) return { managed: true, untracked: true, hunks: [] }
  let stdout = ''
  try {
    const result = await execFileAsync(
      'git',
      ['-C', workspaceRoot, 'diff', '--no-color', '--unified=0', 'HEAD', '--', filePath],
      { signal, timeout: 15000, maxBuffer: 8 * 1024 * 1024 },
    )
    stdout = result.stdout
  } catch {
    return { managed: true, untracked: false, hunks: [] }
  }
  const hunks = []
  for (const line of stdout.split('\n')) {
    const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line)
    if (match === null) continue
    hunks.push({
      oldStart: Number(match[1]),
      oldCount: match[2] === undefined ? 1 : Number(match[2]),
      newStart: Number(match[3]),
      newCount: match[4] === undefined ? 1 : Number(match[4]),
    })
  }
  return { managed: true, untracked: false, hunks }
}

/**
 * Working-tree changes for one session: every changed path with its porcelain
 * status and its added/removed line counts against HEAD.
 * @param {object} ctx - host context.
 * @param {Map<string, string>} params - must include sessionId.
 * @param {AbortSignal} signal - request lifetime.
 */
async function changesOf(ctx, params, signal) {
  const sessionId = params.get('sessionId')
  if (sessionId === undefined) throw new BadRequest('parameter "sessionId" is required')
  const { workspaceRoot } = await workspaceOf(ctx, sessionId, signal)
  try {
    await execFileAsync('git', ['-C', workspaceRoot, 'rev-parse', '--is-inside-work-tree'], { signal, timeout: 5000 })
  } catch {
    return { managed: false, branch: null, files: [] }
  }
  let branch = null
  try {
    const head = await execFileAsync('git', ['-C', workspaceRoot, 'rev-parse', '--abbrev-ref', 'HEAD'], { signal, timeout: 5000 })
    branch = head.stdout.trim() || null
  } catch {
    branch = null
  }
  let statusOut = ''
  try {
    const result = await execFileAsync('git', ['-C', workspaceRoot, 'status', '--porcelain', '-u', '--no-renames'], { signal, timeout: 15000, maxBuffer: 8 * 1024 * 1024 })
    statusOut = result.stdout
  } catch {
    return { managed: true, branch, files: [] }
  }
  const counts = new Map()
  try {
    const result = await execFileAsync('git', ['-C', workspaceRoot, 'diff', '--numstat', 'HEAD'], { signal, timeout: 15000, maxBuffer: 8 * 1024 * 1024 })
    for (const line of result.stdout.split('\n')) {
      const parts = line.split('\t')
      if (parts.length < 3) continue
      const added = parts[0] === '-' ? null : Number(parts[0])
      const removed = parts[1] === '-' ? null : Number(parts[1])
      counts.set(parts[2], { added, removed })
    }
  } catch {
    // No HEAD yet: every file simply has no counts.
  }
  const files = []
  for (const line of statusOut.split('\n')) {
    if (line.length < 4) continue
    const mark = porcelainMark(line[0], line[1])
    const indexMark = line[0]
    const workMark = line[1]
    const untracked = indexMark === '?' || workMark === '?'
    const staged = !untracked && indexMark !== ' '
    const unstaged = !untracked && workMark !== ' '
    let path = line.slice(3)
    if (path.startsWith('"') && path.endsWith('"')) {
      try { path = JSON.parse(path) } catch { path = path.slice(1, -1) }
    }
    if (path.length === 0) continue
    let count = counts.get(path) ?? { added: null, removed: null }
    if (untracked) {
      // `git diff` says nothing about untracked files; count their lines instead.
      try {
        const text = await readFile(join(workspaceRoot, path), 'utf8')
        count = { added: text.split('\n').length, removed: 0 }
      } catch {
        count = { added: null, removed: null }
      }
    }
    // The mtime lets the client tell "same diff" from "file edited again" even
    // when the +/- counts happen to stay identical.
    let mtime = null
    try {
      mtime = (await stat(join(workspaceRoot, path))).mtimeMs
    } catch {
      mtime = null
    }
    files.push({
      path,
      status: mark === '?' ? 'U' : mark,
      staged,
      unstaged,
      untracked,
      added: count.added,
      removed: count.removed,
      mtime,
    })
  }
  // Unpushed commits keep "push" available after the tree is committed clean.
  // Without an upstream (first push of a branch) fall back to "commits that no
  // remote has yet", which still means there is something to push.
  let ahead = 0
  try {
    const count = await gitIn(workspaceRoot, ['rev-list', '--count', '@{u}..HEAD'], signal, 8000)
    ahead = Number(count.trim()) || 0
  } catch {
    try {
      const remotes = await gitIn(workspaceRoot, ['remote'], signal, 5000)
      if (remotes.trim().length > 0) {
        const count = await gitIn(workspaceRoot, ['rev-list', '--count', 'HEAD', '--not', '--remotes'], signal, 8000)
        ahead = Number(count.trim()) || 0
      }
    } catch {
      ahead = 0
    }
  }
  return { managed: true, branch, files, ahead }
}

/**
 * One file's unified diff against HEAD, as text for the diff tab.
 * Untracked files are diffed against the empty file so they still read as a
 * new-file patch.
 * @param {object} ctx - host context.
 * @param {Map<string, string>} params - sessionId and filePath.
 * @param {AbortSignal} signal - request lifetime.
 */
async function diffTextOf(ctx, params, signal) {
  const sessionId = params.get('sessionId')
  const filePath = params.get('filePath')
  if (sessionId === undefined) throw new BadRequest('parameter "sessionId" is required')
  if (filePath === undefined) throw new BadRequest('parameter "filePath" is required')
  const { workspaceRoot } = await workspaceOf(ctx, sessionId, signal)
  try {
    await execFileAsync('git', ['-C', workspaceRoot, 'rev-parse', '--is-inside-work-tree'], { signal, timeout: 5000 })
  } catch {
    return { managed: false, text: '', path: filePath }
  }
  let untracked = false
  try {
    await execFileAsync('git', ['-C', workspaceRoot, 'ls-files', '--error-unmatch', '--', filePath], { signal, timeout: 5000 })
  } catch {
    untracked = true
  }
  const args = untracked
    ? ['-C', workspaceRoot, 'diff', '--no-color', '--no-index', '--', '/dev/null', filePath]
    : ['-C', workspaceRoot, 'diff', '--no-color', 'HEAD', '--', filePath]
  try {
    const result = await execFileAsync('git', args, { signal, timeout: 15000, maxBuffer: 16 * 1024 * 1024 })
    return { managed: true, untracked, path: filePath, text: result.stdout }
  } catch (error) {
    // `git diff --no-index` exits 1 whenever the files differ; stdout still holds the patch.
    const stdout = typeof error?.stdout === 'string' ? error.stdout : ''
    if (stdout.length > 0) return { managed: true, untracked, path: filePath, text: stdout }
    return { managed: true, untracked, path: filePath, text: '' }
  }
}

/**
 * Local branches of the session workspace, with the checked-out one.
 * @param {object} ctx - host context.
 * @param {Map<string, string>} params - must include sessionId.
 * @param {AbortSignal} signal - request lifetime.
 */
async function branchesOf(ctx, params, signal) {
  const sessionId = params.get('sessionId')
  if (sessionId === undefined) throw new BadRequest('parameter "sessionId" is required')
  const { workspaceRoot } = await workspaceOf(ctx, sessionId, signal)
  try {
    const result = await execFileAsync('git', ['-C', workspaceRoot, 'branch', '--format=%(refname:short)'], { signal, timeout: 10000 })
    const current = await execFileAsync('git', ['-C', workspaceRoot, 'rev-parse', '--abbrev-ref', 'HEAD'], { signal, timeout: 5000 })
    return {
      managed: true,
      current: current.stdout.trim(),
      branches: result.stdout.split('\n').map(name => name.trim()).filter(name => name.length > 0),
    }
  } catch {
    return { managed: false, current: null, branches: [] }
  }
}

/**
 * Recent commits of the session workspace, newest first.
 * @param {object} ctx - host context.
 * @param {Map<string, string>} params - sessionId, limit, skip.
 * @param {AbortSignal} signal - request lifetime.
 * @returns {Promise<{ managed: boolean, commits: object[], hasMore: boolean }>} the page.
 */
async function commitsOf(ctx, params, signal) {
  const sessionId = params.get('sessionId')
  if (sessionId === undefined) throw new BadRequest('parameter "sessionId" is required')
  const limit = Math.min(Math.max(Number(params.get('limit') ?? 10) || 10, 1), 100)
  const skip = Math.max(Number(params.get('skip') ?? 0) || 0, 0)
  const { workspaceRoot } = await workspaceOf(ctx, sessionId, signal)
  try {
    await execFileAsync('git', ['-C', workspaceRoot, 'rev-parse', '--is-inside-work-tree'], { signal, timeout: 5000 })
  } catch {
    return { managed: false, commits: [], hasMore: false }
  }
  const format = '%h%x1f%an%x1f%at%x1f%s'
  const out = await gitIn(
    workspaceRoot,
    ['log', `-n${limit + 1}`, `--skip=${skip}`, `--pretty=format:${format}`],
    signal,
    15000,
  )
  const rows = out.split('\n').filter(line => line.trim().length > 0).map((line) => {
    const [hash, author, time, ...subject] = line.split('\u001f')
    return { hash, author, time: Number(time) * 1000, subject: subject.join('\u001f') }
  })
  const hasMore = rows.length > limit
  return { managed: true, commits: rows.slice(0, limit), hasMore }
}

/**
 * Files changed by one commit, with status and line counts.
 * @param {object} ctx - host context.
 * @param {Map<string, string>} params - sessionId and hash.
 * @param {AbortSignal} signal - request lifetime.
 * @returns {Promise<{ files: object[] }>} the commit's file list.
 */
async function commitFilesOf(ctx, params, signal) {
  const sessionId = params.get('sessionId')
  const hash = params.get('hash')
  if (sessionId === undefined) throw new BadRequest('parameter "sessionId" is required')
  if (hash === undefined || !/^[0-9a-f]{4,40}$/i.test(hash)) throw new BadRequest('parameter "hash" is invalid')
  const { workspaceRoot } = await workspaceOf(ctx, sessionId, signal)
  const statusOut = await gitIn(workspaceRoot, ['show', '--name-status', '--format=', hash], signal, 15000)
  const numstatOut = await gitIn(workspaceRoot, ['show', '--numstat', '--format=', hash], signal, 15000)
  const counts = new Map()
  for (const line of numstatOut.split('\n')) {
    if (line.trim().length === 0) continue
    const [added, removed, ...rest] = line.split('\t')
    counts.set(rest.join('\t'), {
      added: added === '-' ? 0 : Number(added),
      removed: removed === '-' ? 0 : Number(removed),
    })
  }
  const files = []
  for (const line of statusOut.split('\n')) {
    if (line.trim().length === 0) continue
    const [rawStatus, ...rest] = line.split('\t')
    const path = rest[rest.length - 1]
    const count = counts.get(path) ?? { added: null, removed: null }
    files.push({
      path,
      status: rawStatus[0] === 'A' ? 'A' : rawStatus[0] === 'D' ? 'D' : rawStatus[0] === 'R' ? 'R' : 'M',
      added: count.added,
      removed: count.removed,
    })
  }
  return { files }
}

/**
 * One file's patch inside a commit.
 * @param {object} ctx - host context.
 * @param {Map<string, string>} params - sessionId, hash and filePath.
 * @param {AbortSignal} signal - request lifetime.
 * @returns {Promise<{ text: string }>} the patch text.
 */
async function commitDiffOf(ctx, params, signal) {
  const sessionId = params.get('sessionId')
  const hash = params.get('hash')
  const filePath = params.get('filePath')
  if (sessionId === undefined) throw new BadRequest('parameter "sessionId" is required')
  if (hash === undefined || !/^[0-9a-f]{4,40}$/i.test(hash)) throw new BadRequest('parameter "hash" is invalid')
  if (filePath === undefined) throw new BadRequest('parameter "filePath" is required')
  const { workspaceRoot } = await workspaceOf(ctx, sessionId, signal)
  // `git show` can print only the commit header for some paths; fall back to an
  // explicit diff (and to --root for the initial commit) until a hunk appears.
  const candidates = [
    ['show', '--format=', '--patch', '--no-color', '--no-ext-diff', hash, '--', filePath],
    ['diff', '--no-color', '--no-ext-diff', `${hash}^`, hash, '--', filePath],
    ['show', '--format=', '--patch', '--no-color', '--no-ext-diff', '--root', hash, '--', filePath],
  ]
  let text = ''
  for (const args of candidates) {
    try {
      const out = await gitIn(workspaceRoot, args, signal, 20000)
      if (out.includes('@@')) {
        text = out
        break
      }
      text ||= out
    } catch {
      // Try the next strategy.
    }
  }
  console.info('[dsh-code-plugin] commit diff', { hash, filePath, length: text.length, hunks: text.includes('@@') })
  return { text }
}

/**
 * Read one workspace file for the tree's context actions.
 * @param {object} ctx - host context.
 * @param {Map<string, string>} params - sessionId and filePath.
 * @param {AbortSignal} signal - request lifetime.
 * @returns {Promise<{ text: string, absolutePath: string }>} file text and its absolute path.
 */
async function readFileOf(ctx, params, signal) {
  const sessionId = params.get('sessionId')
  const filePath = params.get('filePath')
  if (sessionId === undefined) throw new BadRequest('parameter "sessionId" is required')
  if (filePath === undefined) throw new BadRequest('parameter "filePath" is required')
  const { workspaceRoot } = await workspaceOf(ctx, sessionId, signal)
  const absolutePath = resolve(workspaceRoot, filePath)
  const relativePath = relative(workspaceRoot, absolutePath)
  if (relativePath.startsWith('..') || isAbsolute(relativePath)) throw new BadRequest('path escapes the workspace')
  const info = await stat(absolutePath).catch(() => null)
  if (info === null) throw new BadRequest('file not found')
  if (info.size > 4 * 1024 * 1024) throw new BadRequest('file is too large to read')
  const text = await readFile(absolutePath, 'utf8')
  return { text, absolutePath }
}

/**
 * Reveal one workspace file in the platform file manager.
 * @param {object} ctx - host context.
 * @param {Map<string, string>} params - sessionId and filePath.
 * @param {AbortSignal} signal - request lifetime.
 * @returns {Promise<{ ok: boolean, reason?: string }>} whether the reveal ran.
 */
async function revealFileOf(ctx, params, signal) {
  const sessionId = params.get('sessionId')
  const filePath = params.get('filePath')
  if (sessionId === undefined) throw new BadRequest('parameter "sessionId" is required')
  if (filePath === undefined) throw new BadRequest('parameter "filePath" is required')
  const { workspaceRoot } = await workspaceOf(ctx, sessionId, signal)
  const absolutePath = resolve(workspaceRoot, filePath)
  const relativePath = relative(workspaceRoot, absolutePath)
  if (relativePath.startsWith('..') || isAbsolute(relativePath)) throw new BadRequest('path escapes the workspace')
  // Each platform has its own "show this file" call; keep argv arrays (no shell).
  const platform = process.platform
  const argv = platform === 'darwin'
    ? ['open', ['-R', absolutePath]]
    : platform === 'win32'
      ? ['explorer.exe', [`/select,${absolutePath}`]]
      : ['xdg-open', [dirname(absolutePath)]]
  try {
    await execFileAsync(argv[0], argv[1], { signal, timeout: 10000 })
    return { ok: true }
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Switch the workspace to a local branch.
 * @param {object} ctx - host context.
 * @param {Map<string, string>} params - sessionId and branch.
 * @param {AbortSignal} signal - request lifetime.
 */
async function checkoutOf(ctx, params, signal) {
  const sessionId = params.get('sessionId')
  const branch = params.get('branch')
  if (sessionId === undefined) throw new BadRequest('parameter "sessionId" is required')
  if (branch === undefined || branch.length === 0) throw new BadRequest('parameter "branch" is required')
  const { workspaceRoot } = await workspaceOf(ctx, sessionId, signal)
  const local = await branchesOf(ctx, { get: key => (key === 'sessionId' ? sessionId : undefined) }, signal)
  if (!local.branches.includes(branch)) throw new BadRequest(`"${branch}" is not a local branch of this workspace`)
  try {
    await execFileAsync('git', ['-C', workspaceRoot, 'checkout', branch], { signal, timeout: 30000, maxBuffer: 8 * 1024 * 1024 })
    return { ok: true, branch }
  } catch (error) {
    const message = (typeof error?.stderr === 'string' && error.stderr.trim().length > 0)
      ? error.stderr.trim()
      : `git checkout failed: ${error instanceof Error ? error.message : String(error)}`
    return { ok: false, branch, message }
  }
}

/** @type {object | null} the host's LLM service, once available. */
let llmService = null

/** Model the session last chose or used, read from the raw event payloads. */
async function sessionModelOf(ctx, sessionId, signal) {
  try {
    const events = await ctx.sessionQuery.listEvents(sessionId)
    const wanted = (type) => {
      for (let index = events.length - 1; index >= 0; index -= 1) {
        if (events[index].type === type) return events[index].seq
      }
      return null
    }
    const read = async (seq) => {
      const window = await ctx.sessionQuery.readEvent({ sessionId, seq }, signal)
      return window?.target?.data ?? null
    }
    // An explicit choice applies from the next step on.
    const chosenSeq = wanted('model/selection')
    if (chosenSeq !== null) {
      const data = await read(chosenSeq)
      if (data?.provider && data?.model) return { provider: data.provider, model: data.model }
      if (data?.selection?.provider && data?.selection?.model) {
        return { provider: data.selection.provider, model: data.selection.model }
      }
    }
    // Otherwise the last real request header records what was used.
    const headerSeq = wanted('request/header')
    if (headerSeq !== null) {
      const data = await read(headerSeq)
      const header = data?.header ?? data
      const selection = header?.selection ?? header
      if (selection?.provider && selection?.model) {
        return { provider: selection.provider, model: selection.model }
      }
    }
  } catch (error) {
    console.warn('[dsh-code-plugin] model lookup failed', error instanceof Error ? error.message : error)
  }
  return null
}

/** Keep the newest messages that fit the prompt budget, in chronological order. */
function recentTranscript(transcript, maxMessages, maxChars) {
  const kept = []
  let budget = maxChars
  for (let index = transcript.length - 1; index >= 0 && kept.length < maxMessages; index -= 1) {
    const line = transcript[index]
    if (line.length > budget) break
    budget -= line.length
    kept.push(line)
  }
  return kept.reverse()
}

/**
 * Ask the session's model for a one-line commit subject describing this change.
 * The input is the session's own title plus the changed paths, not the patch.
 * @returns {Promise<string | null>} a subject, or null when unavailable.
 */
async function semanticSubject(ctx, sessionId, files, fallbackTitle, signal) {
  if (llmService === null) return { subject: null, code: 'llmUnavailable' }
  const model = await sessionModelOf(ctx, sessionId, signal)
  if (model === null) return { subject: null, code: 'modelMissing' }
  let title = fallbackTitle
  try {
    const read = await ctx.sessionQuery.readTitle(sessionId, signal)
    // 0.2 returned the title string; 0.3 returns a SessionTitleSnapshot object.
    const readText = typeof read === 'string' ? read : read?.title
    if (typeof readText === 'string' && readText.trim().length > 0) title = readText.trim()
  } catch {
    // The title is optional context.
  }
  // The conversation says what the change was for; the files alone cannot.
  let transcript = []
  try {
    const documents = await ctx.sessionQuery.filterEvents(sessionId, [])
    for (const document of documents) {
      if (document.type !== 'user/message' && document.type !== 'assistant/message') continue
      const text = String(document.text ?? '').replace(/\s+/g, ' ').trim()
      if (text.length === 0) continue
      transcript.push(`${document.type === 'user/message' ? '用户' : '助手'}：${text.slice(0, 600)}`)
    }
  } catch {
    transcript = []
  }
  const prompt = [
    title.length > 0 ? `会话主题：${title}` : '',
    transcript.length > 0 ? '最近的对话（越靠后越新，长对话已截断）：' : '',
    ...recentTranscript(transcript, 30, 12000),
    `本次改动文件（${files.length} 个）：`,
    ...files.slice(0, 20).map(file => `- ${file}`),
  ].filter(line => line !== '').join('\n')
  let text = ''
  let finish = null
  const seen = new Set()
  try {
    for await (const chunk of llmService.stream({
      provider: model.provider,
      model: model.model,
      system: 'You write git commit subjects. Read the recent conversation to understand what this change does, then output exactly one English commit subject: imperative mood, at most 60 characters, no quotes, no trailing period, no explanation. Describe the concrete change, not the project theme.',
      messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
      temperature: 0,
      maxTokens: 512,
    })) {
      seen.add(chunk?.type)
      if (chunk?.type === 'text-delta' && typeof chunk.text === 'string') text += chunk.text
      if (chunk?.type === 'block-end' && chunk.block?.type === 'text' && typeof chunk.block.text === 'string') {
        if (text.length === 0) text = chunk.block.text
      }
      if (chunk?.type === 'finish') finish = chunk.reason?.kind ?? null
    }
  } catch (error) {
    return {
      subject: null,
      code: 'genFailed',
      detail: error instanceof Error ? error.message : String(error),
    }
  }
  const line = text.split('\n').map(part => part.trim()).find(part => part.length > 0) ?? ''
  const cleaned = line.replace(/^["'“”]+|["'“”]+$/g, '').replace(/[。.]$/, '').trim()
  if (cleaned.length === 0) {
    // Diagnostics stay in the console; the toast only carries the outcome.
    console.warn('[dsh-code-plugin] empty commit subject', {
      finish, chunks: [...seen], model, textLength: text.length,
    })
    return { subject: null, code: finish === 'max-tokens' ? 'genTruncated' : 'genEmpty' }
  }
  return { subject: cleaned.slice(0, 72), reason: null }
}

/** @returns {Promise<string[]>} every path the work tree reports as changed. */
async function changedPaths(workspaceRoot, signal) {
  try {
    const out = await gitIn(workspaceRoot, ['status', '--porcelain', '-u'], signal)
    return out.split('\n')
      .filter(line => line.length > 3)
      .map(line => line.slice(3).trim().replace(/^"|"$/g, ''))
      .filter(path => path.length > 0)
  } catch {
    return []
  }
}

/** Run one git command in the workspace and normalize its failure text. */
/** Repository, attribute, and command-line selectors that must not leak into git. */
const GIT_ENV_BLOCKLIST = [
  'GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_CONFIG', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT',
  'GIT_CEILING_DIRECTORIES', 'GIT_PREFIX', 'GIT_SHALLOW_FILE', 'GIT_GRAFT_FILE',
  'GIT_REPLACE_REF_BASE', 'GIT_ATTR_SOURCE',
]

async function gitIn(workspaceRoot, args, signal, timeout = 60000, extraEnv = {}) {
  // Mirror dsh-experimental-worktree: drop inherited git selectors (a broken
  // GIT_CONFIG_COUNT breaks every git call), and pin HOME to the real user's so
  // SSH keys, known_hosts, and gitconfig resolve the same way the shell sees them.
  const env = { ...process.env, HOME: userInfo().homedir, GIT_TERMINAL_PROMPT: '0' }
  for (const key of GIT_ENV_BLOCKLIST) delete env[key]
  const result = await execFileAsync('git', ['-C', workspaceRoot, ...args], {
    signal,
    timeout,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...env, ...extraEnv },
  })
  return result.stdout
}

/**
 * Stage everything and commit, optionally on a new branch, optionally pushing.
 * @param {object} ctx - host context.
 * @param {Map<string, string>} params - sessionId, message, and optional branch/push flags.
 * @param {AbortSignal} signal - request lifetime.
 */
async function commitOf(ctx, params, signal) {
  const sessionId = params.get('sessionId')
  const mode = params.get('mode') ?? 'commit'
  if (sessionId === undefined) throw new BadRequest('parameter "sessionId" is required')
  let message = (params.get('message') ?? '').trim()
  const branch = params.get('branch') ?? ''
  // `mode` alone carries the intent; a lost `push` flag must not skip the push.
  const push = mode === 'push' || mode === 'commit-push' || params.get('push') === '1'
  const filesParam = params.get('files') ?? ''
  let files = []
  const filesSpecified = filesParam.length > 0
  if (filesSpecified) {
    try {
      const parsed = JSON.parse(filesParam)
      if (Array.isArray(parsed)) files = parsed.filter(item => typeof item === 'string' && item.length > 0)
    } catch {
      throw new BadRequest('parameter "files" must be a JSON array of paths')
    }
    if (files.length === 0) return { ok: false, code: 'noSelection', steps: [] }
  }
  // A stale page (loaded before a client update) would send an incomplete request
  // and commit the whole work tree, so refuse it instead of guessing.
  if ((params.get('client') ?? '') !== 'v2') {
    return { ok: false, steps: [], code: 'staleClient' }
  }
  const { workspaceRoot } = await workspaceOf(ctx, sessionId, signal)
  const steps = []
  try {
    if (branch.length > 0) {
      await gitIn(workspaceRoot, ['checkout', '-b', branch], signal)
      steps.push(`created branch ${branch}`)
    }
    if (mode !== 'push') {
      // The message is produced before anything is staged, so a generation
      // failure leaves the work tree untouched.
      if (message.length === 0) {
        const targets = files.length > 0 ? files : await changedPaths(workspaceRoot, signal)
        const outcome = await semanticSubject(ctx, sessionId, targets, '', signal)
        if (outcome.subject === null) {
          return { ok: false, steps, code: outcome.code, detail: outcome.detail ?? null }
        }
        message = outcome.subject
      }
      let output
      if (files.length > 0) {
        // Commit the selection through a private index seeded from HEAD: the
        // user's staged entries stay untouched, deletions that are already staged
        // still resolve, and nothing outside the selection slips in.
        const indexFile = join(tmpdir(), `cv-commit-${process.pid}-${Date.now()}.index`)
        const env = { GIT_INDEX_FILE: indexFile }
        try {
          await gitIn(workspaceRoot, ['read-tree', 'HEAD'], signal, 60000, env)
          await gitIn(workspaceRoot, ['add', '-A', '--', ...files], signal, 60000, env)
          output = await gitIn(workspaceRoot, ['commit', '-m', message], signal, 60000, env)
          // The private index committed the worktree state; bring the real index
          // for those paths back in line so nothing shows as half-staged.
          await gitIn(workspaceRoot, ['reset', '-q', 'HEAD', '--', ...files], signal).catch((error) => {
            console.warn('[dsh-code-plugin] index reset after commit failed', error instanceof Error ? error.message : error)
          })
        } finally {
          rm(indexFile, { force: true }).catch(() => {})
        }
      } else {
        await gitIn(workspaceRoot, ['add', '-A'], signal)
        output = await gitIn(workspaceRoot, ['commit', '-m', message], signal)
      }
      steps.push(output.trim().split('\n')[0])
    }
    let warning = null
    let pushError = null
    if (push) {
      try {
        await gitIn(workspaceRoot, ['push'], signal, 120000)
        steps.push('pushed')
      } catch (error) {
        const first = error?.stderr?.trim?.() || error?.message || String(error)
        try {
          await gitIn(workspaceRoot, ['push', '-u', 'origin', 'HEAD'], signal, 120000)
          steps.push('pushed')
        } catch (retry) {
          const second = retry?.stderr?.trim?.() || retry?.message || String(retry)
          console.warn('[dsh-code-plugin] push failed', {
            first,
            second,
            // A GUI-launched app often lacks the shell's SSH agent and known hosts.
            env: {
              home: process.env.HOME ?? null,
              sshAuthSock: process.env.SSH_AUTH_SOCK ?? null,
              gitSshCommand: process.env.GIT_SSH_COMMAND ?? null,
              path: process.env.PATH ?? null,
            },
          })
          warning = { code: 'pushFailed', detail: second.split('\n').slice(-1)[0] ?? second }
          pushError = { first, second }
        }
      }
    }
    return {
      ok: true,
      steps,
      warning,
      pushError,
      debug: { mode, push, files: files.length, workspaceRoot, head: (await gitIn(workspaceRoot, ['rev-parse', '--short', 'HEAD'], signal).catch(() => '')).trim() },
    }
  } catch (error) {
    const text = (typeof error?.stderr === 'string' && error.stderr.trim().length > 0)
      ? error.stderr.trim()
      : (typeof error?.stdout === 'string' && error.stdout.trim().length > 0)
        ? error.stdout.trim()
        : (error instanceof Error ? error.message : String(error))
    return { ok: false, stepError: text, code: 'commitFailed' }
  }
}

/** Static root of the optional Monaco renderer (its AMD build). */
const MONACO_ROUTE = `${PREFIX}/monaco/vs`
const MONACO_PREFIX = `${MONACO_ROUTE}/`
const MONACO_ROOT = join(fileURLToPath(new URL('.', import.meta.url)), 'node_modules/monaco-editor/min/vs')

/** Content types the Monaco build ships; anything else is served as bytes. */
const CONTENT_TYPES = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

/** The composition's connection service, typed locally: its package is browser-side. */
function connectionOf(ctx) {
  return Reflect.get(ctx, 'connection')
}

/** JSON response; navigation results are live facts, never cached. */
function sendJson(res, status, payload) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

/** 405 with the route's one supported method. */
function sendMethodNotAllowed(res) {
  res.statusCode = 405
  res.setHeader('allow', 'GET')
  res.end()
}

/** A request this deployment cannot serve at all (no LSP, unsupported host). */
class Unavailable extends Error {
  constructor(message) {
    super(message)
    this.name = 'Unavailable'
  }
}

/** A request this route refuses for a reason the caller can fix. */
class BadRequest extends Error {
  constructor(message) {
    super(message)
    this.name = 'BadRequest'
  }
}

/**
 * Read one query string into the route's parameter map.
 * @param {string} url - the request target.
 * @returns {Map<string, string>} the parameters present exactly once.
 */
function queryOf(url) {
  const params = new URL(url, 'http://localhost').searchParams
  const result = new Map()
  for (const key of PARAMS) {
    const values = params.getAll(key)
    if (values.length > 1) throw new BadRequest(`parameter "${key}" was given more than once`)
    if (values.length === 1) result.set(key, values[0])
  }
  return result
}

/**
 * Parse a positive 1-based integer parameter.
 * @param {Map<string, string>} params - the request's parameters.
 * @param {string} key - the parameter name.
 * @returns {number} the parsed value.
 */
function positiveInt(params, key) {
  const raw = params.get(key)
  if (raw === undefined) throw new BadRequest(`parameter "${key}" is required`)
  if (!/^\d+$/.test(raw)) throw new BadRequest(`parameter "${key}" must be a positive integer`)
  const value = Number(raw)
  if (value < 1) throw new BadRequest(`parameter "${key}" must be at least 1`)
  return value
}

/**
 * Turn one provider location into the wire shape the preview navigates to.
 * @param {object} location - a seam `LspLocation` (`file:` URI plus zero-based range).
 * @param {string} workspaceRoot - the provider's canonical workspace directory.
 * @returns {object | null} the one-based target, or null for a non-file URI.
 */
function targetOf(location, workspaceRoot) {
  if (!location.uri.startsWith('file:')) return null
  let absolute
  try {
    absolute = fileURLToPath(location.uri)
  } catch {
    // A malformed file URI is not navigable; the remaining targets still are.
    return null
  }
  const path = isAbsolute(absolute) && !relative(workspaceRoot, absolute).startsWith('..')
    ? relative(workspaceRoot, absolute)
    : absolute
  return {
    filePath: path,
    absolutePath: absolute,
    line: location.range.start.line + 1,
    character: location.range.start.character + 1,
  }
}

/**
 * Read the shared session/position parameters every query route takes.
 * @param {URLSearchParams} params - the request's parameters.
 * @returns {{ sessionId: string, filePath: string, line: number, character: number }} the cursor request.
 */
function cursorOf(params) {
  const sessionId = params.get('sessionId')
  if (sessionId === undefined) throw new BadRequest('parameter "sessionId" is required')
  const filePath = params.get('filePath')
  if (filePath === undefined || filePath.length === 0) throw new BadRequest('parameter "filePath" is required')
  return { sessionId, filePath, line: positiveInt(params, 'line'), character: positiveInt(params, 'character') }
}

/**
 * Resolve the session's workspace root.
 *
 * The Session (not the Agent) is the authority: an open preview belongs to a
 * loaded Session whose recorded working directory stands even while no turn is
 * running, and `agents.get()` is undefined between turns.
 * @param {object} ctx - the plugin context.
 * @param {string} sessionId - the requesting session.
 * @returns {{ workspaceRoot: string }} the directory the provider resolves against.
 */
async function workspaceOf(ctx, sessionId, signal) {
  const live = ctx.sessions.get(sessionId)
  if (live !== undefined) return { workspaceRoot: ctx.workingDirectory.get(live) }
  // A session that is open in the UI but has no running agent lives in the
  // persistence corpus, not the live store; its header still records the cwd.
  const records = await ctx.sessionQuery.filterSessions([{ kind: 'id', values: [sessionId] }], signal)
  const cwd = records[0]?.header?.cwd
  if (typeof cwd !== 'string') throw new BadRequest(`unknown session "${sessionId}"`)
  return { workspaceRoot: cwd }
}

/**
 * Run one navigation query for a session.
 * @param {object} ctx - the plugin context (injects `lsp`, `agents`, `workingDirectory`).
 * @param {URLSearchParams} params - validated request parameters.
 * @param {AbortSignal} signal - the request lifetime.
 * @returns {Promise<object>} `{ targets: [...] }`, empty when nothing matched.
 */
async function navigate(ctx, params, signal) {
  const { sessionId, filePath, line, character } = cursorOf(params)
  const operation = params.get('operation') ?? 'goToDefinition'
  if (!NAVIGATION_OPERATIONS.has(operation)) {
    throw new BadRequest(`operation must be one of ${[...NAVIGATION_OPERATIONS].join(', ')}`)
  }

  if (lspService === null) throw new Unavailable('no language server is mounted')
  const { workspaceRoot } = await workspaceOf(ctx, sessionId, signal)
  const result = await lspService.query({
    operation,
    filePath,
    position: { line: line - 1, character: character - 1 },
    workspaceRoot,
  }, signal)

  if (result.kind !== 'locations') {
    // hover shares the seam, not this route's result shape.
    throw new BadRequest('operation does not return locations')
  }
  const root = fileURLToPath(result.resolvedWorkspaceUri)
  const targets = result.locations
    .map(location => targetOf(location, root))
    .filter(target => target !== null)
  return { targets }
}

/**
 * Run one hover query for a session.
 * @param {object} ctx - the plugin context.
 * @param {URLSearchParams} params - validated request parameters.
 * @param {AbortSignal} signal - the request lifetime.
 * @returns {Promise<object>} `{ contents, range }`, contents null when nothing hovers.
 */
async function hover(ctx, params, signal) {
  const { sessionId, filePath, line, character } = cursorOf(params)
  if (lspService === null) throw new Unavailable('no language server is mounted')
  const { workspaceRoot } = await workspaceOf(ctx, sessionId, signal)
  const result = await lspService.query({
    operation: 'hover',
    filePath,
    position: { line: line - 1, character: character - 1 },
    workspaceRoot,
  }, signal)
  if (result.kind !== 'hover') throw new BadRequest('operation does not return hover content')
  return {
    contents: result.hover?.contents ?? null,
    range: result.hover?.range ?? null,
  }
}


/**
 * Register the health and navigation routes behind the connection trust fence.
 * @param {object} ctx - host plugin context.
 */
export function apply(ctx) {
  // The LLM service is optional: a child scope acquires it for semantic commit
  // subjects without gating the plugin when the composition has none.
  // LSP is optional: a profile without the lsp plugins still gets editors, the
  // file tree, and source control, and only navigation degrades.
  if (typeof ctx.inject === 'function') {
    ctx.inject(['lsp'], (scoped) => {
      lspService = scoped.lsp
      scoped.effect(() => () => { lspService = null }, 'code-viewer: lsp')
    })
  }

  if (typeof ctx.inject === 'function') {
    ctx.inject(['llm'], (scoped) => {
      llmService = scoped.llm
      scoped.effect(() => () => { llmService = null }, 'code-viewer: llm')
    })
  }

  /**
   * Answer an untrusted/unauthenticated request; true when it was rejected.
   * DSH 0.3 moved admission into webServer: routes default to auth `required`
   * and need a live Peer before the handler runs, and
   * `connection.requestRejection` was removed. Calling the removed method
   * threw, and the webserver's last-resort guard answered it as a bare 400
   * (the Changes tab's "request failed (400)"). Only a pre-0.3 connection
   * still provides the call, so keep it as a fallback.
   */
  const rejected = (req, res) => {
    const connection = connectionOf(ctx)
    if (typeof connection?.requestRejection !== 'function') return false
    const rejection = connection.requestRejection(req)
    if (rejection === undefined) return false
    res.statusCode = rejection
    res.end()
    return true
  }

  /** Register one read-only query route behind the fence, with one error mapping. */
  const queryRoute = (path, run) => ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${PREFIX}/${path}`,
    handler: async (req, res) => {
      try {
        if (rejected(req, res)) return
        if (req.method !== 'GET') {
          sendMethodNotAllowed(res)
          return
        }
        const control = new AbortController()
        const abort = () => control.abort()
        req.on('close', abort)
        try {
          sendJson(res, 200, await run(queryOf(String(req.url)), control.signal))
        } catch (error) {
          if (error instanceof Unavailable) {
            sendJson(res, 503, { code: 'unavailable', message: error.message })
            return
          }
          if (error instanceof BadRequest) {
            sendJson(res, 400, { code: 'bad-request', message: error.message })
            return
          }
          // LspError carries a stable code; keep it visible to the caller.
          const code = typeof error?.code === 'string' ? error.code : 'internal'
          const status = code === 'LSP_UNAVAILABLE' ? 404 : 500
          sendJson(res, status, { code, message: error instanceof Error ? error.message : String(error) })
        } finally {
          req.off('close', abort)
        }
      } catch (error) {
        // DSH 0.3 answers a thrown route handler with a bare 400. Keep the
        // message visible instead of losing it at the request layer.
        console.warn('[dsh-code-plugin] route setup failed', error)
        if (!res.headersSent) {
          sendJson(res, 500, { code: 'internal', message: error instanceof Error ? error.message : String(error) })
        }
      }
    },
  }), `code-viewer: GET ${PREFIX}/${path}`)

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: `${PREFIX}/health`,
    handler: (req, res) => {
      if (rejected(req, res)) return
      if (req.method !== 'GET') {
        sendMethodNotAllowed(res)
        return
      }
      sendJson(res, 200, {
        ok: true,
        operations: [...NAVIGATION_OPERATIONS],
        hover: true,
        lsp: lspService !== null,
        renderers: ['CodeMirror', 'Monaco'],
      })
    },
  }), `code-viewer: GET ${PREFIX}/health`)

  queryRoute('definition', (params, signal) => navigate(ctx, params, signal))
  queryRoute('hover', (params, signal) => hover(ctx, params, signal))
  queryRoute('git-status', (params, signal) => gitStatusOf(ctx, params, signal))
  queryRoute('diff', (params, signal) => diffOf(ctx, params, signal))
  queryRoute('changes', (params, signal) => changesOf(ctx, params, signal))
  queryRoute('read', (params, signal) => readFileOf(ctx, params, signal))
  queryRoute('commits', (params, signal) => commitsOf(ctx, params, signal))
  queryRoute('commit-files', (params, signal) => commitFilesOf(ctx, params, signal))
  queryRoute('commit-diff', (params, signal) => commitDiffOf(ctx, params, signal))
  queryRoute('reveal', (params, signal) => revealFileOf(ctx, params, signal))
  queryRoute('diff-text', (params, signal) => diffTextOf(ctx, params, signal))
  queryRoute('branches', (params, signal) => branchesOf(ctx, params, signal))
  queryRoute('checkout', (params, signal) => checkoutOf(ctx, params, signal))
  queryRoute('commit', (params, signal) => commitOf(ctx, params, signal))

  // Optional Monaco renderer: serve its AMD build from the plugin's own install.
  // The client loads it lazily, so the main bundle stays small and pages that
  // never select Monaco never pay for it.
  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: MONACO_ROUTE,
    handler: async (req, res) => {
      if (rejected(req, res)) return
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.statusCode = 405
        res.setHeader('allow', 'GET, HEAD')
        res.end()
        return
      }
      let decoded
      try {
        decoded = decodeURIComponent(new URL(String(req.url), 'http://localhost').pathname.slice(MONACO_PREFIX.length))
      } catch {
        res.statusCode = 404
        res.end()
        return
      }
      const target = normalize(join(MONACO_ROOT, decoded))
      if (target !== MONACO_ROOT && !target.startsWith(MONACO_ROOT + sep)) {
        res.statusCode = 404
        res.end()
        return
      }
      let info
      try {
        info = await stat(target)
      } catch {
        res.statusCode = 404
        res.end()
        return
      }
      if (!info.isFile()) {
        res.statusCode = 404
        res.end()
        return
      }
      res.setHeader('content-type', CONTENT_TYPES[extname(target).toLowerCase()] ?? 'application/octet-stream')
      res.setHeader('cache-control', 'public, max-age=31536000, immutable')
      if (req.method === 'HEAD') {
        res.setHeader('content-length', String(info.size))
        res.end()
        return
      }
      res.end(await readFile(target))
    },
  }), `code-viewer: GET ${MONACO_PREFIX}*`)
}
