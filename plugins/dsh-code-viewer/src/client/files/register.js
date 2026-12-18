/**
 * Files-tree styles, host-navigator suppression, and Remote acquisition.
 *
 * Slot factories are single-seat: `sidebar.files.navigator` already belongs to
 * the host, and a second `registerFactory` throws. We draw our tree inside the
 * document body instead, hide the host tree beside that body, and keep the host
 * header toggle — the tree follows its `aria-expanded` state.
 */
import { provideRemote, releaseRemote } from './remote.js'
import { toggleTabPreviewMode } from './open.js'
export const FILES_ID = 'dsh-code-plugin/files'
export const FILES_KIND = 'files'

const FILES_CSS = `
/* The host navigator beside a preview is a raised card: layer-1 fill, large
   radius, 8px inset, prominent elevation (FilesBody.module.css push). */
.cv-files { position: relative; display: flex; flex: none; flex-direction: column; box-sizing: border-box;
  width: 260px; height: auto; min-height: 0; min-width: 0; margin: 8px 8px 8px 2px;
  align-self: stretch; overflow: hidden;
  color: var(--dsw-alias-label-primary);
  font-size: var(--cv-font-control); line-height: 1.5;
  background: var(--dsw-alias-bg-layer-1);
  border: 0; border-radius: var(--dsw-radius-lg);
  box-shadow: var(--dsw-elevation-prominent);
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l2); }
/* Invisible drag handle on the tree's left edge; double-click resets the width. */
.cv-files-resize { position: absolute; top: 0; bottom: 0; left: -6px; width: 12px; z-index: 3;
  cursor: col-resize; background: transparent; touch-action: none; }

/* Light mode: same white card surface the editors use, so the tree and the code
   pane read as one material instead of two slightly different greys. */
body:not([data-ds-dark-theme]) .cv-files,
body:not([data-ds-dark-theme]) .cv-files-searchfield {
  background: var(--dsw-alias-bg-layer-1, #ffffff);
}
/* Same stroke and elevation as the host navigator, so the hairline matches. */
body:not([data-ds-dark-theme]) .cv-files {
  border: 0;
  --dsw-elevation-stroke-color: var(--dsw-alias-border-l2);
  box-shadow: var(--dsw-elevation-prominent);
}

/* The page variant fills its pane instead of floating. */
.cv-files-page { flex: 1 1 auto; width: auto; margin: 0; border-radius: 0; box-shadow: none; }

/* Search bar: the shared input atom, magnifier, and the reload tool inside. */
.cv-files-searchbar { flex: 0 0 auto; box-sizing: border-box; height: 42px; padding: 8px 8px 4px; }
.cv-files-searchfield { display: flex; gap: 2px; align-items: center; box-sizing: border-box;
  height: 100%; padding: 0 2px; background: var(--dsw-alias-bg-layer-1);
  border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); }
.cv-files-searchfield:focus-within { border-color: var(--dsw-alias-state-business-primary); }
.cv-files-searchicon { display: inline-flex; flex: 0 0 auto; width: 24px; height: 24px;
  align-items: center; justify-content: center; color: var(--dsw-alias-label-tertiary); }
.cv-files-searchinput { flex: 1 1 auto; min-width: 0; padding: 0 4px; color: var(--dsw-alias-label-primary);
  font: inherit; background: transparent; border: none; outline: none; }
.cv-files-searchinput::placeholder { color: var(--dsw-alias-label-dimmed); }
.cv-files-searchtool { display: inline-flex; flex: 0 0 auto; align-items: center; justify-content: center;
  width: 24px; height: 24px; padding: 4px; border: 0; border-radius: var(--dsw-radius-sm);
  background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer; }
.cv-files-searchtool:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }

.cv-files-tree { flex: 1 1 auto; overflow: auto; padding: 4px 8px 12px; }
.cv-files-level { margin: 0; padding: 0; list-style: none; }
.cv-files-level .cv-files-level { padding-left: 18px; }
.cv-files-item { margin: 0; padding: 0; }
.cv-files-row { display: flex; align-items: center; width: 100%; min-width: 0;
  border-radius: var(--dsw-radius-md); }
.cv-files-action { display: flex; flex: 1 1 auto; gap: 6px; align-items: center; min-width: 0;
  padding: 5px 10px; color: inherit; font: inherit; text-align: left;
  background: transparent; border: 0; border-radius: var(--dsw-radius-md); cursor: pointer; }
@media (hover: hover) {
  .cv-files-row:hover { background: var(--dsw-alias-interactive-bg-hover); }
  .cv-files-current:hover { background: var(--dsw-alias-interactive-bg-active); }
}
.cv-files-current { background: var(--dsw-alias-interactive-bg-active); }
.cv-files-hidden { color: var(--dsw-alias-label-secondary); }
.cv-files-icon { display: inline-flex; flex: 0 0 auto; align-items: center;
  color: var(--dsw-alias-label-tertiary); }
.cv-files-name { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.cv-files-preview .cv-files-name { font-style: italic; }
.cv-files-accessory { display: flex; flex: 0 0 auto; align-items: center; padding-right: 10px; }
.cv-files-git { font-size: var(--cv-font-meta); font-weight: 600; min-width: 12px; text-align: center;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
/* VS Code git decoration colours (dark default; light overridden below). */
.cv-files { --cv-git-modified: #e2c08d; --cv-git-added: #81b88b; --cv-git-untracked: #73c991;
  --cv-git-deleted: #c74e39; --cv-git-renamed: #73c991; --cv-git-conflict: #e4676b; }
body:not([data-ds-dark-theme]) .cv-files { --cv-git-modified: #895503; --cv-git-added: #587c0c;
  --cv-git-untracked: #007100; --cv-git-deleted: #ad0707; --cv-git-renamed: #007100; --cv-git-conflict: #ad0707; }
.cv-files-git-M { color: var(--cv-git-modified); }
.cv-files-git-A { color: var(--cv-git-added); }
.cv-files-git-U { color: var(--cv-git-untracked); }
.cv-files-git-D { color: var(--cv-git-deleted); }
.cv-files-git-R, .cv-files-git-C { color: var(--cv-git-renamed); }
.cv-files-git-dir { color: var(--cv-git-modified); }
.cv-files-menu-backdrop { position: fixed; inset: 0; z-index: 1000; }
.cv-files-menu { position: fixed; z-index: 1001; min-width: 200px; padding: 4px;
  border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-3);
  border: 1px solid var(--dsw-alias-border-l2); box-shadow: var(--dsw-elevation-prominent); }
.cv-files-menu-item { display: block; width: 100%; padding: 5px 8px; border: 0; border-radius: var(--dsw-radius-sm);
  background: transparent; color: var(--dsw-alias-label-primary); font: inherit;
  font-size: var(--cv-font-control); text-align: left; cursor: pointer; }
.cv-files-menu-item:hover { background: var(--dsw-alias-interactive-bg-hover); }
.cv-files-note { margin: 0; padding: 3px 10px; color: var(--dsw-alias-label-tertiary); font-size: var(--cv-font-meta); }

/* Host navigator is a single-seat factory — hide it next to our in-body tree.
   The header's toggle stays: our tree follows the same pane preference. */
[data-files-navigator-row]:has(.dsh-code-viewer) > [data-files-navigator] {
  display: none !important;
}
`

/**
 * Install files-tree CSS (and host-navigator suppression) for the plugin lifetime.
 * @param {object} ctx - client plugin context.
 */
export function registerFiles(ctx) {
  // The plugin's own `inject` stays `remote`-free (see plugin.jsx); this child
  // scope acquires the service for the tree without gating the editors.
  if (typeof ctx.inject === 'function') {
    ctx.inject(['remote', 'remote.workspaceFiles'], (scoped) => {
      provideRemote(scoped.remote)
      scoped.effect(() => () => releaseRemote(), 'code-viewer: files remote')
    })
  }

  // Double-clicking a tab toggles preview/pinned: the italic (temporary) tab
  // becomes permanent, and a permanent tab goes back to temporary.
  const onDblClick = (event) => {
    const chip = event.target instanceof Element ? event.target.closest('[data-dockkit-tab]') : null
    if (chip === null) return
    const tabId = chip.getAttribute('data-dockkit-tab')
    if (tabId === null) return
    if (toggleTabPreviewMode(ctx.sidebarRight, tabId)) event.preventDefault()
  }
  document.addEventListener('dblclick', onDblClick, true)
  ctx.effect(() => () => document.removeEventListener('dblclick', onDblClick, true), 'code-viewer: pin tab on double click')

  const style = document.createElement('style')
  style.dataset.codeViewerFiles = ''
  style.textContent = FILES_CSS
  document.head.appendChild(style)
  ctx.effect(() => () => style.remove(), 'code-viewer: files styles')
  console.info('[dsh-code-viewer] files tree styles installed (in-body; host navigator suppressed)')
}
