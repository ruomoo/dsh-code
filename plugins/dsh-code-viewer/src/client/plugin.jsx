/**
 * Client plugin assembly.
 *
 * Responsibilities kept here: install the host React bindings, register the two
 * preview renderers (CodeMirror, Monaco) and their bodies, and own the plugin
 * lifetime (locales, styles). Everything else lives in a focused module:
 *
 * - `body.jsx`      document body, renderer lifecycle, chrome state
 * - `editor.js`     CodeMirror engine
 * - `monaco.js`     Monaco engine
 * - `outline.js`    Lezer symbol outline and breadcrumb data
 * - `requests.js`   host routes, addresses, workspace listing
 * - `crumbs.jsx`    breadcrumb row
 * - `menu.jsx`      symbol / directory dropdowns
 * - `hover.jsx`     hover widget
 * - `refs.jsx`      references panel
 * - `styles.js`     component CSS and syntax palette
 * - `context.js`    host React bindings
 * - `entry.js`      module-loader entry
 */
import { installReact } from './context.js'
import { createEditor } from './codemirror.js'
import { breadcrumbOf, outlineOf } from './outline.js'
import { createMonacoEngine } from './monaco.js'
import { createCodeView } from './body.jsx'
import { ChangesPanel } from './files/changes-panel.jsx'
import { registerFiles } from './files/register.js'

/** Chrome, editor frame, breadcrumb, menus, hover tip, references. */
const CSS = `
.dsh-code-viewer { display: flex; flex: 1 1 auto; flex-direction: column; width: 100%; height: 100%;
  min-width: 0; min-height: 0; overflow: hidden;
  background: var(--dsw-alias-bg-document-preview); color: var(--dsw-alias-label-document-preview); }
.dsh-code-viewer .cv-bar { display: flex; align-items: center; gap: 8px; padding: 4px 10px;
  border-bottom: 1px solid var(--dsw-alias-border-l1); font-size: 12px; min-height: 28px; }
.dsh-code-viewer .cv-crumbs { display: flex; align-items: center; gap: 1px; flex: 1;
  overflow-x: auto; white-space: nowrap; scrollbar-width: none; }
.dsh-code-viewer .cv-crumbs::-webkit-scrollbar { display: none; }
.dsh-code-viewer .cv-seg { background: transparent; border: 0; cursor: pointer; border-radius: 4px;
  color: var(--dsw-alias-label-secondary); font-size: 12px; padding: 1px 4px; white-space: nowrap; }
.dsh-code-viewer .cv-seg:hover { background: var(--dsw-alias-bg-layer-2); }
.dsh-code-viewer .cv-seg-file { color: var(--dsw-alias-label-primary); }
.dsh-code-viewer .cv-sep { color: var(--dsw-alias-label-tertiary); font-style: normal; font-size: 11px; }
.dsh-code-viewer .cv-dots { background: transparent; border: 0; cursor: pointer; border-radius: 4px;
  color: var(--dsw-alias-label-tertiary); font-size: 12px; padding: 1px 6px; }
.dsh-code-viewer .cv-dots:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); }
/* The breadcrumb can live in the preview header, outside .dsh-code-viewer, so
   this block is not scoped to the body: it fills the header row's left side. */
.cv-crumbs-host { display: flex; align-items: center; flex: 1 1 auto; min-width: 0; height: 100%; overflow: hidden; }
.cv-crumbs-host .cv-crumbs { display: flex; align-items: center; gap: 1px; flex: 1; min-width: 0;
  overflow-x: auto; white-space: nowrap; scrollbar-width: none; }
.cv-crumbs-host .cv-crumbs::-webkit-scrollbar { display: none; }
.cv-crumbs-host .cv-seg { background: transparent; border: 0; cursor: pointer; border-radius: 4px;
  color: var(--dsw-alias-label-secondary); font-size: 12px; padding: 1px 4px; white-space: nowrap; }
.cv-crumbs-host .cv-seg:hover { background: var(--dsw-alias-bg-layer-2); }
.cv-crumbs-host .cv-seg-file { color: var(--dsw-alias-label-primary); }
.cv-crumbs-host .cv-sep { color: var(--dsw-alias-label-tertiary); font-style: normal; font-size: 11px; }
.cv-crumbs-host .cv-dots { background: transparent; border: 0; cursor: pointer; border-radius: 4px;
  color: var(--dsw-alias-label-tertiary); font-size: 12px; padding: 1px 6px; }
.cv-crumbs-host .cv-dots:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); }
.dsh-code-viewer .cv-backdrop { position: fixed; inset: 0; z-index: 1000; }
.dsh-code-viewer .cv-backdrop { position: fixed; inset: 0; z-index: 1000; }
/* The popup follows the IDE convention: a solid widget surface (never a
   translucent one over code), 22px rows, and a 13px label. */
.dsh-code-viewer .cv-menu { position: fixed; z-index: 1001; min-width: 260px; max-width: 560px;
  max-height: 55vh; overflow: auto; padding: 4px; border-radius: 6px;
  background: #f3f3f3; color: #3b3b3b; border: 1px solid #c8c8c8;
  box-shadow: 0 4px 16px rgba(0,0,0,.24); font-size: 13px; }
.dsh-code-viewer .cv-menu::-webkit-scrollbar { width: 10px; }
.dsh-code-viewer .cv-menu::-webkit-scrollbar-thumb { background: #c1c1c1; border-radius: 5px;
  border: 2px solid #f3f3f3; }
.dsh-code-viewer .cv-menu-head { display: flex; align-items: center; gap: 5px; height: 26px;
  padding: 0 8px; color: #3b3b3b; font-size: 12.5px; font-weight: 600;
  white-space: nowrap; overflow: hidden; margin-bottom: 2px;
  border-bottom: 1px solid rgba(128,128,128,.18); }
.dsh-code-viewer .cv-menu-head .cv-menu-icon { color: #8a8a8a; }
.dsh-code-viewer .cv-menu-item { display: flex; align-items: center; gap: 5px; width: 100%;
  height: 22px; text-align: left; background: transparent; border: 0; cursor: pointer;
  border-radius: 3px; color: inherit; font-size: 13px; padding: 0 8px;
  white-space: nowrap; overflow: hidden; }
.dsh-code-viewer .cv-menu-item:hover { background: #e4e6f1; }
.dsh-code-viewer .cv-menu-item.cv-menu-selected { background: #dfe4f3; }
.dsh-code-viewer .cv-menu-item:focus-visible { outline: 1px solid #0058bd; outline-offset: -1px; }
.dsh-code-viewer .cv-menu-icon { flex: 0 0 16px; width: 16px; height: 16px; display: inline-flex;
  align-items: center; justify-content: center; font-size: 11px; font-weight: 600;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.dsh-code-viewer .cv-menu-label { overflow: hidden; text-overflow: ellipsis; }
body[data-ds-dark-theme] .dsh-code-viewer .cv-menu { background: #252526; color: #cccccc;
  border-color: #454545; box-shadow: 0 4px 16px rgba(0,0,0,.5); }
body[data-ds-dark-theme] .dsh-code-viewer .cv-menu::-webkit-scrollbar-thumb { background: #424242;
  border-color: #252526; }
body[data-ds-dark-theme] .dsh-code-viewer .cv-menu-head { color: #cccccc; }
body[data-ds-dark-theme] .dsh-code-viewer .cv-menu-item:hover { background: #2a2d2e; }
body[data-ds-dark-theme] .dsh-code-viewer .cv-menu-item.cv-menu-selected { background: #37373d; }
body[data-ds-dark-theme] .dsh-code-viewer .cv-menu-item:focus-visible { outline-color: #007fd4; }
.dsh-code-viewer .cv-button { background: transparent; border: 1px solid var(--dsw-alias-border-l2);
  color: var(--dsw-alias-label-secondary); border-radius: 5px; padding: 2px 8px; font-size: 11px;
  cursor: pointer; }
.dsh-code-viewer .cv-button:hover { background: var(--dsw-alias-bg-layer-2); }
.dsh-code-viewer .cv-main { display: flex; flex: 1 1 auto; min-height: 0; }
.dsh-code-viewer .cv-editor { display: flex; flex: 1 1 auto; min-width: 0; min-height: 0; overflow: hidden; }
.dsh-code-viewer .cv-editor .cm-editor { flex: 1 1 auto; height: 100%; min-height: 0; }
/* Survive host user-select:none / transparent selection tokens. */
.dsh-code-viewer .cm-content { user-select: text; -webkit-user-select: text; }
.dsh-code-viewer .cm-selectionBackground,
.dsh-code-viewer .cm-editor.cm-focused .cm-selectionBackground {
  background-color: rgba(64, 120, 242, 0.4) !important;
}
body[data-ds-dark-theme] .dsh-code-viewer .cm-selectionBackground,
body[data-ds-dark-theme] .dsh-code-viewer .cm-editor.cm-focused .cm-selectionBackground {
  background-color: rgba(97, 175, 239, 0.45) !important;
}
.dsh-code-viewer .cv-refs { max-height: 30%; overflow: auto; border-top: 1px solid var(--dsw-alias-border-l1);
  font-size: 12px; padding: 4px 0; }
.dsh-code-viewer .cv-refs header { display: flex; justify-content: space-between; padding: 2px 10px;
  color: var(--dsw-alias-label-tertiary); }
.dsh-code-viewer .cv-refs a { display: block; padding: 2px 10px; color: var(--dsw-alias-link);
  text-decoration: none; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dsh-code-viewer .cv-refs a:hover { background: var(--dsw-alias-bg-layer-2); }
.dsh-code-viewer .cv-tip { position: fixed; z-index: 1000; pointer-events: none; max-width: 640px; max-height: 50vh; overflow: auto;
  background: var(--dsw-alias-bg-layer-3); border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 0; padding: 4px 8px; font-size: 12px; line-height: 1.5;
  color: var(--dsw-alias-label-primary); white-space: normal; box-shadow: none;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
.dsh-code-viewer .cv-link { text-decoration: underline; text-decoration-thickness: 1px;
  text-underline-offset: 2px; text-decoration-color: var(--dsw-alias-link); cursor: pointer; }
.dsh-code-viewer .cv-tip p { margin: 4px 0; white-space: pre-wrap; }
.dsh-code-viewer .cv-tip hr { border: 0; border-top: 1px solid var(--dsw-alias-border-l2); margin: 6px 0; }
.dsh-code-viewer .cv-tip code { font-family: var(--dsh-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 11.5px; background: var(--dsw-alias-bg-layer-2); border-radius: 2px; padding: 0 3px; }
.dsh-code-viewer .cv-tip .cv-code { margin: 4px 0; padding: 0; background: transparent; overflow-x: auto;
  font-family: var(--dsh-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: 12px; line-height: 1.45; white-space: pre; }
/* No extra padding: the preview header already spaces children with its own
   gap; padding-right here used to double the space after the terminal. */
.cv-term-host { display: inline-flex; align-items: center; justify-content: center;
  flex: 0 0 auto; margin: 0; padding: 0; }
.cv-term { display: inline-flex; align-items: center; justify-content: center;
  box-sizing: border-box; width: 28px; height: 28px; margin: 0; padding: 0;
  background: transparent; border: 0; cursor: pointer; border-radius: 4px;
  color: var(--dsw-alias-label-secondary); }
.cv-term:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.cv-term svg { display: block; width: 16px; height: 16px; }
/* Changed lines (host diff): added, modified, and a marker where lines were deleted. */
.dsh-code-viewer .cm-chg-added,
.dsh-code-viewer .chg-added {
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #3fb950) 14%, transparent); }
.dsh-code-viewer .cm-chg-modified,
.dsh-code-viewer .chg-modified {
  background: color-mix(in srgb, var(--dsw-alias-label-dimmed, #8a8f98) 16%, transparent); }
/* Changed lines tint their own line number and carry a bar on its left edge. */
.dsh-code-viewer .cm-lineNumbers .cm-gutterElement.cm-chg-added-line {
  color: var(--dsw-alias-state-success-primary, #3fb950);
  box-shadow: inset 3px 0 0 var(--dsw-alias-state-success-primary, #3fb950); }
.dsh-code-viewer .cm-lineNumbers .cm-gutterElement.cm-chg-modified-line {
  color: var(--dsw-alias-label-dimmed, #8a8f98);
  box-shadow: inset 3px 0 0 var(--dsw-alias-label-dimmed, #8a8f98); }
.dsh-code-viewer .cm-lineNumbers .cm-gutterElement.cm-chg-deleted-line {
  color: var(--dsw-alias-state-error-primary, #f85149);
  box-shadow: inset 0 -2px 0 var(--dsw-alias-state-error-primary, #f85149); }
.dsh-code-viewer .cm-chg-deleted {
  display: inline-block; width: 3px; height: 1.1em; margin-right: 4px; vertical-align: text-bottom;
  background: var(--dsw-alias-state-error-primary, #f85149); border-radius: 1px; }
.dsh-code-viewer .chg-added-bar { border-left: 3px solid var(--dsw-alias-state-success-primary, #3fb950); }
.dsh-code-viewer .chg-modified-bar { border-left: 3px solid var(--dsw-alias-label-dimmed, #8a8f98); }
.dsh-code-viewer .chg-deleted-bar { border-left: 3px solid var(--dsw-alias-state-error-primary, #f85149); }
/* Changes tab: read-only source-control list. */
.cv-changes { position: relative; display: flex; flex-direction: column; height: 100%; min-height: 0;
  font-size: var(--dsh-content-font-size-secondary, 13px); color: var(--dsw-alias-label-primary); }
.cv-changes-toggle-all { display: inline-flex; flex: 0 0 auto; align-items: center; justify-content: center;
  width: 20px; height: 20px; padding: 0; border: 0; border-radius: var(--dsw-radius-sm);
  background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer; align-self: center; }
.cv-changes-toggle-all:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.cv-changes-toggle-all svg { transition: transform .12s ease; }
.cv-changes-toggle-all-open svg { transform: rotate(90deg); }
.cv-changes-head { display: flex; align-items: baseline; gap: 8px; padding: 10px 12px;
  border-bottom: 1px solid var(--dsw-alias-border-l1); }
.cv-changes-scope-wrap { position: relative; }
.cv-changes-scope { display: inline-flex; align-items: center; gap: 4px; padding: 3px 7px;
  border: 0; border-radius: var(--dsw-radius-sm); background: transparent;
  color: var(--dsw-alias-label-secondary); font: inherit; cursor: pointer; }
.cv-changes-scope:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.cv-changes-scope-menu { left: 0; right: auto; top: calc(100% + 4px); min-width: 140px; }
.cv-changes-branch-wrap { position: relative; }
.cv-changes-branch { display: inline-flex; align-items: center; gap: 4px; padding: 3px 7px;
  border: 0; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-tertiary);
  font: inherit; cursor: pointer; }
.cv-changes-branch:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.cv-changes-backdrop { position: fixed; inset: 0; z-index: 40; }
.cv-changes-menu { position: absolute; right: 0; top: calc(100% + 4px); z-index: 41; min-width: 180px;
  max-height: 320px; overflow: auto; padding: 4px; border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-3); border: 1px solid var(--dsw-alias-border-l2);
  box-shadow: var(--dsw-elevation-prominent); }
.cv-changes-menu-item { display: flex; align-items: baseline; gap: 8px; width: 100%; padding: 6px 8px;
  border: 0; border-radius: var(--dsw-radius-sm); background: transparent; color: inherit;
  font: inherit; text-align: left; cursor: pointer; }
.cv-changes-menu-label { flex: 1 1 auto; }
.cv-changes-menu-count { color: var(--dsw-alias-label-tertiary); font-size: var(--dsh-content-font-size-secondary, 13px); }
.cv-changes-scope-count { color: var(--dsw-alias-label-tertiary); font-size: var(--dsh-content-font-size-secondary, 13px); }
.cv-changes-menu-item:hover { background: var(--dsw-alias-interactive-bg-hover); }
.cv-changes-menu-current { color: var(--dsw-alias-link); font-weight: 600; }
.cv-changes-commit-actions { position: relative; display: flex; flex: 0 0 auto; margin-left: auto; }
.cv-changes-commit-main { height: 26px; padding: 0 10px; border-radius: var(--dsw-radius-md) 0 0 var(--dsw-radius-md);
  border: 1px solid var(--dsw-alias-border-l2); border-right: 0;
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary);
  font: inherit; font-weight: 600; cursor: pointer; }
.cv-changes-commit-main:hover { background: var(--dsw-alias-interactive-bg-hover); }
.cv-changes-commit-main:disabled { opacity: .6; cursor: default; }
.cv-changes-commit-more { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 26px;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 0 var(--dsw-radius-md) var(--dsw-radius-md) 0;
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); cursor: pointer; }
.cv-changes-commit-more:hover { background: var(--dsw-alias-interactive-bg-hover); }
.cv-changes-commit-menu { right: 0; left: auto; top: calc(100% + 4px); min-width: 200px; }
/* Transient popup: appears over the list and fades out on its own. */
.cv-toast { position: fixed; left: 50%; top: 30%; transform: translate(-50%, -50%); z-index: 2000;
  max-width: min(70vw, 560px); padding: 12px 18px 12px 16px; border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-layer-3, #2a2a2c); color: var(--dsw-alias-label-primary);
  border: 1px solid var(--dsw-alias-border-l3); border-left: 4px solid var(--cv-git-deleted, #c74e39);
  box-shadow: 0 16px 40px rgba(0, 0, 0, .45), 0 2px 8px rgba(0, 0, 0, .3);
  font-size: var(--dsh-content-font-size, 14px); font-weight: 600; line-height: 1.5;
  animation: cv-toast-in .16s ease-out; }
.cv-toast-ok { border-left-color: var(--cv-git-added, #81b88b);
  background: color-mix(in srgb, var(--cv-git-added, #81b88b) 10%, var(--dsw-alias-bg-layer-3, #2a2a2c)); }
@keyframes cv-toast-in {
  from { opacity: 0; transform: translate(-50%, -50%) scale(.97); }
  to { opacity: 1; transform: translate(-50%, -50%) scale(1); }
}
.cv-changes-split { display: flex; flex: 1 1 auto; min-height: 0; }
.cv-changes-list { flex: 1 1 auto; min-width: 0; overflow: auto; padding: 6px 0 16px; }
/* A wide invisible hit area around a thin visible line. */
.cv-changes-tree { position: relative; }
.cv-changes-splitter { position: absolute; top: 0; bottom: 0; left: -10px; width: 20px;
  z-index: 2; cursor: col-resize; background: transparent; touch-action: none; }
.cv-changes-tree { display: flex; flex: 0 0 clamp(100px, 34%, 260px); flex-direction: column; min-height: 0; min-width: 0;
  border-left: 1px solid var(--dsw-alias-border-l1); }
.cv-changes-tree-head { flex: 0 0 auto; padding: 8px 12px; color: var(--dsw-alias-label-tertiary);
  border-bottom: 1px solid var(--dsw-alias-border-l1); }
.cv-changes-tree-body { flex: 1 1 auto; overflow-y: auto; overflow-x: hidden; padding: 4px 0 12px; }
.cv-changes-tree-dir, .cv-changes-tree-file { display: flex; align-items: center; gap: 6px; width: 100%;
  box-sizing: border-box; overflow: hidden; padding: 3px 8px; border-radius: var(--dsw-radius-md); }
.cv-changes-tree-dir:hover, .cv-changes-tree-file:hover { background: var(--dsw-alias-interactive-bg-hover); }
/* Custom checkbox: accent fill with a centred check when selected. */
.cv-changes-tree-check { flex: 0 0 auto; margin: 0; width: 14px; height: 14px; box-sizing: border-box;
  appearance: none; -webkit-appearance: none; cursor: pointer; padding: 0;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 3px; background: transparent; }
.cv-changes-tree-check:hover { border-color: var(--dsw-alias-label-secondary); }
.cv-changes-tree-check:checked {
  border-color: transparent;
  background-color: var(--dsw-alias-state-business-primary, #4d6bfe);
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M3.6 8.4l2.9 2.9 5.9-6.2' fill='none' stroke='%23ffffff' stroke-width='2.1' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");
  background-repeat: no-repeat; background-position: center; background-size: 100% 100%; }
.cv-changes-tree-dirbtn, .cv-changes-tree-open { display: flex; flex: 1 1 0%; align-items: center; gap: 6px;
  min-width: 0; overflow: hidden; padding: 1px 0; border: 0; background: transparent; color: inherit;
  font: inherit; text-align: left; cursor: pointer; }
.cv-changes-tree-dirbtn svg { color: var(--dsw-alias-label-tertiary); flex: 0 0 auto; }
.cv-changes-row-flash { background: color-mix(in srgb, var(--dsw-alias-link, #4d6bfe) 18%, transparent) !important; }
.cv-changes-tree-name { flex: 1 1 0%; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.cv-changes-entry { padding: 0 8px 2px; }
.cv-changes-dir-item { padding: 0 8px; }
.cv-changes-dir-row { display: flex; align-items: center; gap: 6px; width: 100%; padding: 4px 8px;
  border: 0; border-radius: var(--dsw-radius-md); background: transparent; color: inherit;
  font: inherit; cursor: pointer; text-align: left; }
.cv-changes-dir-row:hover { background: var(--dsw-alias-interactive-bg-hover); }
.cv-changes-dir-row svg { color: var(--dsw-alias-label-tertiary); flex: 0 0 auto; }
.cv-changes-dir-name { color: var(--dsw-alias-label-secondary); }
/* The file row is its own band, so it reads apart from the patch below it. */
.cv-changes-row { display: flex; align-items: center; gap: 8px; width: 100%; box-sizing: border-box;
  padding: 6px 8px; border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-bg-layer-2); }
.cv-changes-row:hover { background: var(--dsw-alias-interactive-bg-hover); }
.cv-changes-toggle, .cv-changes-open { appearance: none; -webkit-appearance: none;
  background: transparent !important; border: 0 !important; box-shadow: none !important;
  color: inherit; font: inherit; cursor: pointer; }
.cv-changes-toggle { display: inline-flex; flex: 0 0 auto; align-items: center; justify-content: center;
  width: 18px; height: 18px; padding: 0; border-radius: var(--dsw-radius-sm);
  color: var(--dsw-alias-label-tertiary); }
.cv-changes-toggle:hover { color: var(--dsw-alias-label-primary); }
.cv-changes-toggle svg { transition: transform .12s ease; }
.cv-changes-toggle-open svg { transform: rotate(90deg); }
.cv-changes-open { display: flex; flex: 1 1 auto; align-items: center; gap: 8px; min-width: 0;
  padding: 0; text-align: left; }
.cv-changes-status { flex: 0 0 auto; width: 15px; font-weight: 600; font-size: var(--dsh-content-font-size-secondary, 13px); text-align: center;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.cv-changes-M { color: var(--cv-git-modified, #e2c08d); }
.cv-changes-A { color: var(--cv-git-added, #81b88b); }
.cv-changes-D { color: var(--cv-git-deleted, #c74e39); }
.cv-changes-U { color: var(--cv-git-untracked, #73c991); }
.cv-changes-path { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.cv-changes-copy { display: inline-flex; flex: 0 0 auto; align-items: center; justify-content: center;
  width: 20px; height: 20px; padding: 0; border: 0; border-radius: var(--dsw-radius-sm);
  background: transparent !important; color: var(--dsw-alias-label-tertiary); cursor: pointer; }
.cv-changes-copy:hover { background: var(--dsw-alias-bg-layer-2) !important; color: var(--dsw-alias-label-primary); }
.cv-changes-copy:active { transform: scale(0.86); }
.cv-changes-copy-done { color: var(--cv-git-added, #81b88b); }
.cv-changes-add { color: var(--cv-git-added, #81b88b); font-size: var(--dsh-content-font-size-secondary, 13px); }
.cv-changes-del { color: var(--cv-git-deleted, #c74e39); font-size: var(--dsh-content-font-size-secondary, 13px); }
.cv-diff-inline { margin: 6px 0 0; padding: 0;
  font-family: var(--dsh-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: var(--dsh-content-font-size-secondary, 13px); line-height: 1.6; }
.cv-diff-line { display: flex; align-items: flex-start; padding: 0 12px 0 0; }
.cv-diff-num { flex: 0 0 56px; padding-right: 12px; text-align: right; color: var(--dsw-alias-label-tertiary);
  font-size: var(--dsh-content-font-size-secondary, 13px);
  user-select: none; font-variant-numeric: tabular-nums; }
.cv-diff-text { flex: 1 1 auto; min-width: 0; white-space: pre-wrap; word-break: break-word; }
.cv-diff-add { background: color-mix(in srgb, var(--cv-git-added, #81b88b) 18%, transparent); }
.cv-diff-del { background: color-mix(in srgb, var(--cv-git-deleted, #c74e39) 18%, transparent); }
.cv-diff-hunk { color: var(--dsw-alias-label-tertiary); background: var(--dsw-alias-bg-layer-2); }
.dsh-code-viewer .cv-empty { padding: 16px; color: var(--dsw-alias-label-tertiary); font-size: 12px; }
`

/** Syntax palette for both host themes. */
const THEME_CSS = `
.dsh-code-viewer { --cv-keyword:#a626a4; --cv-name:#383a42; --cv-function:#4078f2; --cv-type:#c18401;
  --cv-constant:#986801; --cv-operator:#0184bc; --cv-comment:#a0a1a7; --cv-string:#50a14f; --cv-link:#4078f2;
  --cv-invalid:#e45649; }
body[data-ds-dark-theme] .dsh-code-viewer { --cv-keyword:#c678dd; --cv-name:#abb2bf; --cv-function:#61afef;
  --cv-type:#e5c07b; --cv-constant:#d19a66; --cv-operator:#56b6c2; --cv-comment:#7f848e; --cv-string:#98c379;
  --cv-link:#61afef; --cv-invalid:#e06c75; }
`

const NS = 'ideViewer'

const en = {
  outline: 'Outline',
  terminal: 'Terminal',
  references: 'References',
  close: 'Close',
  noReferences: 'No references',
  noOutline: 'No symbols',
  noDefinition: 'No definition',
  loading: 'Loading…',
  emptyDirectory: 'Empty folder',
  hoverFailed: 'Hover unavailable',
  searchFiles: 'Search files',
  reload: 'Reload',
  showHidden: 'Show hidden files',
  changes: 'Changes',
  filesChanged: 'files changed',
  noChanges: 'No changes',
  notGitWorkspace: 'This workspace is not a git repository',
  unstaged: 'Unstaged',
  staged: 'Staged',
  uncommitted: 'Uncommitted',
  untracked: 'Untracked',
  copyDiff: 'Copy changes',
  commitPlaceholder: 'Commit message',
  branchPlaceholder: 'New branch name',
  commitAndPush: 'Commit & push',
  commitOnly: 'Commit',
  pushOnly: 'Push',
  moreActions: 'More actions',
  needMessage: 'Enter a commit message first',
  needBranch: 'Enter a branch name first',
  commitDone: 'Committed',
  committed: 'Committed',
  pushed: 'Pushed',
  committedAndPushed: 'Committed and pushed',
  resizeTree: 'Drag to resize, double-click to reset',
  commitFailed: 'Commit failed',
  needSelection: 'Select at least one file to commit',
  expandAll: 'Expand all diffs',
  collapseAll: 'Collapse all diffs',
  expandDiff: 'Show diff',
  collapseDiff: 'Hide diff',
  stateCreated: 'Created',
  stateAdded: 'Added',
  stateDeleted: 'Deleted',
  stateModified: 'Modified',
  hideHidden: 'Hide hidden files',
  gitManaged: 'Git status on changed files',
  noSession: 'No session workspace',
}

const zh = {
  outline: '大纲',
  terminal: '终端',
  references: '引用',
  close: '关闭',
  noReferences: '没有引用',
  noOutline: '没有符号',
  noDefinition: '没有定义',
  loading: '加载中…',
  emptyDirectory: '空目录',
  hoverFailed: '悬停不可用',
  searchFiles: '搜索文件',
  reload: '刷新',
  showHidden: '显示隐藏文件',
  changes: '变更',
  filesChanged: '个文件已更改',
  noChanges: '没有变更',
  notGitWorkspace: '当前工作区不是 git 仓库',
  unstaged: '未暂存',
  staged: '已暂存',
  uncommitted: '未提交',
  untracked: '未跟踪',
  copyDiff: '复制变更内容',
  commitPlaceholder: '提交信息',
  branchPlaceholder: '新分支名',
  commitAndPush: '提交并推送',
  commitOnly: '提交',
  pushOnly: '推送',
  moreActions: '更多操作',
  needMessage: '请先填写提交信息',
  needBranch: '请先填写分支名',
  commitDone: '已提交',
  committed: '已提交',
  pushed: '已推送',
  committedAndPushed: '已提交并推送',
  resizeTree: '拖动调整宽度，双击恢复默认',
  commitFailed: '提交失败',
  needSelection: '请至少勾选一个文件',
  expandAll: '展开全部差异',
  collapseAll: '收起全部差异',
  expandDiff: '展开差异',
  collapseDiff: '收起差异',
  stateCreated: '已创建',
  stateAdded: '已添加',
  stateDeleted: '已删除',
  stateModified: '已修改',
  hideHidden: '隐藏隐藏文件',
  gitManaged: '已变更文件显示 Git 状态',
  noSession: '当前没有会话工作区',
}

/** Implementation id of the default CodeMirror renderer; also its slot key. */
const ID = '@local/dsh-code-viewer/code'

/** Tab kind of the read-only Changes page. */
const CHANGES_KIND = 'code-changes'


/** Implementation id of the optional Monaco renderer; also its slot key. */
const MONACO_ID = '@local/dsh-code-viewer/monaco'

/** Suffixes these renderers take over; everything else keeps the built-in view. */
const EXTENSIONS = ['ts', 'tsx', 'js', 'py', 'java']

/**
 * CodeMirror engine adapter: the surface the body drives.
 * @param {object} options - initial text, language, wrap, gestures.
 * @returns {object} the engine handle.
 */
function cmEngine(options) {
  const handle = createEditor(options)
  return {
    kind: 'cm',
    container: handle.view.dom,
    scrollElement: handle.view.scrollDOM,
    lineCount: () => handle.view.state.doc.lines,
    appendText: handle.appendText,
    setChanges: handle.setChanges,
    setWrap: handle.setWrap,
    placeCaret: handle.placeCaret,
    scrollToLine: handle.scrollToLine,
    outline: () => outlineOf(handle.view.state),
    breadcrumb: offset => breadcrumbOf(handle.view.state, offset),
    destroy: handle.destroy,
  }
}

/** Selectable renderers, in dropdown order: the first is the default. */
const RENDERERS = [
  { id: ID, label: 'CodeMirror', create: cmEngine },
  { id: MONACO_ID, label: 'Monaco', create: createMonacoEngine },
]

/**
 * Build the plugin definition with the host React values.
 * @param {object} React - the browser module table's React.
 * @param {object} ReactDOM - its `react-dom/client`, used for the header root.
 * @returns {object} the client plugin (`inject` + `apply`).
 */
export function createPlugin(React, ReactDOM, primitives) {
  installReact(React, ReactDOM, primitives)

  return {
    // Editors only. Never hard-require `remote` — a remotes timing gap used to
    // skip this whole apply and wipe CodeMirror/Monaco from the dropdown.
    inject: ['documentPreviews', 'slots', 'locale', 'sidebarRight', 'sidebarRightTabs'],
    apply(ctx) {
      console.info('[dsh-code-viewer] apply start (bundle v2, commit uses mode+client)')
      ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'code-viewer: dictionaries')

      const style = document.createElement('style')
      style.dataset.codeViewer = ''
      style.textContent = CSS
      document.head.appendChild(style)
      ctx.effect(() => () => style.remove(), 'code-viewer: styles')

      const theme = document.createElement('style')
      theme.dataset.codeViewerTheme = ''
      theme.textContent = THEME_CSS
      document.head.appendChild(theme)
      ctx.effect(() => () => theme.remove(), 'code-viewer: theme')

      // Document renderers first — never let the files tree block the editor.
      for (const renderer of RENDERERS) {
        ctx.effect(() => ctx.documentPreviews.register({
          id: renderer.id,
          extensions: EXTENSIONS,
          priority: 'extension',
          title: () => renderer.label,
          loading: 'text-pages',
          wrap: true,
          sourceLines: false,
        }), `code-viewer: ${renderer.label} definition`)

        // Match host document bodies: no custom slot inject. Navigation uses
        // ctx.sidebarRight from the createCodeView closure (see body.jsx).
        ctx.effect(() => ctx.slots.inject('sidebar.right.tab.document', () => ctx.slots.register({
          name: 'sidebar.right.tab.document',
          key: renderer.id,
          locale: NS,
        }, createCodeView(renderer.create, ctx, RENDERERS.map(item => item.label)))), `code-viewer: ${renderer.label} body`)
      }
      console.info('[dsh-code-viewer] registered', RENDERERS.map(item => item.label).join(', '))

      // The Changes tab: a read-only source-control view over the session's work tree.
      ctx.effect(() => ctx.sidebarRightTabs.register({
        id: CHANGES_KIND,
        kind: CHANGES_KIND,
        multiple: false,
        priority: 'builtin',
        title: () => '变更',
        guide: [{
          id: 'changes',
          order: 30,
          title: () => '变更',
          description: () => '查看工作区未提交的变更',
        }],
      }), 'code-viewer: changes tab')

      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab',
        key: CHANGES_KIND,
        locale: NS,
        inject: () => ({ sidebarRight: ctx.sidebarRight }),
      }, ChangesPanel)), 'code-viewer: changes body')

      // Host `sidebar.files.navigator` is a single-seat factory — a second
      // registerFactory throws. Styles hide that host tree beside our body;
      // the custom tree is rendered inside createCodeView (see body.jsx).
      try {
        registerFiles(ctx)
      } catch (error) {
        console.warn('[dsh-code-viewer] files styles failed', error)
      }
    },
  }
}
