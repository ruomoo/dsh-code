/**
 * CodeMirror 6 read-only view for document previews.
 *
 * Rendering only: navigation (definition, references, hover) is requested by the
 * host component through the callbacks this module accepts, so the editor stays
 * independent of DSH services. Language support is chosen by file suffix; a
 * suffix without a language package still renders and folds by indentation.
 */
import { Compartment, EditorState, Prec, StateEffect, StateField } from '@codemirror/state'
import {
  Decoration, EditorView, drawSelection, highlightActiveLine, keymap, lineNumbers,
} from '@codemirror/view'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import {
  HighlightStyle, bracketMatching, codeFolding, foldGutter, foldKeymap,
  indentOnInput, syntaxHighlighting,
} from '@codemirror/language'
import { search, searchKeymap } from '@codemirror/search'
import { javascript } from '@codemirror/lang-javascript'
import { python } from '@codemirror/lang-python'
import { java } from '@codemirror/lang-java'
import { tags } from '@lezer/highlight'

/** Syntax palette; the CSS custom properties switch with the host theme. */
const highlight = HighlightStyle.define([
  { tag: tags.keyword, color: 'var(--cv-keyword)' },
  { tag: [tags.controlKeyword, tags.moduleKeyword], color: 'var(--cv-keyword)' },
  { tag: [tags.name, tags.deleted, tags.character, tags.propertyName, tags.macroName], color: 'var(--cv-name)' },
  { tag: [tags.function(tags.variableName), tags.labelName], color: 'var(--cv-function)' },
  { tag: [tags.color, tags.constant(tags.name), tags.standard(tags.name)], color: 'var(--cv-constant)' },
  { tag: [tags.definition(tags.name), tags.separator], color: 'var(--cv-name)' },
  { tag: [tags.typeName, tags.className, tags.number, tags.changed, tags.annotation, tags.modifier, tags.self, tags.namespace], color: 'var(--cv-type)' },
  { tag: [tags.operator, tags.operatorKeyword, tags.url, tags.escape, tags.regexp, tags.link], color: 'var(--cv-operator)' },
  { tag: [tags.meta, tags.comment], color: 'var(--cv-comment)', fontStyle: 'italic' },
  { tag: tags.strong, fontWeight: 'bold' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: tags.link, color: 'var(--cv-link)', textDecoration: 'underline' },
  { tag: [tags.atom, tags.bool, tags.special(tags.variableName)], color: 'var(--cv-constant)' },
  { tag: [tags.processingInstruction, tags.string, tags.inserted], color: 'var(--cv-string)' },
  { tag: tags.invalid, color: 'var(--cv-invalid)' },
])

/** Suffix → language support factory; an unknown suffix renders without one. */
const LANGUAGES = {
  ts: () => javascript({ typescript: true, jsx: false }),
  tsx: () => javascript({ typescript: true, jsx: true }),
  js: () => javascript({ jsx: true }),
  jsx: () => javascript({ jsx: true }),
  mjs: () => javascript(),
  cjs: () => javascript(),
  py: () => python(),
  java: () => java(),
}

/** The view theme; colors are host tokens so theme switches need no reload. */
const theme = EditorView.theme({
  // No background here: the preview root already paints it. An opaque background
  // on .cm-editor would be painted over the negative-z selection layer and hide
  // the selection and cursor entirely.
  '&': {
    height: '100%',
    fontSize: '12.5px',
    color: 'var(--dsw-alias-label-document-preview)',
  },
  '.cm-scroller': {
    fontFamily: 'var(--dsh-font-mono, ui-monospace, SFMono-Regular, Menlo, monospace)',
    lineHeight: '1.55',
    overflow: 'auto',
  },
  '.cm-content': {
    padding: '8px 0 40vh',
    // Host shells often set user-select:none on the sidebar; without this,
    // native double-click never seeds a range for drawSelection to paint.
    userSelect: 'text',
    WebkitUserSelect: 'text',
  },
  // A read-only editor still shows the caret and a selection; both must be
  // visible without relying on host tokens that may be absent.
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--dsw-alias-label-document-preview, #cccccc) !important',
    borderLeftWidth: '2px',
  },
  '.cm-line': { padding: '0 12px' },
  '.cm-gutters': {
    backgroundColor: 'transparent',
    color: 'var(--dsw-alias-label-tertiary)',
    border: 'none',
  },
  '.cm-activeLineGutter': { backgroundColor: 'transparent' },
  '.cm-activeLine': { backgroundColor: 'var(--dsw-alias-bg-layer-2)' },
  '&.cm-focused': { outline: 'none' },
  // Paint both focused and unfocused ranges; host themes sometimes zero the
  // unfocused layer so a read-only click looks like it selected nothing.
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': {
    backgroundColor: 'rgba(64, 120, 242, 0.4) !important',
  },
  '::selection': { backgroundColor: 'rgba(64, 120, 242, 0.4)' },
  '.cm-foldGutter span': { cursor: 'pointer', opacity: '0.7' },
  '.cm-searchMatch': { backgroundColor: 'var(--dsw-alias-bg-multi-select)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--dsw-alias-bg-multi-select)' },
}, { dark: false })

/**
 * Resolve the language support for a file suffix.
 * @param {string} suffix - lowercase suffix without a dot.
 * @returns {object | undefined} the CodeMirror language support, when known.
 */
export function languageFor(suffix) {
  return LANGUAGES[suffix]?.()
}

/**
 * Create one read-only editor.
 * @param {object} options - initial text, wrap preference, language support, and gesture callbacks.
 * @returns {{ view: EditorView, appendText: Function, setWrap: Function, scrollToLine: Function, destroy: Function }}
 */
/** Replace the underline target around the pointer. */
const setHoverLink = StateEffect.define()

/** Marked range rendered as the Cmd-hover link. */
const hoverLinkField = StateField.define({
  create: () => Decoration.none,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setHoverLink)) return effect.value
    }
    if (transaction.docChanged) return Decoration.none
    return value.map(transaction.changes)
  },
  provide: field => EditorView.decorations.from(field),
})

export function createEditor({ text, wrap, language, onClick, onHover, onSelection }) {
  /** Last pointer position inside the editor, used when a modifier is pressed without moving. */
  let pointer = null
  /** True while a mouse button is down; hover must not fire mid gesture. */
  let pointerDown = false
  const wrapCompartment = new Compartment()
  const languageCompartment = new Compartment()
  const extensions = [
    lineNumbers(),
    foldGutter(),
    codeFolding(),
    drawSelection(),
    highlightActiveLine(),
    search({ top: true }),
    bracketMatching(),
    indentOnInput(),
    history(),
    syntaxHighlighting(highlight),
    Prec.high(keymap.of([...defaultKeymap, ...searchKeymap, ...foldKeymap, ...historyKeymap])),
    // Read-only content still needs native selection: `editable: false` would
    // disable double-click word selection and drag-select.
    EditorState.readOnly.of(true),
    languageCompartment.of(language ?? []),
    wrapCompartment.of(wrap ? EditorView.lineWrapping : []),
    theme,
    EditorView.updateListener.of((update) => {
      if (!update.selectionSet && !update.docChanged) return
      onSelection?.(update.state.selection.main.head)
    }),
    hoverLinkField,
    EditorView.domEventHandlers({
      mousedown() {
        pointerDown = true
        return false
      },
      mouseup() {
        pointerDown = false
        return false
      },
      click(event, view) {
        const position = view.posAtCoords({ x: event.clientX, y: event.clientY })
        if (position == null) return false
        const line = view.state.doc.lineAt(position)
        const cursor = { line: line.number, character: position - line.from + 1 }
        if (event.metaKey || event.ctrlKey) {
          event.preventDefault()
          onClick?.(cursor, 'definition', event)
          return true
        }
        if (event.altKey) {
          event.preventDefault()
          onClick?.(cursor, 'references', event)
          return true
        }
        return false
      },
      // Belt-and-suspenders: host CSS / hover re-renders can drop the native
      // range before drawSelection paints it. Force the word into editor state.
      dblclick(event, view) {
        if (event.metaKey || event.ctrlKey || event.altKey) return false
        const position = view.posAtCoords({ x: event.clientX, y: event.clientY })
        if (position == null) return false
        const word = view.state.wordAt(position)
        if (word === null) return false
        view.dispatch({
          selection: { anchor: word.from, head: word.to },
          userEvent: 'select.pointer',
        })
        view.focus()
        return true
      },
      mousemove(event, view) {
        pointer = { x: event.clientX, y: event.clientY }
        const position = view.posAtCoords(pointer)
        if (position == null) return false
        // Cmd/Ctrl hover: VS Code underlines the symbol and shows a link cursor.
        if (event.metaKey || event.ctrlKey) {
          applyLink(view.state.wordAt(position))
          return false
        }
        applyLink(null)
        // A hover tip setState mid double-click can race the selection paint.
        if (pointerDown || onHover === undefined) return false
        const line = view.state.doc.lineAt(position)
        onHover({ line: line.number, character: position - line.from + 1 }, event)
        return false
      },
      mouseleave() {
        pointer = null
        pointerDown = false
        applyLink(null)
        return false
      },
    }),
  ]

  // No detached parent: the shell mounts `view.dom` into the preview, and a
  // detached first measurement leaves the height oracle unmeasured (later
  // dispatches then throw on `isEmpty`).
  const view = new EditorView({
    state: EditorState.create({ doc: text, extensions }),
  })

  /**
   * Underline target currently painted. Dispatching on every mousemove would
   * restart a transaction between mousedown and dblclick, which resets the DOM
   * selection to the editor state and breaks word selection, so only a change
   * of target reaches the view.
   */
  let linkKey = 'none'
  /** @param {{from: number, to: number} | null} word - the word to underline. */
  const applyLink = (word) => {
    const key = word === null ? 'none' : `${word.from}:${word.to}`
    if (key === linkKey) return
    linkKey = key
    view.dispatch({
      effects: setHoverLink.of(word === null
        ? Decoration.none
        : Decoration.set([Decoration.mark({ class: 'cv-link' }).range(word.from, word.to)])),
    })
  }
  // Releasing Cmd clears the underline even if the pointer stays still.
  const clearLink = () => applyLink(null)
  /** Underline the word under the pointer right now. */
  const showLinkAtPointer = () => {
    if (pointer === null) return
    const position = view.posAtCoords(pointer)
    if (position == null) return
    applyLink(view.state.wordAt(position))
  }
  /** Pressing the modifier must react before the pointer moves again. */
  const onModifierDown = (event) => {
    if (event.key === 'Meta' || event.key === 'Control' || event.metaKey || event.ctrlKey) showLinkAtPointer()
  }
  window.addEventListener('keydown', onModifierDown)
  window.addEventListener('keyup', clearLink)

  let rendered = text.length
  return {
    view,
    /** Append only the part of the accumulated text the view has not shown yet. */
    appendText(accumulated) {
      if (accumulated.length <= rendered) return
      const added = accumulated.slice(rendered)
      rendered = accumulated.length
      view.dispatch({ changes: { from: view.state.doc.length, insert: added } })
    },
    /** Apply the wrap preference without rebuilding the view. */
    setWrap(next) {
      view.dispatch({ effects: wrapCompartment.reconfigure(next ? EditorView.lineWrapping : []) })
    },
    /** Replace language support, e.g. when a view is reused for a new file. */
    setLanguage(next) {
      view.dispatch({ effects: languageCompartment.reconfigure(next ?? []) })
    },
    /**
     * Put the caret on a 1-based line/column without changing scroll.
     * Used for same-file Cmd+Click so the viewport stays put.
     * @param {number} line - target line.
     * @param {number} [column] - 1-based column, e.g. the symbol's name.
     */
    placeCaret(line, column = 1) {
      const clamped = Math.min(Math.max(1, line), view.state.doc.lines)
      const target = view.state.doc.line(clamped)
      const at = Math.min(target.from + Math.max(0, column - 1), target.to)
      view.dispatch({ selection: { anchor: at } })
      view.focus()
    },
    /**
     * Put the caret on a 1-based line/column and bring that line near the top.
     * Selects the word under the column when there is one, so a Cmd+Click
     * landing paints the target symbol instead of an invisible caret.
     * @param {number} line - target line.
     * @param {number} [column] - 1-based column, e.g. the symbol's name.
     */
    scrollToLine(line, column = 1) {
      const clamped = Math.min(Math.max(1, line), view.state.doc.lines)
      const target = view.state.doc.line(clamped)
      const at = Math.min(target.from + Math.max(0, column - 1), target.to)
      const word = view.state.wordAt(at)
      const selection = word === null
        ? { anchor: at }
        : { anchor: word.from, head: word.to }
      view.dispatch({
        effects: EditorView.scrollIntoView(at, { y: 'start', yMargin: 8 }),
        selection,
      })
      view.focus()
    },
    destroy() {
      window.removeEventListener('keydown', onModifierDown)
      window.removeEventListener('keyup', clearLink)
      view.destroy()
    },
  }
}
