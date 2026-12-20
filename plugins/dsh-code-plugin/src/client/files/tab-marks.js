/**
 * Temporary/preview marker in the tab strip.
 *
 * The host renders every document tab title from its own per-kind title slot, so
 * a plugin cannot change one tab's title component. The tab chip does carry
 * stable data attributes (`data-dockkit-tab` on the chip, `data-dockkit-tab-title`
 * on the title span), so the preview tab is marked with an injected rule that
 * targets its id. When the attribute or the tab record is missing nothing is
 * drawn — this never breaks the strip.
 */

/** Id of the tab currently marked as the temporary preview. */
let markedId = null

/** @type {HTMLStyleElement | null} */
let styleElement = null

/** Create the style element lazily, reusing (and deduping) any left by a
 * previous module instance after a hot reload. */
function ensureStyle() {
  if (styleElement !== null) return styleElement
  const existing = [...document.querySelectorAll('style[data-code-viewer-tab-mark]')]
  if (existing.length > 0) {
    styleElement = existing[0]
    for (const extra of existing.slice(1)) extra.remove()
    return styleElement
  }
  styleElement = document.createElement('style')
  styleElement.dataset.codeViewerTabMark = ''
  document.head.appendChild(styleElement)
  return styleElement
}

/** Repaint the injected rules for the current marker. */
function render() {
  const style = ensureStyle()
  // Italic + slightly dimmed, like VS Code's preview tab. A trailing dot was
  // clipped by the tab chip's padding, and an italic title is unmistakable.
  style.textContent = markedId === null
    ? ''
    : `[data-dockkit-tab="${markedId}"] [data-dockkit-tab-title] {
        font-style: italic;
        opacity: 0.72;
      }
      [data-dockkit-tab="${markedId}"] [data-dockkit-tab-title]:hover {
        opacity: 1;
      }`
}

/**
 * Resolve the tab id that shows one address.
 * @param {object} sidebarRight - the sidebar face.
 * @param {string} sessionId - session that owns the tab.
 * @param {string} address - the resource address.
 * @returns {string | null} the tab id, when the layout already holds it.
 */
function tabIdOf(sidebarRight, sessionId, address) {
  try {
    const tabs = sidebarRight?.tabsIn?.(sessionId) ?? []
    const hit = tabs.find(tab => tab.contentId === address || tab.address === address)
    return hit?.id ?? null
  } catch {
    return null
  }
}

/**
 * Mark (or unmark) the tab that shows one address as a temporary preview.
 * @param {object} sidebarRight - the sidebar face.
 * @param {string} sessionId - session that owns the tab.
 * @param {string} address - the resource address, or null to clear the marker.
 */
export function markTemporaryTab(sidebarRight, sessionId, address) {
  markedId = address === null ? null : tabIdOf(sidebarRight, sessionId, address)
  render()
}

/**
 * Id of the tab currently marked as temporary, if any.
 * @returns {string | null} the tab id.
 */
export function temporaryTabId() {
  return markedId
}

/** Remove the marker (a permanent open, or the tree unmounting). */
export function clearTemporaryTab() {
  markedId = null
  render()
}

/** Remove the style and forget the marker (plugin disposal / hot reload). */
export function disposeTabMarks() {
  styleElement?.remove()
  styleElement = null
  markedId = null
}
