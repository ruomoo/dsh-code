/**
 * Minimal Markdown → HTML for the preview body.
 *
 * The rendered HTML is untrusted input: it comes from a file, so it is sanitized
 * with an allow-list before it reaches `dangerouslySetInnerHTML`.
 */
import { Marked } from 'marked'

const marked = new Marked({ gfm: true, breaks: false })

/** Tags and attributes the preview may keep. */
const ALLOWED_TAGS = new Set([
  'a', 'blockquote', 'br', 'code', 'del', 'details', 'div', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'hr', 'img', 'input', 'kbd', 'li', 'ol', 'p', 'pre', 's', 'span', 'strong', 'sub', 'summary',
  'sup', 'table', 'tbody', 'td', 'th', 'thead', 'tr', 'ul',
])
const ALLOWED_ATTRS = new Set(['alt', 'checked', 'class', 'disabled', 'href', 'id', 'lang', 'src', 'start', 'title', 'type'])

/** Remove every dangerous node and attribute from a parsed fragment. */
function sanitize(root) {
  for (const node of [...root.querySelectorAll('*')]) {
    if (!ALLOWED_TAGS.has(node.tagName.toLowerCase())) {
      node.replaceWith(...node.childNodes)
      continue
    }
    for (const attr of [...node.attributes]) {
      const name = attr.name.toLowerCase()
      const value = attr.value.trim().toLowerCase()
      const unsafe = !ALLOWED_ATTRS.has(name)
        || name.startsWith('on')
        || ((name === 'href' || name === 'src') && value.startsWith('javascript:'))
      if (unsafe) node.removeAttribute(attr.name)
    }
    // Links must not reach out of the app window unexpectedly.
    if (node.tagName.toLowerCase() === 'a' && node.hasAttribute('href')) {
      node.setAttribute('target', '_blank')
      node.setAttribute('rel', 'noreferrer noopener')
    }
  }
}

/**
 * Render one Markdown document to sanitized HTML.
 * @param {string} text - Markdown source.
 * @returns {string} safe HTML.
 */
export function renderMarkdown(text) {
  const html = marked.parse(text ?? '')
  const holder = document.createElement('div')
  holder.innerHTML = html
  sanitize(holder)
  return holder.innerHTML
}

/**
 * Collect heading titles for the outline menu.
 * @param {string} text - Markdown source.
 * @returns {{ line: number, column: number, title: string, level: number }[]} headings.
 */
export function markdownOutline(text) {
  const headings = []
  const lines = (text ?? '').split('\n')
  let fence = null
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const fenceMatch = /^\s*(```|~~~)/.exec(line)
    if (fenceMatch !== null) {
      fence = fence === null ? fenceMatch[1] : (fence === fenceMatch[1] ? null : fence)
      continue
    }
    if (fence !== null) continue
    const match = /^(#{1,6})\s+(.*)$/.exec(line)
    if (match === null) continue
    headings.push({
      line: index + 1,
      column: line.indexOf(match[2]) + 1,
      title: match[2].replace(/\s*#+\s*$/, '').trim(),
      level: match[1].length,
    })
  }
  return headings
}
