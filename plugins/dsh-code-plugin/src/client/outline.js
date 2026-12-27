/**
 * Symbol outline derived from the editor's Lezer tree.
 *
 * This is the M3 fallback path: the host LSP seam exposes only four navigation
 * operations, so `documentSymbol` is unreachable from a plugin. The grammar tree
 * gives a good outline for the supported languages without another process, and
 * the same walk yields the breadcrumb at the cursor.
 *
 * CodeMirror passes its parsed state; the text helpers are used by the Node
 * outline tests. Every symbol carries the 1-based line and column of its *name*,
 * so a jump can put the caret on the identifier instead of the start of the
 * declaration.
 */
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'

/** Nodes that introduce a named symbol, per grammar family. */
const DECLARATIONS = new Set([
  'FunctionDeclaration', 'FunctionDefinition',
  'ClassDeclaration', 'ClassDefinition', 'InterfaceDeclaration', 'EnumDeclaration',
  'TypeAliasDeclaration', 'MethodDeclaration', 'MethodDefinition', 'ConstructorDeclaration',
  'PropertyDeclaration', 'FieldDeclaration', 'RecordDeclaration', 'AnnotationTypeDeclaration',
  'VariableDeclaration', 'LexicalDeclaration', 'VariableDefinition',
  // Go: FunctionDecl → DefName, MethodDecl → FieldName, TypeDecl → TypeSpec → DefName.
  'FunctionDecl', 'MethodDecl', 'TypeSpec', 'ConstSpec', 'VarSpec',
  // TypeScript: declarations whose own name lives in a TypeDefinition node.
  'NamespaceDeclaration', 'PropertyType',
  // PHP.
  'TraitDeclaration', 'ConstDeclaration', 'EnumCase', 'NamespaceDefinition',
  // Java.
  'ConstantDeclaration', 'EnumConstant',
  // Rust.
  'FunctionItem', 'StructItem', 'EnumItem', 'TraitItem', 'TypeItem', 'ConstItem', 'StaticItem',
  'ModItem', 'ImplItem', 'EnumVariant',
  // C/C++.
  'ClassSpecifier', 'StructSpecifier', 'EnumSpecifier', 'AliasDeclaration', 'TypeDefinition',
  'Enumerator',
  // WGSL.
  'StructDeclaration', 'StructMember', 'GlobalConstantDeclaration',
  // Zig.
  'Decl', 'ContainerField',
  // Nim.
  'RoutineDecl',
  // Batch.
  'SetStatement',
  // Makefile.
  'Rule',
])

/** Child node names that carry a declaration's own name. */
const NAME_NODES = new Set([
  'Identifier', 'PropertyName', 'VariableName', 'VariableDefinition', 'TypeIdentifier',
  'FieldIdentifier', 'Definition', 'PropertyDefinition', 'PropertyNameDefinition',
  // Go uses DefName for functions/types/consts/vars and FieldName for method names.
  'DefName', 'FieldName',
  // TypeScript interfaces/type aliases/enums name their node TypeDefinition.
  'TypeDefinition',
  // PHP names declarations with a plain Name node.
  'Name',
  // Rust functions/modules/constants use BoundIdentifier.
  'BoundIdentifier',
  // Nim's RoutineDecl stores the routine name in FunctionDef.
  'FunctionDef',
])

/** Suffix sets for the structural outline modes below. */
const MARKDOWN = new Set(['md', 'markdown', 'mdx'])
const JSON_SUFFIXES = new Set(['json', 'jsonc', 'json5'])
const YAML_SUFFIXES = new Set(['yaml', 'yml'])
const CSS_SUFFIXES = new Set(['css', 'scss', 'sass', 'less'])
const HTML_SUFFIXES = new Set(['html', 'htm', 'svelte', 'astro', 'vue'])
const XML_SUFFIXES = new Set(['xml', 'svg', 'xsd', 'xsl', 'xslt', 'plist'])
const HCL_SUFFIXES = new Set(['hcl', 'tf', 'tfvars'])
const ELIXIR_SUFFIXES = new Set(['ex', 'exs'])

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
 * The first direct child with one node name.
 * @param {object} node - a Lezer syntax node.
 * @param {string} name - the node name to find.
 * @returns {object | null} the child node.
 */
function childNamed(node, name) {
  for (let child = node.firstChild; child !== null; child = child.nextSibling) {
    if (child.name === name) return child
  }
  return null
}

/**
 * The first descendant with one node name (depth-first, document order).
 * @param {object} node - a Lezer syntax node.
 * @param {string} name - the node name to find.
 * @returns {object | null} the descendant node.
 */
function descendantNamed(node, name) {
  for (let child = node.firstChild; child !== null; child = child.nextSibling) {
    if (child.name === name) return child
    const deeper = descendantNamed(child, name)
    if (deeper !== null) return deeper
  }
  return null
}

/** Unquote a JSON/YAML key for display. @param {string} value - raw key text. @returns {string} display text. */
function unquote(value) {
  const text = value.trim()
  if (text.length >= 2 && ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")))) {
    return text.slice(1, -1)
  }
  return text
}

/**
 * Describe a node's kind for display.
 * @param {string} name - the Lezer node name.
 * @returns {string} a short lowercase kind.
 */
function kindOf(name) {
  if (name.includes('EnumVariant') || name.includes('EnumConstant') || name.includes('EnumCase') || name.includes('Enumerator')) return 'enumMember'
  if (name.includes('StructMember')) return 'field'
  if (name.includes('Class')) return 'class'
  if (name.includes('Interface')) return 'interface'
  if (name.includes('Enum')) return 'enum'
  if (name.includes('Record')) return 'record'
  if (name.includes('Struct')) return 'struct'
  if (name.includes('Trait')) return 'trait'
  if (name.includes('Method')) return 'method'
  if (name.includes('Constructor')) return 'constructor'
  if (name.includes('Function')) return 'function'
  if (name.includes('Routine')) return 'function'
  if (name.includes('Variable') || name.includes('Lexical')) return 'var'
  if (name === 'SetStatement') return 'var'
  if (name.includes('TypeAlias') || name.includes('TypeSpec') || name.includes('TypeDefinition')
    || name.includes('TypeItem') || name.includes('AliasDeclaration')) return 'type'
  if (name.includes('Const') || name.includes('Static')) return 'constant'
  if (name.includes('VarSpec')) return 'var'
  if (name.includes('Impl')) return 'impl'
  if (name.includes('Namespace')) return 'namespace'
  if (name === 'ModItem') return 'module'
  if (name.includes('Field') || name.includes('Property')) return 'field'
  return 'symbol'
}

/** Zig declaration kinds from the first line of the Decl node. */
function zigKind(node, slice) {
  const head = slice(node.from, Math.min(node.to, node.from + 200))
  if (/^(?:pub\s+)?(?:export\s+)?(?:extern\s+)?fn\b/.test(head)) return 'function'
  if (/\b(struct|enum|union|opaque)\b/.test(head.slice(head.indexOf('=') + 1))) return 'type'
  if (/^(?:pub\s+)?var\b/.test(head)) return 'var'
  if (/^(?:pub\s+)?const\b/.test(head)) return 'constant'
  return 'symbol'
}

/**
 * A structural outline item for grammars without declaration nodes.
 *
 * The suffix is known because callers pass it; the same
 * node name can mean different things in different grammars (Pair is a YAML
 * mapping entry but also an Elixir keyword argument), so each mode is scoped by
 * suffix instead of matching bare node names globally.
 * @param {object} node - the syntax node from tree.iterate.
 * @param {(from: number, to: number) => string} slice - reads the document text.
 * @param {string} suffix - lowercase file suffix.
 * @returns {{ name: string, kind: string, at: number, depth?: number } | undefined} the item, or undefined to fall through.
 */
function specialItem(node, slice, suffix) {
  const syntax = node.node

  if (MARKDOWN.has(suffix)) {
    const level = /^(?:ATX|Setext)Heading([1-6])$/.exec(node.name)?.[1]
    if (level !== undefined) {
      const raw = slice(node.from, node.to)
      const prefix = /^ {0,3}#{1,6}[ \t]*/.exec(raw)
      const name = node.name.startsWith('ATX')
        ? raw.slice(prefix?.[0].length ?? 0).replace(/[ \t]+#+[ \t]*$/, '').trim()
        : raw.split(/\r?\n/, 1)[0].trim()
      if (name.length === 0) return undefined
      return { name, kind: 'heading', depth: Number(level) - 1, at: node.from + (prefix?.[0].length ?? 0) }
    }
    return undefined
  }

  if (JSON_SUFFIXES.has(suffix) && node.name === 'Property') {
    const nameNode = syntax.firstChild
    if (nameNode?.name !== 'PropertyName') return undefined
    const name = unquote(slice(nameNode.from, nameNode.to))
    return name.length === 0 ? undefined : { name, kind: 'key', at: nameNode.from }
  }

  if (YAML_SUFFIXES.has(suffix) && node.name === 'Pair') {
    const key = syntax.firstChild
    if (key?.name !== 'Key') return undefined
    const name = unquote(slice(key.from, key.to).replace(/\s+/g, ' ')).replace(/^[?]\s*/, '')
    if (name.length === 0) return undefined
    return { name, kind: 'key', at: key.from }
  }

  if (CSS_SUFFIXES.has(suffix) && (node.name === 'RuleSet' || node.name.endsWith('Statement') || node.name === 'AtRule')) {
    let raw
    if (node.name === 'RuleSet') {
      const block = childNamed(syntax, 'Block')
      raw = slice(node.from, block === null ? node.to : block.from)
    } else {
      const text = slice(node.from, node.to)
      const brace = text.indexOf('{')
      raw = brace < 0 ? text : text.slice(0, brace)
    }
    const name = raw.replace(/\s+/g, ' ').trim()
    if (name.length === 0) return undefined
    return { name, kind: node.name === 'RuleSet' ? 'selector' : 'at-rule', at: node.from }
  }

  if (node.name === 'Element' && (HTML_SUFFIXES.has(suffix) || XML_SUFFIXES.has(suffix))) {
    const tag = descendantNamed(syntax, 'TagName')
    if (tag === null) return undefined
    const name = slice(tag.from, tag.to).trim()
    return name.length === 0 ? undefined : { name, kind: 'element', at: tag.from }
  }

  if (suffix === 'sql' && node.name === 'Statement' && syntax.parent?.name === 'Script') {
    const text = slice(node.from, node.to)
    const match = /^\s*create\s+(?:or\s+replace\s+)?(?:(?:global|local|temporary|temp|unlogged|unique|materialized)\s+)*(table|view|function|procedure|index|trigger|type|schema|sequence|extension|database|domain|role)\s+(?:if\s+not\s+exists\s+)?([^\s(;]+)/i.exec(text)
      ?? /^\s*alter\s+(table|view|index|schema|function|type|sequence|domain)\s+(?:if\s+exists\s+)?(?:only\s+)?([^\s(;]+)/i.exec(text)
    if (match === null) return undefined
    const name = match[2].replace(/["`\]]+$/, '')
    if (name.length === 0) return undefined
    return {
      name,
      kind: match[1].toLowerCase().replace(/\s+/g, '-'),
      at: node.from + match.index + match[0].lastIndexOf(match[2]),
    }
  }

  if (HCL_SUFFIXES.has(suffix)) {
    if (node.name === 'Block') {
      const raw = slice(node.from, node.to)
      const brace = raw.indexOf('{')
      const name = (brace < 0 ? raw : raw.slice(0, brace)).replace(/\s+/g, ' ').trim()
      return name.length === 0 ? undefined : { name, kind: 'block', at: node.from }
    }
    if (node.name === 'Attribute' && syntax.firstChild?.name === 'Identifier') {
      return { name: slice(syntax.firstChild.from, syntax.firstChild.to), kind: 'attribute', at: syntax.firstChild.from }
    }
    return undefined
  }

  if (ELIXIR_SUFFIXES.has(suffix)) {
    if (node.name !== 'KernelCall' && node.name !== 'FunctionDefinitionCall') return undefined
    const head = syntax.firstChild
    if (head?.name !== 'Identifier') return undefined
    const keyword = slice(head.from, head.to)
    const args = childNamed(syntax, 'Arguments')
    if (args === null) return undefined
    if (node.name === 'KernelCall') {
      if (!['defmodule', 'defprotocol', 'defimpl'].includes(keyword)) return undefined
      const name = slice(args.from, args.to).split(',')[0].trim()
      return name.length === 0 ? undefined : { name, kind: 'module', at: args.from }
    }
    if (!['def', 'defp', 'defmacro', 'defguard', 'defdelegate'].includes(keyword)) return undefined
    const first = args.firstChild
    let nameNode = null
    if (first?.name === 'Call') nameNode = childNamed(first, 'Identifier')
    else if (first?.name === 'Identifier') nameNode = first
    if (nameNode === null) return undefined
    const name = slice(nameNode.from, nameNode.to)
    return name.length === 0 ? undefined : { name, kind: 'function', at: nameNode.from, depth: undefined }
  }

  if (suffix === 'mk' || suffix === 'makefile' || suffix === 'gnumakefile') {
    if (node.name !== 'Rule') return undefined
    const target = syntax.firstChild
    if (target?.name !== 'Target') return undefined
    let name = slice(target.from, target.to).trim()
    if (name.length === 0 || name.startsWith('.')) return undefined
    const raw = slice(node.from, node.to)
    // The grammar's Rule starts after a leading `$` token for `$(VAR)` targets.
    if (name.startsWith('(') && slice(Math.max(0, node.from - 1), node.from) === '$') name = `$${name}`
    const kind = /^[^:\n]*[:+?]?=/.test(raw) ? 'var' : 'rule'
    // The grammar wraps every directive (include/export/ifeq/…) as a Rule too.
    // Keep assignments and real `target:` rules only; vpath looks like a rule.
    const firstWord = name.split(/\s+/)[0]
    if (firstWord === 'vpath') return undefined
    if (kind === 'rule' && !raw.includes(':')) return undefined
    return { name, kind, at: target.from }
  }

  if (suffix === 'bat' || suffix === 'cmd') {
    if (node.name !== 'Label') return undefined
    const definition = syntax.firstChild
    if (definition?.name !== 'LabelDefinition') return undefined
    const name = slice(definition.from, definition.to).replace(/^:/, '').trim()
    return name.length === 0 ? undefined : { name, kind: 'label', at: definition.from }
  }

  if (suffix === 'cpp' || suffix === 'c' || suffix === 'h' || suffix === 'hpp' || suffix === 'cc' || suffix === 'hxx') {
    if (node.name === 'FunctionDefinition' && childNamed(syntax, 'FunctionDeclarator') === null) return null
    return undefined
  }

  if (suffix === 'zig' && (node.name === 'Decl' || node.name === 'ContainerField')) {
    const nameNode = nameNodeOf(syntax)
    if (nameNode === null) return undefined
    const name = slice(nameNode.from, nameNode.to)
    if (name.length === 0) return undefined
    return { name, kind: node.name === 'ContainerField' ? 'field' : zigKind(syntax, slice), at: nameNode.from }
  }

  return undefined
}

/**
 * Collect declarations from one tree.
 * @param {object} tree - a parsed Lezer tree.
 * @param {(from: number, to: number) => string} slice - reads the document text.
 * @param {(offset: number) => { line: number, column: number }} locate - resolves a 1-based position.
 * @param {string} [suffix] - lowercase file suffix for the structural outline modes.
 * @returns {Array<{ name: string, kind: string, line: number, column: number, depth: number }>} the symbols.
 */
function collect(tree, slice, locate, suffix = '') {
  const items = []
  const stack = []
  tree.iterate({
    enter(node) {
      let item = specialItem(node, slice, suffix)
      if (item === undefined) {
        if (!DECLARATIONS.has(node.name)) return
        const nameNode = nameNodeOf(node.node)
        if (nameNode === null) return
        const name = slice(nameNode.from, nameNode.to)
        if (name.length === 0) return
        item = { name, kind: kindOf(node.name), at: nameNode.from }
      } else if (item === null) {
        return
      }
      while (stack.length > 0 && stack[stack.length - 1] < node.from) stack.pop()
      const at = locate(item.at)
      items.push({
        name: item.name,
        kind: item.kind === 'function' && stack.length > 0 && suffix !== 'ex' && suffix !== 'exs' ? 'method' : item.kind,
        line: at.line,
        column: at.column,
        depth: item.depth ?? stack.length,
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

/** The Lezer parser behind a language support (Lezer languages and StreamLanguage differ). */
function parserOf(language) {
  return language?.language?.parser ?? language?.parser
}

/**
 * @param {object} state - the CodeMirror editor state.
 * @param {string} [suffix] - lowercase file suffix for structural outlines.
 * @returns {Array} the outline symbols.
 */
export function outlineOf(state, suffix = '') {
  return collect(treeOf(state), (from, to) => state.sliceDoc(from, to), stateLocator(state), suffix)
}

/**
 * @param {object} state - the CodeMirror editor state.
 * @param {number} position - document offset.
 * @returns {Array} enclosing symbols.
 */
export function breadcrumbOf(state, position) {
  return enclosing(
    treeOf(state),
    (from, to) => state.sliceDoc(from, to),
    offset => state.doc.lineAt(offset).number,
    position,
  )
}

/**
 * Outline parsed directly from text, for tests and callers without a CodeMirror state.
 * @param {string} text - the document text.
 * @param {object} language - a CodeMirror language support for the suffix.
 * @param {string} [suffix] - lowercase file suffix for structural outlines.
 * @returns {Array} the outline symbols.
 */
export function outlineOfText(text, language, suffix = '') {
  const parser = parserOf(language)
  if (parser === undefined) return []
  return collect(parser.parse(text), (from, to) => text.slice(from, to), textLocator(text), suffix)
}

/**
 * Breadcrumb parsed directly from text, for tests and callers without a CodeMirror state.
 * @param {string} text - the document text.
 * @param {object} language - a CodeMirror language support for the suffix.
 * @param {number} position - a document offset.
 * @returns {Array} the enclosing symbols.
 */
export function breadcrumbOfText(text, language, position) {
  const parser = parserOf(language)
  if (parser === undefined) return []
  const locator = textLocator(text)
  return enclosing(
    parser.parse(text),
    (from, to) => text.slice(from, to),
    offset => locator(offset).line,
    position,
  )
}
