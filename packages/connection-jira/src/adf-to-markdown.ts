import { adfPlaceholder } from './adf'

// Deeper than any document Jira's editor produces; past it a cyclic or hostile value stops instead of overflowing the stack.
const MAX_DEPTH = 64

type Item = Record<string, unknown>

const INLINE_TYPES = new Set(['text', 'hardBreak', 'mention', 'emoji', 'date', 'status', 'inlineCard', 'mediaInline', 'placeholder', 'inlineExtension'])

const PANEL_LABELS: Record<string, string> = { info: 'Info', note: 'Note', warning: 'Warning', success: 'Success', error: 'Error', tip: 'Tip' }

function isItem(value: unknown): value is Item {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function typeOf(node: unknown): string {
  return isItem(node) && typeof node.type === 'string' ? node.type : ''
}

function childrenOf(node: Item): unknown[] {
  const { content } = node
  if (Array.isArray(content)) return content
  // A malformed node whose content is a bare string still shows that string.
  return typeof content === 'string' ? [content] : []
}

function attrsOf(node: Item): Item {
  return isItem(node.attrs) ? node.attrs : {}
}

function nonEmpty(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function isTextLike(value: unknown): boolean {
  try {
    return typeof value === 'string' || (isItem(value) && typeof value.text === 'string' && !Array.isArray(value.content))
  }
  catch {
    return false
  }
}

function isInline(node: unknown): boolean {
  return typeof node === 'string' || INLINE_TYPES.has(typeOf(node))
}

/**
 * Turns a document Jira returns (a description or a comment body) into readable markdown.
 * Takes any value and never throws: media, embedded cards, extensions and node types it does not know become a visible
 * placeholder such as `[attachment not shown: screenshot.png]`, and a malformed document yields whatever text it holds.
 */
export function adfToMarkdown(document: unknown): string {
  try {
    return tidy(renderRoot(document))
  }
  catch {
    try {
      return tidy(plainText(document, 0))
    }
    catch {
      return ''
    }
  }
}

function tidy(markdown: string): string {
  return markdown.replace(/^\n+/, '').replace(/\s+$/, '')
}

function renderRoot(document: unknown): string {
  if (document === null || document === undefined) return ''
  if (typeof document === 'string') return document
  if (Array.isArray(document)) return blocks(document, 1)
  if (!isItem(document)) return String(document)
  if (document.type === 'doc') return blocks(childrenOf(document), 1)
  if (typeof document.type === 'string') return blocks([document], 1)
  return plainText(document, 0)
}

/** Every text a value holds, for a value too malformed to render; a part that cannot even be read is skipped. */
function plainText(value: unknown, depth: number): string {
  try {
    if (typeof value === 'string') return value
    if (depth > MAX_DEPTH) return ''
    // Text nodes side by side are one run of text; anything else is a block of its own.
    if (Array.isArray(value)) return value.map(item => plainText(item, depth + 1)).filter(Boolean).join(value.every(isTextLike) ? '' : '\n\n')
    if (!isItem(value)) return ''
    const own = typeof value.text === 'string' ? value.text : ''
    const inner = Array.isArray(value.content) ? plainText(value.content, depth + 1) : ''
    return [own, inner].filter(Boolean).join('\n\n')
  }
  catch {
    return ''
  }
}

/** Block nodes, one after another; a run of inline nodes among them is one paragraph. */
function blocks(nodes: unknown[], depth: number, joiner = '\n\n'): string {
  const out: string[] = []
  let run: unknown[] = []
  const flush = () => {
    if (run.length) out.push(paragraph(run, depth))
    run = []
  }
  for (const node of nodes) {
    if (isInline(node)) {
      run.push(node)
      continue
    }
    flush()
    out.push(block(node, depth))
  }
  flush()
  return out.filter(part => part !== '').join(joiner)
}

function block(node: unknown, depth: number): string {
  if (!isItem(node)) return ''
  if (depth > MAX_DEPTH) return adfPlaceholder('deeply nested content')
  const type = typeOf(node)
  const attrs = attrsOf(node)
  const children = childrenOf(node)
  const next = depth + 1
  switch (type) {
    case 'doc':
    case 'layoutSection':
    case 'layoutColumn':
      return blocks(children, next)
    case 'paragraph':
      return paragraph(children, next)
    case 'heading': {
      const text = inline(children, next)
      const level = Math.min(6, Math.max(1, Math.trunc(Number(attrs.level)) || 1))
      return text ? `${'#'.repeat(level)} ${text.replace(/\\\n/g, ' ')}` : ''
    }
    case 'bulletList':
      return list(children, () => '- ', next)
    case 'orderedList': {
      const order = Number(attrs.order)
      const start = Number.isInteger(order) && order >= 0 ? order : 1
      return list(children, index => `${start + index}. `, next)
    }
    case 'listItem':
      return list([node], () => '- ', next)
    case 'taskList':
      return list(children, () => '- ', next, item => (attrsOf(item).state === 'DONE' ? '[x] ' : '[ ] '))
    case 'taskItem':
      return list([node], () => '- ', next, item => (attrsOf(item).state === 'DONE' ? '[x] ' : '[ ] '))
    case 'decisionList':
      return list(children, () => '- ', next, () => 'Decision: ')
    case 'decisionItem':
      return list([node], () => '- ', next, () => 'Decision: ')
    case 'codeBlock':
      return codeBlock(children, attrs)
    case 'blockquote':
      return quote(blocks(children, next))
    case 'panel': {
      const label = PANEL_LABELS[String(attrs.panelType)] ?? 'Panel'
      return quote([`**${label}:**`, blocks(children, next)].filter(Boolean).join('\n\n'))
    }
    case 'rule':
      return '---'
    case 'expand':
    case 'nestedExpand': {
      const title = nonEmpty(attrs.title)
      return [title ? `**${escapeText(title)}**` : '', blocks(children, next)].filter(Boolean).join('\n\n')
    }
    case 'table':
      return table(children, next)
    case 'mediaSingle':
    case 'mediaGroup':
      return blocks(children, next, '\n')
    case 'media':
      return media(attrs)
    case 'caption':
      return paragraph(children, next)
    case 'blockCard':
    case 'embedCard':
      return adfPlaceholder('embedded card', card(attrs))
    case 'extension':
    case 'bodiedExtension':
      return [adfPlaceholder('Jira extension', extension(attrs)), blocks(children, next)].filter(Boolean).join('\n\n')
    default:
      return [adfPlaceholder('unknown Jira content', type || 'a node with no type'), blocks(children, next)].filter(Boolean).join('\n\n')
  }
}

function paragraph(nodes: unknown[], depth: number): string {
  return inline(nodes, depth)
    .split('\n')
    .map(escapeLineStart)
    .join('\n')
}

/** Escapes text at the start of a line that markdown would otherwise read as a heading, list, quote or rule. */
function escapeLineStart(line: string): string {
  const match = /^(\s{0,3})(#{1,6}(?=\s|$)|>|[-+](?=\s|$)|\d{1,9}(?=[.)](?:\s|$))|[=-]+\s*$)/.exec(line)
  if (!match) return line
  const [, indent = '', marker = ''] = match
  // A numbered line keeps its digits and escapes the dot or bracket after them.
  if (/^\d/.test(marker)) return `${indent}${marker}\\${line.slice(indent.length + marker.length)}`
  return `${indent}\\${line.slice(indent.length)}`
}

function list(items: unknown[], marker: (index: number) => string, depth: number, prefix?: (item: Item) => string): string {
  return items
    .map((item, index) => {
      const lead = marker(index)
      const body = listItem(item, depth, prefix)
      const pad = ' '.repeat(lead.length)
      const lines = body.split('\n')
      return lines.map((line, at) => (at === 0 ? `${lead}${line}`.trimEnd() : line === '' ? '' : `${pad}${line}`)).join('\n')
    })
    .join('\n')
}

function listItem(item: unknown, depth: number, prefix?: (item: Item) => string): string {
  if (!isItem(item)) return typeof item === 'string' ? escapeText(item) : ''
  const lead = prefix?.(item) ?? ''
  const children = childrenOf(item)
  if (!['listItem', 'taskItem', 'decisionItem'].includes(typeOf(item))) return `${lead}${block(item, depth)}`
  // Content right after its marker; a nested list follows on the next line so the list stays tight.
  const parts: string[] = []
  let run: unknown[] = []
  const flush = () => {
    if (run.length) parts.push(paragraph(run, depth))
    run = []
  }
  for (const child of children) {
    if (isInline(child)) {
      run.push(child)
      continue
    }
    flush()
    parts.push(block(child, depth + 1))
  }
  flush()
  const kept = parts.filter(part => part !== '')
  let body = ''
  kept.forEach((part, index) => {
    const isList = /^(\s*)([-+*]|\d+[.)])(\s|$)/.test(part) && !/^\\/.test(part)
    body += index === 0 ? part : `${isList ? '\n' : '\n\n'}${part}`
  })
  return `${lead}${body}`
}

function codeBlock(children: unknown[], attrs: Item): string {
  const text = children.map(child => (isItem(child) && typeof child.text === 'string' ? child.text : typeof child === 'string' ? child : '')).join('')
  const fence = '`'.repeat(Math.max(3, longestRun(text, '`') + 1))
  const language = nonEmpty(attrs.language)?.replace(/[\s`]/g, '') ?? ''
  return `${fence}${language}\n${text}${text.endsWith('\n') || text === '' ? '' : '\n'}${fence}`
}

function longestRun(text: string, char: string): number {
  let longest = 0
  let current = 0
  for (const c of text) {
    current = c === char ? current + 1 : 0
    longest = Math.max(longest, current)
  }
  return longest
}

function quote(text: string): string {
  return text
    .split('\n')
    .map(line => (line === '' ? '>' : `> ${line}`))
    .join('\n')
}

function table(rows: unknown[], depth: number): string {
  const grid = rows.filter(isItem).map(row => {
    const cells: string[] = []
    for (const cell of childrenOf(row)) {
      if (!isItem(cell)) continue
      const text = blocks(childrenOf(cell), depth + 1, ' ')
        .replace(/\\\n/g, ' ')
        .replace(/\s*\n+\s*/g, ' ')
        .replace(/\|/g, '\\|')
        .trim()
      cells.push(text)
      const span = Math.trunc(Number(attrsOf(cell).colspan))
      for (let extra = 1; extra < span && extra < 100; extra++) cells.push('')
    }
    return cells
  })
  const width = Math.max(0, ...grid.map(row => row.length))
  if (width === 0) return ''
  const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, index) => cells[index] ?? '').join(' | ')} |`
  const [header = [], ...body] = grid
  return [line(header), `|${' --- |'.repeat(width)}`, ...body.map(line)].join('\n')
}

function media(attrs: Item): string {
  if (attrs.type === 'external') return adfPlaceholder('image', nonEmpty(attrs.alt) ?? nonEmpty(attrs.url))
  return adfPlaceholder('attachment', nonEmpty(attrs.alt) ?? nonEmpty(attrs.fileName) ?? nonEmpty(attrs.__fileName))
}

function card(attrs: Item): string | undefined {
  const data = isItem(attrs.data) ? attrs.data : {}
  return nonEmpty(attrs.url) ?? nonEmpty(data.url) ?? nonEmpty(data.name)
}

function extension(attrs: Item): string | undefined {
  const parameters = isItem(attrs.parameters) ? attrs.parameters : {}
  return nonEmpty(attrs.text) ?? nonEmpty(parameters.title) ?? nonEmpty(attrs.extensionKey)
}

// Inline content ------------------------------------------------------------------------------------------------------

interface Delimited {
  key: string
  open: string
  close: string
}

// Outermost first: a link holds emphasis, strong holds em, em holds strike.
const MARK_RANK: Record<string, number> = { link: 0, strong: 1, em: 2, strike: 3 }

function delimitersOf(marks: unknown): Delimited[] {
  if (!Array.isArray(marks)) return []
  const found = new Map<string, Delimited & { rank: number }>()
  for (const mark of marks) {
    const type = typeOf(mark)
    const rank = MARK_RANK[type]
    if (rank === undefined || found.has(type) || !isItem(mark)) continue
    if (type === 'link') {
      const href = nonEmpty(attrsOf(mark).href)
      if (!href) continue
      found.set(type, { rank, key: `link:${href}`, open: '[', close: `](${linkTarget(href)})` })
      continue
    }
    const delimiter = type === 'strong' ? '**' : type === 'em' ? '*' : '~~'
    found.set(type, { rank, key: type, open: delimiter, close: delimiter })
  }
  return [...found.values()].sort((a, b) => a.rank - b.rank)
}

function hasMark(marks: unknown, type: string): boolean {
  return Array.isArray(marks) && marks.some(mark => typeOf(mark) === type)
}

function linkTarget(href: string): string {
  return href.replace(/[\s()<>]/g, char => encodeURIComponent(char))
}

/** Inline nodes as markdown; emphasis that spans several text nodes opens and closes once. */
function inline(nodes: unknown[], depth: number): string {
  let out = ''
  let open: Delimited[] = []

  const closeFrom = (keep: number) => {
    if (open.length <= keep) return
    // Whitespace and hard breaks stay outside the closing delimiter, which markdown needs to read it as closing.
    const trailing = /(?:\\\n|\s)*$/.exec(out)?.[0] ?? ''
    out = out.slice(0, out.length - trailing.length)
    for (let index = open.length - 1; index >= keep; index--) out += open[index]?.close ?? ''
    out += trailing
    open = open.slice(0, keep)
  }

  const emit = (text: string, wanted: Delimited[] | undefined) => {
    if (text === '') return
    // Whitespace alone, a hard break or no opinion keeps whatever is open.
    if (wanted === undefined || text.trim() === '') {
      out += text
      return
    }
    let keep = 0
    while (keep < open.length && keep < wanted.length && open[keep]?.key === wanted[keep]?.key) keep++
    closeFrom(keep)
    if (wanted.length > keep) {
      const leading = /^\s*/.exec(text)?.[0] ?? ''
      out += leading
      text = text.slice(leading.length)
      for (const mark of wanted.slice(keep)) out += mark.open
      open = [...open, ...wanted.slice(keep)]
    }
    out += text
  }

  for (const node of nodes) {
    if (typeof node === 'string') {
      emit(escapeText(node), [])
      continue
    }
    if (!isItem(node)) continue
    const type = typeOf(node)
    const attrs = attrsOf(node)
    switch (type) {
      case 'text': {
        const raw = typeof node.text === 'string' ? node.text : nonEmpty(node.text) ?? ''
        const text = hasMark(node.marks, 'code') ? codeSpan(raw) : escapeText(raw)
        emit(text, delimitersOf(node.marks))
        break
      }
      case 'hardBreak':
        emit('\\\n', undefined)
        break
      case 'mention': {
        const name = nonEmpty(attrs.text)?.replace(/^@/, '')
        emit(name ? `@${escapeText(name)}` : adfPlaceholder('mention', nonEmpty(attrs.id)), [])
        break
      }
      case 'emoji':
        emit(nonEmpty(attrs.text) ?? nonEmpty(attrs.shortName) ?? adfPlaceholder('emoji'), [])
        break
      case 'date':
        emit(date(attrs.timestamp), [])
        break
      case 'status': {
        const text = nonEmpty(attrs.text)
        emit(text ? codeSpan(text) : adfPlaceholder('status'), [])
        break
      }
      case 'inlineCard': {
        const url = card(attrs)
        emit(url && /^https?:\/\/[^\s<>]+$/.test(url) ? `<${url}>` : adfPlaceholder('card', url), [])
        break
      }
      case 'mediaInline':
        emit(media(attrs), [])
        break
      case 'placeholder': {
        const text = nonEmpty(attrs.text)
        if (text) emit(escapeText(text), [])
        break
      }
      case 'inlineExtension':
        emit(adfPlaceholder('Jira extension', extension(attrs)), [])
        break
      default: {
        if (depth > MAX_DEPTH) {
          emit(adfPlaceholder('deeply nested content'), [])
          break
        }
        const children = childrenOf(node)
        const inner = children.every(isInline) ? inline(children, depth + 1) : plainText(children, depth + 1).replace(/\s+/g, ' ')
        emit([adfPlaceholder('unknown Jira content', type || 'a node with no type'), inner].filter(Boolean).join(' '), [])
      }
    }
  }
  closeFrom(0)
  // A hard break with nothing after it would leave a stray backslash.
  return out.replace(/(\\\n)+$/, '')
}

function codeSpan(text: string): string {
  if (text === '') return ''
  const ticks = '`'.repeat(longestRun(text, '`') + 1)
  const pad = /^[`\s]|[`\s]$/.test(text) ? ' ' : ''
  return `${ticks}${pad}${text}${pad}${ticks}`
}

function date(timestamp: unknown): string {
  const time = new Date(Number(timestamp))
  return Number.isNaN(time.getTime()) ? adfPlaceholder('date') : time.toISOString().slice(0, 10)
}

/** Escapes what markdown would read as formatting inside a line of plain text. */
function escapeText(text: string): string {
  return text
    .replace(/[\\`*~[\]]/g, char => `\\${char}`)
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\_')
    .replace(/<(?=[A-Za-z/!?])/g, '\\<')
    .replace(/&(?=#?\w+;)/g, '\\&')
}
