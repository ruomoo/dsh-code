/**
 * Preview chrome: breadcrumb row, symbol/directory dropdowns, hover widget, and
 * the references panel. Presentational only — the body owns state and requests.
 */
import { primitives, React } from './context.js'
import { EYE_OFF_SVG, EYE_SVG } from './files/eye-icons.js'

/**
 * The breadcrumb row. It renders inside the preview header when the framework
 * exposes one, and inline otherwise, so either host shows a single row.
 * @param {object} props - segments, the raw path fallback, the segment click handler, and labels.
 * @returns {object} the breadcrumb row.
 */
export function Crumbs({ segments, path, onSegment, t }) {
  return (
    <div className="cv-crumbs">
      {segments.length === 0 && path !== null ? <span className="cv-seg cv-seg-file">{path}</span> : null}
      {segments.map((segment, index) => (
        <React.Fragment key={segment.path}>
          {index > 0 ? <i className="cv-sep">›</i> : null}
          <button
            className={`cv-seg${segment.isFile ? ' cv-seg-file' : ''}`}
            title={segment.isFile ? t('outline') : undefined}
            aria-haspopup={segment.isFile ? 'menu' : undefined}
            onClick={(event) => onSegment(event, segment)}
          >{segment.label}</button>
        </React.Fragment>
      ))}
    </div>
  )
}

/** Kind marks and colors for the symbol menu, following editor conventions. */
const KIND_ICONS = {
  method: { glyph: 'M', color: '#b180d7' },
  function: { glyph: 'ƒ', color: '#b180d7' },
  constructor: { glyph: 'M', color: '#b180d7' },
  class: { glyph: 'C', color: '#ee9d28' },
  interface: { glyph: 'I', color: '#4ec9b0' },
  type: { glyph: 'T', color: '#4ec9b0' },
  enum: { glyph: 'E', color: '#4ec9b0' },
  record: { glyph: 'R', color: '#4ec9b0' },
  var: { glyph: 'v', color: '#75beff' },
  field: { glyph: 'f', color: '#75beff' },
  property: { glyph: 'p', color: '#75beff' },
  constant: { glyph: 'c', color: '#75beff' },
  struct: { glyph: 'S', color: '#4ec9b0' },
  trait: { glyph: 'T', color: '#4ec9b0' },
  enumMember: { glyph: 'e', color: '#4ec9b0' },
  namespace: { glyph: 'N', color: '#ee9d28' },
  module: { glyph: 'm', color: '#ee9d28' },
  impl: { glyph: 'I', color: '#4ec9b0' },
  heading: { glyph: '#', color: '#75beff' },
  key: { glyph: 'k', color: '#75beff' },
  selector: { glyph: 's', color: '#ee9d28' },
  'at-rule': { glyph: '@', color: '#ee9d28' },
  block: { glyph: 'b', color: '#4ec9b0' },
  attribute: { glyph: 'a', color: '#75beff' },
  element: { glyph: '<', color: '#4ec9b0' },
  label: { glyph: 'L', color: '#ee9d28' },
  rule: { glyph: 'r', color: '#ee9d28' },
  table: { glyph: 't', color: '#4ec9b0' },
  view: { glyph: 'v', color: '#4ec9b0' },
  index: { glyph: 'i', color: '#4ec9b0' },
  symbol: { glyph: '•', color: '#bdbdbd' },
}

/**
 * The colored kind mark shown before one symbol name.
 * @param {object} props - the symbol kind.
 * @returns {object} a 16px glyph.
 */
function SymbolIcon({ kind }) {
  const spec = KIND_ICONS[kind] ?? KIND_ICONS.symbol
  return (
    <span className="cv-menu-icon" style={{ color: spec.color }} aria-hidden="true">{spec.glyph}</span>
  )
}

/**
 * Dropdown shell: backdrop plus one positioned panel.
 * @param {object} props - anchor coordinates, close handler, and panel children.
 * @returns {object} the layered menu.
 */
export function MenuShell({ x, y, onClose, children }) {
  return (
    <>
      <div className="cv-backdrop" onClick={onClose} />
      <div
        className="cv-menu"
        style={{
          left: `${Math.max(8, Math.min(x, window.innerWidth - 340))}px`,
          top: `${Math.min(y, window.innerHeight - 240)}px`,
        }}
      >
        {children}
      </div>
    </>
  )
}

/**
 * Symbol list for one file.
 * @param {object} props - file title, outline symbols, copy, and the pick handler.
 * @returns {object} the symbol rows.
 */
export function SymbolMenu({ title, outline, t, onPick }) {
  return (
    <>
      <div className="cv-menu-head">
        <span className="cv-menu-icon">⌄</span>
        <span className="cv-menu-label">{title}</span>
      </div>
      {outline.length === 0
        ? <div className="cv-empty">{t('noOutline')}</div>
        : outline.map((symbol) => (
          <button
            key={`${symbol.line}-${symbol.name}`}
            className="cv-menu-item"
            style={{ paddingLeft: `${8 + symbol.depth * 14}px` }}
            title={symbol.kind}
            onClick={() => onPick(symbol)}
          >
            <SymbolIcon kind={symbol.kind} />
            <span className="cv-menu-label">{symbol.name}</span>
          </button>
        ))}
    </>
  )
}

/**
 * Directory picker: the parent's children with inline expansion.
 * @param {object} props - directory menu state, copy, and row handlers.
 * @returns {object} the tree rows.
 */
export function DirectoryMenu({ menu, t, onToggle, onOpenFile }) {
  if (menu.loading === true) return <div className="cv-empty">{t('loading')}</div>
  if (menu.error !== undefined) return <div className="cv-empty">{menu.error}</div>
  if (menu.entries.length === 0) return <div className="cv-empty">{t('emptyDirectory')}</div>

  const rows = []
  const walk = (base, depth) => {
    const listing = base === menu.parent ? menu : menu.expanded[base]
    if (listing === undefined) return
    for (const entry of listing.entries ?? []) {
      const path = base === '' ? entry.name : `${base}/${entry.name}`
      const isDir = entry.type === 'directory'
      const open = menu.expanded[path]
      rows.push(
        <button
          key={path}
          className={`cv-menu-item${path === menu.selected ? ' cv-menu-selected' : ''}`}
          style={{ paddingLeft: `${8 + depth * 14}px` }}
          onClick={() => isDir ? onToggle(path) : onOpenFile(entry, base)}
        >
          <span className="cv-menu-icon">{isDir ? (open === undefined ? '▸' : '▾') : ' '}</span>
          <span className="cv-menu-label">{entry.name}</span>
        </button>,
      )
      if (isDir && open !== undefined) {
        if (open.loading === true) {
          rows.push(<div key={`${path}:loading`} className="cv-empty" style={{ paddingLeft: `${22 + depth * 14}px` }}>{t('loading')}</div>)
        } else if (open.error !== undefined) {
          rows.push(<div key={`${path}:error`} className="cv-empty" style={{ paddingLeft: `${22 + depth * 14}px` }}>{open.error}</div>)
        } else {
          walk(path, depth + 1)
        }
      }
    }
  }
  walk(menu.parent, 0)
  return <>{rows}</>
}

/**
 * Render one hover payload.
 * @param {object} props - `text`, the normalized Markdown-ish hover string.
 * @returns {object[]} rendered blocks.
 */
export function HoverContent({ text }) {
  const nodes = []
  let key = 0
  /** Render prose blocks: paragraphs, `---` rules, and inline code. */
  const prose = (value) => {
    for (const block of value.split(/\n{2,}/)) {
      const trimmed = block.trim()
      if (trimmed.length === 0) continue
      if (/^-{3,}$/.test(trimmed)) {
        nodes.push(React.createElement('hr', { key: key++ }))
        continue
      }
      const pieces = trimmed.split(/(`[^`]+`)/g)
      nodes.push(React.createElement('p', { key: key++ }, pieces.map((piece, index) => (
        piece.length > 2 && piece.startsWith('`') && piece.endsWith('`')
          ? React.createElement('code', { key: index }, piece.slice(1, -1))
          : piece.replace(/\n/g, ' ')
      ))))
    }
  }
  const fence = /```[\w+-]*\n([\s\S]*?)```/g
  let last = 0
  let match
  while ((match = fence.exec(text)) !== null) {
    if (match.index > last) prose(text.slice(last, match.index))
    nodes.push(React.createElement('pre', { className: 'cv-code', key: key++ }, match[1].replace(/\n$/, '')))
    last = match.index + match[0].length
  }
  if (last < text.length) prose(text.slice(last))
  return nodes
}

/**
 * The floating tip.
 * @param {object} props - `tip` ({ x, y, text, markdown? }).
 * @returns {object} the positioned widget.
 */
export function HoverTip({ tip }) {
  return (
    <div className="cv-tip" style={{ left: `${tip.x}px`, top: `${tip.y}px` }}>
      {tip.markdown === true && typeof tip.text === 'string' ? <HoverContent text={tip.text} /> : tip.text}
    </div>
  )
}

/**
 * The references list shown under the editor.
 * @param {object} props - hits, copy, the open handler, and the close handler.
 * @returns {object} the panel.
 */
export function ReferencesPanel({ refs, t, onOpen, onClose }) {
  return (
    <div className="cv-refs">
      <header>
        <span>{t('references')} ({refs.length})</span>
        <button className="cv-button" onClick={onClose}>{t('close')}</button>
      </header>
      {refs.length === 0
        ? <div className="cv-empty">{t('noReferences')}</div>
        : refs.map((ref, index) => (
          <a
            key={`${ref.filePath}-${ref.line}-${index}`}
            onClick={(event) => { event.preventDefault(); onOpen(ref) }}
            href="#"
          >
            {ref.filePath}:{ref.line}:{ref.character}
          </a>
        ))}
    </div>
  )
}

/**
 * Terminal trigger for the header's right edge, beside the viewer selector.
 * @param {object} props - copy and the open handler.
 * @returns {object} a compact icon button.
 */

/**
 * Wrap one control in the host's tooltip so hover hints match DSH's own.
 * @param {string} label - tooltip text.
 * @param {object} children - the control.
 * @returns {object} the wrapped control (or the bare one when unavailable).
 */
function withTooltip(label, children) {
  const Tooltip = primitives?.Tooltip
  if (Tooltip === undefined) return children
  return <Tooltip label={label} side="bottom" delayMs={400}>{children}</Tooltip>
}

export function TerminalButton({ t, onOpen }) {
  return withTooltip(t('terminal'), (
    <button className="cv-term cv-terminal-btn" title={t('terminal')} aria-label={t('terminal')} onClick={onOpen}>
      {/* 16px canvas, glyph fills most of it — matches host toolbar icon weight. */}
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor"
        strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="1.5" y="2" width="13" height="12" rx="2" />
        <path d="M4.25 5.75 6.75 8l-2.5 2.25" />
        <path d="M8.25 10.25h3.5" />
      </svg>
    </button>
  ))
}

/**
 * Opens the Changes tab: a branch glyph beside the viewer controls.
 * @param {object} props - copy and the open handler.
 * @returns {object} a compact icon button.
 */
export function ChangesButton({ t, onOpen }) {
  return withTooltip(t('changes'), (
    <button className="cv-term cv-changes-btn" title={t('changes')} aria-label={t('changes')} onClick={onOpen}>
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="4.5" cy="3.5" r="1.6" stroke="currentColor" strokeWidth="1.2" />
        <circle cx="4.5" cy="12.5" r="1.6" stroke="currentColor" strokeWidth="1.2" />
        <circle cx="11.5" cy="6.5" r="1.6" stroke="currentColor" strokeWidth="1.2" />
        <path d="M4.5 5.1v5.8M11.5 8.1c0 2.2-2.6 2.6-4.4 3.2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
      </svg>
    </button>
  ))
}

/**
 * Markdown preview/source toggle: an eye button in the preview header.
 * @param {object} props - copy, current value, and the change handler.
 * @returns {object} one icon button; open eye = rendered preview.
 */
export function MarkdownViewMenu({ t, value, onChange }) {
  const preview = value !== 'source'
  const Icon = preview ? primitives?.IconEyeOutlineRegular : primitives?.IconEyeOffOutlineRegular
  // The icon shows the current mode; the tooltip names the action a click performs.
  const action = preview ? t('mdSource') : t('mdPreview')
  return withTooltip(action, (
    <button
      type="button"
      className="cv-md-eye"
      title={action}
      aria-label={action}
      aria-pressed={preview}
      onClick={() => onChange(preview)}
      {...Icon === undefined
        ? { dangerouslySetInnerHTML: { __html: preview ? EYE_SVG : EYE_OFF_SVG } }
        : {}}
    >
      {Icon === undefined ? null : <Icon />}
    </button>
  ))
}
