/**
 * Write operations over a signed-in client: move an issue to another status, assign or unassign it, and add a comment.
 * Each answers the issue or the comment as Jira then has it, in the read operations' shapes. Every write appears in Jira as
 * the token's owner. A failure is the client's JiraApiError, except a status the issue cannot reach now, which is a
 * JiraStatusUnreachableError carrying the statuses it can reach.
 */
import { jiraCommentOf, type JiraComment, type JiraIssueDetail, type JiraStatus } from './issue-shapes'
import { markdownToAdf } from './markdown-to-adf'
import { getJiraIssue, listJiraReachableStatuses, type JiraReadOptions } from './read-operations'
import { JiraApiError, type JiraCallOptions, type JiraRestClient } from './rest-client'

/** Longest comment accepted, in characters of markdown; Jira refuses text fields over 32 767. The plugin's wire contract uses the same limit. */
export const JIRA_COMMENT_MAX_LENGTH = 32_000

/** Options of a move or an assignment, which re-read the issue afterwards: a signal, and where the site's field ids are remembered. */
export type JiraWriteOptions = JiraReadOptions

/**
 * The issue cannot move to the status asked for from where it is now: no transition of its workflow leads there. Not a
 * JiraApiError, because Jira was not asked to move it; `code` tells it apart. `reachableStatuses` are the statuses it can
 * move to now, as plain statuses, possibly none.
 */
export class JiraStatusUnreachableError extends Error {
  readonly code = 'status_unreachable' as const
  /** The issue's key as it was asked for. */
  readonly issueKey: string
  /** The status id asked for. */
  readonly statusId: string
  /** The status the issue is in now, when Jira said. */
  readonly currentStatus: JiraStatus | null
  /** The statuses the issue can move to now, in the order Jira's workflow lists them; may be empty. */
  readonly reachableStatuses: JiraStatus[]

  constructor(issueKey: string, statusId: string, currentStatus: JiraStatus | null, reachableStatuses: JiraStatus[]) {
    const from = currentStatus ? ` from ${currentStatus.name}` : ''
    const choices = reachableStatuses.length
      ? `It can move to ${reachableStatuses.map(status => `${status.name} (${status.id})`).join(', ')}.`
      : 'Its workflow offers no status to move it to now.'
    super(`Issue ${issueKey} cannot move to the status with id ${statusId}${from}. ${choices}`)
    this.name = 'JiraStatusUnreachableError'
    this.issueKey = issueKey
    this.statusId = statusId
    this.currentStatus = currentStatus
    this.reachableStatuses = reachableStatuses
  }
}

/**
 * Moves an issue to the status with id `statusId` through the first transition its workflow offers to it now (GET then POST
 * /rest/api/3/issue/{key}/transitions), and answers the issue as Jira then has it. When no transition leads there and the
 * issue is already in that status, nothing is sent and the issue is answered as it is; otherwise it fails with
 * JiraStatusUnreachableError. A transition whose screen demands fields fails with Jira's reason as `bad_request`.
 */
export async function moveJiraIssue(client: JiraRestClient, key: string, statusId: string, { signal, fieldMemory }: JiraWriteOptions = {}): Promise<JiraIssueDetail> {
  const wanted = issueKeyOf(key)
  const target = statusId.trim()
  if (!target) throw new JiraApiError('bad_request', `No status was given to move issue ${wanted} to.`)

  const reachable = await listJiraReachableStatuses(client, wanted, { signal })
  const match = reachable.find(status => status.id === target)
  if (!match) {
    const issue = await getJiraIssue(client, wanted, { signal, fieldMemory })
    if (issue.status.id === target) return issue
    throw new JiraStatusUnreachableError(wanted, target, issue.status, reachable.map(({ id, name, category }) => ({ id, name, category })))
  }

  await client.request<unknown>(`/rest/api/3/issue/${encodeURIComponent(wanted)}/transitions`, {
    method: 'POST',
    body: { transition: { id: match.transitionId } },
    signal,
    subject: `moving issue ${wanted} to ${match.name}`,
  })
  return getJiraIssue(client, wanted, { signal, fieldMemory })
}

/**
 * Assigns an issue to the person with Jira account id `accountId`, or unassigns it with null (PUT
 * /rest/api/3/issue/{key}/assignee), and answers the issue as Jira then has it. Jira refuses an unknown account, or one that
 * cannot be assigned issues in the issue's project, as `bad_request` with its reason.
 */
export async function assignJiraIssue(client: JiraRestClient, key: string, accountId: string | null, { signal, fieldMemory }: JiraWriteOptions = {}): Promise<JiraIssueDetail> {
  const wanted = issueKeyOf(key)
  const account = accountId === null ? null : accountId.trim()
  if (account === '') throw new JiraApiError('bad_request', `No Jira account id was given to assign issue ${wanted} to; give null to unassign it.`)
  // Jira reads "-1" as "the project's default assignee", which is not a person.
  if (account === '-1') throw new JiraApiError('bad_request', `'-1' is not a Jira account id; give a person's account id, or null to unassign issue ${wanted}.`)

  await client.request<unknown>(`/rest/api/3/issue/${encodeURIComponent(wanted)}/assignee`, {
    method: 'PUT',
    body: { accountId: account },
    signal,
    subject: account === null ? `unassigning issue ${wanted}` : `assigning issue ${wanted} to account ${account}`,
  })
  return getJiraIssue(client, wanted, { signal, fieldMemory })
}

/**
 * Adds a comment, given as markdown and sent in Jira's document format (POST /rest/api/3/issue/{key}/comment), and answers it
 * as Jira then has it, its body read back as markdown. A blank comment, one with nothing Jira would show, or one longer than
 * JIRA_COMMENT_MAX_LENGTH is refused as `bad_request` before anything is sent.
 */
export async function addJiraComment(client: JiraRestClient, key: string, markdown: string, { signal }: JiraCallOptions = {}): Promise<JiraComment> {
  const wanted = issueKeyOf(key)
  if (!markdown.trim()) throw new JiraApiError('bad_request', `The comment on issue ${wanted} is empty.`)
  if (markdown.length > JIRA_COMMENT_MAX_LENGTH) {
    throw new JiraApiError('bad_request', `The comment on issue ${wanted} is ${markdown.length} characters long; at most ${JIRA_COMMENT_MAX_LENGTH} are accepted.`)
  }
  const body = markdownToAdf(markdown)
  if (body.content.length === 0) throw new JiraApiError('bad_request', `The comment on issue ${wanted} has nothing Jira would show.`)

  const subject = `a new comment on issue ${wanted}`
  const raw = await client.request<unknown>(`/rest/api/3/issue/${encodeURIComponent(wanted)}/comment`, { method: 'POST', body: { body }, signal, subject })
  const comment = jiraCommentOf(raw, client.site, wanted)
  if (!comment) throw new JiraApiError('invalid_response', `Jira at ${client.site} sent no comment for ${subject} (check that the site is a Jira Cloud site).`)
  return comment
}

function issueKeyOf(key: string): string {
  const wanted = key.trim()
  if (!wanted) throw new JiraApiError('bad_request', 'No Jira issue key was given.')
  return wanted
}
