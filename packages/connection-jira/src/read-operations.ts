/**
 * Read operations over a signed-in client: search issues by JQL, read one issue, its comments, the people who can be
 * assigned issues in given projects, and the statuses an issue can move to now. Every failure is the client's JiraApiError.
 */
import {
  jiraCommentOf,
  jiraIssueDetailOf,
  jiraIssueFieldsFor,
  jiraIssueOf,
  jiraReachableStatusOf,
  type JiraComment,
  type JiraIssue,
  type JiraIssueDetail,
  type JiraReachableStatus,
} from './issue-shapes'
import { arrayOf, objectOf, stringOf } from './jira-json'
import { JiraApiError, jiraUserOf, type JiraCallOptions, type JiraRestClient, type JiraUser } from './rest-client'
import { jiraSiteFieldMemory, type JiraSiteFieldMemory } from './site-fields'

export interface JiraReadOptions extends JiraCallOptions {
  /** Where the site's sprint and story-point field ids are remembered; the process-wide `jiraSiteFieldMemory` by default. */
  fieldMemory?: JiraSiteFieldMemory
}

export interface JiraSearchOptions extends JiraReadOptions {
  /** The most issues to answer: paging stops there. A whole number of at least 1. */
  limit: number
}

/** A search's issues, in Jira's order. */
export interface JiraIssueSearch {
  issues: JiraIssue[]
  /** True when Jira had more issues than the limit allowed. */
  truncated: boolean
}

export interface JiraCommentOptions extends JiraCallOptions {
  /** The most comments to answer (the newest ones); 200 by default. */
  limit?: number
}

/** An issue's comments, oldest first. */
export interface JiraCommentList {
  comments: JiraComment[]
  /** True when the issue has older comments than the limit allowed. */
  truncated: boolean
}

export interface JiraPeopleOptions extends JiraCallOptions {
  /** Only people whose name or email starts with this (Jira matches word prefixes). */
  query?: string
}

/** Page sizes asked of Jira; Jira may answer fewer per page. */
const SEARCH_PAGE_SIZE = 100
const COMMENT_PAGE_SIZE = 100
/** Jira's assignable-people search only looks at the first thousand users in its range. */
const PEOPLE_RANGE = 1000
export const DEFAULT_JIRA_COMMENT_LIMIT = 200

/**
 * Issues matching a JQL query (POST /rest/api/3/search/jql), following Jira's page tokens until there are no more or
 * `limit` issues are read. Jira refuses an unbounded query (one with no search restriction, such as only `order by`) with
 * `bad_request`.
 */
export async function searchJiraIssues(client: JiraRestClient, jql: string, { limit, signal, fieldMemory = jiraSiteFieldMemory }: JiraSearchOptions): Promise<JiraIssueSearch> {
  const query = jql.trim()
  if (!query) throw new JiraApiError('bad_request', 'No JQL query was given for the Jira search.')
  if (!Number.isInteger(limit) || limit < 1) throw new JiraApiError('bad_request', `The Jira search limit must be a whole number of at least 1, not ${String(limit)}.`)
  const siteFields = await fieldMemory.fieldsOf(client, { signal })
  const fields = jiraIssueFieldsFor(siteFields)
  const subject = 'the issue search'

  const issues: JiraIssue[] = []
  const seenTokens = new Set<string>()
  let nextPageToken: string | undefined
  for (;;) {
    const page = objectOf(await client.request<unknown>('/rest/api/3/search/jql', {
      method: 'POST',
      body: { jql: query, fields, maxResults: Math.min(SEARCH_PAGE_SIZE, limit - issues.length), nextPageToken },
      signal,
      subject,
    }))
    if (!page || !Array.isArray(page.issues)) throw new JiraApiError('invalid_response', `Jira at ${client.site} sent no issues for ${subject} (check that the site is a Jira Cloud site).`)
    for (const raw of page.issues) {
      const issue = jiraIssueOf(raw, client.site, siteFields)
      if (issue) issues.push(issue)
    }
    const token = page.isLast === true ? undefined : stringOf(page.nextPageToken)
    if (issues.length >= limit) return { issues: issues.slice(0, limit), truncated: token !== undefined || issues.length > limit }
    // A repeated token or an empty page that claims more would loop for ever; what was read is all there is.
    if (token === undefined || page.issues.length === 0 || seenTokens.has(token)) return { issues, truncated: false }
    seenTokens.add(token)
    nextPageToken = token
  }
}

/** One issue by key (or id), with its description as markdown. `not_found` when it does not exist or the token's owner cannot see it. */
export async function getJiraIssue(client: JiraRestClient, key: string, { signal, fieldMemory = jiraSiteFieldMemory }: JiraReadOptions = {}): Promise<JiraIssueDetail> {
  const wanted = issueKeyOf(key)
  const siteFields = await fieldMemory.fieldsOf(client, { signal })
  const subject = `issue ${wanted}`
  const raw = await client.request<unknown>(`/rest/api/3/issue/${encodeURIComponent(wanted)}`, {
    query: { fields: jiraIssueFieldsFor(siteFields, true).join(',') },
    signal,
    subject,
  })
  const issue = jiraIssueDetailOf(raw, client.site, siteFields)
  if (!issue) throw new JiraApiError('invalid_response', `Jira at ${client.site} sent no issue for ${subject} (check that the site is a Jira Cloud site).`)
  return issue
}

/**
 * An issue's comments, oldest first, bodies as markdown (GET /rest/api/3/issue/{key}/comment, ordered by creation). When the
 * issue has more than `limit`, the newest `limit` are answered and `truncated` is true.
 */
export async function listJiraComments(client: JiraRestClient, key: string, { limit = DEFAULT_JIRA_COMMENT_LIMIT, signal }: JiraCommentOptions = {}): Promise<JiraCommentList> {
  const wanted = issueKeyOf(key)
  if (!Number.isInteger(limit) || limit < 1) throw new JiraApiError('bad_request', `The Jira comment limit must be a whole number of at least 1, not ${String(limit)}.`)
  const subject = `the comments of issue ${wanted}`
  const page = async (startAt: number) => {
    const raw = objectOf(await client.request<unknown>(`/rest/api/3/issue/${encodeURIComponent(wanted)}/comment`, {
      query: { startAt, maxResults: COMMENT_PAGE_SIZE, orderBy: 'created' },
      signal,
      subject,
    }))
    if (!raw || !Array.isArray(raw.comments)) throw new JiraApiError('invalid_response', `Jira at ${client.site} sent no comments for ${subject} (check that the site is a Jira Cloud site).`)
    const total = typeof raw.total === 'number' && Number.isInteger(raw.total) ? raw.total : undefined
    return { comments: raw.comments, total }
  }

  // The first page says how many there are; when that is more than the limit, read on from where the newest `limit` start.
  const first = await page(0)
  const total = first.total ?? Number.POSITIVE_INFINITY
  const from = Number.isFinite(total) ? Math.max(0, total - limit) : 0
  const reuse = from < first.comments.length
  const raws: unknown[] = reuse ? first.comments.slice(from) : []
  let startAt = reuse ? first.comments.length : from
  let lastPageSize = reuse ? first.comments.length : Number.POSITIVE_INFINITY
  while (startAt < total && lastPageSize > 0 && (Number.isFinite(total) || raws.length < limit)) {
    const next = await page(startAt)
    raws.push(...next.comments)
    startAt += next.comments.length
    lastPageSize = next.comments.length
  }
  const comments = raws.map(raw => jiraCommentOf(raw, client.site, wanted)).filter((comment): comment is JiraComment => comment !== undefined)
  // With no total from Jira, the oldest `limit` read are kept.
  const kept = Number.isFinite(total) ? comments.slice(-limit) : comments.slice(0, limit)
  return { comments: kept, truncated: Number.isFinite(total) ? total > limit : comments.length > limit }
}

/**
 * The people who can be assigned issues in every one of the given projects (GET /rest/api/3/user/assignable/multiProjectSearch),
 * by display name. Jira only looks through the first thousand users of the site; give `query` to find someone beyond them.
 */
export async function listJiraAssignablePeople(client: JiraRestClient, projectKeys: readonly string[], { query, signal }: JiraPeopleOptions = {}): Promise<JiraUser[]> {
  const keys = [...new Set(projectKeys.map(projectKey => projectKey.trim()).filter(Boolean))]
  if (keys.length === 0) throw new JiraApiError('bad_request', 'No Jira project key was given to find assignable people in.')
  const subject = `the people assignable in ${keys.length === 1 ? 'project' : 'projects'} ${keys.join(', ')}`
  const raw = await client.request<unknown>('/rest/api/3/user/assignable/multiProjectSearch', {
    query: { projectKeys: keys.join(','), query: query?.trim() || undefined, startAt: 0, maxResults: PEOPLE_RANGE },
    signal,
    subject,
  })
  if (!Array.isArray(raw)) throw new JiraApiError('invalid_response', `Jira at ${client.site} sent no people for ${subject} (check that the site is a Jira Cloud site).`)
  const people = new Map<string, JiraUser>()
  for (const one of raw) {
    if (objectOf(one)?.active === false) continue
    const person = jiraUserOf(one)
    if (person && !people.has(person.accountId)) people.set(person.accountId, person)
  }
  return [...people.values()].sort((a, b) => a.displayName.localeCompare(b.displayName))
}

/**
 * The statuses an issue can move to now, in the order Jira's workflow lists its transitions (GET
 * /rest/api/3/issue/{key}/transitions). Each status comes once, with the first transition that leads there; transitions
 * Jira marks unavailable are left out. Jira may list a transition to the status the issue is already in.
 */
export async function listJiraReachableStatuses(client: JiraRestClient, key: string, { signal }: JiraCallOptions = {}): Promise<JiraReachableStatus[]> {
  const wanted = issueKeyOf(key)
  const subject = `the transitions of issue ${wanted}`
  const raw = objectOf(await client.request<unknown>(`/rest/api/3/issue/${encodeURIComponent(wanted)}/transitions`, { signal, subject }))
  if (!raw || !Array.isArray(raw.transitions)) throw new JiraApiError('invalid_response', `Jira at ${client.site} sent no transitions for ${subject} (check that the site is a Jira Cloud site).`)
  const reachable = new Map<string, JiraReachableStatus>()
  for (const transition of arrayOf(raw.transitions)) {
    const status = jiraReachableStatusOf(transition)
    if (status && !reachable.has(status.id)) reachable.set(status.id, status)
  }
  return [...reachable.values()]
}

function issueKeyOf(key: string): string {
  const wanted = key.trim()
  if (!wanted) throw new JiraApiError('bad_request', 'No Jira issue key was given.')
  return wanted
}
