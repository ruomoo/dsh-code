/**
 * Host half of the DSH code viewer (M0): expose the LSP seam (`ctx.lsp`) to the
 * browser over the composition's `webServer`, behind the same connection trust
 * fence every other route uses.
 *
 * Security has one home, here. Every route asks the composition's `connection`
 * service for a rejection first (`requestRejection`): its Host/Origin fence
 * defeats DNS rebinding and cross-site calls, and its browser authentication
 * gates every caller. On top of that fence each query resolves the session on
 * the host — the workspace root comes from the session's working directory, never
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
import { readFile, stat, writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { extname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const execFileAsync = promisify(execFile)

/** Cordis function-plugin name. */
export const name = 'code-viewer'

/** Route carrier, trust fence, the LSP seam, session agents, and directory truth. */
export const inject = ['webServer', 'connection', 'lsp', 'sessions', 'sessionQuery', 'workingDirectory', 'clientModules']

/** Every route lives under this prefix. */
const PREFIX = '/plugin/code-viewer'

/** The seam's closed operation set; the routes expose three of them. */
const NAVIGATION_OPERATIONS = new Set(['goToDefinition', 'findReferences', 'goToImplementation'])

/** Query-parameter names accepted by the definition / git routes. */
const PARAMS = ['sessionId', 'filePath', 'line', 'character', 'operation']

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
    let path = line.slice(3)
    // Rename lines are `R  old -> new`; --no-renames avoids that. Still strip quotes.
    if (path.startsWith('"') && path.endsWith('"')) {
      try { path = JSON.parse(path) } catch { path = path.slice(1, -1) }
    }
    if (path.length === 0) continue
    entries[path] = mark
  }
  return { managed: true, entries }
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

  if (ctx.lsp === undefined) throw new Unavailable('no language server is mounted')
  const { workspaceRoot } = await workspaceOf(ctx, sessionId, signal)
  const result = await ctx.lsp.query({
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
  if (ctx.lsp === undefined) throw new Unavailable('no language server is mounted')
  const { workspaceRoot } = await workspaceOf(ctx, sessionId, signal)
  const result = await ctx.lsp.query({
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
  // Persist the boot-graph row for @local/dsh-code-viewer so we can diagnose
  // desktop loads without scraping the authenticated index HTML.
  try {
    const graph = ctx.clientModules.graph()
    const row = graph.entries.find(entry => entry.id === '@local/dsh-code-viewer')
    const dump = {
      at: new Date().toISOString(),
      graphRev: graph.rev,
      row: row ?? null,
      entryCount: graph.entries.length,
    }
    writeFile(join(fileURLToPath(new URL('.', import.meta.url)), '.client-graph-dump.json'), `${JSON.stringify(dump, null, 2)}\n`).catch(() => {})
  } catch (error) {
    console.warn('[dsh-code-viewer] client graph dump failed', error)
  }

  /** Answer an untrusted/unauthenticated request; true when it was rejected. */
  const rejected = (req, res) => {
    const rejection = connectionOf(ctx).requestRejection(req)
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
        lsp: ctx.lsp !== undefined,
        renderers: ['CodeMirror', 'Monaco'],
      })
    },
  }), `code-viewer: GET ${PREFIX}/health`)

  queryRoute('definition', (params, signal) => navigate(ctx, params, signal))
  queryRoute('hover', (params, signal) => hover(ctx, params, signal))
  queryRoute('git-status', (params, signal) => gitStatusOf(ctx, params, signal))
  queryRoute('diff', (params, signal) => diffOf(ctx, params, signal))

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
