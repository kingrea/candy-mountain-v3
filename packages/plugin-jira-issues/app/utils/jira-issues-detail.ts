import { JIRA_ISSUE_KEY_PATTERN, JIRA_ISSUES_VIEW_PATH, type JiraIssuesErrorBody } from '../../src/wire'
import type { JiraIssuesLoadError } from './jira-issues-list'

/**
 * One issue's useAsyncData key, so the slide-over, the issue's page and a write all share one read. Jira keys are case
 * insensitive, so `abc-1` and `ABC-1` share it.
 */
export function jiraIssuesDetailKey(slug: string, issueKey: string): string {
  return `jira-issues:detail:${slug}:${issueKey.toUpperCase()}`
}

/**
 * The Jira page of a project, or one issue's own page in it (`/p/<project>/jira-issues/<KEY>`, what the wire's
 * jiraIssueViewRoute gives with the product's prefix).
 */
export function jiraIssuesPagePath(slug: string, issueKey?: string): string {
  return issueKey === undefined
    ? workspacePath(slug, JIRA_ISSUES_VIEW_PATH)
    : workspacePath(slug, JIRA_ISSUES_VIEW_PATH, encodeURIComponent(issueKey))
}

/** True for a key Jira could have; anything else is answered as not found without asking the daemon. */
export function jiraIssuesIsIssueKey(value: string): boolean {
  return JIRA_ISSUE_KEY_PATTERN.test(value)
}

/** The failure a malformed key is read as: the routes' own `not_found` body, so it takes the same path as Jira's. */
export function jiraIssuesMalformedKeyError(issueKey: string): { data: JiraIssuesErrorBody } {
  return { data: { error: { code: 'not_found', message: `“${issueKey}” is not a Jira issue key.` } } }
}

/** No such issue for this project: Jira has none, the token's owner cannot see it, or the connection does not name its project. */
export function jiraIssuesIsNotFound(error: JiraIssuesLoadError | null): boolean {
  return error?.code === 'not_found'
}

/** A time from Jira for a person: the date and time, in the browser's locale and zone. */
export function jiraIssuesDateTimeLabel(iso: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso))
}
