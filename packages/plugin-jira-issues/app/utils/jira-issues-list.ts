import { isApiErrorBody } from '@crab-shack/platform-sdk'
import { isJiraIssuesErrorBody, type JiraIssue, type JiraIssuesErrorCode } from '../../src/wire'

/** The list's useAsyncData key, so other code can re-read it with refreshNuxtData. */
export function jiraIssuesListKey(slug: string): string {
  return `jira-issues:list:${slug}`
}

/** Done is Jira's status category, whatever the site calls the status itself. */
export function jiraIssuesIsDone(issue: Pick<JiraIssue, 'status'>): boolean {
  return issue.status.category === 'done'
}

export interface JiraIssuesLoadError {
  /** One of the routes' codes, a gate code such as `not_ready`, or `unknown` when the daemon gave no error body. */
  code: JiraIssuesErrorCode | (string & {})
  message: string
  /** Jira's own words, when it gave any. */
  jiraMessage: string | null
  /** Whole seconds Jira asked to wait, when it said. */
  retryAfterSeconds: number | null
}

/** What a failed read of the list says, from the routes' error body, the gate's, or the request itself. */
export function jiraIssuesLoadError(error: unknown): JiraIssuesLoadError {
  const data = (error as { data?: unknown } | null)?.data
  if (isJiraIssuesErrorBody(data)) {
    return {
      code: data.error.code,
      message: data.error.message,
      jiraMessage: data.error.jiraMessage ?? null,
      retryAfterSeconds: data.error.retryAfterSeconds ?? null,
    }
  }
  if (isApiErrorBody(data)) return { code: data.error.code, message: data.error.message, jiraMessage: null, retryAfterSeconds: null }
  return { code: 'unknown', message: error instanceof Error && error.message ? error.message : 'The request failed.', jiraMessage: null, retryAfterSeconds: null }
}

/** The error's sentences for a person: the message, then Jira's words and how long Jira asked to wait, when given. */
export function jiraIssuesLoadErrorText(error: JiraIssuesLoadError): string {
  const parts = [error.message]
  if (error.jiraMessage) parts.push(`Jira said: ${error.jiraMessage}`)
  if (error.retryAfterSeconds !== null) parts.push(`Jira asked to wait ${error.retryAfterSeconds} ${error.retryAfterSeconds === 1 ? 'second' : 'seconds'} before trying again.`)
  return parts.join(' ')
}
