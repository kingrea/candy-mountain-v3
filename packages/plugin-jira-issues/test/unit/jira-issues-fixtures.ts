import { defineComponent, h, type Component } from 'vue'
import { useJiraIssuesFilters } from '../../app/composables/useJiraIssuesFilters'
import type { JiraIssue, JiraIssueListResponse, JiraSprint, JiraStatus, JiraUser } from '../../src/wire'

export const SITE = 'https://acme.atlassian.net'

export const ME: JiraUser = { accountId: 'acc-me', displayName: 'Jack Example', emailAddress: 'jack@example.com', avatarUrl: null }
export const ALEX: JiraUser = { accountId: 'acc-alex', displayName: 'Alex Other', emailAddress: null, avatarUrl: 'https://avatar.example/alex.png' }

export const TO_DO: JiraStatus = { id: '10000', name: 'To Do', category: 'to_do' }
export const IN_PROGRESS: JiraStatus = { id: '3', name: 'In Progress', category: 'in_progress' }
export const DONE: JiraStatus = { id: '10001', name: 'Done', category: 'done' }

export const ACTIVE_SPRINT: JiraSprint = {
  id: 7,
  name: 'Sprint 7',
  state: 'active',
  startDate: '2026-12-01T09:00:00.000Z',
  endDate: '2026-12-14T17:00:00.000Z',
  completeDate: null,
}
export const NEXT_SPRINT: JiraSprint = {
  id: 9,
  name: 'Sprint 8',
  state: 'future',
  startDate: '2026-12-15T09:00:00.000Z',
  endDate: '2026-12-28T17:00:00.000Z',
  completeDate: null,
}
export const LATER_SPRINT: JiraSprint = {
  id: 8,
  name: 'Sprint 9',
  state: 'future',
  startDate: '2026-12-29T09:00:00.000Z',
  endDate: '2027-01-11T17:00:00.000Z',
  completeDate: null,
}
export const UNPLANNED_SPRINT: JiraSprint = {
  id: 3,
  name: 'Someday',
  state: 'future',
  startDate: null,
  endDate: null,
  completeDate: null,
}

export function jiraIssue(key: string, overrides: Partial<JiraIssue> = {}): JiraIssue {
  return {
    key,
    summary: `Summary of ${key}`,
    status: TO_DO,
    type: { id: '10002', name: 'Story', iconUrl: null, subtask: false, hierarchyLevel: 0 },
    priority: { id: '3', name: 'Medium', iconUrl: null },
    assignee: null,
    reporter: ME,
    labels: [],
    parent: null,
    sprint: null,
    storyPoints: null,
    created: '2026-11-01T10:00:00.000Z',
    updated: '2026-12-09T10:00:00.000Z',
    url: `${SITE}/browse/${key}`,
    ...overrides,
  }
}

export function jiraList(issues: JiraIssue[], overrides: Partial<JiraIssueListResponse> = {}): JiraIssueListResponse {
  return {
    site: SITE,
    projectKeys: ['ABC'],
    issues,
    people: [ALEX, ME],
    me: ME,
    readAt: '2026-12-10T08:30:00.000Z',
    truncated: false,
    ...overrides,
  }
}

/**
 * A list as the route answers it, most recently updated first, so the sprints arrive out of order: a later sprint's
 * issue first, a backlog issue between, a done issue in the active sprint.
 */
export function sprintList(): JiraIssueListResponse {
  return jiraList([
    jiraIssue('ABC-9', { sprint: LATER_SPRINT, summary: 'Polish the export' }),
    jiraIssue('ABC-4', { summary: 'Write the onboarding guide' }),
    jiraIssue('ABC-1', {
      sprint: ACTIVE_SPRINT,
      summary: 'Fix the login redirect',
      status: IN_PROGRESS,
      type: { id: '10004', name: 'Bug', iconUrl: null, subtask: false, hierarchyLevel: 0 },
      priority: { id: '1', name: 'Highest', iconUrl: null },
      assignee: ALEX,
    }),
    jiraIssue('ABC-7', { sprint: NEXT_SPRINT }),
    jiraIssue('ABC-2', { sprint: ACTIVE_SPRINT, status: DONE, summary: 'Ship the release notes' }),
    jiraIssue('ABC-3', { sprint: ACTIVE_SPRINT, assignee: ME }),
    jiraIssue('ABC-5', { status: DONE }),
    jiraIssue('ABC-6', { sprint: UNPLANNED_SPRINT, priority: null }),
  ])
}

/**
 * The component (a page or the list) as it renders once someone chose Everyone in the people filter, which otherwise
 * starts on just me: for tests about which issues show whoever they are assigned to. Props and listeners pass through.
 */
export function showingEveryone(component: Component, slug = 'acme'): Component {
  return defineComponent({
    inheritAttrs: false,
    setup(_, { attrs }) {
      useJiraIssuesFilters(slug, null).everyone()
      return () => h(component, attrs)
    },
  })
}
