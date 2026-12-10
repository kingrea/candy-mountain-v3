import { describe, expect, it } from 'vitest'
import { jiraIssuesFilterGroups, jiraIssuesGroupBySprint, jiraIssuesSprintDetail, JIRA_ISSUES_BACKLOG_GROUP_KEY } from '../../app/utils/jira-issues-groups'
import { jiraIssuesIsDone, jiraIssuesLoadError, jiraIssuesLoadErrorText } from '../../app/utils/jira-issues-list'
import { ACTIVE_SPRINT, jiraIssue, NEXT_SPRINT, sprintList, UNPLANNED_SPRINT } from './jira-issues-fixtures'

describe('jiraIssuesGroupBySprint', () => {
  it('puts the active sprint first, future sprints by start with unplanned ones last, then Backlog', () => {
    const groups = jiraIssuesGroupBySprint(sprintList().issues)
    expect(groups.map(group => group.title)).toEqual(['Sprint 7', 'Sprint 8', 'Sprint 9', 'Someday', 'Backlog'])
    expect(groups.map(group => group.key)).toEqual(['sprint:7', 'sprint:9', 'sprint:8', 'sprint:3', JIRA_ISSUES_BACKLOG_GROUP_KEY])
  })

  it('keeps the list order inside a group and counts open and total, done issues included', () => {
    const [active, , , , backlog] = jiraIssuesGroupBySprint(sprintList().issues)
    expect(active!.issues.map(issue => issue.key)).toEqual(['ABC-1', 'ABC-2', 'ABC-3'])
    expect([active!.openCount, active!.totalCount]).toEqual([2, 3])
    expect(backlog!.issues.map(issue => issue.key)).toEqual(['ABC-4', 'ABC-5'])
    expect([backlog!.openCount, backlog!.totalCount]).toEqual([1, 2])
  })

  it('leaves Backlog out when every issue is in a sprint, and answers nothing for no issues', () => {
    expect(jiraIssuesGroupBySprint([jiraIssue('ABC-1', { sprint: ACTIVE_SPRINT })]).map(group => group.key)).toEqual(['sprint:7'])
    expect(jiraIssuesGroupBySprint([])).toEqual([])
  })

  it('orders two active sprints by start', () => {
    const parallel = { ...NEXT_SPRINT, id: 11, name: 'Parallel', state: 'active' as const, startDate: '2026-11-20T09:00:00.000Z' }
    const groups = jiraIssuesGroupBySprint([jiraIssue('ABC-1', { sprint: ACTIVE_SPRINT }), jiraIssue('ABC-2', { sprint: parallel })])
    expect(groups.map(group => group.title)).toEqual(['Parallel', 'Sprint 7'])
  })

  it('describes a sprint by its state and dates', () => {
    expect(jiraIssuesSprintDetail(ACTIVE_SPRINT)).toMatch(/^Active · .+ – .+$/)
    expect(jiraIssuesSprintDetail(UNPLANNED_SPRINT)).toBe('Future')
  })
})

describe('jiraIssuesFilterGroups', () => {
  it('hides the rows a filter drops, drops emptied groups and keeps the counts', () => {
    const groups = jiraIssuesFilterGroups(
      jiraIssuesGroupBySprint([jiraIssue('ABC-1', { status: { id: '1', name: 'Done', category: 'done' } }), jiraIssue('ABC-2', { sprint: ACTIVE_SPRINT })]),
      issue => !jiraIssuesIsDone(issue),
    )
    expect(groups.map(group => group.key)).toEqual(['sprint:7'])
    const withDone = jiraIssuesFilterGroups(jiraIssuesGroupBySprint(sprintList().issues), issue => !jiraIssuesIsDone(issue))
    const backlog = withDone.find(group => group.key === JIRA_ISSUES_BACKLOG_GROUP_KEY)!
    expect(backlog.issues.map(issue => issue.key)).toEqual(['ABC-4'])
    expect([backlog.openCount, backlog.totalCount]).toEqual([1, 2])
  })
})

describe('jiraIssuesLoadError', () => {
  it('reads the routes error body with Jira’s words and wait', () => {
    const error = jiraIssuesLoadError({ data: { error: { code: 'jira_rate_limited', message: 'Jira is rate limiting.', jiraMessage: 'Slow down', retryAfterSeconds: 30 } } })
    expect(error.code).toBe('jira_rate_limited')
    expect(jiraIssuesLoadErrorText(error)).toBe('Jira is rate limiting. Jira said: Slow down Jira asked to wait 30 seconds before trying again.')
  })

  it('reads a gate refusal and a bare failure', () => {
    expect(jiraIssuesLoadError({ data: { error: { code: 'not_ready', message: 'Jira is not connected.' } } })).toMatchObject({ code: 'not_ready', message: 'Jira is not connected.' })
    expect(jiraIssuesLoadError(new Error('fetch failed'))).toMatchObject({ code: 'unknown', message: 'fetch failed' })
  })
})
