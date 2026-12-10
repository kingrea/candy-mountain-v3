import type { JiraComment, JiraIssueDetail, JiraIssueResponse, JiraStatus } from '../../src/wire'
import { ACTIVE_SPRINT, ALEX, DONE, IN_PROGRESS, jiraIssue, ME, SITE, TO_DO } from './jira-issues-fixtures'

/** Markup an attacker could put in a Jira description or comment: none of it may run or become an element. */
export const HOSTILE_SCRIPT = '<script>window.jiraIssuesPwned = true</script>'
export const HOSTILE_IMAGE = '<img src="x" onerror="window.jiraIssuesPwned = true">'
export const HOSTILE_INLINE = '<b onmouseover="window.jiraIssuesPwned = true">hover me</b>'

export const DESCRIPTION = [
  'Steps to reproduce:',
  '',
  '1. Sign in with **SSO**',
  '2. Watch the redirect',
  '',
  HOSTILE_SCRIPT,
  '',
  HOSTILE_IMAGE,
  '',
  'See [the runbook](https://example.com/runbook), not [this one](javascript:window.jiraIssuesPwned=true).',
].join('\n')

export function jiraIssueDetail(key: string, overrides: Partial<JiraIssueDetail> = {}): JiraIssueDetail {
  return { ...jiraIssue(key), description: null, ...overrides }
}

export function jiraComment(id: string, overrides: Partial<JiraComment> = {}): JiraComment {
  return {
    id,
    author: ALEX,
    body: `Comment ${id}`,
    created: '2026-12-08T09:15:00.000Z',
    updated: '2026-12-08T09:15:00.000Z',
    url: `${SITE}/browse/ABC-1?focusedCommentId=${id}`,
    ...overrides,
  }
}

/** ABC-1 with every field set, a hostile description and hostile comments. */
export function fullDetail(): JiraIssueResponse {
  return {
    issue: jiraIssueDetail('ABC-1', {
      summary: 'Fix the login redirect',
      status: IN_PROGRESS,
      type: { id: '10004', name: 'Bug', iconUrl: null, subtask: false, hierarchyLevel: 0 },
      priority: { id: '1', name: 'Highest', iconUrl: null },
      assignee: ALEX,
      reporter: ME,
      labels: ['auth', 'regression'],
      parent: { key: 'ABC-100', summary: 'Sign-in overhaul', type: { id: '10000', name: 'Epic', iconUrl: null, subtask: false, hierarchyLevel: 1 } },
      sprint: ACTIVE_SPRINT,
      storyPoints: 3,
      created: '2026-11-01T10:00:00.000Z',
      updated: '2026-12-09T10:00:00.000Z',
      description: DESCRIPTION,
    }),
    reachableStatuses: [TO_DO, DONE] satisfies JiraStatus[],
    comments: [
      jiraComment('10010', { body: `Looks like ${HOSTILE_INLINE} to me.\n\n![tracker](javascript:window.jiraIssuesPwned=true)` }),
      jiraComment('10011', { author: null, body: `Fixed on *staging*.\n\n${HOSTILE_SCRIPT}`, updated: '2026-12-09T08:00:00.000Z' }),
    ],
    commentsTruncated: false,
  }
}
