import { describe, expect, it } from 'vitest'
import type { AdfDocument, AdfNode } from './adf'
import { adfToMarkdown } from './adf-to-markdown'
import { markdownToAdf } from './markdown-to-adf'

// The part of Jira's document schema the writing side produces: which nodes may hold which, and which marks go together.
const BLOCK_CHILDREN: Record<string, string[]> = {
  doc: ['paragraph', 'heading', 'bulletList', 'orderedList', 'codeBlock', 'blockquote', 'rule'],
  blockquote: ['paragraph', 'bulletList', 'orderedList', 'codeBlock'],
  bulletList: ['listItem'],
  orderedList: ['listItem'],
  listItem: ['paragraph', 'bulletList', 'orderedList', 'codeBlock'],
}
const INLINE_PARENTS = new Set(['paragraph', 'heading'])
const MARKS = new Set(['strong', 'em', 'strike', 'code', 'link'])

/** Every way the document breaks Jira's schema; empty when Jira accepts it. */
function schemaErrors(document: AdfDocument): string[] {
  const errors: string[] = []
  if (document.type !== 'doc' || document.version !== 1) errors.push('not a version 1 doc')
  const visit = (node: AdfNode, path: string) => {
    const content = node.content ?? []
    if (node.type === 'rule') {
      if (node.content) errors.push(`${path}: a rule holds nothing`)
      return
    }
    if (node.type === 'heading') {
      const level = node.attrs?.level
      if (typeof level !== 'number' || level < 1 || level > 6) errors.push(`${path}: heading level ${String(level)}`)
    }
    if (node.type === 'orderedList' && node.attrs && (typeof node.attrs.order !== 'number' || node.attrs.order < 0)) errors.push(`${path}: order ${String(node.attrs.order)}`)
    if (node.type === 'codeBlock') {
      if (node.attrs && typeof node.attrs.language !== 'string') errors.push(`${path}: language`)
      content.forEach((child, index) => {
        if (child.type !== 'text' || !child.text || child.marks) errors.push(`${path}/${index}: a code block holds unmarked text only`)
      })
      return
    }
    if (INLINE_PARENTS.has(node.type)) {
      if (!Array.isArray(node.content)) errors.push(`${path}: no content array`)
      content.forEach((child, index) => {
        const at = `${path}/${index}`
        if (child.type === 'hardBreak') return
        if (child.type !== 'text') return errors.push(`${at}: ${child.type} inside ${node.type}`)
        if (typeof child.text !== 'string' || child.text === '') errors.push(`${at}: empty text`)
        const types = (child.marks ?? []).map(mark => mark.type)
        if (child.marks && child.marks.length === 0) errors.push(`${at}: an empty marks array`)
        if (new Set(types).size !== types.length) errors.push(`${at}: a mark twice`)
        for (const mark of child.marks ?? []) {
          if (!MARKS.has(mark.type)) errors.push(`${at}: mark ${mark.type}`)
          if (mark.type === 'link' && (typeof mark.attrs?.href !== 'string' || mark.attrs.href === '')) errors.push(`${at}: a link with no href`)
        }
        if (types.includes('code') && types.some(type => type !== 'code' && type !== 'link')) errors.push(`${at}: code with ${types.join(', ')}`)
      })
      return
    }
    const allowed = BLOCK_CHILDREN[node.type]
    if (!allowed) return errors.push(`${path}: unknown node ${node.type}`)
    if (node.type !== 'doc' && content.length === 0) errors.push(`${path}: an empty ${node.type}`)
    if (node.type === 'listItem' && content[0] && !['paragraph', 'codeBlock'].includes(content[0].type)) errors.push(`${path}: a list item starting with ${content[0].type}`)
    content.forEach((child, index) => {
      if (!allowed.includes(child.type)) errors.push(`${path}/${index}: ${child.type} inside ${node.type}`)
      visit(child, `${path}/${index}`)
    })
  }
  visit(document as AdfNode, 'doc')
  return errors
}

const valid = (markdown: string) => {
  const document = markdownToAdf(markdown)
  expect(schemaErrors(document)).toEqual([])
  return document
}

const p = (...content: AdfNode[]): AdfNode => ({ type: 'paragraph', content })
const text = (value: string, ...marks: AdfNode['marks'] & object): AdfNode => ({ type: 'text', text: value, ...(marks.length ? { marks } : {}) })

describe('markdownToAdf', () => {
  it('turns paragraphs and headings into a version 1 doc', () => {
    expect(valid('# Title\n\nFirst paragraph.\n\n### Smaller\n\nSecond paragraph.')).toEqual({
      type: 'doc',
      version: 1,
      content: [
        { type: 'heading', attrs: { level: 1 }, content: [text('Title')] },
        p(text('First paragraph.')),
        { type: 'heading', attrs: { level: 3 }, content: [text('Smaller')] },
        p(text('Second paragraph.')),
      ],
    })
  })

  it('marks bold, italic, strikethrough, inline code and links', () => {
    expect(valid('Plain **bold** *italic* _also_ ~~gone~~ `code` [docs](https://example.com/docs) <https://auto.example>').content).toEqual([p(
      text('Plain '),
      text('bold', { type: 'strong' }),
      text(' '),
      text('italic', { type: 'em' }),
      text(' '),
      text('also', { type: 'em' }),
      text(' '),
      text('gone', { type: 'strike' }),
      text(' '),
      text('code', { type: 'code' }),
      text(' '),
      text('docs', { type: 'link', attrs: { href: 'https://example.com/docs' } }),
      text(' '),
      text('https://auto.example', { type: 'link', attrs: { href: 'https://auto.example' } }),
    )])
  })

  it('nests marks and keeps code beside a link only', () => {
    expect(valid('**bold *both***, [**strong link** and `code link`](https://x.example), **`code in bold`**').content).toEqual([p(
      text('bold ', { type: 'strong' }),
      text('both', { type: 'strong' }, { type: 'em' }),
      text(', '),
      text('strong link', { type: 'link', attrs: { href: 'https://x.example' } }, { type: 'strong' }),
      text(' and ', { type: 'link', attrs: { href: 'https://x.example' } }),
      text('code link', { type: 'code' }, { type: 'link', attrs: { href: 'https://x.example' } }),
      text(', '),
      text('code in bold', { type: 'code' }),
    )])
  })

  it('reads escapes and entities as the characters they stand for', () => {
    expect(valid('\\*not em\\* &amp; &lt;tag&gt; &#169;').content).toEqual([p(text('*not em* & <tag> ©'))])
  })

  it('makes a soft line break a space and a hard break a line break', () => {
    expect(valid('one\ntwo\\\nthree  \nfour').content).toEqual([p(text('one two'), { type: 'hardBreak' }, text('three'), { type: 'hardBreak' }, text('four'))])
  })

  it('turns bullet, numbered and nested lists into lists', () => {
    expect(valid('- one\n- two\n  - two a\n\n3. three\n4. four').content).toEqual([
      { type: 'bulletList', content: [
        { type: 'listItem', content: [p(text('one'))] },
        { type: 'listItem', content: [p(text('two')), { type: 'bulletList', content: [{ type: 'listItem', content: [p(text('two a'))] }] }] },
      ] },
      { type: 'orderedList', attrs: { order: 3 }, content: [
        { type: 'listItem', content: [p(text('three'))] },
        { type: 'listItem', content: [p(text('four'))] },
      ] },
    ])
    expect(valid('1. first').content[0]).toEqual({ type: 'orderedList', content: [{ type: 'listItem', content: [p(text('first'))] }] })
  })

  it('turns fenced and indented code into code blocks with their language', () => {
    expect(valid('```ts title="x"\nconst a = 1\n  **not bold**\n```\n\n    indented').content).toEqual([
      { type: 'codeBlock', attrs: { language: 'ts' }, content: [text('const a = 1\n  **not bold**')] },
      { type: 'codeBlock', content: [text('indented')] },
    ])
    expect(valid('```\n```').content).toEqual([{ type: 'codeBlock', content: [] }])
  })

  it('turns quotes and rules into their nodes', () => {
    expect(valid('> quoted *text*\n\n---').content).toEqual([
      { type: 'blockquote', content: [p(text('quoted '), text('text', { type: 'em' }))] },
      { type: 'rule' },
    ])
  })

  it('reshapes what Jira does not allow where it was written', () => {
    const document = valid([
      '> # heading in a quote',
      '> > nested quote',
      '',
      '- # heading in an item',
      '- > quote in an item',
      '- ***',
      '-',
      '- - list first',
      '- [ ] a task',
      '- [x] done',
    ].join('\n'))
    expect(document.content[0]).toEqual({ type: 'blockquote', content: [p(text('heading in a quote', { type: 'strong' })), p(text('nested quote'))] })
    const items = document.content[1]?.content?.map(item => item.content)
    expect(items).toEqual([
      [p(text('heading in an item', { type: 'strong' }))],
      [p(text('quote in an item'))],
      [p(text('***'))],
      [p()],
      [p(), { type: 'bulletList', content: [{ type: 'listItem', content: [p(text('list first'))] }] }],
      [p(text('[ ] a task'))],
      [p(text('[x] done'))],
    ])
  })

  it('sends tables, images and HTML as the text that was written', () => {
    expect(valid('| a | b |\n|---|---|\n| 1 | 2 |\n\n![diagram](https://x.example/d.png) <b>bold?</b>\n\n<div>\nblock\n</div>').content).toEqual([
      p(text('| a | b |'), { type: 'hardBreak' }, text('|---|---|'), { type: 'hardBreak' }, text('| 1 | 2 |')),
      p(text('![diagram](https://x.example/d.png) <b>bold?</b>')),
      p(text('<div>'), { type: 'hardBreak' }, text('block'), { type: 'hardBreak' }, text('</div>')),
    ])
  })

  it('gives an empty doc for empty markdown', () => {
    expect(valid('')).toEqual({ type: 'doc', version: 1, content: [] })
    expect(valid('  \n\n ')).toEqual({ type: 'doc', version: 1, content: [] })
  })

  it('always produces a document Jira accepts', () => {
    const samples = [
      '***', '**', '`', '[]()', '[x]()', '[a](<>)', '* * *', '# ', '#', '>', '> ', '-', '1.', '```', '~~~\n~~~', '\\', '&', '&#0;', '&#xFFFFFFF;',
      '**bold `code` [link](u)**', '*a **b** c*', '[`a` **b**](https://x)', '- a\n\n  ```\n  b\n  ```\n- > c\n  > # d',
      '1. a\n   1. b\n      1. c\n         > e', '<!-- comment -->', 'a\n===\n\nb\n---', '| a |\n|---|\n| `x` |', '[ref][1]\n\n[1]: https://x.example',
      'line  \n', 'text\\', '<https://x.example>', 'www.example.com', 'mail me@example.com', '0. zero', '- [ ]', '\u0000\u0001', '\r\n# crlf\r\n',
    ]
    for (const sample of samples) {
      const document = markdownToAdf(sample)
      expect({ sample, errors: schemaErrors(document) }).toEqual({ sample, errors: [] })
    }
  })

  it('never throws on input that is not a string', () => {
    expect(markdownToAdf(undefined as unknown as string)).toEqual({ type: 'doc', version: 1, content: [] })
    expect(schemaErrors(markdownToAdf(42 as unknown as string))).toEqual([])
  })

  it('reads back as the markdown it came from', () => {
    const markdown = [
      '## Steps',
      'Run **all** the *tests* with `pnpm test`, see [the docs](https://example.com/docs).',
      '- one\n- two\n  - two a',
      '3. three\n4. four',
      '> quoted',
      '```ts\nconst a = 1\n```',
      '---',
    ].join('\n\n')
    expect(adfToMarkdown(markdownToAdf(markdown))).toBe(markdown)
  })
})
