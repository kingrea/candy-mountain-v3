import { describe, expect, it } from 'vitest'
import { jiraIssuesFilterGroups, JIRA_ISSUES_BACKLOG_GROUP_KEY } from '../../app/utils/jira-issues-groups'
import {
  jiraIssuesDefaultGroupBy,
  jiraIssuesGroupByAssignee,
  jiraIssuesGroupByEpic,
  jiraIssuesGroupByStatus,
  jiraIssuesGroupIssues,
  jiraIssuesIsGroupBy,
  JIRA_ISSUES_GROUP_BY_OPTIONS,
  JIRA_ISSUES_NO_EPIC_GROUP_KEY,
  JIRA_ISSUES_UNASSIGNED_GROUP_KEY,
} from '../../app/utils/jira-issues-grouping'
import { jiraIssuesIsDone } from '../../app/utils/jira-issues-list'
import type { JiraIssueParent, JiraIssueType, JiraStatus, JiraUser } from '../../src/wire'
import { ACTIVE_SPRINT, ALEX, DONE, IN_PROGRESS, jiraIssue, ME, sprintList, TO_DO } from './jira-issues-fixtures'

const EPIC_TYPE: JiraIssueType = { id: '10000', name: 'Epic', iconUrl: null, subtask: false, hierarchyLevel: 1 }
const STORY_TYPE: JiraIssueType = { id: '10002', name: 'Story', iconUrl: null, subtask: false, hierarchyLevel: 0 }
const SUBTASK_TYPE: JiraIssueType = { id: '10003', name: 'Sub-task', iconUrl: null, subtask: true, hierarchyLevel: -1 }

const CHECKOUT: JiraIssueParent = { key: 'ABC-20', summary: 'Checkout', type: EPIC_TYPE }
const SIGN_IN: JiraIssueParent = { key: 'ABC-3', summary: 'Sign-in', type: EPIC_TYPE }

const BACKLOG_STATUS: JiraStatus = { id: '10010', name: 'Backlog', category: 'to_do' }
const REVIEW: JiraStatus = { id: '5', name: 'review', category: 'in_progress' }
const WONT_DO: JiraStatus = { id: '10020', name: 'Won\'t do', category: 'done' }

const ZED: JiraUser = { accountId: 'acc-zed', displayName: 'Zed Last', emailAddress: null, avatarUrl: null }
const ALEX_TWIN: JiraUser = { accountId: 'acc-alex-2', displayName: 'alex other', emailAddress: null, avatarUrl: null }

function keysOf(group: { issues: { key: string }[] }) {
  return group.issues.map(issue => issue.key)
}

describe('jiraIssuesGroupByEpic', () => {
  const issues = [
    jiraIssue('ABC-31', { parent: CHECKOUT }),
    jiraIssue('ABC-30', { parent: null }),
    jiraIssue('ABC-12', { parent: SIGN_IN, status: DONE }),
    // A sub-task of a listed story goes under the story's epic.
    jiraIssue('ABC-41', { type: SUBTASK_TYPE, parent: { key: 'ABC-11', summary: 'Password reset', type: STORY_TYPE } }),
    jiraIssue('ABC-11', { parent: SIGN_IN }),
    // A sub-task whose story is not listed has no known epic.
    jiraIssue('ABC-42', { type: SUBTASK_TYPE, parent: { key: 'ABC-99', summary: 'Unlisted story', type: STORY_TYPE } }),
    // An epic itself sits under its own parent, here none.
    jiraIssue('ABC-20', { type: EPIC_TYPE, summary: 'Checkout' }),
    jiraIssue('ABC-32', { parent: CHECKOUT }),
  ]

  it('puts the issues under their epic in key order, then No epic', () => {
    const groups = jiraIssuesGroupByEpic(issues)
    expect(groups.map(group => group.key)).toEqual(['epic:ABC-3', 'epic:ABC-20', JIRA_ISSUES_NO_EPIC_GROUP_KEY])
    expect(groups.map(group => [group.title, group.detail])).toEqual([['Sign-in', 'ABC-3'], ['Checkout', 'ABC-20'], ['No epic', null]])
    expect(groups.map(keysOf)).toEqual([['ABC-12', 'ABC-41', 'ABC-11'], ['ABC-31', 'ABC-32'], ['ABC-30', 'ABC-42', 'ABC-20']])
  })

  it('counts open and total over the whole group, done issues included', () => {
    const [signIn] = jiraIssuesGroupByEpic(issues)
    expect([signIn!.openCount, signIn!.totalCount]).toEqual([2, 3])
  })

  it('leaves No epic out when every issue has an epic', () => {
    expect(jiraIssuesGroupByEpic([jiraIssue('ABC-31', { parent: CHECKOUT })]).map(group => group.key)).toEqual(['epic:ABC-20'])
    expect(jiraIssuesGroupByEpic([])).toEqual([])
  })
})

describe('jiraIssuesGroupByStatus', () => {
  const issues = [
    jiraIssue('ABC-1', { status: WONT_DO }),
    jiraIssue('ABC-2', { status: REVIEW }),
    jiraIssue('ABC-3', { status: DONE }),
    jiraIssue('ABC-4', { status: TO_DO }),
    jiraIssue('ABC-5', { status: IN_PROGRESS }),
    jiraIssue('ABC-6', { status: BACKLOG_STATUS }),
    jiraIssue('ABC-7', { status: TO_DO }),
    jiraIssue('ABC-8', { status: DONE }),
  ]

  it('orders to do, then in progress, then done by category, and by name within a category', () => {
    const groups = jiraIssuesGroupByStatus(issues)
    expect(groups.map(group => group.title)).toEqual(['Backlog', 'To Do', 'In Progress', 'review', 'Done', 'Won\'t do'])
    expect(groups.map(group => group.key)).toEqual(['status:10010', 'status:10000', 'status:3', 'status:5', 'status:10001', 'status:10020'])
    expect(groups.map(group => group.detail)).toEqual(['To do', 'To do', 'In progress', 'In progress', 'Done', 'Done'])
    expect(groups.map(keysOf)).toEqual([['ABC-6'], ['ABC-4', 'ABC-7'], ['ABC-5'], ['ABC-2'], ['ABC-3', 'ABC-8'], ['ABC-1']])
  })

  it('counts a done-category group as none open, all in its total', () => {
    const done = jiraIssuesGroupByStatus(issues).find(group => group.key === 'status:10001')!
    expect([done.openCount, done.totalCount]).toEqual([0, 2])
    const toDo = jiraIssuesGroupByStatus(issues).find(group => group.key === 'status:10000')!
    expect([toDo.openCount, toDo.totalCount]).toEqual([2, 2])
  })

  it('drops the done groups once done issues are hidden, keeping the others whole', () => {
    const visible = jiraIssuesFilterGroups(jiraIssuesGroupByStatus(issues), issue => !jiraIssuesIsDone(issue))
    expect(visible.map(group => group.title)).toEqual(['Backlog', 'To Do', 'In Progress', 'review'])
  })

  it('has no catch-all group, since every issue has a status', () => {
    expect(jiraIssuesGroupByStatus([jiraIssue('ABC-1')]).map(group => group.key)).toEqual(['status:10000'])
    expect(jiraIssuesGroupByStatus([])).toEqual([])
  })
})

describe('jiraIssuesGroupByAssignee', () => {
  const issues = [
    jiraIssue('ABC-1', { assignee: ZED }),
    jiraIssue('ABC-2'),
    jiraIssue('ABC-3', { assignee: ME, status: DONE }),
    jiraIssue('ABC-4', { assignee: ALEX_TWIN }),
    jiraIssue('ABC-5', { assignee: ALEX }),
    jiraIssue('ABC-6', { assignee: ME }),
    jiraIssue('ABC-7', { status: DONE }),
  ]

  it('orders people by name, ties by account, then Unassigned', () => {
    const groups = jiraIssuesGroupByAssignee(issues)
    expect(groups.map(group => group.key)).toEqual(['assignee:acc-alex', 'assignee:acc-alex-2', 'assignee:acc-me', 'assignee:acc-zed', JIRA_ISSUES_UNASSIGNED_GROUP_KEY])
    expect(groups.map(group => group.title)).toEqual(['Alex Other', 'alex other', 'Jack Example', 'Zed Last', 'Unassigned'])
    expect(groups.map(keysOf)).toEqual([['ABC-5'], ['ABC-4'], ['ABC-3', 'ABC-6'], ['ABC-1'], ['ABC-2', 'ABC-7']])
    const unassigned = groups.at(-1)!
    expect([unassigned.openCount, unassigned.totalCount]).toEqual([1, 2])
  })

  it('leaves Unassigned out when every issue is assigned', () => {
    expect(jiraIssuesGroupByAssignee([jiraIssue('ABC-1', { assignee: ME })]).map(group => group.key)).toEqual(['assignee:acc-me'])
  })
})

describe('jiraIssuesDefaultGroupBy', () => {
  it('starts on Sprint when an issue is in a sprint, done ones included, and for no issues', () => {
    expect(jiraIssuesDefaultGroupBy(sprintList().issues)).toBe('sprint')
    expect(jiraIssuesDefaultGroupBy([jiraIssue('ABC-1'), jiraIssue('ABC-2', { sprint: ACTIVE_SPRINT, status: DONE })])).toBe('sprint')
    expect(jiraIssuesDefaultGroupBy([])).toBe('sprint')
  })

  it('starts on Status when no listed issue is in any sprint', () => {
    expect(jiraIssuesDefaultGroupBy([jiraIssue('ABC-1'), jiraIssue('ABC-2', { status: IN_PROGRESS })])).toBe('status')
  })
})

describe('jiraIssuesGroupIssues', () => {
  it('groups by the chosen grouping, with keys that never collide across groupings', () => {
    const issues = sprintList().issues
    expect(jiraIssuesGroupIssues('sprint', issues).at(-1)!.key).toBe(JIRA_ISSUES_BACKLOG_GROUP_KEY)
    expect(jiraIssuesGroupIssues('epic', issues).map(group => group.key)).toEqual([JIRA_ISSUES_NO_EPIC_GROUP_KEY])
    expect(jiraIssuesGroupIssues('status', issues).map(group => group.key)).toEqual(['status:10000', 'status:3', 'status:10001'])
    expect(jiraIssuesGroupIssues('assignee', issues).map(group => group.key)).toEqual(['assignee:acc-alex', 'assignee:acc-me', JIRA_ISSUES_UNASSIGNED_GROUP_KEY])
    const all = JIRA_ISSUES_GROUP_BY_OPTIONS.flatMap(option => jiraIssuesGroupIssues(option.value, issues).map(group => group.key))
    expect(new Set(all).size).toBe(all.length)
  })

  it('knows its groupings', () => {
    expect(JIRA_ISSUES_GROUP_BY_OPTIONS.map(option => option.label)).toEqual(['Sprint', 'Epic', 'Status', 'Assignee'])
    expect(jiraIssuesIsGroupBy('epic')).toBe(true)
    expect(jiraIssuesIsGroupBy('board')).toBe(false)
  })
})
