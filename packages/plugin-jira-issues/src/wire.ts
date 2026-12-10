/**
 * The plugin's wire contract: everything that travels between its daemon routes and its web layer. Node-free; the root
 * entry re-exports it for the daemon side and the layer imports it relatively. Every route is a workspace route under
 * `/workspaces/:slug/jira-issues`, answers JSON and fails with `{ error: JiraIssuesError }` (the platform's ApiErrorBody
 * with extra fields). The package README lists the routes with what each takes and answers.
 *
 * The shapes mirror @candy-mountain/connection-jira's vocabulary (JiraUser, Jira's own field names such as `created`,
 * `startDate`, `hierarchyLevel`) without importing it, because the layer may not import daemon code. Jira's names for
 * statuses, issue types and priorities pass through as open strings: they differ per Jira site. The only closed lists
 * are the status category and the sprint state.
 */
import { WORKSPACES_PATH, workspaceViewRoute } from '@crab-shack/platform-sdk'

/** The connection type this plugin needs, brought by @candy-mountain/connection-jira. */
export const JIRA_CONNECTION = 'jira'

export const JIRA_ISSUES_VIEW = 'jira-issues'
/** The view's path under a project's web route (`/p/<project>/jira-issues`); one issue is at `<path>/<KEY>`. */
export const JIRA_ISSUES_VIEW_PATH = 'jira-issues'

/** Read Jira issues and their comments. */
export const JIRA_ISSUES_READ_TOOL = 'jira-issues.read'
/** Change an issue's status and assignee. */
export const JIRA_ISSUES_WRITE_TOOL = 'jira-issues.write'
/** Add a comment to an issue. */
export const JIRA_ISSUES_COMMENT_TOOL = 'jira-issues.comment'

// ---------------------------------------------------------------------------------------------------------------------
// Paths

/** `GET`: the project's issue list (JiraIssueListResponse). Query: JiraIssueListQuery. */
export function workspaceJiraIssuesPath(workspaceSlug: string): string {
  return `${WORKSPACES_PATH}/${encodeURIComponent(workspaceSlug)}/jira-issues`
}

/** `GET`: one issue in detail (JiraIssueResponse). */
export function workspaceJiraIssuePath(workspaceSlug: string, issueKey: string): string {
  return `${workspaceJiraIssuesPath(workspaceSlug)}/${encodeURIComponent(issueKey)}`
}

/** `POST` MoveJiraIssueRequest: move the issue to a status it can reach now (JiraIssueChangeResponse). */
export function workspaceJiraIssueStatusPath(workspaceSlug: string, issueKey: string): string {
  return `${workspaceJiraIssuePath(workspaceSlug, issueKey)}/status`
}

/** `PUT` AssignJiraIssueRequest: assign or unassign the issue (JiraIssueChangeResponse). */
export function workspaceJiraIssueAssigneePath(workspaceSlug: string, issueKey: string): string {
  return `${workspaceJiraIssuePath(workspaceSlug, issueKey)}/assignee`
}

/** `POST` AddJiraCommentRequest: add a comment (201 JiraCommentResponse). */
export function workspaceJiraIssueCommentsPath(workspaceSlug: string, issueKey: string): string {
  return `${workspaceJiraIssuePath(workspaceSlug, issueKey)}/comments`
}

/**
 * The web route of one issue's page in the product, such as `/p/acme/jira-issues/ABC-12`: what the list links to and
 * what agent tools hand people. `prefix` is the product's workspace URL prefix (`p` in Candy Mountain).
 */
export function jiraIssueViewRoute(prefix: string, workspaceSlug: string, issueKey: string): string {
  return workspaceViewRoute(prefix, workspaceSlug, `${JIRA_ISSUES_VIEW_PATH}/${encodeURIComponent(issueKey)}`)
}

// ---------------------------------------------------------------------------------------------------------------------
// Identifiers and limits

/** A Jira issue key, such as `ABC-12`. Routes accept a key in any case and answer with Jira's own (upper case) key. */
export const JIRA_ISSUE_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]*-[1-9][0-9]*$/
/** A Jira status id: Jira's ids are decimal numbers, sent as strings. */
export const JIRA_STATUS_ID_PATTERN = /^[0-9]{1,18}$/
/** An Atlassian account id, such as `5b10a2844c20165700ede21g` or `712020:8c5b1e2a-...`. */
export const JIRA_ACCOUNT_ID_PATTERN = /^[A-Za-z0-9:_-]{1,128}$/

/** The project key of an issue key (`ABC` of `ABC-12`), upper case. */
export function jiraProjectKeyOf(issueKey: string): string {
  return issueKey.slice(0, issueKey.lastIndexOf('-')).toUpperCase()
}

/** At most this many issues in a list; `truncated` says when there were more. */
export const JIRA_ISSUE_LIST_LIMIT = 1000
/** A list holds every issue that is not done, plus done issues updated within this many days. */
export const JIRA_DONE_WITHIN_DAYS = 30
/** An issue's detail holds at most its latest this many comments; `commentsTruncated` says when there were more. */
export const JIRA_COMMENT_LIMIT = 200
/** Longest comment body accepted, in characters; Jira refuses text fields over 32 767. */
export const JIRA_COMMENT_MAX_LENGTH = 32_000

// ---------------------------------------------------------------------------------------------------------------------
// Shapes

/** A status's category, in display order: to do, then in progress, then done. Jira's `new` is `to_do`, `indeterminate` is `in_progress`. */
export const JIRA_STATUS_CATEGORIES = ['to_do', 'in_progress', 'done'] as const
export type JiraStatusCategory = (typeof JIRA_STATUS_CATEGORIES)[number]

/** A sprint's state as Jira's agile API names it. */
export const JIRA_SPRINT_STATES = ['active', 'future', 'closed'] as const
export type JiraSprintState = (typeof JIRA_SPRINT_STATES)[number]

/** A Jira person, the same fields as @candy-mountain/connection-jira's JiraUser. */
export interface JiraUser {
  accountId: string
  displayName: string
  /** Null when the person's profile visibility hides it. */
  emailAddress: string | null
  /** The 48x48 avatar, when Jira gives one. */
  avatarUrl: string | null
}

/** A workflow status. `name` is the site's own (open string); `category` is the closed list. */
export interface JiraStatus {
  id: string
  name: string
  category: JiraStatusCategory
}

export interface JiraIssueType {
  id: string
  /** The site's own name, such as Story, Bug, Epic or Sub-task. */
  name: string
  iconUrl: string | null
  subtask: boolean
  /** Jira's hierarchy: 0 a standard issue, -1 a sub-task, 1 an epic (JIRA_EPIC_HIERARCHY_LEVEL), higher on Premium plans. */
  hierarchyLevel: number
}

/** The issue type hierarchy level of an epic. A parent at this level is the issue's epic. */
export const JIRA_EPIC_HIERARCHY_LEVEL = 1

export interface JiraPriority {
  id: string
  /** The site's own name, such as Highest or P2. */
  name: string
  iconUrl: string | null
}

/** An issue's parent: its epic, or for a sub-task the issue it belongs to. */
export interface JiraIssueParent {
  key: string
  summary: string
  type: JiraIssueType
}

export interface JiraSprint {
  id: number
  name: string
  state: JiraSprintState
  /** ISO 8601 UTC; null for a future sprint not yet planned. */
  startDate: string | null
  /** ISO 8601 UTC, the planned end; null for a future sprint not yet planned. */
  endDate: string | null
  /** ISO 8601 UTC, when it was closed; null unless closed. */
  completeDate: string | null
}

/** An issue as the list holds it. Every time is ISO 8601 in UTC (`Date#toISOString`), whatever offset Jira gave. */
export interface JiraIssue {
  /** Upper case, such as `ABC-12`. Its project key is `jiraProjectKeyOf(key)`. */
  key: string
  summary: string
  status: JiraStatus
  type: JiraIssueType
  /** Null when the site has priorities turned off or the issue has none. */
  priority: JiraPriority | null
  assignee: JiraUser | null
  reporter: JiraUser | null
  labels: string[]
  parent: JiraIssueParent | null
  /**
   * The sprint the issue is in now: its active sprint, else its next future sprint (earliest start, then lowest id),
   * else null. A sprint the issue was in that has closed is never reported, so null means backlog (or a site without
   * sprints), and `state` is `active` or `future` in practice.
   */
  sprint: JiraSprint | null
  /** Null when the site has no story points field or the issue has no estimate. */
  storyPoints: number | null
  created: string
  updated: string
  /** The issue's page on the Jira site, `<site>/browse/<key>`. */
  url: string
}

/** An issue in detail: the list's fields plus its description. */
export interface JiraIssueDetail extends JiraIssue {
  /** Markdown converted from Jira's document format; null when the issue has none. */
  description: string | null
}

export interface JiraComment {
  id: string
  /** Null when Jira no longer names the author (a deleted or anonymised account). */
  author: JiraUser | null
  /** Markdown converted from Jira's document format. */
  body: string
  created: string
  updated: string
  /** The comment on the Jira site, `<site>/browse/<key>?focusedCommentId=<id>`. */
  url: string
}

// ---------------------------------------------------------------------------------------------------------------------
// Requests and responses

/**
 * The list's query string. `fresh=true` skips the daemon's per-project cache (about 30 seconds) and reads Jira again;
 * `fresh=false` or no `fresh` may answer from the cache. Any other value is `invalid_request`. Filtering, search,
 * grouping and Show done happen in the browser over the one list, so the route takes nothing else.
 */
export interface JiraIssueListQuery {
  fresh?: boolean
}

export interface JiraIssueListResponse {
  /** The Jira site's origin, such as `https://acme.atlassian.net`. */
  site: string
  /** The Jira project keys the project's Jira connection names, upper case. Empty means the list is empty. */
  projectKeys: string[]
  /**
   * Every issue of `projectKeys` that is not done, plus the done ones updated within JIRA_DONE_WITHIN_DAYS, most
   * recently updated first, at most JIRA_ISSUE_LIST_LIMIT.
   */
  issues: JiraIssue[]
  /**
   * Who the people filter and the assignee picker offer: the people who can be assigned issues in `projectKeys`, plus
   * `me` and every assignee of a listed issue when Jira did not list them, each once, by display name.
   */
  people: JiraUser[]
  /** The owner of the connection's API token: 'me' in the product, and whose name Jira shows on every write. */
  me: JiraUser
  /** When this list was read from Jira (ISO 8601 UTC); older than the request when it came from the cache. */
  readAt: string
  /** True when Jira held more matching issues than JIRA_ISSUE_LIST_LIMIT; the least recently updated were left out. */
  truncated: boolean
}

export interface JiraIssueResponse {
  issue: JiraIssueDetail
  /** The statuses the issue can move to now, in the order Jira's workflow lists its transitions; may be empty. */
  reachableStatuses: JiraStatus[]
  /** The latest JIRA_COMMENT_LIMIT comments, oldest first. */
  comments: JiraComment[]
  /** True when the issue has older comments than these. */
  commentsTruncated: boolean
}

/** Move an issue to one of the detail's `reachableStatuses`. */
export interface MoveJiraIssueRequest {
  statusId: string
}

/** Assign to an account id, or unassign with null. */
export interface AssignJiraIssueRequest {
  accountId: string | null
}

/** What moving or assigning answers: the issue as Jira has it after the change, and where it can move from there. */
export interface JiraIssueChangeResponse {
  issue: JiraIssueDetail
  reachableStatuses: JiraStatus[]
}

export interface AddJiraCommentRequest {
  /** Markdown, not blank after trimming, at most JIRA_COMMENT_MAX_LENGTH characters. Sent to Jira as its document format. */
  body: string
}

export interface JiraCommentResponse {
  /** The comment as Jira then has it. */
  comment: JiraComment
}

// ---------------------------------------------------------------------------------------------------------------------
// Errors

/**
 * Every code the plugin's routes answer, with its HTTP status in JIRA_ISSUES_ERROR_STATUS. The platform's gate answers
 * before a route runs, with its own codes (`not_ready` 409, `not_granted` 403, `not_enabled` and `plugin_unknown` 404).
 * - `invalid_request`: a malformed key, query or body; nothing was sent to Jira.
 * - `not_found`: no such issue, the token's owner cannot see it, or it belongs to a Jira project the connection does not name.
 * - `status_unreachable`: the issue cannot move to that status from where it is now; carries `reachableStatuses`.
 * - `jira_refused`: Jira refused the request (its 400, 403 or another 4xx), such as a workflow that wants extra fields; carries `jiraMessage`.
 * - `jira_unauthorized`: Jira did not accept the connection's credentials (revoked or expired token); the connection needs fixing and re-testing.
 * - `jira_rate_limited`: Jira's rate limit; carries `retryAfterSeconds` when Jira said how long to wait.
 * - `jira_unavailable`: Jira answered with a server error, or with something that is not Jira's JSON; may carry `retryAfterSeconds`.
 * - `jira_unreachable`: no answer from Jira at all (DNS, connection, TLS).
 */
export const JIRA_ISSUES_ERROR_CODES = [
  'invalid_request',
  'not_found',
  'status_unreachable',
  'jira_refused',
  'jira_unauthorized',
  'jira_rate_limited',
  'jira_unavailable',
  'jira_unreachable',
] as const
export type JiraIssuesErrorCode = (typeof JIRA_ISSUES_ERROR_CODES)[number]

export const JIRA_ISSUES_ERROR_STATUS = {
  invalid_request: 400,
  not_found: 404,
  status_unreachable: 409,
  jira_refused: 422,
  jira_unauthorized: 502,
  jira_rate_limited: 429,
  jira_unavailable: 503,
  jira_unreachable: 504,
} as const satisfies Record<JiraIssuesErrorCode, number>

/** The `error` of a failed answer. The optional fields are present only where the code's description says. */
export interface JiraIssuesError {
  code: JiraIssuesErrorCode
  /** A sentence for a person, naming what failed and never holding a credential. */
  message: string
  /** Jira's own words: always on `jira_refused`, and on the other `jira_*` codes when Jira gave any. */
  jiraMessage?: string
  /** Whole seconds Jira said to wait, on `jira_rate_limited` and `jira_unavailable`, when Jira said. */
  retryAfterSeconds?: number
  /** On `status_unreachable`: the statuses the issue can move to now. */
  reachableStatuses?: JiraStatus[]
}

export interface JiraIssuesErrorBody {
  error: JiraIssuesError
}

/** True for a failed answer's body from these routes (a gate refusal also has `error.code` and `message`, but another code). */
export function isJiraIssuesErrorBody(value: unknown): value is JiraIssuesErrorBody {
  const error = (value as { error?: { code?: unknown, message?: unknown } } | null)?.error
  return typeof error?.message === 'string' && (JIRA_ISSUES_ERROR_CODES as readonly unknown[]).includes(error.code)
}
