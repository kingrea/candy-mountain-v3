/** A mark on an Atlassian Document Format text node: strong, em, code, strike, link (with `attrs.href`) and others Jira knows. */
export interface AdfMark {
  type: string
  attrs?: Record<string, unknown>
}

/** One node of an Atlassian Document Format document, the structure Jira Cloud stores descriptions and comments in. */
export interface AdfNode {
  type: string
  attrs?: Record<string, unknown>
  content?: AdfNode[]
  marks?: AdfMark[]
  text?: string
}

/** A whole Atlassian Document Format document, as Jira Cloud's REST API v3 takes and returns it. */
export interface AdfDocument {
  type: 'doc'
  version: 1
  content: AdfNode[]
}

/**
 * The visible stand-in for content markdown cannot show, so nothing Jira holds is dropped silently:
 * `[attachment not shown: screenshot.png]`, `[unknown Jira content not shown: someNode]`.
 */
export function adfPlaceholder(what: string, detail?: string): string {
  const named = detail?.replace(/\s+/g, ' ').trim().replace(/[[\]\\]/g, char => `\\${char}`)
  return named ? `[${what} not shown: ${named}]` : `[${what} not shown]`
}
