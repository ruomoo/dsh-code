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
import { clearTemporaryTab, markTemporaryTab, temporaryTabId } from './tab-marks.js'

/**
 * Per-session open state: the single temporary address, plus the addresses the
 * user pinned as permanent. Clicking one file cycles temp → permanent → temp.
 */
const stateBySession = new Map()

/** @returns {{ preview: string | null, permanent: Set<string> }} that session's state. */
function stateOf(sessionId) {
  let state = stateBySession.get(sessionId)
  if (state === undefined) {
    state = { preview: null, permanent: new Set() }
    stateBySession.set(sessionId, state)
  }
  return state
}

/** Clear preview tracking when a file is pinned permanently. */
export function clearPreview(address) {
  for (const state of stateBySession.values()) {
    if (state.preview === address) state.preview = null
  }
}

/**
 * @param {string} sessionId - session whose preview is asked about.
 * @returns {string | null} the live preview address of that session.
 */
export function currentPreview(sessionId) {
  return stateBySession.get(sessionId)?.preview ?? null
}

/**
 * Close the tab showing one address, when the host exposes a close call.
 * @param {object} sidebarRight - the sidebar face.
 * @param {string} sessionId - session that owns the tab.
 * @param {string} address - resource address of the tab to close.
 */
function closeTabOf(sidebarRight, sessionId, address) {
  // The sidebar face exposes `closeIn(sessionId, tabId)`; `closeTab` only exists
  // on the per-pane actions object, so prefer the session-scoped call.
  const closeIn = sidebarRight?.closeIn
  const close = sidebarRight?.closeTab
  let tabId = null
  try {
    const tabs = sidebarRight.tabsIn?.(sessionId) ?? []
    tabId = tabs.find(tab => tab.contentId === address || tab.address === address)?.id ?? null
  } catch {
    tabId = null
  }
  if (tabId === null) return
  if (typeof closeIn === 'function') {
    try {
      closeIn.call(sidebarRight, sessionId, tabId)
      return
    } catch {
      // Fall through to the pane-scoped close below.
    }
  }
  if (typeof close !== 'function') return
  try {
    close.call(sidebarRight, tabId)
  } catch {
    try {
      close.call(sidebarRight, sessionId, tabId)
    } catch {
      // Closing is best effort: a refused close just leaves the old tab behind.
    }
  }
}

/**
 * Open a workspace file with preview or permanent semantics.
 * @param {object} sidebarRight - `ctx.sidebarRight`.
 * @param {string} address - `dsh-resource://file/...` address.
 * @param {'preview' | 'permanent'} mode - single-click vs double-click.
 * @param {object} [placement] - optional `{ paneId }` for the files page.
 */
export function openFile(sidebarRight, address, mode, placement = {}, sessionId = '') {
  if (typeof sidebarRight?.openResource !== 'function') return 'permanent'
  const state = stateOf(sessionId)

  // Double click pins the file: from then on clicks never demote it.
  if (mode === 'permanent') {
    state.permanent.add(address)
    if (state.preview === address) state.preview = null
    clearTemporaryTab()
    sidebarRight.openResource(address, { revealIfOpened: true, ...placement })
    return 'permanent'
  }

  // A pinned tab keeps its state on a single click.
  if (state.permanent.has(address)) {
    sidebarRight.openResource(address, { revealIfOpened: true, ...placement })
    return 'permanent'
  }

  // Temporary opens replace each other; the same file is simply refocused.
  if (state.preview !== null && state.preview !== address) {
    closeTabOf(sidebarRight, sessionId, state.preview)
  }
  state.preview = address
  sidebarRight.openResource(address, { revealIfOpened: true, ...placement })
  markTemporaryTab(sidebarRight, sessionId, address)
  return 'preview'
}

/**
 * Promote the preview tab the user double-clicked in the tab strip to a
 * permanent tab: the same address becomes pinned, so later single clicks no
 * longer reuse or replace it.
 * @param {object} sidebarRight - the sidebar face.
 * @param {string} tabId - id of the double-clicked tab.
 * @returns {boolean} true when the tab was the temporary preview and is now permanent.
 */
export function promoteTab(sidebarRight, tabId) {
  if (tabId !== temporaryTabId()) return false
  for (const [sessionId, state] of stateBySession) {
    let tabs = []
    try {
      tabs = sidebarRight?.tabsIn?.(sessionId) ?? []
    } catch {
      tabs = []
    }
    const tab = tabs.find(item => item.id === tabId)
    if (tab === undefined) continue
    const address = tab.contentId ?? tab.address
    if (typeof address !== 'string') return false
    state.permanent.add(address)
    if (state.preview === address) state.preview = null
    clearTemporaryTab()
    return true
  }
  return false
}

/**
 * Double-click on a tab toggles its open mode: a temporary (preview) tab is
 * pinned, and a tab this plugin opened as permanent becomes temporary again.
 * @param {object} sidebarRight - the sidebar face.
 * @param {string} tabId - id of the double-clicked tab.
 * @returns {boolean} true when the mode changed.
 */
export function toggleTabPreviewMode(sidebarRight, tabId) {
  for (const [sessionId, state] of stateBySession) {
    let tabs = []
    try {
      tabs = sidebarRight?.tabsIn?.(sessionId) ?? []
    } catch {
      tabs = []
    }
    const tab = tabs.find(item => item.id === tabId)
    if (tab === undefined) continue
    const address = tab.contentId ?? tab.address
    if (typeof address !== 'string') return false

    // Temporary → permanent: pin it, so later single clicks never replace it.
    if (tabId === temporaryTabId() || state.preview === address) {
      state.permanent.add(address)
      if (state.preview === address) state.preview = null
      clearTemporaryTab()
      return true
    }

    // Permanent → temporary: the next single click may replace it again.
    if (state.permanent.has(address)) {
      state.permanent.delete(address)
      if (state.preview !== null && state.preview !== address) closeTabOf(sidebarRight, sessionId, state.preview)
      state.preview = address
      markTemporaryTab(sidebarRight, sessionId, address)
      return true
    }
    return false
  }
  return false
}

/**
 * Double-click in the tree toggles a file between temporary and permanent:
 * preview → pinned, pinned → preview, and a file that is not tracked opens
 * permanently (the previous double-click behaviour).
 * @param {object} sidebarRight - the sidebar face.
 * @param {string} address - `dsh-resource://file/...` address.
 * @param {object} [placement] - optional `{ paneId }`.
 * @param {string} [sessionId] - session that owns the tree.
 * @returns {'preview' | 'permanent'} the resulting mode.
 */
export function toggleFilePreviewMode(sidebarRight, address, placement = {}, sessionId = '') {
  if (typeof sidebarRight?.openResource !== 'function') return 'permanent'
  const state = stateOf(sessionId)

  if (state.preview === address) {
    state.permanent.add(address)
    state.preview = null
    clearTemporaryTab()
    sidebarRight.openResource(address, { revealIfOpened: true, ...placement })
    return 'permanent'
  }

  if (state.permanent.has(address)) {
    state.permanent.delete(address)
    if (state.preview !== null && state.preview !== address) closeTabOf(sidebarRight, sessionId, state.preview)
    state.preview = address
    sidebarRight.openResource(address, { revealIfOpened: true, ...placement })
    markTemporaryTab(sidebarRight, sessionId, address)
    return 'preview'
  }

  return openFile(sidebarRight, address, 'permanent', placement, sessionId)
}
