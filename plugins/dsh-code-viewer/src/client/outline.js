/**
 * Symbol outline derived from the editor's Lezer tree.
 *
 * This is the M3 fallback path: the host LSP seam exposes only four navigation
 * operations, so `documentSymbol` is unreachable from a plugin. The grammar tree
 * gives a good outline for the supported languages without another process, and
 * the same walk yields the breadcrumb at the cursor.
 *
 * Both renderers use it: CodeMirror passes its parsed state, Monaco passes text
 * plus the language support the shell chose for the suffix. Every symbol carries
 * the 1-based line and column of its *name*, so a jump can put the caret on the
 * identifier instead of the start of the declaration.
 */
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'

/** Nodes that introduce a named symbol, per grammar family. */
const DECLARATIONS = new Set([
  'FunctionDeclaration', 'FunctionDefinition', 'FunctionExpression', 'ArrowFunction',
  'ClassDeclaration', 'ClassDefinition', 'InterfaceDeclaration', 'EnumDeclaration',
  'TypeAliasDeclaration', 'MethodDeclaration', 'MethodDefinition', 'ConstructorDeclaration',
  'PropertyDeclaration', 'FieldDeclaration', 'RecordDeclaration', 'AnnotationTypeDeclaration',
  'VariableDeclaration', 'LexicalDeclaration', 'VariableDefinition',
])

/** Child node names that carry a declaration's own name. */
const NAME_NODES = new Set([
  'Identifier', 'PropertyName', 'VariableName', 'VariableDefinition', 'TypeIdentifier',
  'FieldIdentifier', 'Definition', 'PropertyDefinition', 'PropertyNameDefinition',
])

/**
 * Find the child node that carries a declaration's name.
 * @param {object} node - a Lezer syntax node.
 * @returns {object | null} the name node, or null when the declaration has no name.
 */
function nameNodeOf(node) {
  for (let child = node.firstChild; child !== null; child = child.nextSibling) {
    if (NAME_NODES.has(child.name)) return child
  }
  // Python and some Java forms nest the identifier one level deeper.
  for (let child = node.firstChild; child !== null; child = child.nextSibling) {
    for (let inner = child.firstChild; inner !== null; inner = inner.nextSibling) {
      if (NAME_NODES.has(inner.name)) return inner
    }
  }
  return null
}

/**
 * Describe a node's kind for display.
 * @param {string} name - the Lezer node name.
 * @returns {string} a short lowercase kind.
 */
function kindOf(name) {
  if (name.includes('Class')) return 'class'
  if (name.includes('Interface')) return 'interface'
  if (name.includes('Enum')) return 'enum'
  if (name.includes('Record')) return 'record'
  if (name.includes('Method')) return 'method'
  if (name.includes('Constructor')) return 'constructor'
  if (name.includes('Function')) return 'function'
  if (name.includes('Variable') || name.includes('Lexical')) return 'var'
  if (name.includes('TypeAlias')) return 'type'
  if (name.includes('Field') || name.includes('Property')) return 'field'
  return 'symbol'
}

/**
 * Collect declarations from one tree.
 * @param {object} tree - a parsed Lezer tree.
 * @param {(from: number, to: number) => string} slice - reads the document text.
 * @param {(offset: number) => { line: number, column: number }} locate - resolves a 1-based position.
 * @returns {Array<{ name: string, kind: string, line: number, column: number, depth: number }>} the symbols.
 */
function collect(tree, slice, locate) {
  const items = []
  const stack = []
  tree.iterate({
    enter(node) {
      if (!DECLARATIONS.has(node.name)) return
      const nameNode = nameNodeOf(node.node)
      if (nameNode === null) return
      const name = slice(nameNode.from, nameNode.to)
      if (name.length === 0) return
      while (stack.length > 0 && stack[stack.length - 1] < node.from) stack.pop()
      const kind = kindOf(node.name)
      const at = locate(nameNode.from)
      items.push({
        name,
        kind: kind === 'function' && stack.length > 0 ? 'method' : kind,
        line: at.line,
        column: at.column,
        depth: stack.length,
      })
      stack.push(node.to)
    },
  })
  return items
}

/**
 * The syntax tree covering the whole CodeMirror document.
 *
 * Parsing is scheduled asynchronously by the language plugin, so a tree read in
 * the first frame can still be empty; forcing a bounded parse gives the outline
 * real symbols on mount without blocking on very large files.
 * @param {object} state - the editor state.
 * @returns {object} the covering tree, possibly partial.
 */
function treeOf(state) {
  const current = syntaxTree(state)
  if (current.length >= state.doc.length) return current
  return ensureSyntaxTree(state, state.doc.length, 300) ?? current
}

/**
 * Walk the tree that encloses one document offset, outermost first.
 * @param {object} tree - the parsed tree.
 * @param {(from: number, to: number) => string} slice - reads the document text.
 * @param {(offset: number) => number} lineAt - resolves a 1-based line number.
 * @param {number} position - the document offset.
 * @returns {Array<{ name: string, line: number }>} the enclosing symbols.
 */
function enclosing(tree, slice, lineAt, position) {
  const pathItems = []
  tree.iterate({
    from: position, to: position,
    enter(node) {
      if (!DECLARATIONS.has(node.name)) return
      const nameNode = nameNodeOf(node.node)
      if (nameNode === null) return
      pathItems.push({ name: slice(nameNode.from, nameNode.to), line: lineAt(nameNode.from) })
    },
  })
  return pathItems
}

/** CodeMirror state-based locator. */
const stateLocator = state => offset => {
  const line = state.doc.lineAt(offset)
  return { line: line.number, column: offset - line.from + 1 }
}

/** Line-start table locator for plain text. */
function textLocator(text) {
  const starts = [0]
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) === 10) starts.push(index + 1)
  }
  const lineOf = offset => {
    let low = 0
    let high = starts.length - 1
    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      if (starts[middle] <= offset) low = middle
      else high = middle - 1
    }
    return low
  }
  return offset => {
    const index = lineOf(offset)
    return { line: index + 1, column: offset - starts[index] + 1 }
  }
}

/** @param {object} state - the CodeMirror editor state. @returns {Array} the outline symbols. */
export function outlineOf(state) {
  return collect(treeOf(state), (from, to) => state.sliceDoc(from, to), stateLocator(state))
}

/** @param {object} state - the CodeMirror editor state. @param {number} position - document offset. @returns {Array} enclosing symbols. */
export function breadcrumbOf(state, position) {
  return enclosing(
    treeOf(state),
    (from, to) => state.sliceDoc(from, to),
    offset => state.doc.lineAt(offset).number,
    position,
  )
}

/**
 * Outline parsed directly from text, for renderers without a CodeMirror state.
 * @param {string} text - the document text.
 * @param {object} language - a CodeMirror language support for the suffix.
 * @returns {Array} the outline symbols.
 */
export function outlineOfText(text, language) {
  if (language === undefined) return []
  const tree = language.language.parser.parse(text)
  return collect(tree, (from, to) => text.slice(from, to), textLocator(text))
}

/**
 * Breadcrumb parsed directly from text, for renderers without a CodeMirror state.
 * @param {string} text - the document text.
 * @param {object} language - a CodeMirror language support for the suffix.
 * @param {number} position - a document offset.
 * @returns {Array} the enclosing symbols.
 */
export function breadcrumbOfText(text, language, position) {
  if (language === undefined) return []
  const locator = textLocator(text)
  return enclosing(
    language.language.parser.parse(text),
    (from, to) => text.slice(from, to),
    offset => locator(offset).line,
    position,
  )
}
