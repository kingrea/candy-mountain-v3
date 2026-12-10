import { describe, expect, it } from 'vitest'
import type { AdfNode } from './adf'
import { adfToMarkdown } from './adf-to-markdown'

const doc = (...content: unknown[]) => ({ type: 'doc', version: 1, content })
const p = (...content: unknown[]) => ({ type: 'paragraph', content })
const text = (value: string, ...marks: (string | { type: string, attrs: Record<string, unknown> })[]): AdfNode => ({
  type: 'text',
  text: value,
  ...(marks.length ? { marks: marks.map(mark => (typeof mark === 'string' ? { type: mark } : mark)) } : {}),
})
const li = (...content: unknown[]) => ({ type: 'listItem', content })
const link = (href: string) => ({ type: 'link', attrs: { href } })

describe('adfToMarkdown', () => {
  it('turns paragraphs and headings into markdown blocks', () => {
    expect(adfToMarkdown(doc(
      { type: 'heading', attrs: { level: 2 }, content: [text('Steps to reproduce')] },
      p(text('First paragraph.')),
      p(text('Second paragraph.')),
    ))).toBe('## Steps to reproduce\n\nFirst paragraph.\n\nSecond paragraph.')
  })

  it('shows bold, italic, strikethrough, inline code and links', () => {
    expect(adfToMarkdown(doc(p(
      text('Plain, '),
      text('bold', 'strong'),
      text(', '),
      text('italic', 'em'),
      text(', '),
      text('gone', 'strike'),
      text(', '),
      text('npm test', 'code'),
      text(' and '),
      text('the docs', link('https://example.com/docs')),
      text('.'),
    )))).toBe('Plain, **bold**, *italic*, ~~gone~~, `npm test` and [the docs](https://example.com/docs).')
  })

  it('opens emphasis once across text nodes and keeps whitespace outside it', () => {
    expect(adfToMarkdown(doc(p(
      text('very ', 'strong'),
      text('important', 'strong', 'em'),
      text(' note', 'strong'),
      text(' then '),
      text('spaced ', 'em'),
      text('out'),
    )))).toBe('**very *important* note** then *spaced* out')
  })

  it('keeps code that holds backticks readable', () => {
    expect(adfToMarkdown(doc(p(text('a `tick`', 'code'))))).toBe('`` a `tick` ``')
  })

  it('escapes text that markdown would read as formatting', () => {
    expect(adfToMarkdown(doc(
      p(text('2 * 3 = 6, [not a link], _under_ snake_case')),
      p(text('# not a heading')),
      p(text('- not a list')),
      p(text('1. not a list either')),
    ))).toBe('2 \\* 3 = 6, \\[not a link\\], \\_under\\_ snake_case\n\n\\# not a heading\n\n\\- not a list\n\n1\\. not a list either')
  })

  it('turns hard breaks into markdown line breaks', () => {
    expect(adfToMarkdown(doc(p(text('line one'), { type: 'hardBreak' }, text('line two'), { type: 'hardBreak' })))).toBe('line one\\\nline two')
  })

  it('moves a hard break out of emphasis that ends with it', () => {
    expect(adfToMarkdown(doc(p(text('bold', 'strong'), { type: 'hardBreak' }, text('plain'))))).toBe('**bold**\\\nplain')
  })

  it('turns bullet, numbered and nested lists into markdown lists', () => {
    expect(adfToMarkdown(doc(
      { type: 'bulletList', content: [
        li(p(text('one'))),
        li(p(text('two')), { type: 'bulletList', content: [li(p(text('two a'))), li(p(text('two b')))] }),
      ] },
      { type: 'orderedList', attrs: { order: 3 }, content: [li(p(text('third'))), li(p(text('fourth')))] },
    ))).toBe('- one\n- two\n  - two a\n  - two b\n\n3. third\n4. fourth')
  })

  it('indents further blocks of a list item under it', () => {
    expect(adfToMarkdown(doc({ type: 'orderedList', content: [
      li(p(text('Run it:')), { type: 'codeBlock', attrs: { language: 'sh' }, content: [text('pnpm test')] }),
    ] }))).toBe('1. Run it:\n\n   ```sh\n   pnpm test\n   ```')
  })

  it('turns task and decision lists into lists that say their state', () => {
    expect(adfToMarkdown(doc(
      { type: 'taskList', attrs: { localId: 'a' }, content: [
        { type: 'taskItem', attrs: { localId: 'b', state: 'DONE' }, content: [text('write it')] },
        { type: 'taskItem', attrs: { localId: 'c', state: 'TODO' }, content: [text('ship it')] },
      ] },
      { type: 'decisionList', attrs: { localId: 'd' }, content: [{ type: 'decisionItem', attrs: { state: 'DECIDED' }, content: [text('use ADF')] }] },
    ))).toBe('- [x] write it\n- [ ] ship it\n\n- Decision: use ADF')
  })

  it('turns code blocks into fenced code with their language, untouched', () => {
    expect(adfToMarkdown(doc({ type: 'codeBlock', attrs: { language: 'ts' }, content: [text('const a = b * 2\n// **not bold**')] })))
      .toBe('```ts\nconst a = b * 2\n// **not bold**\n```')
    expect(adfToMarkdown(doc({ type: 'codeBlock', content: [text('a fence ``` inside')] }))).toBe('````\na fence ``` inside\n````')
  })

  it('turns quotes and panels into markdown quotes', () => {
    expect(adfToMarkdown(doc(
      { type: 'blockquote', content: [p(text('quoted')), p(text('more'))] },
      { type: 'panel', attrs: { panelType: 'warning' }, content: [p(text('Careful.'))] },
    ))).toBe('> quoted\n>\n> more\n\n> **Warning:**\n>\n> Careful.')
  })

  it('shows a mention as the person\'s name', () => {
    expect(adfToMarkdown(doc(p(
      text('Thanks '),
      { type: 'mention', attrs: { id: '5b10a2844c20165700ede21g', text: '@Jack Sumner', accessLevel: '' } },
      text(', and '),
      { type: 'mention', attrs: { id: '5b10ac8d82e05b22cc7d4ef5', text: 'Ada Lovelace' } },
    )))).toBe('Thanks @Jack Sumner, and @Ada Lovelace')
  })

  it('shows emoji, dates, statuses, rules and inline cards', () => {
    expect(adfToMarkdown(doc(
      p(
        { type: 'emoji', attrs: { shortName: ':smile:', text: '😄' } },
        text(' due '),
        { type: 'date', attrs: { timestamp: '1767225600000' } },
        text(' is '),
        { type: 'status', attrs: { text: 'IN PROGRESS', color: 'blue' } },
        text(' see '),
        { type: 'inlineCard', attrs: { url: 'https://example.atlassian.net/browse/CM-1' } },
      ),
      { type: 'rule' },
    ))).toBe('😄 due 2026-01-01 is `IN PROGRESS` see <https://example.atlassian.net/browse/CM-1>\n\n---')
  })

  it('turns a table into a markdown table', () => {
    const cell = (type: string, value: string, attrs?: Record<string, unknown>) => ({ type, ...(attrs ? { attrs } : {}), content: [p(text(value))] })
    expect(adfToMarkdown(doc({ type: 'table', content: [
      { type: 'tableRow', content: [cell('tableHeader', 'Key'), cell('tableHeader', 'Summary')] },
      { type: 'tableRow', content: [cell('tableCell', 'CM-1'), cell('tableCell', 'a | b')] },
      { type: 'tableRow', content: [cell('tableCell', 'both', { colspan: 2 })] },
    ] }))).toBe('| Key | Summary |\n| --- | --- |\n| CM-1 | a \\| b |\n| both |  |')
  })

  it('names media and embedded cards with a placeholder instead of dropping them', () => {
    expect(adfToMarkdown(doc(
      { type: 'mediaSingle', attrs: { layout: 'center' }, content: [{ type: 'media', attrs: { type: 'file', id: 'abc', collection: 'x', alt: 'screenshot.png' } }] },
      { type: 'mediaGroup', content: [{ type: 'media', attrs: { type: 'file', id: 'def', collection: 'x' } }] },
      { type: 'blockCard', attrs: { url: 'https://example.com/design' } },
      { type: 'extension', attrs: { extensionType: 'com.atlassian.confluence.macro.core', extensionKey: 'jira-chart' } },
      p(text('inline '), { type: 'mediaInline', attrs: { type: 'file', id: 'ghi', alt: 'log.txt' } }),
    ))).toBe([
      '[attachment not shown: screenshot.png]',
      '[attachment not shown]',
      '[embedded card not shown: https://example.com/design]',
      '[Jira extension not shown: jira-chart]',
      'inline [attachment not shown: log.txt]',
    ].join('\n\n'))
  })

  it('names an unknown node type with a placeholder and keeps any text inside it', () => {
    expect(adfToMarkdown(doc(
      { type: 'someFutureBlock', content: [p(text('inner text'))] },
      { type: 'anotherOne' },
      p(text('before '), { type: 'someFutureInline', content: [text('kept')] }, text(' after')),
    ))).toBe('[unknown Jira content not shown: someFutureBlock]\n\ninner text\n\n[unknown Jira content not shown: anotherOne]\n\nbefore [unknown Jira content not shown: someFutureInline] kept after')
  })

  it('shows expands with their title and layouts as their content', () => {
    expect(adfToMarkdown(doc(
      { type: 'expand', attrs: { title: 'Details' }, content: [p(text('hidden'))] },
      { type: 'layoutSection', content: [{ type: 'layoutColumn', attrs: { width: 50 }, content: [p(text('left'))] }, { type: 'layoutColumn', attrs: { width: 50 }, content: [p(text('right'))] }] },
    ))).toBe('**Details**\n\nhidden\n\nleft\n\nright')
  })

  describe('with a malformed document', () => {
    const cases: [string, unknown][] = [
      ['null', null],
      ['undefined', undefined],
      ['a number', 42],
      ['an empty object', {}],
      ['a doc with no content', { type: 'doc' }],
      ['a doc whose content is not an array', { type: 'doc', content: { type: 'paragraph' } }],
      ['nodes that are not objects', doc(null, 7, [p(text('x'))], 'loose string')],
      ['a text node with no text', doc(p({ type: 'text' }, { type: 'text', text: 5 }, { type: 'text', text: 'ok', marks: 'bold' }))],
      ['marks that are not objects', doc(p({ type: 'text', text: 'ok', marks: [null, 3, { type: 'link' }, { type: 'link', attrs: { href: 9 } }] }))],
      ['bad attributes', doc({ type: 'heading', attrs: 'two', content: [text('h')] }, { type: 'orderedList', attrs: { order: -4 }, content: [null, li()] }, { type: 'date', attrs: { timestamp: 'never' } })],
      ['a list whose items are not list items', doc({ type: 'bulletList', content: [p(text('stray')), 'text'] })],
      ['a table with no rows', doc({ type: 'table', content: [{ type: 'tableRow' }] })],
    ]

    it.each(cases)('returns text for %s instead of throwing', (_, document) => {
      expect(typeof adfToMarkdown(document)).toBe('string')
    })

    it('keeps the text it can find', () => {
      expect(adfToMarkdown(doc(null, p({ type: 'text', text: 'ok', marks: 'bold' }), 'loose string'))).toBe('ok\n\nloose string')
      expect(adfToMarkdown({ content: [{ text: 'no types at all' }] })).toBe('no types at all')
      expect(adfToMarkdown('already a string')).toBe('already a string')
      expect(adfToMarkdown(doc(p({ type: 'text', text: 'ok', marks: [null, { type: 'link' }] })))).toBe('ok')
    })

    it('stops at a document that contains itself', () => {
      const cyclic: Record<string, unknown> = { type: 'blockquote', content: [] }
      ;(cyclic.content as unknown[]).push(cyclic)
      expect(adfToMarkdown(doc(cyclic))).toContain('[deeply nested content not shown]')
    })

    it('falls back to the text when reading the document throws', () => {
      const hostile = doc(p(text('safe')), new Proxy({}, { get() { throw new Error('boom') } }))
      expect(adfToMarkdown(hostile)).toBe('safe')
    })
  })
})
