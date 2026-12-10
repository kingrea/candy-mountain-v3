import { Marked, type Token, type Tokens } from 'marked'
import type { AdfDocument, AdfMark, AdfNode } from './adf'

// An instance of its own, so a `marked.use()` elsewhere in the process cannot change how markdown is read here.
const parser = new Marked({ gfm: true })

/** Where a block lands: Jira allows fewer kinds of block inside a quote or a list item than at the top. */
type Place = 'doc' | 'quote' | 'item'

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

/**
 * Turns markdown written by a person or an agent into a version 1 Atlassian Document Format document Jira accepts:
 * paragraphs, headings, bullet and numbered lists, code blocks, quotes, rules, and bold, italic, strikethrough, inline
 * code and links inside them. Anything else (tables, images, HTML) is sent as its markdown source in plain text.
 * A single line break inside a paragraph is a space, as in markdown; a hard break (a trailing backslash or two spaces)
 * stays a line break. Empty markdown gives a document with no content. Never throws.
 */
export function markdownToAdf(markdown: string): AdfDocument {
  const source = (typeof markdown === 'string' ? markdown : String(markdown ?? '')).replace(/\r\n?/g, '\n')
  try {
    return { type: 'doc', version: 1, content: blocks(parser.lexer(source), 'doc') }
  }
  catch {
    return { type: 'doc', version: 1, content: source.trim() === '' ? [] : [plainParagraph(source.trim())] }
  }
}

function blocks(tokens: readonly Token[], place: Place): AdfNode[] {
  return tokens.flatMap(token => block(token, place))
}

function block(token: Token, place: Place): AdfNode[] {
  switch (token.type) {
    case 'space':
    case 'def':
      return []
    case 'paragraph':
      return [paragraph(inline((token as Tokens.Paragraph).tokens, []))]
    case 'text': {
      // Text straight inside a tight list item.
      const text = token as Tokens.Text
      return [paragraph(text.tokens ? inline(text.tokens, []) : textNodes(text.text, []))]
    }
    case 'heading': {
      const heading = token as Tokens.Heading
      // A quote or list item holds no headings, so there it is a bold paragraph.
      if (place !== 'doc') return [paragraph(inline(heading.tokens, [{ type: 'strong' }]))]
      const level = Math.min(6, Math.max(1, heading.depth))
      return [{ type: 'heading', attrs: { level }, content: inline(heading.tokens, []) }]
    }
    case 'code': {
      const code = token as Tokens.Code
      const language = code.lang?.trim().split(/\s+/)[0]
      return [{ type: 'codeBlock', ...(language ? { attrs: { language } } : {}), content: code.text ? [{ type: 'text', text: code.text }] : [] }]
    }
    case 'blockquote': {
      const inner = blocks((token as Tokens.Blockquote).tokens, place === 'doc' ? 'quote' : place)
      // A quote holds no quote and a list item no quote, so a nested one gives up its border and keeps its content.
      if (place !== 'doc') return inner
      return [{ type: 'blockquote', content: inner.length ? inner : [paragraph([])] }]
    }
    case 'list':
      return [list(token as Tokens.List)]
    case 'hr':
      return place === 'doc' ? [{ type: 'rule' }] : [plainParagraph(token.raw.trim())]
    default:
      // Tables, HTML and anything a later markdown adds go to Jira as the text that was written.
      return token.raw.trim() === '' ? [] : [plainParagraph(token.raw.trim())]
  }
}

function list(token: Tokens.List): AdfNode {
  const start = typeof token.start === 'number' ? token.start : 1
  const items = token.items.map(listItem)
  if (!token.ordered) return { type: 'bulletList', content: items }
  return { type: 'orderedList', ...(start !== 1 && start >= 0 ? { attrs: { order: start } } : {}), content: items }
}

function listItem(item: Tokens.ListItem): AdfNode {
  const content = blocks(item.tokens.filter(token => token.type !== 'checkbox'), 'item')
  // Jira wants a paragraph or code block first in an item.
  const [first] = content
  if (!first || (first.type !== 'paragraph' && first.type !== 'codeBlock')) content.unshift(paragraph([]))
  // A task list item is not part of what is written to Jira, so it keeps its box as text.
  if (item.task) {
    const [lead] = content
    if (lead?.type === 'paragraph') lead.content = merge([{ type: 'text', text: item.checked ? '[x] ' : '[ ] ' }, ...(lead.content ?? [])])
  }
  return { type: 'listItem', content }
}

function paragraph(content: AdfNode[]): AdfNode {
  return { type: 'paragraph', content: merge(content) }
}

/** Text as it was written, its lines kept apart by hard breaks. */
function plainParagraph(text: string): AdfNode {
  const content: AdfNode[] = []
  text.split('\n').forEach((line, index) => {
    if (index > 0) content.push({ type: 'hardBreak' })
    if (line !== '') content.push({ type: 'text', text: line })
  })
  return paragraph(content)
}

function inline(tokens: readonly Token[] | undefined, marks: AdfMark[]): AdfNode[] {
  return merge((tokens ?? []).flatMap(token => inlineToken(token, marks)))
}

function inlineToken(token: Token, marks: AdfMark[]): AdfNode[] {
  switch (token.type) {
    case 'text': {
      const text = token as Tokens.Text
      return text.tokens ? inline(text.tokens, marks) : textNodes(decodeEntities(text.text).replace(/[ \t]*\n[ \t]*/g, ' '), marks)
    }
    case 'escape':
      return textNodes((token as Tokens.Escape).text, marks)
    case 'strong':
      return inline((token as Tokens.Strong).tokens, withMark(marks, { type: 'strong' }))
    case 'em':
      return inline((token as Tokens.Em).tokens, withMark(marks, { type: 'em' }))
    case 'del':
      return inline((token as Tokens.Del).tokens, withMark(marks, { type: 'strike' }))
    case 'codespan': {
      // Jira's code mark sits only beside a link.
      const code = [{ type: 'code' }, ...marks.filter(mark => mark.type === 'link')]
      return textNodes((token as Tokens.Codespan).text.replace(/\n/g, ' '), code)
    }
    case 'link': {
      const link = token as Tokens.Link
      const href = link.href.trim()
      return inline(link.tokens, href ? withMark(marks, { type: 'link', attrs: { href } }) : marks)
    }
    case 'br':
      return [{ type: 'hardBreak' }]
    default:
      // Images and inline HTML go to Jira as the text that was written.
      return textNodes(token.raw, marks)
  }
}

function withMark(marks: AdfMark[], mark: AdfMark): AdfMark[] {
  if (marks.some(existing => existing.type === mark.type)) return marks
  // Text already marked as code keeps only the link beside it.
  if (marks.some(existing => existing.type === 'code') && mark.type !== 'link') return marks
  return [...marks, mark]
}

function textNodes(text: string, marks: AdfMark[]): AdfNode[] {
  if (text === '') return []
  return [marks.length ? { type: 'text', text, marks } : { type: 'text', text }]
}

/** Joins neighbouring text with the same marks, since Jira's editor would. */
function merge(nodes: AdfNode[]): AdfNode[] {
  const out: AdfNode[] = []
  for (const node of nodes) {
    const last = out[out.length - 1]
    if (last?.type === 'text' && node.type === 'text' && sameMarks(last.marks, node.marks)) {
      out[out.length - 1] = { ...last, text: `${last.text ?? ''}${node.text ?? ''}` }
      continue
    }
    if (node.type === 'text' && !node.text) continue
    out.push(node)
  }
  return out
}

function sameMarks(a: AdfMark[] = [], b: AdfMark[] = []): boolean {
  const key = (marks: AdfMark[]) => JSON.stringify(marks.map(mark => [mark.type, mark.attrs?.href ?? null]).sort())
  return key(a) === key(b)
}

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    }
    return ENTITIES[name.toLowerCase()] ?? whole
  })
}
