/**
 * The plugin's Jira operations for one project and one person, free of HTTP: the routes are a thin layer over them, and
 * the agent tools call the same functions. Every operation gets its Jira client from the connection package's entry point
 * (`JIRA_ACCESS`), keeps to the Jira projects the project's connection names, answers the wire contract's shapes
 * (`src/wire.ts`) and fails only with a JiraIssuesFailure (or the caller's own abort).
 */
import {
  addJiraComment,
  assignJiraIssue,
  getJiraIssue,
  JiraStatusUnreachableError,
  listJiraAssignablePeople,
  listJiraComments,
  listJiraReachableStatuses,
  markdownToAdf,
  moveJiraIssue,
  searchJiraIssues,
  type JiraAccess,
  type JiraProjectAccess,
  type JiraSiteFieldMemory,
} from '@candy-mountain/connection-jira'
import type { Actor } from '@crab-shack/platform-sdk'
import { asJiraIssuesFailure, JIRA_ISSUES_NOT_READY, JiraIssuesFailure } from './errors'
import { createJiraIssueListCache, type JiraIssueListCacheOptions } from './list-cache'
import {
  JIRA_ACCOUNT_ID_PATTERN,
  JIRA_COMMENT_LIMIT,
  JIRA_COMMENT_MAX_LENGTH,
  JIRA_DONE_WITHIN_DAYS,
  JIRA_ISSUE_KEY_PATTERN,
  JIRA_ISSUE_LIST_LIMIT,
  JIRA_STATUS_CATEGORIES,
  JIRA_STATUS_ID_PATTERN,
  jiraProjectKeyOf,
  type JiraCommentResponse,
  type JiraIssue,
  type JiraIssueChangeResponse,
  type JiraIssueDetail,
  type JiraIssueListResponse,
  type JiraIssueResponse,
  type JiraStatus,
  type JiraStatusCategory,
  type JiraUser,
} from './wire'

/** Who asks, and for which project (the platform's workspace). A route passes the workspace's id and `c.var.actor`; an agent tool its context's `workspace.id` and `actor`. */
export interface JiraIssuesProject {
  workspaceId: string
  person: Pick<Actor, 'id'>
}

export interface JiraIssuesReadOptions {
  /** Stops waiting when it aborts; the operation then rejects with the signal's reason. A shared list read carries on for its other readers. */
  signal?: AbortSignal
}

export interface JiraIssueListOptions extends JiraIssuesReadOptions {
  /** Skip the cache and read Jira again; the read then becomes the cached list. */
  fresh?: boolean
}

/**
 * Options of a write. An abort stops the write and the reads around it; a write Jira already received may still have
 * happened, so the project's list is forgotten all the same.
 */
export type JiraIssuesWriteOptions = JiraIssuesReadOptions

/** A project's usable Jira: the signed-in client, the project keys it looks at (upper case, at least one) and the connection. */
export type JiraIssuesJira = Extract<JiraProjectAccess, { ok: true }>

/** A search answers this many issues unless the caller asks for another number. */
export const JIRA_ISSUE_SEARCH_DEFAULT_LIMIT = 20
/** The most issues one search answers: a search is for finding issues, the list is for showing them all. */
export const JIRA_ISSUE_SEARCH_MAX_LIMIT = 50
/** Longest search text, person query and status name accepted, in characters. */
export const JIRA_ISSUE_SEARCH_TEXT_MAX_LENGTH = 200
/** Longest JQL accepted from a caller, in characters. */
export const JIRA_ISSUE_SEARCH_JQL_MAX_LENGTH = 2000

/**
 * What a search looks for. Every filter given must match (they are joined with AND), and whatever they say, the search
 * stays inside the project's Jira project keys: see `jiraIssueSearchJql`.
 */
export interface JiraIssueSearchFilters {
  /** Words to find in the issues' text (Jira's `text ~`: summary, description, comments and other text fields). */
  text?: string
  /** A Jira account id for the issues assigned to that person, or null for the unassigned ones. */
  assignee?: string | null
  statusCategory?: JiraStatusCategory
  /** True for only the issues in a sprint that is running now (`sprint in openSprints()`). */
  activeSprint?: boolean
  /** The caller's own JQL condition, optionally ending in its own ORDER BY. It can narrow the search, never widen it. */
  jql?: string
  /** The most issues to answer, 1 to JIRA_ISSUE_SEARCH_MAX_LIMIT; JIRA_ISSUE_SEARCH_DEFAULT_LIMIT when absent. */
  limit?: number
}

export interface JiraIssueSearchResult {
  /** The matching issues of the project's Jira projects, in the search's order, at most `limit`. */
  issues: JiraIssue[]
  /** True when Jira held more matching issues than `limit`. */
  truncated: boolean
  limit: number
  /** The JQL that was sent to Jira. */
  jql: string
}

/** What moving an issue by status name answers: the change, and the status it was in before. `from` equals the issue's status when it was already there. */
export interface JiraIssueMoveResponse extends JiraIssueChangeResponse {
  from: JiraStatus
}

/** What commenting answers when the caller also wants the issue commented on. */
export interface JiraIssueCommentResponse extends JiraCommentResponse {
  issue: JiraIssueDetail
}

export interface JiraIssuesService {
  /** The project's issue list (JiraIssueListResponse), from the cache unless `fresh` or the cached one is older than its lifetime. */
  list(project: JiraIssuesProject, options?: JiraIssueListOptions): Promise<JiraIssueListResponse>
  /** One issue in detail with its reachable statuses and latest comments (JiraIssueResponse). `key` in any case. */
  issue(project: JiraIssuesProject, key: string, options?: JiraIssuesReadOptions): Promise<JiraIssueResponse>
  /**
   * Moves the issue to the status with id `statusId` through its workflow and answers it as Jira then has it, with where it
   * can move from there (JiraIssueChangeResponse). Moving to the status it is already in changes nothing and answers it as
   * it is. A status its workflow does not lead to from here is `status_unreachable`, carrying the reachable statuses.
   */
  move(project: JiraIssuesProject, key: string, statusId: string, options?: JiraIssuesWriteOptions): Promise<JiraIssueChangeResponse>
  /** Assigns the issue to the Jira account `accountId`, or unassigns it with null (JiraIssueChangeResponse). */
  assign(project: JiraIssuesProject, key: string, accountId: string | null, options?: JiraIssuesWriteOptions): Promise<JiraIssueChangeResponse>
  /** Adds a comment written in markdown and answers it as Jira then has it (JiraCommentResponse). */
  comment(project: JiraIssuesProject, key: string, body: string, options?: JiraIssuesWriteOptions): Promise<JiraCommentResponse>
  /** Forgets the project's cached list, so the next read goes to Jira. Every write calls it once it has asked Jira for the change. */
  invalidateList(workspaceId: string): void

  // What the agent actions (src/actions.ts) need beyond the routes.

  /**
   * Searches the project's Jira projects, most recently updated first unless the caller's JQL orders them. Never cached.
   * The search is confined to `projectKeys` twice: in the JQL sent (`jiraIssueSearchJql`), and by leaving out any issue
   * Jira answers from another project. A filter that is malformed, or a JQL that could reach outside its own
   * parentheses, is `invalid_request` and Jira is not called.
   */
  search(project: JiraIssuesProject, filters?: JiraIssueSearchFilters, options?: JiraIssuesReadOptions): Promise<JiraIssueSearchResult>
  /** The owner of the connection's API token: 'me' in the product, and whose name Jira shows on every write. */
  me(project: JiraIssuesProject, options?: JiraIssuesReadOptions): Promise<JiraUser>
  /**
   * The people who can be assigned issues in the project's Jira projects whose name or email starts with `query` (Jira
   * matches word prefixes), by display name; everyone assignable for an empty query.
   */
  people(project: JiraIssuesProject, query: string, options?: JiraIssuesReadOptions): Promise<JiraUser[]>
  /**
   * The issue key a person's reference names: a key in any case, or a link to an issue on the project's Jira site
   * (`jiraIssueKeyFrom`). Never calls Jira; the key is still to be checked against the project's keys by the operation it
   * is handed to.
   */
  issueKeyOf(project: JiraIssuesProject, reference: string): string
  /**
   * `move` for a status given by name (any case) or id: finds it among the statuses the issue can reach now. A name that
   * none of them has is `status_unreachable` carrying the reachable ones, and nothing is sent to Jira. Already in that
   * status changes nothing, as with `move`.
   */
  moveToStatus(project: JiraIssuesProject, key: string, status: string, options?: JiraIssuesWriteOptions): Promise<JiraIssueMoveResponse>
  /** `comment`, answering the issue commented on as well. */
  commentOn(project: JiraIssuesProject, key: string, body: string, options?: JiraIssuesWriteOptions): Promise<JiraIssueCommentResponse>

  // The building blocks the operations above use, also used by the agent actions.

  /** The project's Jira, or a `not_ready` JiraIssuesFailure naming why there is none. Never calls Jira. */
  jiraFor(project: JiraIssuesProject): JiraIssuesJira
  /** The issue as Jira has it now, or `not_found` when it does not exist, the token's owner cannot see it, or its (current) key is outside `jira.projectKeys`. */
  scopedIssue(jira: JiraIssuesJira, key: string, options?: JiraIssuesReadOptions): Promise<JiraIssueDetail>
  /** The statuses the issue can move to now, in Jira's order, without the one it is in. `key` is the issue's own (from `scopedIssue`). */
  reachableStatuses(jira: JiraIssuesJira, issue: Pick<JiraIssue, 'key' | 'status'>, options?: JiraIssuesReadOptions): Promise<JiraStatus[]>
}

export interface JiraIssuesServiceOptions {
  access: JiraAccess
  /** The list cache's lifetime and clock (see JiraIssueListCacheOptions). */
  listCache?: JiraIssueListCacheOptions
  /** Where the sites' sprint and story-point fields are remembered; the connection package's process-wide memory by default. Tests pass their own. */
  fieldMemory?: JiraSiteFieldMemory
}

/**
 * The list's JQL: every issue of the keys that is not done, plus the done ones updated within JIRA_DONE_WITHIN_DAYS,
 * most recently updated first. Keys are quoted, so one that is also a JQL word stays a key.
 */
export function jiraIssueListJql(projectKeys: readonly string[]): string {
  return `${jiraProjectClause(projectKeys)} AND (statusCategory != Done OR updated >= -${JIRA_DONE_WITHIN_DAYS}d) ORDER BY updated DESC`
}

/** A value as a JQL string: quoted, with backslashes and quotes escaped and control characters as spaces. */
function jqlString(value: string): string {
  // eslint-disable-next-line no-control-regex
  return `"${value.replace(/[\u0000-\u001f\u007f]/g, ' ').replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
}

/** `project in ("ABC", "DEF")`: the clause that keeps a query to the project's Jira project keys. */
function jiraProjectClause(projectKeys: readonly string[]): string {
  return `project in (${projectKeys.map(jqlString).join(', ')})`
}

/** Jira's names for the status categories in JQL (`statusCategory = "In Progress"`). */
const JQL_STATUS_CATEGORY = { to_do: '"To Do"', in_progress: '"In Progress"', done: 'Done' } as const satisfies Record<JiraStatusCategory, string>

/** One field of an ORDER BY: a plain field name, `cf[10010]`, or a quoted name with nothing in it that could end the quote. */
const JQL_ORDER_FIELD = String.raw`(?:[A-Za-z_][A-Za-z0-9_.]*(?:\[[0-9]+\])?|"[^"\\\u0000-\u001f]{1,100}"|'[^'\\\u0000-\u001f]{1,100}')(?:\s+(?:asc|desc))?`
const JQL_ORDER_BY = new RegExp(String.raw`^order\s+by\s+${JQL_ORDER_FIELD}(?:\s*,\s*${JQL_ORDER_FIELD})*$`, 'i')

/**
 * A caller's JQL split into its condition and its ORDER BY, each safe to place inside a larger query, or an
 * `invalid_request` JiraIssuesFailure. The condition is safe when it cannot reach outside parentheses put around it:
 * every quote is closed, every parenthesis closes one it opened, and nothing is escaped with a backslash outside a
 * quoted string (where Jira's reading and this one could differ). The ORDER BY is safe when it is only field names and
 * directions. Whether the JQL means anything is left to Jira, which refuses what it cannot parse.
 */
export function jiraJqlParts(raw: string): { where: string, orderBy: string | null } {
  const refuse = (why: string) => new JiraIssuesFailure('invalid_request', `The JQL cannot be used: ${why}. Give one JQL condition, optionally ending in ORDER BY; it is always combined with the project's own Jira projects and cannot be used to reach others.`)
  if (typeof raw !== 'string') throw refuse('it is not text')
  if (raw.length > JIRA_ISSUE_SEARCH_JQL_MAX_LENGTH) throw refuse(`it is ${raw.length} characters long and at most ${JIRA_ISSUE_SEARCH_JQL_MAX_LENGTH} are accepted`)
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(raw)) throw refuse('it holds control characters')

  let depth = 0
  let quote: string | null = null
  let orderAt = -1
  for (let at = 0; at < raw.length; at++) {
    const char = raw.charAt(at)
    if (quote) {
      // Inside a string a backslash escapes the next character, as in Jira, so an escaped quote does not end it.
      if (char === '\\') at++
      else if (char === quote) quote = null
      continue
    }
    if (char === '"' || char === '\'') quote = char
    else if (char === '\\') throw refuse('it uses a backslash outside a quoted string; put the value in quotes instead')
    else if (char === '(') depth++
    else if (char === ')' && --depth < 0) throw refuse('it closes a parenthesis it did not open')
    else if (depth === 0 && (char === 'o' || char === 'O') && !/[\w.]/.test(raw.charAt(at - 1)) && /^order\s+by(?![\w.])/i.test(raw.slice(at))) {
      orderAt = at
      break
    }
  }
  if (quote) throw refuse('a quoted string is not closed')
  if (depth !== 0) throw refuse('a parenthesis is not closed')

  const where = (orderAt < 0 ? raw : raw.slice(0, orderAt)).trim()
  const orderBy = orderAt < 0 ? null : raw.slice(orderAt).trim().replace(/\s+/g, ' ')
  if (orderBy !== null && !JQL_ORDER_BY.test(orderBy)) throw refuse('its ORDER BY must be only field names, each optionally followed by ASC or DESC')
  return { where, orderBy }
}

/**
 * The JQL of a search: the project's keys first, then every filter given, each joined with AND, then the order (the
 * caller's own, else most recently updated first). The caller's JQL condition goes in parentheses of its own, which
 * `jiraJqlParts` has made sure it cannot leave, so no query can add another project with OR or drop the project clause.
 * Throws an `invalid_request` JiraIssuesFailure for a malformed filter.
 */
export function jiraIssueSearchJql(projectKeys: readonly string[], filters: JiraIssueSearchFilters = {}): string {
  const clauses = [jiraProjectClause(projectKeys)]
  let orderBy = 'ORDER BY updated DESC'

  if (filters.text !== undefined) {
    const text = typeof filters.text === 'string' ? filters.text.trim() : ''
    if (!text || text.length > JIRA_ISSUE_SEARCH_TEXT_MAX_LENGTH) throw new JiraIssuesFailure('invalid_request', `The search text must be 1 to ${JIRA_ISSUE_SEARCH_TEXT_MAX_LENGTH} characters.`)
    clauses.push(`text ~ ${jqlString(text)}`)
  }
  if (filters.assignee !== undefined) {
    const accountId = jiraAccountIdOf(filters.assignee)
    clauses.push(accountId === null ? 'assignee is EMPTY' : `assignee = ${jqlString(accountId)}`)
  }
  if (filters.statusCategory !== undefined) {
    if (!(JIRA_STATUS_CATEGORIES as readonly unknown[]).includes(filters.statusCategory)) {
      throw new JiraIssuesFailure('invalid_request', `The status category must be one of ${JIRA_STATUS_CATEGORIES.join(', ')}.`)
    }
    clauses.push(`statusCategory = ${JQL_STATUS_CATEGORY[filters.statusCategory]}`)
  }
  if (filters.activeSprint !== undefined) {
    if (typeof filters.activeSprint !== 'boolean') throw new JiraIssuesFailure('invalid_request', 'activeSprint must be true or false.')
    if (filters.activeSprint) clauses.push('sprint in openSprints()')
  }
  if (filters.jql !== undefined) {
    const parts = jiraJqlParts(filters.jql)
    if (parts.where) clauses.push(`(${parts.where})`)
    if (parts.orderBy) orderBy = parts.orderBy
  }
  return `${clauses.join(' AND ')} ${orderBy}`
}

/** A search's limit: the default when absent, or an `invalid_request` JiraIssuesFailure outside 1 to JIRA_ISSUE_SEARCH_MAX_LIMIT. */
export function jiraIssueSearchLimitOf(raw: number | undefined): number {
  if (raw === undefined) return JIRA_ISSUE_SEARCH_DEFAULT_LIMIT
  if (!Number.isInteger(raw) || raw < 1 || raw > JIRA_ISSUE_SEARCH_MAX_LIMIT) {
    throw new JiraIssuesFailure('invalid_request', `The search limit must be a whole number from 1 to ${JIRA_ISSUE_SEARCH_MAX_LIMIT}.`)
  }
  return raw
}

/**
 * The issue key a reference names, upper case: a key in any case, or a link to an issue on `site` (its browse address,
 * with or without a focused comment or other query, a board or backlog address with `selectedIssue`, or an `/issues/`
 * address). A link to another site is `not_found`: it is never followed. Anything else is `invalid_request`. The key's
 * project is not checked here.
 */
export function jiraIssueKeyFrom(reference: string, site: string): string {
  const raw = typeof reference === 'string' ? reference.trim().replace(/^<(.*)>$/, '$1').trim() : ''
  if (JIRA_ISSUE_KEY_PATTERN.test(raw)) return raw.toUpperCase()
  const siteHost = new URL(site).host
  const invalid = () => new JiraIssuesFailure('invalid_request', `'${raw.slice(0, 120)}' is neither a Jira issue key, such as ABC-12, nor a link to an issue on ${siteHost}.`)
  if (!/^https?:\/\//i.test(raw)) throw invalid()
  let url: URL
  try {
    url = new URL(raw)
  }
  catch {
    throw invalid()
  }
  if (url.host !== siteHost) {
    throw new JiraIssuesFailure('not_found', `That link is to ${url.host}, which is not this project's Jira site (${siteHost}). Links to other sites are not followed.`)
  }
  const segments = url.pathname.split('/').filter(Boolean).map((segment) => {
    try {
      return decodeURIComponent(segment)
    }
    catch {
      return segment
    }
  })
  const after = (name: string) => segments[segments.lastIndexOf(name) + 1]
  const named = [
    segments.includes('browse') ? after('browse') : undefined,
    url.searchParams.get('selectedIssue') ?? undefined,
    segments.includes('issues') ? after('issues') : undefined,
  ].find(candidate => candidate !== undefined && JIRA_ISSUE_KEY_PATTERN.test(candidate))
  if (!named) throw invalid()
  return named.toUpperCase()
}

/** The key as Jira writes it (upper case), or an `invalid_request` JiraIssuesFailure for anything that is not an issue key. */
export function jiraIssueKeyOf(raw: string): string {
  const key = raw.trim()
  if (!JIRA_ISSUE_KEY_PATTERN.test(key)) throw new JiraIssuesFailure('invalid_request', `'${key.slice(0, 64)}' is not a Jira issue key, such as ABC-12.`)
  return key.toUpperCase()
}

/** A status id to move an issue to, trimmed, or an `invalid_request` JiraIssuesFailure for anything that is not one. */
export function jiraStatusIdOf(raw: string): string {
  const statusId = typeof raw === 'string' ? raw.trim() : ''
  if (!JIRA_STATUS_ID_PATTERN.test(statusId)) throw new JiraIssuesFailure('invalid_request', 'statusId must be the id of a Jira status, such as 10001, as a string.')
  return statusId
}

/**
 * The Jira account id to assign an issue to, trimmed, or null to unassign it; an `invalid_request` JiraIssuesFailure for
 * anything else, including Jira's `-1`, which asks for the project's default assignee rather than naming a person.
 */
export function jiraAccountIdOf(raw: string | null): string | null {
  if (raw === null) return null
  const accountId = typeof raw === 'string' ? raw.trim() : ''
  if (accountId === '-1' || !JIRA_ACCOUNT_ID_PATTERN.test(accountId)) {
    throw new JiraIssuesFailure('invalid_request', 'accountId must be the Jira account id of a person, or null to unassign the issue.')
  }
  return accountId
}

/**
 * A comment's markdown as it is, or an `invalid_request` JiraIssuesFailure when it is blank, longer than
 * JIRA_COMMENT_MAX_LENGTH characters, or holds nothing Jira would show.
 */
export function jiraCommentBodyOf(raw: string): string {
  if (typeof raw !== 'string' || !raw.trim()) throw new JiraIssuesFailure('invalid_request', 'The comment is empty.')
  if (raw.length > JIRA_COMMENT_MAX_LENGTH) {
    throw new JiraIssuesFailure('invalid_request', `The comment is ${raw.length} characters long; at most ${JIRA_COMMENT_MAX_LENGTH} are accepted.`)
  }
  if (markdownToAdf(raw).content.length === 0) throw new JiraIssuesFailure('invalid_request', 'The comment has nothing Jira would show.')
  return raw
}

/** `people` of the list: the assignable people, plus `me` and every listed assignee Jira did not list, each once, by display name. */
export function jiraIssueListPeople(assignable: readonly JiraUser[], me: JiraUser, issues: readonly JiraIssue[]): JiraUser[] {
  const people = new Map<string, JiraUser>()
  for (const person of [...assignable, me, ...issues.map(issue => issue.assignee)]) {
    if (person && !people.has(person.accountId)) people.set(person.accountId, person)
  }
  return [...people.values()].sort((a, b) => a.displayName.localeCompare(b.displayName) || a.accountId.localeCompare(b.accountId))
}

export function createJiraIssuesService({ access, listCache, fieldMemory }: JiraIssuesServiceOptions): JiraIssuesService {
  const cache = createJiraIssueListCache<JiraIssueListResponse>(listCache)

  function jiraFor({ workspaceId, person }: JiraIssuesProject): JiraIssuesJira {
    const jira = access.forProject({ workspaceId, person })
    if (!jira.ok) throw new JiraIssuesFailure(JIRA_ISSUES_NOT_READY, jira.message)
    return jira
  }

  const notFound = (key: string, jira: JiraIssuesJira) =>
    new JiraIssuesFailure('not_found', `There is no Jira issue ${key} in ${jira.projectKeys.length === 1 ? 'the Jira project' : 'the Jira projects'} ${jira.projectKeys.join(', ')}, or the connection's account cannot see it.`)

  async function scopedIssue(jira: JiraIssuesJira, rawKey: string, { signal }: JiraIssuesReadOptions = {}): Promise<JiraIssueDetail> {
    const key = jiraIssueKeyOf(rawKey)
    const issue = await asJiraIssuesFailure(() => getJiraIssue(jira.client, key, { signal, fieldMemory })).catch((error: unknown) => {
      throw error instanceof JiraIssuesFailure && error.code === 'not_found' ? notFound(key, jira) : error
    })
    // Jira answers an issue that has moved project under its new key; only the key it has now decides whose it is.
    if (!jira.projectKeys.includes(jiraProjectKeyOf(issue.key))) throw notFound(key, jira)
    return issue
  }

  async function reachableStatuses(jira: JiraIssuesJira, issue: Pick<JiraIssue, 'key' | 'status'>, { signal }: JiraIssuesReadOptions = {}): Promise<JiraStatus[]> {
    const reachable = await asJiraIssuesFailure(() => listJiraReachableStatuses(jira.client, issue.key, { signal }))
    // Jira may list a transition into the status the issue is already in; that is no move.
    return reachable.filter(status => status.id !== issue.status.id).map(({ id, name, category }) => ({ id, name, category }))
  }

  /**
   * Runs a write that the scope check has let through, as a JiraIssuesFailure when it fails, and forgets the project's
   * list whatever the outcome: a write that failed may still have changed the issue, or shown the list to be stale.
   */
  async function writing<T>({ workspaceId }: JiraIssuesProject, work: () => Promise<T>): Promise<T> {
    try {
      return await asJiraIssuesFailure(work)
    }
    finally {
      cache.invalidate(workspaceId)
    }
  }

  /** The write of a move: `issue` is one the scope check has let through, `statusId` a status it is not in. */
  function move(project: JiraIssuesProject, issue: Pick<JiraIssue, 'key'>, statusId: string, { signal }: JiraIssuesWriteOptions): Promise<JiraIssueDetail> {
    const jira = jiraFor(project)
    return writing(project, async () => {
      try {
        return await moveJiraIssue(jira.client, issue.key, statusId, { signal, fieldMemory })
      }
      catch (error) {
        if (error instanceof JiraStatusUnreachableError) throw statusUnreachable(issue.key, statusId, error)
        throw error
      }
    })
  }

  async function commentOn(project: JiraIssuesProject, rawKey: string, rawBody: string, { signal }: JiraIssuesWriteOptions = {}): Promise<JiraIssueCommentResponse> {
    const key = jiraIssueKeyOf(rawKey)
    const body = jiraCommentBodyOf(rawBody)
    const jira = jiraFor(project)
    const issue = await scopedIssue(jira, key, { signal })
    return { issue, comment: await writing(project, () => addJiraComment(jira.client, issue.key, body, { signal })) }
  }

  async function readList(jira: JiraIssuesJira, readAt: number): Promise<JiraIssueListResponse> {
    const { client, projectKeys } = jira
    // The shared read runs without any one reader's signal: the readers waiting on it stop waiting on their own.
    const [search, assignable, me] = await asJiraIssuesFailure(() => Promise.all([
      searchJiraIssues(client, jiraIssueListJql(projectKeys), { limit: JIRA_ISSUE_LIST_LIMIT, fieldMemory }),
      listJiraAssignablePeople(client, projectKeys),
      client.myself(),
    ]))
    const issues = search.issues.filter(issue => projectKeys.includes(jiraProjectKeyOf(issue.key)))
    return {
      site: client.site,
      projectKeys: [...projectKeys],
      issues,
      people: jiraIssueListPeople(assignable, me, issues),
      me,
      readAt: new Date(readAt).toISOString(),
      truncated: search.truncated,
    }
  }

  return {
    async list(project, { fresh = false, signal } = {}) {
      signal?.throwIfAborted()
      const jira = jiraFor(project)
      const variant = [jira.connection.id, jira.client.site, ...jira.projectKeys].join('\n')
      const list = cache.read({ workspaceId: project.workspaceId, variant }, readAt => readList(jira, readAt), { fresh })
      return untilAborted(list, signal)
    },

    async issue(project, key, { signal } = {}) {
      const wanted = jiraIssueKeyOf(key)
      const jira = jiraFor(project)
      const issue = await scopedIssue(jira, wanted, { signal })
      const [comments, statuses] = await Promise.all([
        asJiraIssuesFailure(() => listJiraComments(jira.client, issue.key, { limit: JIRA_COMMENT_LIMIT, signal })),
        reachableStatuses(jira, issue, { signal }),
      ])
      return { issue, reachableStatuses: statuses, comments: comments.comments, commentsTruncated: comments.truncated }
    },

    async move(project, rawKey, rawStatusId, { signal } = {}) {
      const key = jiraIssueKeyOf(rawKey)
      const statusId = jiraStatusIdOf(rawStatusId)
      const jira = jiraFor(project)
      const issue = await scopedIssue(jira, key, { signal })
      // Already there: no transition is taken, even one Jira offers into the same status, and the list is still right.
      if (issue.status.id === statusId) return { issue, reachableStatuses: await reachableStatuses(jira, issue, { signal }) }

      const moved = await move(project, issue, statusId, { signal })
      return { issue: moved, reachableStatuses: await reachableStatuses(jira, moved, { signal }) }
    },

    async assign(project, rawKey, rawAccountId, { signal } = {}) {
      const key = jiraIssueKeyOf(rawKey)
      const accountId = jiraAccountIdOf(rawAccountId)
      const jira = jiraFor(project)
      const issue = await scopedIssue(jira, key, { signal })
      const assigned = await writing(project, () => assignJiraIssue(jira.client, issue.key, accountId, { signal, fieldMemory }))
      return { issue: assigned, reachableStatuses: await reachableStatuses(jira, assigned, { signal }) }
    },

    async comment(project, rawKey, rawBody, options) {
      return { comment: (await commentOn(project, rawKey, rawBody, options)).comment }
    },

    async search(project, filters = {}, { signal } = {}) {
      signal?.throwIfAborted()
      const limit = jiraIssueSearchLimitOf(filters.limit)
      const jira = jiraFor(project)
      const jql = jiraIssueSearchJql(jira.projectKeys, filters)
      const found = await asJiraIssuesFailure(() => searchJiraIssues(jira.client, jql, { limit, signal, fieldMemory }))
      // The JQL already keeps to the project's keys; this holds even if Jira were to read a query differently.
      const issues = found.issues.filter(issue => jira.projectKeys.includes(jiraProjectKeyOf(issue.key)))
      return { issues, truncated: found.truncated, limit, jql }
    },

    async me(project, { signal } = {}) {
      const jira = jiraFor(project)
      return asJiraIssuesFailure(() => jira.client.myself({ signal }))
    },

    async people(project, rawQuery, { signal } = {}) {
      const query = typeof rawQuery === 'string' ? rawQuery.trim() : ''
      if (query.length > JIRA_ISSUE_SEARCH_TEXT_MAX_LENGTH) throw new JiraIssuesFailure('invalid_request', `A person's name must be at most ${JIRA_ISSUE_SEARCH_TEXT_MAX_LENGTH} characters.`)
      const jira = jiraFor(project)
      return asJiraIssuesFailure(() => listJiraAssignablePeople(jira.client, jira.projectKeys, { query: query || undefined, signal }))
    },

    issueKeyOf(project, reference) {
      // A plain key needs no site to compare with; the operation it is handed to says when Jira is not connected.
      if (typeof reference === 'string' && JIRA_ISSUE_KEY_PATTERN.test(reference.trim())) return jiraIssueKeyOf(reference)
      return jiraIssueKeyFrom(reference, jiraFor(project).client.site)
    },

    async moveToStatus(project, rawKey, rawStatus, { signal } = {}) {
      const key = jiraIssueKeyOf(rawKey)
      const wanted = typeof rawStatus === 'string' ? rawStatus.trim() : ''
      if (!wanted || wanted.length > JIRA_ISSUE_SEARCH_TEXT_MAX_LENGTH) throw new JiraIssuesFailure('invalid_request', 'Name the status to move the issue to, such as In Progress.')
      const named = (status: JiraStatus) => status.id === wanted || status.name.trim().toLowerCase() === wanted.toLowerCase()
      const jira = jiraFor(project)
      const issue = await scopedIssue(jira, key, { signal })
      const reachable = await reachableStatuses(jira, issue, { signal })
      // Already there: nothing to move, as with `move`.
      if (named(issue.status)) return { issue, reachableStatuses: reachable, from: issue.status }

      const matches = reachable.filter(named)
      const target = matches[0]
      if (!target || matches.length > 1) {
        const choices = reachable.length
          ? `It can move to ${reachable.map(status => status.name).join(', ')}.`
          : 'Its workflow offers no status to move it to now.'
        const why = target
          ? `More than one status ${issue.key} can move to is named '${wanted}'; give the id of the one meant (${matches.map(status => `${status.name} is ${status.id}`).join(', ')}).`
          : `Jira issue ${issue.key} cannot move to '${wanted.slice(0, 80)}' from ${issue.status.name}. ${choices}`
        throw new JiraIssuesFailure(target ? 'invalid_request' : 'status_unreachable', why, { reachableStatuses: target ? matches : reachable })
      }
      const moved = await move(project, issue, target.id, { signal })
      return { issue: moved, reachableStatuses: await reachableStatuses(jira, moved, { signal }), from: issue.status }
    },

    commentOn,

    invalidateList(workspaceId) {
      cache.invalidate(workspaceId)
    },

    jiraFor,
    scopedIssue,
    reachableStatuses,
  }
}

/**
 * The `status_unreachable` failure for a move the issue's workflow does not offer: the statuses it can reach, as the
 * detail lists them (plain, in Jira's order, without the one it is in), named in the message too.
 */
function statusUnreachable(key: string, statusId: string, error: JiraStatusUnreachableError): JiraIssuesFailure {
  const current = error.currentStatus
  const reachable = error.reachableStatuses
    .filter(status => status.id !== current?.id)
    .map(({ id, name, category }) => ({ id, name, category }))
  const from = current ? ` from ${current.name}` : ''
  const choices = reachable.length
    ? `It can move to ${reachable.map(status => `${status.name} (${status.id})`).join(', ')}.`
    : 'Its workflow offers no status to move it to now.'
  return new JiraIssuesFailure('status_unreachable', `Jira issue ${key} cannot move to the status with id ${statusId}${from}. ${choices}`, { reachableStatuses: reachable })
}

/** `promise`, or the signal's reason as soon as it aborts; the promise itself carries on. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', abort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', abort)
        reject(error)
      },
    )
  })
}
