import { layerApiError } from '@crab-shack/platform-web/test'
import type { JiraIssueChangeResponse, JiraIssueDetail, JiraIssueListResponse, JiraIssuesError, JiraStatus } from '../../src/wire'
import { ALEX, IN_PROGRESS, jiraIssue, jiraList } from './jira-issues-fixtures'
import { fullDetail } from './jira-issues-detail-fixtures'

/** ABC-1 as the list holds it, matching fullDetail(): In Progress, assigned to Alex. */
export function changeList(overrides: Partial<JiraIssueListResponse> = {}): JiraIssueListResponse {
  return jiraList([
    jiraIssue('ABC-1', { summary: 'Fix the login redirect', status: IN_PROGRESS, assignee: ALEX }),
    jiraIssue('ABC-4', { summary: 'Write the onboarding guide' }),
  ], overrides)
}

/** What moving or assigning ABC-1 answers: fullDetail()'s issue with the given fields, and where it can move from there. */
export function changeAnswer(issue: Partial<JiraIssueDetail>, reachableStatuses: JiraStatus[] = []): JiraIssueChangeResponse {
  return { issue: { ...fullDetail().issue, ...issue }, reachableStatuses }
}

/** A failed write as the daemon answers it: the routes' error body (or the gate's), with the code's extra fields. */
export function writeFailure(status: number, error: { code: string, message: string } & Partial<Omit<JiraIssuesError, 'code' | 'message'>>) {
  return Object.assign(layerApiError(error.code, error.message, status), { data: { error } })
}
