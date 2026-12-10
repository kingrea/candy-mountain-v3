import { describe, expect, it } from 'vitest'
import { jiraIssuesRenderMarkdown, jiraIssuesSafeUrl } from '../../app/utils/jira-issues-markdown'

describe('jiraIssuesRenderMarkdown', () => {
  it('renders markdown', () => {
    const html = jiraIssuesRenderMarkdown('# Title\n\n- **bold** and `code`\n- [docs](https://example.com/docs)')
    expect(html).toContain('<h1>Title</h1>')
    expect(html).toContain('<strong>bold</strong>')
    expect(html).toContain('<code>code</code>')
    expect(html).toContain('<a href="https://example.com/docs" target="_blank" rel="noopener noreferrer">docs</a>')
  })

  it('escapes raw HTML, block and inline, instead of passing it through', () => {
    const html = jiraIssuesRenderMarkdown('<script>alert(1)</script>\n\n<img src=x onerror="alert(1)">\n\nA <b onmouseover="alert(1)">word</b>.')
    expect(html).not.toMatch(/<script|<img|<b[\s>]/i)
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;')
    expect(html).toContain('&lt;b onmouseover=&quot;alert(1)&quot;&gt;word&lt;/b&gt;')
  })

  it('drops links and images to unsafe schemes, keeping their text', () => {
    const html = jiraIssuesRenderMarkdown('[click](javascript:alert(1)) [data](data:text/html,x) <javascript:alert(1)> ![pic](javascript:alert(1)) [tab](java\tscript:alert(1))')
    expect(html).not.toMatch(/href=|src=/)
    expect(html).toContain('click')
    expect(html).toContain('pic')
  })

  it('escapes what it writes into attributes', () => {
    const html = jiraIssuesRenderMarkdown('[x](https://example.com/"onmouseover="alert(1) "a \\"title\\"")')
    expect(html).not.toMatch(/"\s*onmouseover=/)
  })
})

describe('jiraIssuesSafeUrl', () => {
  it('passes http, https, mailto, relative and fragment addresses', () => {
    for (const url of ['https://acme.atlassian.net/browse/ABC-1', 'http://example.com', 'mailto:a@example.com', '/p/acme', '#top', 'docs/page'])
      expect(jiraIssuesSafeUrl(url)).toBe(url)
  })

  it('refuses other schemes, however they are disguised, and protocol-relative addresses', () => {
    for (const url of ['javascript:alert(1)', 'JavaScript:alert(1)', ' javascript:alert(1)', 'java\nscript:alert(1)', 'vbscript:x', 'data:text/html,x', '//evil.example'])
      expect(jiraIssuesSafeUrl(url)).toBeNull()
  })
})
