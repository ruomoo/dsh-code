/**
 * File-open policy for the custom files tree.
 *
 * Host limits (documented in sidebar-right):
 * - `revealIfOpened` focuses an existing (kind, address) tab.
 * - `replaceTab` replaces the *active* tab's strip slot (preview reuse).
 * - There is no `insertAfter`: new tabs always append to the pane strip.
 *
 * Preview (single-click) vs permanent (double-click) is tracked here. The tab
 * title belongs to the `text` type's title slot, so the temporary tab is marked
 * with a dot in the strip (see tab-marks.js) and the tree highlights its row.
 */
import { clearTemporaryTab, markTemporaryTab } from './tab-marks.js'

/**
 * Address currently opened as a single-click preview, per workspace.
 *
 * Keyed by session: replacing a tab is a per-pane act, and two sessions may show
 * the same relative path, so a single global would let one session's click
 * replace a tab opened from another.
 */
const previewBySession = new Map()

/** Clear preview tracking when the user pins the file with a double-click. */
export function clearPreview(address) {
  for (const [session, tracked] of previewBySession) {
    if (tracked === address) previewBySession.delete(session)
  }
}

/**
 * @param {string} sessionId - session whose preview is asked about.
 * @returns {string | null} the live preview address of that session.
 */
export function currentPreview(sessionId) {
  return previewBySession.get(sessionId) ?? null
}

/**
 * Open a workspace file with preview or permanent semantics.
 * @param {object} sidebarRight - `ctx.sidebarRight`.
 * @param {string} address - `dsh-resource://file/...` address.
 * @param {'preview' | 'permanent'} mode - single-click vs double-click.
 * @param {object} [placement] - optional `{ paneId }` for the files page.
 */
export function openFile(sidebarRight, address, mode, placement = {}, sessionId = '') {
  if (typeof sidebarRight?.openResource !== 'function') return
  const previewAddress = previewBySession.get(sessionId) ?? null

  if (mode === 'permanent') {
    sidebarRight.openResource(address, {
      revealIfOpened: true,
      ...placement,
    })
    clearPreview(address)
    clearTemporaryTab()
    return
  }

  // Preview: reuse the previous preview strip slot when one exists and is still
  // the focused document; otherwise open (or reveal) normally and remember it.
  if (previewAddress !== null && previewAddress !== address) {
    try {
      sidebarRight.openResource(previewAddress, { revealIfOpened: true })
      sidebarRight.openResource(address, { replaceTab: true, revealIfOpened: true })
      previewBySession.set(sessionId, address)
      markTemporaryTab(sidebarRight, sessionId, address)
      return
    } catch {
      // Fall through to a plain open when replace is refused.
    }
  }

  sidebarRight.openResource(address, {
    revealIfOpened: true,
    ...placement,
  })
  previewBySession.set(sessionId, address)
  markTemporaryTab(sidebarRight, sessionId, address)
}
