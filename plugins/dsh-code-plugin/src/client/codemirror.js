/**
 * CodeMirror 6 read-only view for document previews.
 *
 * Rendering only: navigation (definition, references, hover) is requested by the
 * host component through the callbacks this module accepts, so the editor stays
 * independent of DSH services. Language support is chosen by file suffix; a
 * suffix without a language package still renders and folds by indentation.
 */
import { Compartment, EditorState, Prec, RangeSet, StateEffect, StateField } from '@codemirror/state'
import {
  Decoration, EditorView, GutterMarker, WidgetType, drawSelection, highlightActiveLine, keymap, lineNumberMarkers, lineNumbers,
} from '@codemirror/view'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import {
  HighlightStyle, bracketMatching, codeFolding, foldGutter, foldKeymap,
  indentOnInput, syntaxHighlighting,
} from '@codemirror/language'
import { search, searchKeymap } from '@codemirror/search'
import { StreamLanguage } from '@codemirror/language'
import { javascript } from '@codemirror/lang-javascript'
import { markdown } from '@codemirror/lang-markdown'
import { xml } from '@codemirror/lang-xml'
import { json } from '@codemirror/lang-json'
import { python } from '@codemirror/lang-python'
import { java } from '@codemirror/lang-java'
import { html } from '@codemirror/lang-html'
import { css } from '@codemirror/lang-css'
import { yaml } from '@codemirror/lang-yaml'
import { sql } from '@codemirror/lang-sql'
import { shell } from '@codemirror/legacy-modes/mode/shell'
import { groovy } from '@codemirror/legacy-modes/mode/groovy'
import { r as rMode } from '@codemirror/legacy-modes/mode/r'
import { julia } from '@codemirror/legacy-modes/mode/julia'
import { haskell } from '@codemirror/legacy-modes/mode/haskell'
import { clojure } from '@codemirror/legacy-modes/mode/clojure'
import { erlang } from '@codemirror/legacy-modes/mode/erlang'
import { perl } from '@codemirror/legacy-modes/mode/perl'
import { powerShell } from '@codemirror/legacy-modes/mode/powershell'
import { protobuf } from '@codemirror/legacy-modes/mode/protobuf'
import { diff } from '@codemirror/legacy-modes/mode/diff'
import { vb } from '@codemirror/legacy-modes/mode/vb'
import { fSharp, oCaml } from '@codemirror/legacy-modes/mode/mllike'
import { zig } from 'codemirror-lang-zig'
import { nim } from 'codemirror-lang-nim'
import { elixir } from 'codemirror-lang-elixir'
import { hcl } from 'codemirror-lang-hcl'
import { terraform } from 'codemirror-lang-terraform'
import { wgsl } from '@iizukak/codemirror-lang-wgsl'
import { batch } from '@exercism/codemirror-lang-batch'
import { json5 } from 'codemirror-json5'
import { makefile } from 'codemirror-lang-makefile'
import { graphql } from 'codemirror-graphql/cm6-legacy/mode.esm.js'
import { csharp, kotlin, dart, scala, shader, objectiveC, objectiveCpp } from '@codemirror/legacy-modes/mode/clike'
import { properties } from '@codemirror/legacy-modes/mode/properties'
import { dockerFile } from '@codemirror/legacy-modes/mode/dockerfile'
import { toml } from '@codemirror/legacy-modes/mode/toml'
import { ruby } from '@codemirror/legacy-modes/mode/ruby'
import { lua } from '@codemirror/legacy-modes/mode/lua'
import { swift } from '@codemirror/legacy-modes/mode/swift'
import { sass as sassSupport } from '@codemirror/lang-sass'
import { go } from '@codemirror/lang-go'
import { rust } from '@codemirror/lang-rust'
import { cpp } from '@codemirror/lang-cpp'
import { php } from '@codemirror/lang-php'
import { vue } from '@codemirror/lang-vue'
import { less } from '@codemirror/lang-less'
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
  md: () => markdown(),
  markdown: () => markdown(),
  java: () => java(),
  xml: () => xml(),
  // XML family: one grammar covers all of these.
  svg: () => xml(),
  xsd: () => xml(),
  xsl: () => xml(),
  xslt: () => xml(),
  plist: () => xml(),
  json: () => json(),
  jsonc: () => json(),
  // P0 formats (grammar packages already in bundle).
  html: () => html(),
  htm: () => html(),
  css: () => css(),
  scss: () => sassSupport({ indented: false }),
  // P1: config / shell / query formats.
  yaml: () => yaml(),
  yml: () => yaml(),
  sql: () => sql(),
  sh: () => StreamLanguage.define(shell),
  bash: () => StreamLanguage.define(shell),
  zsh: () => StreamLanguage.define(shell),
  // P1: remaining grammar packages + legacy stream parsers.
  go: () => go(),
  rs: () => rust(),
  c: () => cpp(),
  h: () => cpp(),
  cpp: () => cpp(),
  hpp: () => cpp(),
  cc: () => cpp(),
  hxx: () => cpp(),
  php: () => php(),
  vue: () => vue(),
  less: () => less(),
  svelte: () => html(),
  sass: () => sassSupport({ indented: true }),
  rb: () => StreamLanguage.define(ruby),
  lua: () => StreamLanguage.define(lua),
  swift: () => StreamLanguage.define(swift),
  toml: () => StreamLanguage.define(toml),
  ini: () => StreamLanguage.define(properties),
  dockerfile: () => StreamLanguage.define(dockerFile),
  cs: () => StreamLanguage.define(csharp),
  kt: () => StreamLanguage.define(kotlin),
  // dotfiles matched by suffix (the leading dot is part of the name).
  env: () => StreamLanguage.define(properties),
  bashrc: () => StreamLanguage.define(shell),
  zshrc: () => StreamLanguage.define(shell),
  bash_profile: () => StreamLanguage.define(shell),
  profile: () => StreamLanguage.define(shell),
  jenkinsfile: () => StreamLanguage.define(groovy),
  // P1 extras: legacy-modes stream parsers.
  dart: () => StreamLanguage.define(dart),
  scala: () => StreamLanguage.define(scala),
  groovy: () => StreamLanguage.define(groovy),
  gradle: () => StreamLanguage.define(groovy),
  r: () => StreamLanguage.define(rMode),
  jl: () => StreamLanguage.define(julia),
  hs: () => StreamLanguage.define(haskell),
  clj: () => StreamLanguage.define(clojure),
  erl: () => StreamLanguage.define(erlang),
  ml: () => StreamLanguage.define(oCaml),
  fs: () => StreamLanguage.define(fSharp),
  vb: () => StreamLanguage.define(vb),
  pl: () => StreamLanguage.define(perl),
  ps1: () => StreamLanguage.define(powerShell),
  proto: () => StreamLanguage.define(protobuf),
  diff: () => StreamLanguage.define(diff),
  patch: () => StreamLanguage.define(diff),
  glsl: () => StreamLanguage.define(shader),
  m: () => StreamLanguage.define(objectiveC),
  mm: () => StreamLanguage.define(objectiveCpp),
  // P1 extras: community Lezer grammars.
  zig: () => zig(),
  nim: () => nim(),
  ex: () => elixir(),
  exs: () => elixir(),
  hcl: () => hcl(),
  tf: () => hcl(),
  tfvars: () => hcl(),
  wgsl: () => wgsl(),
  bat: () => batch(),
  cmd: () => batch(),
  json5: () => json5(),
  mdx: () => markdown(),
  astro: () => html(),
  graphql: () => StreamLanguage.define(graphql),
  gql: () => StreamLanguage.define(graphql),
  mk: () => makefile(),
  makefile: () => makefile(),
  gnumakefile: () => makefile(),
}

/** The view theme; colors are host tokens so theme switches need no reload. */
const theme = EditorView.theme({
  // No background here: the preview root already paints it. An opaque background
  // on .cm-editor would be painted over the negative-z selection layer and hide
  // the selection and cursor entirely.
  '&': {
    height: '100%',
    fontSize: 'var(--cv-font-code)',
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
/** Marks the host reports: added, modified, and deleted line ranges. */
const setChanges = StateEffect.define()

/** Build line decorations from the change marks against the current document. */
function changeDecorations(state, marks) {
  const ranges = []
  const doc = state.doc
  for (const mark of marks ?? []) {
    if (mark.kind === 'deleted') {
      const line = doc.line(Math.min(Math.max(mark.line, 1), doc.lines))
      ranges.push(Decoration.widget({ widget: new DeletedWidget(mark.count), side: -1 }).range(line.from))
      continue
    }
    const first = Math.max(1, mark.line)
    const last = Math.min(doc.lines, mark.line + mark.count - 1)
    for (let number = first; number <= last; number += 1) {
      ranges.push(Decoration.line({ class: mark.kind === 'added' ? 'cm-chg-added' : 'cm-chg-modified' })
        .range(doc.line(number).from))
    }
  }
  return Decoration.set(ranges, true)
}

/** Inline marker for a run of deleted lines. */
class DeletedWidget extends WidgetType {
  constructor(count) {
    super()
    this.count = count
  }

  eq(other) {
    return other.count === this.count
  }

  toDOM() {
    const node = document.createElement('span')
    node.className = 'cm-chg-deleted'
    node.title = `${this.count} line${this.count === 1 ? '' : 's'} deleted`
    return node
  }
}

/** A marker class on the line-number gutter element for one changed line. */
class ChangeMarker extends GutterMarker {
  constructor(kind, count) {
    super()
    this.kind = kind
    this.count = count
    this.elementClass = `cm-chg-${kind}-line`
  }

  eq(other) {
    return other.kind === this.kind && other.count === this.count
  }
}

/** The marks the host reported, kept so gutter markers can be rebuilt. */
const marksField = StateField.define({
  create: () => [],
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setChanges)) return effect.value ?? []
    }
    return value
  },
})

/** Gutter markers for the marks: one per changed line, inside the line-number gutter. */
function gutterMarkerSet(doc, marks) {
  const found = []
  for (const mark of marks) {
    if (mark.kind === 'deleted') {
      const line = doc.line(Math.min(Math.max(mark.line, 1), doc.lines))
      found.push(new ChangeMarker('deleted', mark.count).range(line.from))
      continue
    }
    const first = Math.max(1, mark.line)
    const last = Math.min(doc.lines, mark.line + mark.count - 1)
    for (let number = first; number <= last; number += 1) {
      found.push(new ChangeMarker(mark.kind === 'added' ? 'added' : 'modified', mark.count).range(doc.line(number).from))
    }
  }
  found.sort((left, right) => left.from - right.from)
  return RangeSet.of(found, true)
}

/** Feeds those markers into the gutter the line numbers already own. */
const gutterField = StateField.define({
  create: () => RangeSet.empty,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setChanges)) return gutterMarkerSet(transaction.newDoc, effect.value ?? [])
    }
    return transaction.docChanged ? value.map(transaction.changes) : value
  },
  provide: field => lineNumberMarkers.from(field),
})

/** Holds the current change decorations; rebuilt whenever marks or the doc change. */
const changeField = StateField.define({
  create: () => Decoration.none,
  update(value, transaction) {
    let marks = null
    for (const effect of transaction.effects) {
      if (effect.is(setChanges)) marks = effect.value
    }
    if (marks !== null) return changeDecorations(transaction.state, marks)
    if (transaction.docChanged) return value.map(transaction.changes)
    return value
  },
  provide: field => EditorView.decorations.from(field),
})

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

export function createEditor({ text, wrap, language, onClick, onHover, onSelection, onSelect }) {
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
      const selection = update.state.selection.main
      onSelection?.(selection.head)
      if (onSelect === undefined) return
      if (selection.empty) {
        onSelect(null)
        return
      }
      const coords = update.view.coordsAtPos(selection.to)
      if (coords === null) {
        onSelect(null)
        return
      }
      const fromLine = update.state.doc.lineAt(selection.from).number
      const endLine = update.state.doc.lineAt(selection.to)
      // A selection that stops at a line start does not really include that line.
      const toLine = selection.to === endLine.from && endLine.number > fromLine
        ? endLine.number - 1
        : endLine.number
      onSelect({
        text: update.state.sliceDoc(selection.from, selection.to).replace(/\s+$/, ''),
        fromLine,
        toLine,
        x: coords.left,
        y: coords.bottom,
      })
    }),
    hoverLinkField,
    changeField,
    marksField,
    gutterField,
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
    /** Show the host's changed line ranges. @param {object[]} marks - added/modified/deleted ranges. */
    setChanges(marks) {
      view.dispatch({ effects: setChanges.of(marks ?? []) })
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
      // Anchor at the word end and put the head at its start: a forward
      // selection leaves the caret after the identifier, a backward one before it.
      const selection = word === null
        ? { anchor: at }
        : { anchor: word.to, head: word.from }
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
