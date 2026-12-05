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
  hideHidden: '隐藏隐藏文件',
  gitManaged: '已变更文件显示 Git 状态',
  noSession: '当前没有会话工作区',
}

/** Implementation id of the default CodeMirror renderer; also its slot key. */
const ID = '@local/dsh-code-viewer/code'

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
export function createPlugin(React, ReactDOM) {
  installReact(React, ReactDOM)

  return {
    // Editors only. Never hard-require `remote` — a remotes timing gap used to
    // skip this whole apply and wipe CodeMirror/Monaco from the dropdown.
    inject: ['documentPreviews', 'slots', 'locale', 'sidebarRight'],
    apply(ctx) {
      console.info('[dsh-code-viewer] apply start')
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
