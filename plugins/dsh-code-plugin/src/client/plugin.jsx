/**
 * Client plugin assembly.
 *
 * Responsibilities kept here: install the host React bindings, register the
 * CodeMirror preview renderer and its body, and own the plugin lifetime
 * (locales, styles). Everything else lives in a focused module:
 *
 * - `body.jsx`      document body, renderer lifecycle, chrome state
 * - `editor.js`     CodeMirror engine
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
import { createCodeView } from './body.jsx'
import { ChangesPanel } from './files/changes-panel.jsx'
import { PlainFileView } from './plain-file.jsx'
import { registerFiles } from './files/register.js'

/* eslint-disable-next-line import/no-unresolved -- CSS is inlined by esbuild's text loader. */
import markdownCss from 'github-markdown-css/github-markdown.css'

/** Chrome, editor frame, breadcrumb, menus, hover tip, references. */
const CSS = markdownCss + `
/* p01 font scale: every size in this plugin derives from a DSH setting.
   Declared on <body> — where DSH itself defines its tokens — so the host header
   breadcrumb and the portaled toast resolve them too, even outside our subtree. */
body, .dsh-code-viewer, .cv-files, .cv-changes {
  --cv-font-content: var(--dsh-content-font-size, 14px);
  --cv-font-control: var(--dsh-content-font-size-secondary, 13px);
  --cv-font-meta: calc(var(--cv-font-control) - 1px);
  /* Code never reads smaller than two steps below body text, so raising the
     main font size also lifts the editor when the code size is left alone. */
  --cv-font-code: max(calc(12px + (var(--dsh-code-font-size, 11px) - 11px)), calc(var(--dsh-content-font-size, 14px) - 2px));
}
.dsh-code-viewer { display: flex; flex: 1 1 auto; flex-direction: column; width: 100%; height: 100%;
  min-width: 0; min-height: 0; overflow: hidden;
  background: var(--dsw-alias-bg-document-preview); color: var(--dsw-alias-label-document-preview); }
.dsh-code-viewer .cv-bar { display: flex; align-items: center; gap: 4px; box-sizing: border-box;
  height: 38px; padding: 0 6px 0 16px; border-bottom: .5px solid var(--dsw-alias-border-l3);
  font-size: var(--cv-font-meta); flex: none; }
.dsh-code-viewer .cv-crumbs { display: flex; align-items: center; gap: 1px; flex: 1;
  overflow-x: auto; white-space: nowrap; scrollbar-width: none; }
.dsh-code-viewer .cv-crumbs::-webkit-scrollbar { display: none; }
.dsh-code-viewer .cv-seg { background: transparent; border: 0; cursor: pointer; border-radius: 4px;
  color: var(--dsw-alias-label-secondary); font-size: var(--cv-font-control); padding: 1px 4px; white-space: nowrap; }
.dsh-code-viewer .cv-seg:hover { background: var(--dsw-alias-bg-layer-2); }
.dsh-code-viewer .cv-seg-file { color: var(--dsw-alias-label-primary); }
.dsh-code-viewer .cv-sep { color: var(--dsw-alias-label-tertiary); font-style: normal; font-size: var(--cv-font-meta); }
/* The breadcrumb can live in the preview header, outside .dsh-code-viewer, so
   this block is not scoped to the body: it fills the header row's left side. */
.cv-crumbs-host { display: flex; align-items: center; flex: 1 1 auto; min-width: 0; height: 100%; overflow: hidden; }
.cv-crumbs-host .cv-crumbs { display: flex; align-items: center; gap: 1px; flex: 1; min-width: 0;
  overflow-x: auto; white-space: nowrap; scrollbar-width: none; }
.cv-crumbs-host .cv-crumbs::-webkit-scrollbar { display: none; }
.cv-crumbs-host .cv-seg { background: transparent; border: 0; cursor: pointer; border-radius: 4px;
  color: var(--dsw-alias-label-secondary); font-size: var(--cv-font-control); padding: 1px 4px; white-space: nowrap; }
.cv-crumbs-host .cv-seg:hover { background: var(--dsw-alias-bg-layer-2); }
.cv-crumbs-host .cv-seg-file { color: var(--dsw-alias-label-primary); }
.cv-crumbs-host .cv-sep { color: var(--dsw-alias-label-tertiary); font-style: normal; font-size: var(--cv-font-meta); }
.dsh-code-viewer .cv-backdrop { position: fixed; inset: 0; z-index: 1000; }
.dsh-code-viewer .cv-backdrop { position: fixed; inset: 0; z-index: 1000; }
/* The popup follows the IDE convention: a solid widget surface (never a
   translucent one over code), 22px rows, and a 13px label. */
.dsh-code-viewer .cv-menu { position: fixed; z-index: 1001; min-width: 260px; max-width: 560px;
  max-height: 55vh; overflow: auto; padding: 4px; border-radius: 6px;
  background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-label-primary);
  border: 1px solid var(--dsw-alias-border-l2);
  box-shadow: var(--dsw-elevation-prominent); font-size: var(--cv-font-control); }
.dsh-code-viewer .cv-menu::-webkit-scrollbar { width: 10px; }
.dsh-code-viewer .cv-menu::-webkit-scrollbar-thumb { background: var(--dsw-alias-border-l2); border-radius: 5px;
  border: 2px solid var(--dsw-alias-bg-layer-3); }
.dsh-code-viewer .cv-menu-head { display: flex; align-items: center; gap: 5px; height: 26px;
  padding: 0 8px; color: var(--dsw-alias-label-primary); font-size: var(--cv-font-control); font-weight: 600;
  white-space: nowrap; overflow: hidden; margin-bottom: 2px;
  border-bottom: 1px solid var(--dsw-alias-border-l1); }
.dsh-code-viewer .cv-menu-head .cv-menu-icon { color: var(--dsw-alias-label-tertiary); }
.dsh-code-viewer .cv-menu-item { display: flex; align-items: center; gap: 5px; width: 100%;
  height: 22px; text-align: left; background: transparent; border: 0; cursor: pointer;
  border-radius: 3px; color: inherit; font-size: var(--cv-font-control); padding: 0 8px;
  white-space: nowrap; overflow: hidden; }
.dsh-code-viewer .cv-menu-item:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-code-viewer .cv-menu-item.cv-menu-selected { background: var(--dsw-alias-interactive-bg-active); }
.dsh-code-viewer .cv-menu-item:focus-visible { outline: 1px solid var(--dsw-alias-state-business-primary); outline-offset: -1px; }
.dsh-code-viewer .cv-menu-icon { flex: 0 0 16px; width: 16px; height: 16px; display: inline-flex;
  align-items: center; justify-content: center; font-size: var(--cv-font-meta); font-weight: 600;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.dsh-code-viewer .cv-menu-label { overflow: hidden; text-overflow: ellipsis; }
.dsh-code-viewer .cv-button { background: transparent; border: 1px solid var(--dsw-alias-border-l2);
  color: var(--dsw-alias-label-secondary); border-radius: 5px; padding: 2px 8px; font-size: var(--cv-font-meta);
  cursor: pointer; }
.dsh-code-viewer .cv-button:hover { background: var(--dsw-alias-bg-layer-2); }
.dsh-code-viewer .cv-main { position: relative; display: flex; flex: 1 1 auto; min-height: 0; }
.dsh-code-viewer .cv-editor { display: flex; flex: 1 1 auto; min-width: 0; min-height: 0; overflow: hidden; }
/* Light mode reads on the white card layer; dark mode keeps the preview tone.
   The whole pane goes white so the gaps around the cards match the code area. */
body:not([data-ds-dark-theme]) .dsh-code-viewer {
  background: var(--dsw-alias-bg-layer-1, #ffffff); }
body:not([data-ds-dark-theme]) .dsh-code-viewer .cv-editor {
  background: var(--dsw-alias-bg-layer-1, #ffffff); }
.dsh-code-viewer .cv-editor .cm-editor { flex: 1 1 auto; height: 100%; min-height: 0; }
/* Scrollbars need their own contrast: the default thumb vanishes on our surface. */
.dsh-code-viewer .cm-scroller::-webkit-scrollbar { width: 10px; height: 10px; }
.dsh-code-viewer .cm-scroller::-webkit-scrollbar-track { background: transparent; }
.dsh-code-viewer .cm-scroller::-webkit-scrollbar-thumb {
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #1b1b1d) 24%, transparent);
  border-radius: 5px; border: 2px solid transparent; background-clip: padding-box; }
.dsh-code-viewer .cm-scroller::-webkit-scrollbar-thumb:hover {
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #1b1b1d) 38%, transparent);
  background-clip: padding-box; }
.dsh-code-viewer .cm-scroller::-webkit-scrollbar-corner { background: transparent; }
/* Survive host user-select:none / transparent selection tokens. */
.dsh-code-viewer .cm-content { user-select: text; -webkit-user-select: text; }
.dsh-code-viewer .cm-selectionBackground,
.dsh-code-viewer .cm-editor.cm-focused .cm-selectionBackground {
  background-color: color-mix(in srgb, var(--dsw-alias-state-business-primary, #4d6bfe) 34%, transparent) !important;
}
.dsh-code-viewer .cv-refs { max-height: 30%; overflow: auto; border-top: 1px solid var(--dsw-alias-border-l1);
  font-size: var(--cv-font-meta); padding: 4px 0; }
.dsh-code-viewer .cv-refs header { display: flex; justify-content: space-between; padding: 2px 10px;
  color: var(--dsw-alias-label-tertiary); }
.dsh-code-viewer .cv-refs a { display: block; padding: 2px 10px; color: var(--dsw-alias-link);
  text-decoration: none; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dsh-code-viewer .cv-refs a:hover { background: var(--dsw-alias-bg-layer-2); }
.dsh-code-viewer .cv-tip { position: fixed; z-index: 1000; pointer-events: none; max-width: 640px; max-height: 50vh; overflow: auto;
  background: var(--dsw-alias-bg-layer-3); border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 0; padding: 4px 8px; font-size: var(--cv-font-meta); line-height: 1.5;
  color: var(--dsw-alias-label-primary); white-space: normal; box-shadow: none;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
.dsh-code-viewer .cv-link { text-decoration: underline; text-decoration-thickness: 1px;
  text-underline-offset: 2px; text-decoration-color: var(--dsw-alias-link); cursor: pointer; }
.dsh-code-viewer .cv-tip p { margin: 4px 0; white-space: pre-wrap; }
.dsh-code-viewer .cv-tip hr { border: 0; border-top: 1px solid var(--dsw-alias-border-l2); margin: 6px 0; }
.dsh-code-viewer .cv-tip code { font-family: var(--dsh-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: var(--cv-font-code); background: var(--dsw-alias-bg-layer-2); border-radius: 2px; padding: 0 3px; }
.dsh-code-viewer .cv-tip .cv-code { margin: 4px 0; padding: 0; background: transparent; overflow-x: auto;
  font-family: var(--dsh-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: var(--cv-font-code); line-height: 1.45; white-space: pre; }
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
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary, #3fb950) 20%, transparent); }
.dsh-code-viewer .cm-chg-modified,
.dsh-code-viewer .chg-modified {
  /* VS Code tints modified lines blue, not grey. */
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary, #1b81a8) 18%, transparent); }
/* Changed lines tint their own line number and carry a bar on its left edge. */
.dsh-code-viewer .cm-lineNumbers .cm-gutterElement.cm-chg-added-line {
  color: var(--dsw-alias-state-success-primary, #3fb950);
  box-shadow: inset 3px 0 0 var(--dsw-alias-state-success-primary, #3fb950); }
.dsh-code-viewer .cm-lineNumbers .cm-gutterElement.cm-chg-modified-line {
  color: var(--dsw-alias-state-business-primary, #1b81a8);
  box-shadow: inset 3px 0 0 var(--dsw-alias-state-business-primary, #1b81a8); }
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
  font-size: var(--cv-font-control); color: var(--dsw-alias-label-primary); }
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
/* Compound selector so it wins over the base .cv-changes-menu overflow rule:
   the hover submenu must escape the box, and the short list needs no scroll. */
.cv-changes-menu.cv-changes-scope-menu {
  left: 0; right: auto; top: calc(100% + 4px); min-width: 160px;
  overflow: visible; max-height: none; }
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
.cv-changes-menu-count { color: var(--dsw-alias-label-tertiary); font-size: var(--cv-font-meta); }
.cv-changes-scope-count { color: var(--dsw-alias-label-tertiary); font-size: var(--cv-font-meta); }
.cv-changes-menu-item:hover { background: var(--dsw-alias-interactive-bg-hover); }
.cv-changes-menu-current { color: var(--dsw-alias-link); font-weight: 600; }
.cv-changes-commit-actions { position: relative; display: flex; flex: 0 0 auto; align-items: center; gap: 0; margin-left: auto; }
/* The split button is flush; the refresh icon keeps its own breathing room. */
.cv-changes-commit-actions .cv-changes-refresh { margin-right: 6px; }
.cv-changes-refresh { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px;
  padding: 0; border: 0; border-radius: var(--dsw-radius-md); background: transparent;
  color: var(--dsw-alias-label-tertiary); cursor: pointer; }
.cv-changes-refresh:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.cv-changes-refresh:disabled { opacity: .6; cursor: default; }
.cv-changes-refresh svg { display: block; width: 16px; height: 16px; }
/* Full-panel dim while a manual refresh runs, so the reload is visible. */
.cv-changes-overlay { position: absolute; inset: 0; z-index: 30; display: flex;
  align-items: center; justify-content: center; pointer-events: all;
  background: color-mix(in srgb, var(--dsw-alias-bg-layer-1) 55%, transparent); }
.cv-changes-spinner { width: 22px; height: 22px; border-radius: 50%;
  border: 2px solid var(--dsw-alias-border-l2); border-top-color: var(--dsw-alias-state-business-primary);
  animation: cv-spin .8s linear infinite; }
.cv-changes-refresh-busy svg { animation: cv-spin .8s linear infinite; }
@keyframes cv-spin { to { transform: rotate(360deg); } }
.cv-changes-commit-main { height: 26px; padding: 0 10px; border-radius: var(--dsw-radius-md) 0 0 var(--dsw-radius-md);
  border: 1px solid var(--dsw-alias-border-l2); border-right: 0;
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary);
  font: inherit; font-size: var(--cv-font-meta); font-weight: 600; cursor: pointer; }
.cv-changes-commit-main:hover { background: var(--dsw-alias-interactive-bg-hover); }
.cv-changes-commit-main:disabled { opacity: .6; cursor: default; }
.cv-changes-commit-more { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 26px;
  border: 1px solid var(--dsw-alias-border-l2); border-left: 0;
  border-radius: 0 var(--dsw-radius-md) var(--dsw-radius-md) 0;
  background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); cursor: pointer; }
.cv-changes-commit-more:hover { background: var(--dsw-alias-interactive-bg-hover); }
.cv-changes-commit-menu { right: 0; left: auto; top: calc(100% + 4px); min-width: 200px; }
/* Transient popup: appears over the list and fades out on its own. */
.cv-toast { position: fixed; left: 50%; top: 30%; transform: translate(-50%, -50%); z-index: 2000;
  max-width: min(70vw, 560px); padding: 12px 18px 12px 16px; border-radius: var(--dsw-radius-lg);
  background: var(--dsw-alias-bg-layer-3, #2a2a2c); color: var(--dsw-alias-label-primary);
  border: 1px solid var(--dsw-alias-border-l3); border-left: 4px solid var(--cv-git-deleted, #c74e39);
  box-shadow: 0 16px 40px rgba(0, 0, 0, .45), 0 2px 8px rgba(0, 0, 0, .3);
  font-size: var(--cv-font-content); font-weight: 600; line-height: 1.5;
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
/* Commit mode: the scope button shows the commit subject instead of a scope. */
.cv-changes-scope-commit { max-width: min(42vw, 420px); overflow: hidden; }
.cv-changes-scope-label { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.cv-changes-commit-chip { display: inline-flex; align-items: center; gap: 6px; margin-left: auto;
  height: 24px; padding: 0 8px; border-radius: var(--dsw-radius-sm);
  border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary); font: inherit; font-size: var(--cv-font-meta); cursor: pointer; }
.cv-changes-commit-chip:hover { color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-interactive-bg-hover); }
.cv-changes-commit-chip-x { opacity: .7; }
.cv-plain { display: flex; flex-direction: column; width: 100%; height: 100%; min-height: 0; }
.cv-plain-head { flex: 0 0 auto; padding: 6px 12px; border-bottom: 1px solid var(--dsw-alias-border-l1);
  color: var(--dsw-alias-label-tertiary); font-size: var(--cv-font-meta);
  overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.cv-plain > .dsh-code-viewer { flex: 1 1 auto; min-height: 0; }
.dsh-code-viewer .cv-alt { display: flex; flex: 1 1 auto; min-width: 0; min-height: 0; overflow: hidden; }
.dsh-code-viewer .cv-alt-scroll { flex: 1 1 auto; min-width: 0; min-height: 0; overflow: auto; }
.dsh-code-viewer .cv-alt-scroll pre { margin: 0; padding: 16px; font-family: var(--dsh-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: var(--cv-font-code); line-height: 1.55; white-space: pre; }
.dsh-code-viewer .cv-viewer-tool { width: auto; max-width: 160px; padding: 0 6px; font-size: 12px; line-height: 1;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: none; }
.dsh-code-viewer .cv-viewer-tool:hover { background: var(--dsw-alias-interactive-bg-hover); }
.dsh-code-viewer .cv-external-actions { flex: none; margin-inline: 6px; display: flex; }
.dsh-code-viewer .cv-viewer-group { display: inline-flex; flex: none; align-items: center; gap: 0; }
.cv-plain-switch { display: flex; flex: 0 0 auto; gap: 4px; padding: 4px 10px;
  border-bottom: 1px solid var(--dsw-alias-border-l1); }
.cv-plain-view { border: 0; border-radius: var(--dsw-radius-sm); background: transparent; cursor: pointer;
  padding: 2px 8px; color: var(--dsw-alias-label-secondary);
  font: inherit; font-size: var(--cv-font-meta); }
.cv-plain-view:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.cv-plain-view-on { background: var(--dsw-alias-interactive-bg-active); color: var(--dsw-alias-label-primary); }
.cv-changes-menu-divider { height: 1px; margin: 4px 2px; background: var(--dsw-alias-border-l1); }
/* "已提交" opens a hover submenu to the right instead of replacing the list. */
.cv-changes-sub-wrap { position: relative; }
.cv-changes-menu-parent { justify-content: space-between; }
.cv-changes-menu-parent svg { color: var(--dsw-alias-label-tertiary); flex: 0 0 auto; }
.cv-changes-submenu { display: none; position: fixed; z-index: 1002;
  width: min(480px, 60vw); max-height: 60vh; overflow: auto; padding: 4px;
  border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-3);
  border: 1px solid var(--dsw-alias-border-l2); box-shadow: var(--dsw-elevation-prominent); }
.cv-changes-sub-wrap.cv-submenu-open .cv-changes-submenu { display: block; }
/* Invisible bridge across the gap: moving the pointer into the submenu must not
   leave the wrapper, or :hover ends and the menu vanishes mid-travel. */
.cv-changes-submenu::before { content: ''; position: absolute; top: 0; bottom: 0;
  left: -18px; width: 18px; }
.cv-changes-submenu.cv-submenu-left::before { left: auto; right: -18px; }
.cv-commit-empty { padding: 6px 8px; color: var(--dsw-alias-label-tertiary); font-size: var(--cv-font-meta); }
/* Commit history list (已提交 scope). */
.cv-commit { display: flex; align-items: baseline; gap: 10px; width: 100%;
  box-sizing: border-box; padding: 5px 8px; border-radius: var(--dsw-radius-md);
  font-size: var(--cv-font-control); text-align: left;
  /* Reset the host button chrome: these rows read as list items, not buttons. */
  appearance: none; -webkit-appearance: none; border: 0;
  background: transparent !important; box-shadow: none; color: inherit; font-family: inherit;
  cursor: pointer; }
.cv-commit:hover { background: var(--dsw-alias-interactive-bg-hover); }
.cv-commit-current { background: var(--dsw-alias-interactive-bg-active); }
.cv-commit-current .cv-commit-subject { color: var(--dsw-alias-link); font-weight: 600; }
.cv-commit-subject { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap; color: var(--dsw-alias-label-primary); }
.cv-commit-time { flex: 0 0 76px; text-align: right; color: var(--dsw-alias-label-tertiary);
  font-size: var(--cv-font-meta); white-space: nowrap; font-variant-numeric: tabular-nums; }
.cv-commit-more { display: block; width: 100%; margin: 6px 0 0; height: 32px;
  border: 0; border-radius: var(--dsw-radius-sm); background: transparent;
  color: var(--dsw-alias-label-secondary); font: inherit;
  font-size: var(--cv-font-meta); letter-spacing: .02em; cursor: pointer; }
.cv-commit-more:hover { background: var(--dsw-alias-interactive-bg-hover);
  color: var(--dsw-alias-label-primary); }
.cv-commit-more:disabled { opacity: .6; cursor: default; }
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
/* Read-only (commit inspection): the boxes stay checked but read as disabled. */
.cv-changes-tree-check:disabled { cursor: default; opacity: .5;
  border-color: var(--dsw-alias-border-l2); }
.cv-changes-tree-check:disabled:hover { border-color: var(--dsw-alias-border-l2); }
.cv-changes-tree-check:disabled:checked {
  background-color: var(--dsw-alias-label-tertiary);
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
/* Light themes need more contrast: the plain layer-2 tint is nearly invisible. */
body:not([data-ds-dark-theme]) .cv-changes-row {
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #1b1b1d) 5%, var(--dsw-alias-bg-layer-1));
}
body:not([data-ds-dark-theme]) .cv-changes-row:hover {
  background: color-mix(in srgb, var(--dsw-alias-label-primary, #1b1b1d) 9%, var(--dsw-alias-bg-layer-1));
}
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
.cv-changes-status { flex: 0 0 auto; width: 15px; font-weight: 600; font-size: var(--cv-font-meta); text-align: center;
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
.cv-changes-add { color: var(--cv-git-added, #81b88b); font-size: var(--cv-font-meta); }
.cv-changes-del { color: var(--cv-git-deleted, #c74e39); font-size: var(--cv-font-meta); }
.cv-diff-inline { margin: 6px 0 0; padding: 0;
  font-family: var(--dsh-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace);
  font-size: var(--cv-font-code); line-height: 1.6; }
.cv-diff-line { display: flex; align-items: flex-start; padding: 0 12px 0 0; }
.cv-diff-num { flex: 0 0 56px; padding-right: 12px; text-align: right; color: var(--dsw-alias-label-tertiary);
  font-size: var(--cv-font-meta);
  user-select: none; font-variant-numeric: tabular-nums; }
.cv-diff-text { flex: 1 1 auto; min-width: 0; white-space: pre-wrap; word-break: break-word; }
.cv-diff-add { background: color-mix(in srgb, var(--cv-git-added, #81b88b) 18%, transparent); }
.cv-diff-del { background: color-mix(in srgb, var(--cv-git-deleted, #c74e39) 18%, transparent); }
.cv-diff-hunk { color: var(--dsw-alias-label-tertiary); background: var(--dsw-alias-bg-layer-2); }
.cv-add-chat { position: fixed; z-index: 1002; display: inline-flex; align-items: center;
  height: 26px; padding: 0 10px; border-radius: var(--dsw-radius-md);
  border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-3);
  color: var(--dsw-alias-label-primary); font-size: var(--cv-font-meta); font-weight: 600;
  box-shadow: var(--dsw-elevation-prominent); cursor: pointer; }
.cv-add-chat:hover { background: var(--dsw-alias-interactive-bg-hover); }
/* Markdown preview/source toggle: an eye button beside the viewer controls. */
.cv-md-eye { display: inline-flex; flex: 0 0 auto; align-items: center; justify-content: center;
  box-sizing: border-box; width: 28px; height: 28px; margin: 0; padding: 0;
  background: transparent; border: 0; cursor: pointer; border-radius: 4px;
  color: var(--dsw-alias-label-secondary); }
.cv-md-eye:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.cv-md-eye svg { display: block; width: 16px; height: 16px; fill: none; }
.cv-md-eye[aria-pressed='true'] { color: var(--dsw-alias-label-primary); }
/* Markdown preview pane: rendered HTML on the card surface. */
/* Map GitHub's palette variables onto DSH tokens so the stylesheet follows the
   host theme instead of its own light/dark media queries. */
.dsh-code-viewer .cv-md.markdown-body {
  --bgColor-default: transparent;
  --bgColor-muted: var(--dsw-alias-bg-layer-2);
  --bgColor-neutral-muted: var(--dsw-alias-bg-layer-2);
  --bgColor-attention-muted: var(--dsw-alias-bg-layer-2);
  --borderColor-default: var(--dsw-alias-border-l1);
  --borderColor-muted: var(--dsw-alias-border-l1);
  --borderColor-neutral-muted: var(--dsw-alias-border-l1);
  --fgColor-default: var(--dsw-alias-label-primary);
  --fgColor-muted: var(--dsw-alias-label-secondary);
  --fgColor-accent: var(--dsw-alias-link);
  --fontStack-sansSerif: inherit;
  --fontStack-monospace: var(--dsh-font-family-code-default, ui-monospace, monospace);
  font-family: inherit;
  /* Every size is a ratio of the host's body size, so the whole document scales
     with the DSH font setting; at the 14px default these are 12/24/20/16/14. */
  --cv-md-unit: var(--dsh-content-font-size, 14px);
  font-size: calc(var(--cv-md-unit) * 0.857);
  line-height: 1.7;
  color: var(--dsw-alias-label-primary);
  background: transparent;
}
.dsh-code-viewer .cv-md { flex: 1 1 auto; min-width: 0; min-height: 0; overflow: auto; padding: 20px 28px 48px;
  /* The host preview wrapper sets pre-wrap for text pages; rendered HTML must
     collapse newlines or every source line break doubles the paragraph gaps. */
  white-space: normal;
  color: var(--dsw-alias-label-primary);
  font-size: calc(var(--cv-md-unit, 14px) * 0.857); line-height: 1.7; }
.dsh-code-viewer .cv-md h1, .dsh-code-viewer .cv-md h2, .dsh-code-viewer .cv-md h3,
.dsh-code-viewer .cv-md h4, .dsh-code-viewer .cv-md h5, .dsh-code-viewer .cv-md h6 {
  margin: 1.1em 0 .5em; line-height: 1.35; font-weight: 700; }
/* Ladder as ratios of the host size: 24 / 20 / 16 / 14 at the 14px default. */
.dsh-code-viewer .cv-md h1 { font-size: calc(var(--cv-md-unit, 14px) * 1.714); }
.dsh-code-viewer .cv-md h2 { font-size: calc(var(--cv-md-unit, 14px) * 1.429); }
.dsh-code-viewer .cv-md h3 { font-size: calc(var(--cv-md-unit, 14px) * 1.143); }
.dsh-code-viewer .cv-md h4, .dsh-code-viewer .cv-md h5, .dsh-code-viewer .cv-md h6 {
  font-size: var(--cv-md-unit, 14px); }
.dsh-code-viewer .cv-md p, .dsh-code-viewer .cv-md ul, .dsh-code-viewer .cv-md ol { margin: .65em 0; }
.dsh-code-viewer .cv-md ul, .dsh-code-viewer .cv-md ol { padding-left: 1.5em; }
.dsh-code-viewer .cv-md li { margin: .2em 0; }
.dsh-code-viewer .cv-md a { color: var(--dsw-alias-link); text-decoration: none; }
.dsh-code-viewer .cv-md a:hover { text-decoration: underline; }
.dsh-code-viewer .cv-md code { font-family: var(--dsh-font-family-code-default, ui-monospace, monospace);
  font-size: .92em; padding: .1em .35em; border-radius: 4px;
  background: var(--dsw-alias-bg-layer-2); }
.dsh-code-viewer .cv-md pre { margin: .9em 0; padding: 12px 14px; overflow: auto; border-radius: var(--dsw-radius-md);
  background: var(--dsw-alias-markdown-code-block, var(--dsw-alias-bg-layer-2)); }
.dsh-code-viewer .cv-md pre, .dsh-code-viewer .cv-md pre code { white-space: pre; }
/* GitHub fixes code at 12px; the plugin's code scale follows the host setting. */
.dsh-code-viewer .cv-md.markdown-body code,
.dsh-code-viewer .cv-md.markdown-body pre,
.dsh-code-viewer .cv-md.markdown-body kbd,
.dsh-code-viewer .cv-md.markdown-body tt,
.dsh-code-viewer .cv-md.markdown-body samp,
.dsh-code-viewer .cv-md.markdown-body .csv-data td,
.dsh-code-viewer .cv-md.markdown-body .csv-data th {
  font-size: var(--cv-md-unit, 14px);
}
.dsh-code-viewer .cv-md pre code { padding: 0; background: transparent; }
.dsh-code-viewer .cv-md blockquote { margin: .9em 0; padding: .2em 0 .2em 1em;
  border-left: 3px solid var(--dsw-alias-border-l2); color: var(--dsw-alias-label-secondary); }
.dsh-code-viewer .cv-md hr { border: 0; border-top: 1px solid var(--dsw-alias-border-l1); margin: 1.6em 0; }
.dsh-code-viewer .cv-md table { border-collapse: collapse; margin: .9em 0; }
.dsh-code-viewer .cv-md th, .dsh-code-viewer .cv-md td { border: 1px solid var(--dsw-alias-border-l2); padding: 5px 8px; font-size: var(--cv-md-unit, 14px); }
.dsh-code-viewer .cv-md img { max-width: 100%; }
/* Preview/source switch floats over the pane corner. */
.dsh-code-viewer .cv-md-switch { position: absolute; top: 6px; right: 12px; z-index: 5; display: flex; gap: 2px;
  padding: 2px; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-2);
  border: 1px solid var(--dsw-alias-border-l1); }
.dsh-code-viewer .cv-md-switch button { border: 0; background: transparent; color: var(--dsw-alias-label-tertiary);
  font: inherit; font-size: var(--cv-font-meta); padding: 2px 8px; border-radius: var(--dsw-radius-sm); cursor: pointer; }
.dsh-code-viewer .cv-md-switch button.cv-md-on { background: var(--dsw-alias-bg-layer-3);
  color: var(--dsw-alias-label-primary); }
.dsh-code-viewer .cv-empty { padding: 16px; color: var(--dsw-alias-label-tertiary); font-size: var(--cv-font-content); }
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
  reloadHint: 'Refresh (⌘⌥R)',
  wrap: 'Word wrap',
  openInApp: 'Open in app',
  showHidden: 'Show hidden files',
  changes: 'Changes',
  changesGuide: 'Review the workspace changes before committing',
  addToChat: 'Add to chat',
  backToWorktree: 'Back to uncommitted changes',
  loadMore: 'Load more',
  mdPreview: 'Preview',
  mdSource: 'Source',
  revealInFinder: 'Reveal in Finder',
  copyPath: 'Copy path',
  copyRelativePath: 'Copy relative path',
  copyFileContent: 'Copy',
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
  reasonSeparator: ': ',
  staleClient: 'The plugin client is out of date — reload the page (Cmd+Shift+R)',
  noSelection: 'Select at least one file to commit',
  messageRequired: 'A commit message is required',
  pushFailed: 'Push failed',
  llmUnavailable: 'The LLM service is unavailable, so no commit message could be generated',
  modelMissing: 'No model is bound to this session, so no commit message could be generated',
  genFailed: 'Generating the commit message failed',
  genTruncated: 'The model output was cut off, so no commit message was generated',
  genEmpty: 'The model returned no commit message',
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
  reloadHint: '刷新（⌘⌥R）',
  wrap: '自动换行',
  openInApp: '在应用中打开',
  showHidden: '显示隐藏文件',
  changes: '变更',
  changesGuide: '查看工作区未提交的变更',
  addToChat: '添加到对话',
  backToWorktree: '返回未提交变更',
  loadMore: '加载更多',
  mdPreview: '预览',
  mdSource: '源码',
  revealInFinder: '在 Finder 中显示',
  copyPath: '复制路径',
  copyRelativePath: '复制相对路径',
  copyFileContent: '复制',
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
  reasonSeparator: '：',
  staleClient: '插件前端版本过旧，请刷新页面（Cmd+Shift+R）后重试',
  noSelection: '请至少勾选一个文件',
  messageRequired: '需要填写提交信息',
  pushFailed: '推送失败',
  llmUnavailable: 'LLM 服务不可用，无法生成提交信息',
  modelMissing: '未找到当前会话使用的模型，无法生成提交信息',
  genFailed: '生成提交信息失败',
  genTruncated: '模型输出被截断，未能生成提交信息',
  genEmpty: '模型没有返回提交信息',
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
const ID = 'dsh-code-plugin/code'

/** Tab kind of the read-only Changes page. */
const CHANGES_KIND = 'code-changes'
/** Extensionless-file tab type (Dockerfile / Makefile / *.mk). */
const PLAIN_ID = 'dsh-code-plugin/plain-file'
const PLAIN_KIND = 'code-plain-file'

/** Built-in document renderers (same ids their own plugin registers). */
const HOST_CODE_BODY_ID = '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/code'
const HOST_TEXT_BODY_ID = '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/text'


/** Suffixes these renderers take over; everything else keeps the built-in view. */

const de = {
  outline: 'Gliederung',
  terminal: 'Terminal',
  references: 'Referenzen',
  close: 'Schließen',
  noReferences: 'Keine Referenzen',
  noOutline: 'Keine Symbole',
  noDefinition: 'Keine Definition',
  loading: 'Wird geladen…',
  emptyDirectory: 'Leerer Ordner',
  hoverFailed: 'Hover nicht verfügbar',
  searchFiles: 'Dateien suchen',
  reload: 'Neu laden',
  reloadHint: 'Aktualisieren (⌘⌥R)',
  wrap: 'Zeilenumbruch',
  openInApp: 'In App öffnen',
  reasonSeparator: ': ',
  staleClient: 'Der Plugin-Client ist veraltet – Seite neu laden (Cmd+Shift+R)',
  noSelection: 'Mindestens eine Datei zum Committen auswählen',
  messageRequired: 'Eine Commit-Nachricht ist erforderlich',
  pushFailed: 'Push fehlgeschlagen',
  llmUnavailable: 'Der LLM-Dienst ist nicht verfügbar, daher wurde keine Commit-Nachricht erzeugt',
  modelMissing: 'Für diese Sitzung ist kein Modell gebunden, daher wurde keine Commit-Nachricht erzeugt',
  genFailed: 'Erzeugen der Commit-Nachricht fehlgeschlagen',
  genTruncated: 'Die Modellausgabe wurde abgeschnitten',
  genEmpty: 'Das Modell hat keine Commit-Nachricht geliefert',
  showHidden: 'Versteckte Dateien anzeigen',
  changes: 'Änderungen',
  changesGuide: 'Nicht committete Änderungen im Arbeitsbereich ansehen',
  addToChat: 'Zum Chat hinzufügen',
  backToWorktree: 'Zurück zu den nicht committeten Änderungen',
  loadMore: 'Mehr laden',
  mdPreview: 'Vorschau',
  mdSource: 'Quelltext',
  revealInFinder: 'Im Finder zeigen',
  copyPath: 'Pfad kopieren',
  copyRelativePath: 'Relativen Pfad kopieren',
  copyFileContent: 'Kopieren',
  filesChanged: 'Dateien geändert',
  noChanges: 'Keine Änderungen',
  notGitWorkspace: 'Dieser Arbeitsbereich ist kein Git-Repository',
  unstaged: 'Nicht bereitgestellt',
  staged: 'Bereitgestellt',
  uncommitted: 'Nicht committet',
  untracked: 'Nicht verfolgt',
  copyDiff: 'Änderungen kopieren',
  commitPlaceholder: 'Commit-Nachricht',
  branchPlaceholder: 'Neuer Branchname',
  commitAndPush: 'Committen und pushen',
  commitOnly: 'Committen',
  pushOnly: 'Pushen',
  moreActions: 'Weitere Aktionen',
  needMessage: 'Bitte zuerst eine Commit-Nachricht eingeben',
  needBranch: 'Bitte zuerst einen Branchnamen eingeben',
  commitDone: 'Committet',
  committed: 'Committet',
  pushed: 'Gepusht',
  committedAndPushed: 'Committet und gepusht',
  resizeTree: 'Ziehen zum Anpassen, Doppelklick zum Zurücksetzen',
  commitFailed: 'Commit fehlgeschlagen',
  needSelection: 'Mindestens eine Datei zum Committen auswählen',
  expandAll: 'Alle Diffs ausklappen',
  collapseAll: 'Alle Diffs einklappen',
  expandDiff: 'Diff anzeigen',
  collapseDiff: 'Diff ausblenden',
  stateCreated: 'Erstellt',
  stateAdded: 'Hinzugefügt',
  stateDeleted: 'Gelöscht',
  stateModified: 'Geändert',
  hideHidden: 'Versteckte Dateien ausblenden',
  gitManaged: 'Git-Status für geänderte Dateien',
  noSession: 'Kein Sitzungsarbeitsbereich',
}

const es = {
  outline: 'Esquema',
  terminal: 'Terminal',
  references: 'Referencias',
  close: 'Cerrar',
  noReferences: 'Sin referencias',
  noOutline: 'Sin símbolos',
  noDefinition: 'Sin definición',
  loading: 'Cargando…',
  emptyDirectory: 'Carpeta vacía',
  hoverFailed: 'Hover no disponible',
  searchFiles: 'Buscar archivos',
  reload: 'Recargar',
  reloadHint: 'Actualizar (⌘⌥R)',
  wrap: 'Ajuste de línea',
  openInApp: 'Abrir en la aplicación',
  reasonSeparator: ': ',
  staleClient: 'El cliente del plugin está desactualizado: recarga la página (Cmd+Shift+R)',
  noSelection: 'Selecciona al menos un archivo para confirmar',
  messageRequired: 'Se requiere un mensaje de commit',
  pushFailed: 'Error al subir',
  llmUnavailable: 'El servicio LLM no está disponible; no se pudo generar el mensaje',
  modelMissing: 'Esta sesión no tiene modelo asignado; no se pudo generar el mensaje',
  genFailed: 'Error al generar el mensaje de commit',
  genTruncated: 'La salida del modelo se truncó',
  genEmpty: 'El modelo no devolvió ningún mensaje',
  showHidden: 'Mostrar archivos ocultos',
  changes: 'Cambios',
  changesGuide: 'Revisa los cambios sin confirmar del espacio de trabajo',
  addToChat: 'Añadir al chat',
  backToWorktree: 'Volver a los cambios sin confirmar',
  loadMore: 'Cargar más',
  mdPreview: 'Vista previa',
  mdSource: 'Código',
  revealInFinder: 'Mostrar en Finder',
  copyPath: 'Copiar ruta',
  copyRelativePath: 'Copiar ruta relativa',
  copyFileContent: 'Copiar',
  filesChanged: 'archivos modificados',
  noChanges: 'Sin cambios',
  notGitWorkspace: 'Este espacio de trabajo no es un repositorio git',
  unstaged: 'Sin preparar',
  staged: 'Preparado',
  uncommitted: 'Sin confirmar',
  untracked: 'Sin seguimiento',
  copyDiff: 'Copiar cambios',
  commitPlaceholder: 'Mensaje de commit',
  branchPlaceholder: 'Nombre de la nueva rama',
  commitAndPush: 'Confirmar y subir',
  commitOnly: 'Confirmar',
  pushOnly: 'Subir',
  moreActions: 'Más acciones',
  needMessage: 'Introduce primero un mensaje de commit',
  needBranch: 'Introduce primero un nombre de rama',
  commitDone: 'Confirmado',
  committed: 'Confirmado',
  pushed: 'Subido',
  committedAndPushed: 'Confirmado y subido',
  resizeTree: 'Arrastra para redimensionar, doble clic para restablecer',
  commitFailed: 'Error al confirmar',
  needSelection: 'Selecciona al menos un archivo para confirmar',
  expandAll: 'Expandir todos los diffs',
  collapseAll: 'Contraer todos los diffs',
  expandDiff: 'Mostrar diff',
  collapseDiff: 'Ocultar diff',
  stateCreated: 'Creado',
  stateAdded: 'Añadido',
  stateDeleted: 'Eliminado',
  stateModified: 'Modificado',
  hideHidden: 'Ocultar archivos ocultos',
  gitManaged: 'Estado de git en archivos modificados',
  noSession: 'Sin espacio de trabajo de sesión',
}

const fr = {
  outline: 'Plan',
  terminal: 'Terminal',
  references: 'Références',
  close: 'Fermer',
  noReferences: 'Aucune référence',
  noOutline: 'Aucun symbole',
  noDefinition: 'Aucune définition',
  loading: 'Chargement…',
  emptyDirectory: 'Dossier vide',
  hoverFailed: 'Survol indisponible',
  searchFiles: 'Rechercher des fichiers',
  reload: 'Recharger',
  reloadHint: 'Actualiser (⌘⌥R)',
  wrap: 'Retour à la ligne',
  openInApp: 'Ouvrir dans l’application',
  reasonSeparator: ' : ',
  staleClient: 'Le client du plugin est obsolète — rechargez la page (Cmd+Shift+R)',
  noSelection: 'Sélectionnez au moins un fichier à committer',
  messageRequired: 'Un message de commit est requis',
  pushFailed: 'Échec du push',
  llmUnavailable: 'Le service LLM est indisponible ; aucun message n’a pu être généré',
  modelMissing: 'Aucun modèle n’est associé à cette session ; aucun message n’a pu être généré',
  genFailed: 'La génération du message de commit a échoué',
  genTruncated: 'La sortie du modèle a été tronquée',
  genEmpty: 'Le modèle n’a renvoyé aucun message',
  showHidden: 'Afficher les fichiers cachés',
  changes: 'Modifications',
  changesGuide: 'Examiner les modifications non commitées de l’espace de travail',
  addToChat: 'Ajouter au chat',
  backToWorktree: 'Retour aux modifications non commitées',
  loadMore: 'Charger plus',
  mdPreview: 'Aperçu',
  mdSource: 'Source',
  revealInFinder: 'Afficher dans le Finder',
  copyPath: 'Copier le chemin',
  copyRelativePath: 'Copier le chemin relatif',
  copyFileContent: 'Copier',
  filesChanged: 'fichiers modifiés',
  noChanges: 'Aucune modification',
  notGitWorkspace: 'Cet espace de travail n’est pas un dépôt git',
  unstaged: 'Non indexé',
  staged: 'Indexé',
  uncommitted: 'Non commité',
  untracked: 'Non suivi',
  copyDiff: 'Copier les modifications',
  commitPlaceholder: 'Message de commit',
  branchPlaceholder: 'Nom de la nouvelle branche',
  commitAndPush: 'Committer et pousser',
  commitOnly: 'Committer',
  pushOnly: 'Pousser',
  moreActions: 'Plus d’actions',
  needMessage: 'Saisissez d’abord un message de commit',
  needBranch: 'Saisissez d’abord un nom de branche',
  commitDone: 'Commité',
  committed: 'Commité',
  pushed: 'Poussé',
  committedAndPushed: 'Commité et poussé',
  resizeTree: 'Glisser pour redimensionner, double-clic pour réinitialiser',
  commitFailed: 'Échec du commit',
  needSelection: 'Sélectionnez au moins un fichier à committer',
  expandAll: 'Développer tous les diffs',
  collapseAll: 'Réduire tous les diffs',
  expandDiff: 'Afficher le diff',
  collapseDiff: 'Masquer le diff',
  stateCreated: 'Créé',
  stateAdded: 'Ajouté',
  stateDeleted: 'Supprimé',
  stateModified: 'Modifié',
  hideHidden: 'Masquer les fichiers cachés',
  gitManaged: 'État git des fichiers modifiés',
  noSession: 'Aucun espace de travail de session',
}

const ja = {
  outline: 'アウトライン',
  terminal: 'ターミナル',
  references: '参照',
  close: '閉じる',
  noReferences: '参照なし',
  noOutline: 'シンボルなし',
  noDefinition: '定義なし',
  loading: '読み込み中…',
  emptyDirectory: '空のフォルダー',
  hoverFailed: 'ホバーは利用できません',
  searchFiles: 'ファイルを検索',
  reload: '再読み込み',
  reloadHint: '更新 (⌘⌥R)',
  wrap: '折り返し',
  openInApp: 'アプリで開く',
  reasonSeparator: '：',
  staleClient: 'プラグインのクライアントが古いため、ページを再読み込みしてください（Cmd+Shift+R）',
  noSelection: 'コミットするファイルを1つ以上選択してください',
  messageRequired: 'コミットメッセージが必要です',
  pushFailed: 'プッシュに失敗しました',
  llmUnavailable: 'LLM サービスが利用できないため、コミットメッセージを生成できません',
  modelMissing: 'このセッションにモデルが割り当てられていないため、コミットメッセージを生成できません',
  genFailed: 'コミットメッセージの生成に失敗しました',
  genTruncated: 'モデルの出力が途中で打ち切られました',
  genEmpty: 'モデルがコミットメッセージを返しませんでした',
  showHidden: '隠しファイルを表示',
  changes: '変更',
  changesGuide: 'ワークスペースの未コミットの変更を確認',
  addToChat: 'チャットに追加',
  backToWorktree: '未コミットの変更に戻る',
  loadMore: 'さらに読み込む',
  mdPreview: 'プレビュー',
  mdSource: 'ソース',
  revealInFinder: 'Finder に表示',
  copyPath: 'パスをコピー',
  copyRelativePath: '相対パスをコピー',
  copyFileContent: 'コピー',
  filesChanged: '個のファイルを変更',
  noChanges: '変更なし',
  notGitWorkspace: 'このワークスペースは git リポジトリではありません',
  unstaged: 'ステージなし',
  staged: 'ステージ済み',
  uncommitted: '未コミット',
  untracked: '未追跡',
  copyDiff: '変更内容をコピー',
  commitPlaceholder: 'コミットメッセージ',
  branchPlaceholder: '新しいブランチ名',
  commitAndPush: 'コミットしてプッシュ',
  commitOnly: 'コミット',
  pushOnly: 'プッシュ',
  moreActions: 'その他の操作',
  needMessage: '先にコミットメッセージを入力してください',
  needBranch: '先にブランチ名を入力してください',
  commitDone: 'コミットしました',
  committed: 'コミットしました',
  pushed: 'プッシュしました',
  committedAndPushed: 'コミットしてプッシュしました',
  resizeTree: 'ドラッグでサイズ変更、ダブルクリックでリセット',
  commitFailed: 'コミットに失敗しました',
  needSelection: 'コミットするファイルを1つ以上選択してください',
  expandAll: 'すべての差分を展開',
  collapseAll: 'すべての差分を折りたたむ',
  expandDiff: '差分を表示',
  collapseDiff: '差分を隠す',
  stateCreated: '作成済み',
  stateAdded: '追加済み',
  stateDeleted: '削除済み',
  stateModified: '変更済み',
  hideHidden: '隠しファイルを隠す',
  gitManaged: '変更ファイルの git 状態',
  noSession: 'セッションのワークスペースがありません',
}

const pt = {
  outline: 'Estrutura',
  terminal: 'Terminal',
  references: 'Referências',
  close: 'Fechar',
  noReferences: 'Sem referências',
  noOutline: 'Sem símbolos',
  noDefinition: 'Sem definição',
  loading: 'Carregando…',
  emptyDirectory: 'Pasta vazia',
  hoverFailed: 'Hover indisponível',
  searchFiles: 'Pesquisar arquivos',
  reload: 'Recarregar',
  reloadHint: 'Atualizar (⌘⌥R)',
  wrap: 'Quebra de linha',
  openInApp: 'Abrir no aplicativo',
  reasonSeparator: ': ',
  staleClient: 'O cliente do plugin está desatualizado — recarregue a página (Cmd+Shift+R)',
  noSelection: 'Selecione pelo menos um arquivo para commitar',
  messageRequired: 'Uma mensagem de commit é obrigatória',
  pushFailed: 'Falha no envio',
  llmUnavailable: 'O serviço LLM não está disponível; não foi possível gerar a mensagem',
  modelMissing: 'Nenhum modelo está associado a esta sessão; não foi possível gerar a mensagem',
  genFailed: 'Falha ao gerar a mensagem de commit',
  genTruncated: 'A saída do modelo foi truncada',
  genEmpty: 'O modelo não retornou nenhuma mensagem',
  showHidden: 'Mostrar arquivos ocultos',
  changes: 'Alterações',
  changesGuide: 'Revisar as alterações não commitadas do espaço de trabalho',
  addToChat: 'Adicionar ao chat',
  backToWorktree: 'Voltar às alterações não commitadas',
  loadMore: 'Carregar mais',
  mdPreview: 'Visualizar',
  mdSource: 'Código',
  revealInFinder: 'Mostrar no Finder',
  copyPath: 'Copiar caminho',
  copyRelativePath: 'Copiar caminho relativo',
  copyFileContent: 'Copiar',
  filesChanged: 'arquivos alterados',
  noChanges: 'Sem alterações',
  notGitWorkspace: 'Este espaço de trabalho não é um repositório git',
  unstaged: 'Não preparado',
  staged: 'Preparado',
  uncommitted: 'Não commitado',
  untracked: 'Não rastreado',
  copyDiff: 'Copiar alterações',
  commitPlaceholder: 'Mensagem de commit',
  branchPlaceholder: 'Nome da nova branch',
  commitAndPush: 'Commitar e enviar',
  commitOnly: 'Commitar',
  pushOnly: 'Enviar',
  moreActions: 'Mais ações',
  needMessage: 'Digite primeiro uma mensagem de commit',
  needBranch: 'Digite primeiro um nome de branch',
  commitDone: 'Commitado',
  committed: 'Commitado',
  pushed: 'Enviado',
  committedAndPushed: 'Commitado e enviado',
  resizeTree: 'Arraste para redimensionar, clique duplo para redefinir',
  commitFailed: 'Falha no commit',
  needSelection: 'Selecione pelo menos um arquivo para commitar',
  expandAll: 'Expandir todos os diffs',
  collapseAll: 'Recolher todos os diffs',
  expandDiff: 'Mostrar diff',
  collapseDiff: 'Ocultar diff',
  stateCreated: 'Criado',
  stateAdded: 'Adicionado',
  stateDeleted: 'Excluído',
  stateModified: 'Modificado',
  hideHidden: 'Ocultar arquivos ocultos',
  gitManaged: 'Status do git em arquivos alterados',
  noSession: 'Sem espaço de trabalho de sessão',
}

const ru = {
  outline: 'Структура',
  terminal: 'Терминал',
  references: 'Ссылки',
  close: 'Закрыть',
  noReferences: 'Нет ссылок',
  noOutline: 'Нет символов',
  noDefinition: 'Нет определения',
  loading: 'Загрузка…',
  emptyDirectory: 'Пустая папка',
  hoverFailed: 'Подсказка недоступна',
  searchFiles: 'Поиск файлов',
  reload: 'Обновить',
  reloadHint: 'Обновить (⌘⌥R)',
  wrap: 'Перенос строк',
  openInApp: 'Открыть в приложении',
  reasonSeparator: ': ',
  staleClient: 'Клиент плагина устарел — перезагрузите страницу (Cmd+Shift+R)',
  noSelection: 'Выберите хотя бы один файл для коммита',
  messageRequired: 'Требуется сообщение коммита',
  pushFailed: 'Не удалось отправить',
  llmUnavailable: 'Сервис LLM недоступен, сообщение коммита не создано',
  modelMissing: 'К этой сессии не привязана модель, сообщение коммита не создано',
  genFailed: 'Не удалось создать сообщение коммита',
  genTruncated: 'Вывод модели был обрезан',
  genEmpty: 'Модель не вернула сообщение',
  showHidden: 'Показать скрытые файлы',
  changes: 'Изменения',
  changesGuide: 'Просмотр незакоммиченных изменений рабочей области',
  addToChat: 'Добавить в чат',
  backToWorktree: 'Вернуться к незакоммиченным изменениям',
  loadMore: 'Загрузить ещё',
  mdPreview: 'Просмотр',
  mdSource: 'Исходник',
  revealInFinder: 'Показать в Finder',
  copyPath: 'Копировать путь',
  copyRelativePath: 'Копировать относительный путь',
  copyFileContent: 'Копировать',
  filesChanged: 'файлов изменено',
  noChanges: 'Нет изменений',
  notGitWorkspace: 'Этот рабочий каталог не является git-репозиторием',
  unstaged: 'Не проиндексировано',
  staged: 'Проиндексировано',
  uncommitted: 'Не закоммичено',
  untracked: 'Не отслеживается',
  copyDiff: 'Скопировать изменения',
  commitPlaceholder: 'Сообщение коммита',
  branchPlaceholder: 'Имя новой ветки',
  commitAndPush: 'Закоммитить и отправить',
  commitOnly: 'Закоммитить',
  pushOnly: 'Отправить',
  moreActions: 'Другие действия',
  needMessage: 'Сначала введите сообщение коммита',
  needBranch: 'Сначала введите имя ветки',
  commitDone: 'Закоммичено',
  committed: 'Закоммичено',
  pushed: 'Отправлено',
  committedAndPushed: 'Закоммичено и отправлено',
  resizeTree: 'Перетащите для изменения размера, двойной щелчок — сброс',
  commitFailed: 'Не удалось закоммитить',
  needSelection: 'Выберите хотя бы один файл для коммита',
  expandAll: 'Развернуть все диффы',
  collapseAll: 'Свернуть все диффы',
  expandDiff: 'Показать дифф',
  collapseDiff: 'Скрыть дифф',
  stateCreated: 'Создан',
  stateAdded: 'Добавлен',
  stateDeleted: 'Удалён',
  stateModified: 'Изменён',
  hideHidden: 'Скрыть скрытые файлы',
  gitManaged: 'Статус git для изменённых файлов',
  noSession: 'Нет рабочего каталога сессии',
}
const EXTENSIONS = ["ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "java", "md", "markdown", "html", "htm", "css", "scss", "sass", "less", "yaml", "yml", "sql", "sh", "bash", "zsh", "go", "rs", "c", "h", "cpp", "hpp", "cc", "hxx", "php", "vue", "svelte", "rb", "lua", "swift", "toml", "ini", "dockerfile", "cs", "kt", "xml", "svg", "xsd", "xsl", "xslt", "plist", "json", "jsonc", "env", "gitignore", "gitattributes", "editorconfig", "npmrc", "nvmrc", "prettierrc", "eslintrc", "dockerignore", "mk", "dart", "scala", "groovy", "gradle", "r", "jl", "hs", "clj", "erl", "ml", "fs", "vb", "pl", "ps1", "proto", "diff", "patch", "glsl", "wgsl", "m", "mm", "zig", "nim", "ex", "exs", "hcl", "tf", "tfvars", "bat", "cmd", "json5", "mdx", "astro", "bashrc", "zshrc", "bash_profile", "profile", "npmignore", "prettierignore", "graphql", "gql"]

/**
 * CodeMirror engine adapter: the surface the body drives.
 * @param {object} options - initial text, language, wrap, gestures.
 * @returns {object} the engine handle.
 */
function cmEngine(options) {
  const handle = createEditor(options)
  const suffix = options.suffix ?? ''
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
    outline: () => outlineOf(handle.view.state, suffix),
    breadcrumb: offset => breadcrumbOf(handle.view.state, offset),
    destroy: handle.destroy,
  }
}

/** The only renderer: CodeMirror. */
const RENDERERS = [{ id: ID, label: 'CodeMirror', create: cmEngine }]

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
    // skip this whole apply and wipe CodeMirror from the dropdown.
    inject: ['documentPreviews', 'slots', 'locale', 'sidebarRight', 'sidebarRightTabs'],
    apply(ctx) {
      console.info('[dsh-code-plugin] apply start (bundle v2, commit uses mode+client)')
      ctx.effect(() => ctx.locale.register(NS, { en, zh, de, es, fr, ja, pt, ru }), 'code-viewer: dictionaries')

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
      console.info('[dsh-code-plugin] registered', RENDERERS.map(item => item.label).join(', '))

      // The Changes tab: a read-only source-control view over the session's work tree.
      ctx.effect(() => ctx.sidebarRightTabs.register({
        id: CHANGES_KIND,
        kind: CHANGES_KIND,
        multiple: false,
        priority: 'builtin',
        // Guide and tab titles are read at render time, so bind the namespace
        // instead of hardcoding text: the plugin follows the host language.
        title: () => ctx.locale.bind(NS)('changes'),
        guide: [{
          id: 'changes',
          order: 30,
          title: () => ctx.locale.bind(NS)('changes'),
          description: () => ctx.locale.bind(NS)('changesGuide'),
        }],
      }), 'code-viewer: changes tab')

      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab',
        key: CHANGES_KIND,
        locale: NS,
        inject: () => ({ sidebarRight: ctx.sidebarRight }),
      }, ChangesPanel)), 'code-viewer: changes body')

      // Extensionless files (Dockerfile, Makefile, *.mk): documentPreviews
      // matches suffixes only, so claim the address with the extension band of
      // sidebarRightTabs (beats the built-in `text` fallback type) and draw our
      // own body below.
      ctx.effect(() => ctx.sidebarRightTabs.register({
        id: PLAIN_ID,
        kind: PLAIN_KIND,
        priority: 'extension',
        // No separator → matched against the URI path's basename, any depth
        // (the registry matches case-insensitively).
        patterns: ['Dockerfile', 'Dockerfile.*', 'Makefile', 'makefile', 'GNUmakefile', 'Jenkinsfile', 'Procfile'],
        title: (address) => {
          const name = String(address).slice(String(address).lastIndexOf('/') + 1)
          try { return decodeURIComponent(name) } catch { return name }
        },
      }), 'code-viewer: plain-file tab type')

      // One full CodeView per renderer; the plain-file body picks between them.
      const plainViews = RENDERERS.map(renderer => createCodeView(
        renderer.create, ctx, RENDERERS.map(item => item.label),
      ))
      const plainLabels = RENDERERS.map(item => item.label)

      // The filename-pattern tab cannot render documentPreview's frame, but it
      // can reuse the two bodies documentPreviews would offer (built-in "代码"
      // and "纯文本") and the native open-in-app slot entry. Read them from the
      // slot ledger/locale so the custom tab's viewer menu behaves like the
      // document-preview selector instead of adding third-party approximations.
      const documentBodies = typeof ctx.slots.entries === 'function'
        ? ctx.slots.entries('sidebar.right.tab.document')
        : []
      const documentBody = id => documentBodies.find(entry => entry.options?.key === id)?.component
      const hostCodeT = ctx.locale.bind('sidebarCodePreview')
      const hostPreviewT = ctx.locale.bind('sidebarDocumentPreview')
      const documentActions = typeof ctx.slots.entries === 'function'
        ? ctx.slots.entries('sidebar.right.tab.document.actions')
        : []
      const openInAppEntry = documentActions.find(entry => entry.options?.id === 'open-in-app')
      const hostCodeBody = documentBody(HOST_CODE_BODY_ID)
      const hostTextBody = documentBody(HOST_TEXT_BODY_ID)
      const hostViewers = {
        openWith: hostPreviewT('openWith'),
        code: { title: hostCodeBody === undefined ? '代码' : hostCodeT('title'), body: hostCodeBody, t: hostCodeT },
        text: { title: hostTextBody === undefined ? '纯文本' : hostPreviewT('viewer.text'), body: hostTextBody },
        openInApp: openInAppEntry === undefined ? null : {
          component: openInAppEntry.component,
          inject: openInAppEntry.inject,
          t: ctx.locale.bind(openInAppEntry.locale ?? 'open-in-app'),
        },
      }
      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab',
        key: PLAIN_ID,
        locale: NS,
      }, props => <PlainFileView {...props} views={plainViews} labels={plainLabels} hostViewers={hostViewers} />)), 'code-viewer: plain-file body')

      // Host `sidebar.files.navigator` is a single-seat factory — a second
      // registerFactory throws. Styles hide that host tree beside our body;
      // the custom tree is rendered inside createCodeView (see body.jsx).
      try {
        registerFiles(ctx)
      } catch (error) {
        console.warn('[dsh-code-plugin] files styles failed', error)
      }
    },
  }
}
