/**
 * A fake Jira Cloud site for tests: a JiraFetch that answers in-process, so no test reaches the real Jira.
 * It checks basic authentication like Jira does, answers /myself, /project/{key} and the issue routes from its records,
 * keeps what the write routes change (status, assignee, added comments) so a later read sees it, and lets a test answer
 * any other request (or override these) with `handle`. Exported from the package root for dependents' tests.
 */
import type { JiraFetch } from './rest-client'

export interface FakeJiraRequest {
  method: string
  url: URL
  headers: Headers
  body: unknown
}

export interface FakeJiraProject {
  id: string
  key: string
  name: string
}

export interface FakeJiraOptions {
  site?: string
  email?: string
  token?: string
  /** The /myself record; defaults to a person with an account id, name, email and avatar. */
  myself?: Record<string, unknown>
  projects?: FakeJiraProject[]
  /** Answers a signed-in request first; undefined falls through to the fake's own routes. */
  handle?: (request: FakeJiraRequest) => Response | undefined | Promise<Response | undefined>
  /** The site's field list (GET /field); `FAKE_JIRA_FIELDS` by default: the system fields, a sprint field and two story-point fields. */
  fields?: Record<string, unknown>[]
  /** Raw issue records (build them with `jiraIssueRecord`), answered by GET /issue/{key} and, in this order, by POST /search/jql. */
  issues?: Record<string, unknown>[]
  /** How many issues one search page holds at most, whatever `maxResults` asks; 50 by default. */
  searchPageSize?: number
  /** Raw comment records per issue key, answered by GET /issue/{key}/comment. */
  comments?: Record<string, Record<string, unknown>[]>
  /** Raw transition records per issue key, answered by GET /issue/{key}/transitions. */
  transitions?: Record<string, Record<string, unknown>[]>
  /**
   * Raw transition records per status id: the transitions an issue in that status offers, for an issue `transitions` does not
   * name. Unlike `transitions`, they follow the issue as a move changes its status.
   */
  workflow?: Record<string, Record<string, unknown>[]>
  /** Raw user records answered by GET /user/assignable/multiProjectSearch, filtered by `query` as a display-name prefix. */
  assignable?: Record<string, unknown>[]
}

/** A raw Jira status record, as an issue's `status` or a transition's `to` holds it. */
export function jiraStatusRecord(id: string, name: string, category: 'to_do' | 'in_progress' | 'done' = 'to_do'): Record<string, unknown> {
  const statusCategory = category === 'done' ? { id: 3, key: 'done', name: 'Done', colorName: 'green' }
    : category === 'in_progress' ? { id: 4, key: 'indeterminate', name: 'In Progress', colorName: 'yellow' }
      : { id: 2, key: 'new', name: 'To Do', colorName: 'blue-gray' }
  return { id, name, statusCategory }
}

/** A raw Jira transition record (GET /issue/{key}/transitions) leading to the status `to` (build it with `jiraStatusRecord`). */
export function jiraTransitionRecord(id: string, name: string, to: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { id, name, to, hasScreen: false, isGlobal: false, isInitial: false, isAvailable: true, isConditional: false, isLooped: false, ...extra }
}

/** Now as Jira writes times, such as `2026-12-10T14:00:00.000+0000`. */
const jiraNow = () => new Date().toISOString().replace('Z', '+0000')

/** Why Jira would refuse this as a comment body, or undefined: a version 1 document with content, every node typed, no empty text. */
function adfProblem(body: unknown): string | undefined {
  const doc = body as { type?: unknown; version?: unknown; content?: unknown } | null
  if (!doc || typeof doc !== 'object' || doc.type !== 'doc' || doc.version !== 1) return 'Comment body is not a valid document.'
  if (!Array.isArray(doc.content) || doc.content.length === 0) return 'Comment body can not be empty!'
  const bad = (node: unknown): boolean => {
    const one = node as { type?: unknown; text?: unknown; content?: unknown } | null
    if (!one || typeof one !== 'object' || typeof one.type !== 'string' || !one.type) return true
    if (one.type === 'text' && (typeof one.text !== 'string' || one.text === '')) return true
    return one.content !== undefined && (!Array.isArray(one.content) || one.content.some(bad))
  }
  return doc.content.some(bad) ? 'INVALID_INPUT' : undefined
}

/** A sprint field, a team-managed "Story point estimate" field and a company-managed "Story Points" field, among system fields. */
export const FAKE_JIRA_FIELDS: Record<string, unknown>[] = [
  { id: 'summary', key: 'summary', name: 'Summary', custom: false, schema: { type: 'string', system: 'summary' } },
  { id: 'status', key: 'status', name: 'Status', custom: false, schema: { type: 'status', system: 'status' } },
  { id: 'customfield_10020', key: 'customfield_10020', name: 'Sprint', custom: true, schema: { type: 'array', items: 'json', custom: 'com.pyxis.greenhopper.jira:gh-sprint', customId: 10020 } },
  { id: 'customfield_10016', key: 'customfield_10016', name: 'Story point estimate', custom: true, schema: { type: 'number', custom: 'com.pyxis.greenhopper.jira:jsw-story-points', customId: 10016 } },
  { id: 'customfield_10028', key: 'customfield_10028', name: 'Story Points', custom: true, schema: { type: 'number', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:float', customId: 10028 } },
]

/** A raw Jira issue record as REST v3 returns it, with plain defaults for every field the read operations ask for. */
export function jiraIssueRecord(key: string, fields: Record<string, unknown> = {}, site = 'https://acme.atlassian.net'): Record<string, unknown> {
  const id = String(10000 + [...key].reduce((sum, char) => sum + char.charCodeAt(0), 0))
  return {
    expand: 'renderedFields,names,schema,operations,editmeta,changelog,versionedRepresentations',
    id,
    self: `${site}/rest/api/3/issue/${id}`,
    key,
    fields: {
      summary: `Summary of ${key}`,
      status: { id: '10000', name: 'To Do', statusCategory: { id: 2, key: 'new', name: 'To Do', colorName: 'blue-gray' } },
      issuetype: { id: '10001', name: 'Story', subtask: false, iconUrl: `${site}/images/story.svg` },
      priority: { id: '3', name: 'Medium', iconUrl: `${site}/images/icons/priorities/medium.svg` },
      assignee: null,
      reporter: null,
      labels: [],
      created: '2026-11-02T09:15:00.000+0100',
      updated: '2026-11-03T10:00:00.000+0100',
      description: null,
      ...fields,
    },
  }
}

/** The record restricted to the fields a request asked for, as Jira does: none asked means only the id. */
function withFields(issue: Record<string, unknown>, wanted: string[]): Record<string, unknown> {
  const { fields, ...rest } = issue
  if (wanted.length === 0) return { id: rest.id }
  const all = (fields ?? {}) as Record<string, unknown>
  if (wanted.includes('*all') || wanted.includes('*navigable')) return issue
  return { ...rest, fields: Object.fromEntries(wanted.filter(name => name in all).map(name => [name, all[name]])) }
}

export interface FakeJira {
  fetch: JiraFetch
  /** Every request that reached the fake, signed in or not. */
  requests: FakeJiraRequest[]
  site: string
  email: string
  token: string
  /** The raw issue record as the fake holds it now, after any write; undefined for an unknown key. */
  issue(key: string): Record<string, unknown> | undefined
  /** The raw comment records of an issue as the fake holds them now, the ones added by writes last. */
  comments(key: string): Record<string, unknown>[]
}

export const jiraJson = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json;charset=UTF-8', ...headers } })

/** Jira's error body shape. */
export const jiraError = (status: number, errorMessages: string[], headers: Record<string, string> = {}, errors: Record<string, string> = {}) =>
  jiraJson({ errorMessages, errors }, status, headers)

export function fakeJira(options: FakeJiraOptions = {}): FakeJira {
  const site = options.site ?? 'https://acme.atlassian.net'
  const email = options.email ?? 'ada@example.com'
  const token = options.token ?? 'ATATT-good-token'
  const myself = options.myself ?? {
    accountId: '5b10a2844c20165700ede21g',
    displayName: 'Ada Lovelace',
    emailAddress: email,
    active: true,
    avatarUrls: { '48x48': `${site}/avatar/ada-48.png`, '24x24': `${site}/avatar/ada-24.png` },
  }
  const projects = options.projects ?? [{ id: '10000', key: 'ABC', name: 'Alphabet' }]
  const requests: FakeJiraRequest[] = []
  const expected = `Basic ${Buffer.from(`${email}:${token}`, 'utf8').toString('base64')}`

  // Writes never change the records a test passed in: a changed issue replaces its record here (by the record's place in
  // `options.issues`), and an added comment is kept here, after the issue's `options.comments`.
  const changed = new Map<Record<string, unknown>, Record<string, unknown>>()
  const added = new Map<string, Record<string, unknown>[]>()
  let nextCommentId = 90001
  const currentIssues = () => (options.issues ?? []).map(issue => changed.get(issue) ?? issue)
  const findIssue = (wanted: string) => (options.issues ?? []).find(one => {
    const issue = changed.get(one) ?? one
    return issue.key === wanted || issue.id === wanted
  })
  const currentIssue = (wanted: string) => {
    const original = findIssue(wanted)
    return original && (changed.get(original) ?? original)
  }
  const commentsOf = (key: string) => [...(options.comments?.[key] ?? []), ...(added.get(key) ?? [])]
  const fieldsOf = (issue: Record<string, unknown>) => (issue.fields ?? {}) as Record<string, unknown>
  const transitionsOf = (issue: Record<string, unknown>) => {
    const own = options.transitions?.[String(issue.key)]
    if (own) return own
    const statusId = (fieldsOf(issue).status as { id?: unknown } | null | undefined)?.id
    return options.workflow?.[String(statusId)] ?? []
  }
  const change = (original: Record<string, unknown>, fields: Record<string, unknown>) => {
    const issue = changed.get(original) ?? original
    changed.set(original, { ...issue, fields: { ...fieldsOf(issue), ...fields, updated: jiraNow() } })
  }
  const userRecord = (accountId: string) => [myself, ...(options.assignable ?? [])].find(user => user.accountId === accountId)

  const fetch: JiraFetch = async (input, init) => {
    init.signal?.throwIfAborted()
    const url = new URL(input)
    const headers = new Headers(init.headers)
    const request = { method: init.method ?? 'GET', url, headers, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined }
    requests.push(request)
    if (url.origin !== site) throw new TypeError('fetch failed', { cause: new Error(`getaddrinfo ENOTFOUND ${url.hostname}`) })
    if (headers.get('authorization') !== expected) return jiraError(401, ['Client must be authenticated to access this resource.'])

    const handled = await options.handle?.(request)
    if (handled) return handled

    if (request.method === 'GET' && url.pathname === '/rest/api/3/myself') return jiraJson(myself)
    const projectKey = /^\/rest\/api\/3\/project\/([^/]+)$/.exec(url.pathname)?.[1]
    if (request.method === 'GET' && projectKey !== undefined) {
      const wanted = decodeURIComponent(projectKey)
      const project = projects.find(one => one.key === wanted || one.id === wanted)
      if (!project) return jiraError(404, [`No project could be found with key '${wanted}'.`])
      return jiraJson({
        self: `${site}/rest/api/3/project/${project.id}`,
        ...project,
        projectTypeKey: 'software',
        avatarUrls: { '48x48': `${site}/rest/api/3/universal_avatar/view/type/project/avatar/${project.id}` },
      })
    }

    if (request.method === 'GET' && url.pathname === '/rest/api/3/field') return jiraJson(options.fields ?? FAKE_JIRA_FIELDS)

    const issues = currentIssues()
    if (request.method === 'POST' && url.pathname === '/rest/api/3/search/jql') {
      const body = (request.body ?? {}) as { jql?: unknown; nextPageToken?: unknown; maxResults?: unknown; fields?: unknown }
      if (typeof body.jql !== 'string' || !body.jql.trim()) return jiraError(400, ['Unbounded JQL queries are not allowed here. Please add a search restriction to your query.'])
      const start = typeof body.nextPageToken === 'string' ? Number(body.nextPageToken.replace(/^page-/, '')) : 0
      if (!Number.isInteger(start) || start < 0) return jiraError(400, ['The provided next page token is invalid or expired.'])
      const size = Math.max(1, Math.min(typeof body.maxResults === 'number' ? body.maxResults : 50, options.searchPageSize ?? 50))
      const page = issues.slice(start, start + size)
      const wanted = Array.isArray(body.fields) ? body.fields.map(String) : []
      const end = start + page.length
      return jiraJson({ issues: page.map(issue => withFields(issue, wanted)), isLast: end >= issues.length, ...(end < issues.length ? { nextPageToken: `page-${end}` } : {}) })
    }

    const writePath = /^\/rest\/api\/3\/issue\/([^/]+)\/(comment|transitions|assignee)$/.exec(url.pathname)
    const write = writePath && `${request.method} ${writePath[2]}`
    if (writePath && (write === 'POST transitions' || write === 'PUT assignee' || write === 'POST comment')) {
      const original = findIssue(decodeURIComponent(writePath[1] ?? ''))
      if (!original) return jiraError(404, ['Issue does not exist or you do not have permission to see it.'])
      const issue = changed.get(original) ?? original
      const key = String(issue.key)
      const body = (request.body ?? {}) as Record<string, unknown>

      if (write === 'POST transitions') {
        const id = (body.transition as { id?: unknown } | undefined)?.id
        if (id === undefined || id === null || id === '') return jiraError(400, ['No transition was specified.'])
        const transition = transitionsOf(issue).find(one => String(one.id) === String(id) && one.isAvailable !== false)
        if (!transition) return jiraError(400, [`Transition id '${String(id)}' is not valid for this issue.`])
        const given = (body.fields ?? {}) as Record<string, unknown>
        const missing = Object.entries((transition.fields ?? {}) as Record<string, { required?: unknown; hasDefaultValue?: unknown; name?: unknown }>)
          .filter(([field, meta]) => meta.required === true && meta.hasDefaultValue !== true && given[field] === undefined)
        if (missing.length) return jiraError(400, [], {}, Object.fromEntries(missing.map(([field, meta]) => [field, `${String(meta.name ?? field)} is required.`])))
        change(original, { status: transition.to })
        return new Response(null, { status: 204 })
      }

      if (write === 'PUT assignee') {
        if (!('accountId' in body)) return jiraError(400, ['accountId is missing.'])
        if (body.accountId === null) {
          change(original, { assignee: null })
          return new Response(null, { status: 204 })
        }
        const user = typeof body.accountId === 'string' ? userRecord(body.accountId) : undefined
        if (!user) return jiraError(400, [], {}, { assignee: `User '${String(body.accountId)}' cannot be assigned issues.` })
        change(original, { assignee: user })
        return new Response(null, { status: 204 })
      }

      const problem = adfProblem(body.body)
      if (problem) return jiraError(400, [], {}, { comment: problem })
      const now = jiraNow()
      const id = String(nextCommentId++)
      const comment = { self: `${site}/rest/api/3/issue/${String(issue.id)}/comment/${id}`, id, author: myself, body: body.body, updateAuthor: myself, created: now, updated: now, jsdPublic: true }
      added.set(key, [...(added.get(key) ?? []), comment])
      return jiraJson(comment, 201)
    }

    const issuePath = /^\/rest\/api\/3\/issue\/([^/]+)(?:\/(comment|transitions))?$/.exec(url.pathname)
    if (request.method === 'GET' && issuePath) {
      const wanted = decodeURIComponent(issuePath[1] ?? '')
      const issue = issues.find(one => one.key === wanted || one.id === wanted)
      if (!issue) return jiraError(404, ['Issue does not exist or you do not have permission to see it.'])
      const key = String(issue.key)
      if (issuePath[2] === 'comment') {
        const all = commentsOf(key)
        const startAt = Number(url.searchParams.get('startAt') ?? 0)
        const maxResults = Math.min(Number(url.searchParams.get('maxResults') ?? 100), 100)
        return jiraJson({ startAt, maxResults, total: all.length, comments: all.slice(startAt, startAt + maxResults) })
      }
      if (issuePath[2] === 'transitions') return jiraJson({ expand: 'transitions', transitions: transitionsOf(issue) })
      const fieldNames = url.searchParams.getAll('fields').flatMap(value => value.split(',')).map(name => name.trim()).filter(Boolean)
      return jiraJson(withFields(issue, fieldNames.length ? fieldNames : ['*all']))
    }

    if (request.method === 'GET' && url.pathname === '/rest/api/3/user/assignable/multiProjectSearch') {
      const keys = (url.searchParams.get('projectKeys') ?? '').split(',').filter(Boolean)
      const unknown = keys.find(wanted => !projects.some(one => one.key === wanted))
      if (keys.length === 0) return jiraError(400, ['The project keys must be specified.'])
      if (unknown) return jiraError(404, [`No project could be found with key '${unknown}'.`])
      const query = (url.searchParams.get('query') ?? '').toLowerCase()
      return jiraJson((options.assignable ?? []).filter(user => String(user.displayName ?? '').toLowerCase().startsWith(query)))
    }
    return jiraError(404, ['Not found in the fake Jira.'])
  }

  return {
    fetch,
    requests,
    site,
    email,
    token,
    issue: currentIssue,
    comments: key => commentsOf(String(currentIssue(key)?.key ?? key)),
  }
}
