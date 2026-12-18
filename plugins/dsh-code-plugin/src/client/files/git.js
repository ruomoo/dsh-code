/**
 * Git status for the files tree. The host returns porcelain marks only when the
 * workspace is inside a git work tree; otherwise `managed` is false and the UI
 * draws no badges.
 */

import { ROUTES } from '../requests.js'

/**
 * @param {string} sessionId - session that owns the workspace.
 * @returns {Promise<{ managed: boolean, entries: Record<string, string> }>}
 */
export async function gitStatus(sessionId) {
  const search = new URLSearchParams({ sessionId })
  const response = await fetch(`${ROUTES.gitStatus}?${search}`)
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.message ?? `git status failed (${response.status})`)
  return {
    managed: body.managed === true,
    entries: body.entries && typeof body.entries === 'object' ? body.entries : {},
  }
}

/** Short badge letter for a porcelain class. */
export function gitBadge(mark) {
  if (mark === undefined || mark === null || mark === '') return null
  if (mark === '?') return 'U'
  if (mark === 'A' || mark === 'M' || mark === 'D' || mark === 'R' || mark === 'C' || mark === 'U') return mark
  return 'M'
}
