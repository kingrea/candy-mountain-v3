import type { JiraIssue, JiraSprint, JiraSprintState } from '../../src/wire'
import { jiraIssuesIsDone } from './jira-issues-list'

/** One group of the list, whatever the issues are grouped by. Rendering takes only this shape. */
export interface JiraIssuesListGroup {
  /**
   * Stable across reads and unique across groupings, `<grouping>:<id>` (`sprint:42`, `sprint:none`), since the
   * remembered collapsed groups are keyed by it.
   */
  key: string
  title: string
  /** A short line beside the title, such as a sprint's state and dates; null for none. */
  detail: string | null
  /** The issues shown, in display order. */
  issues: JiraIssue[]
  /** Issues of the group that are not done, counting those a filter hides. */
  openCount: number
  /** Every issue of the group, counting those a filter hides (done ones included). */
  totalCount: number
}

export const JIRA_ISSUES_BACKLOG_GROUP_KEY = 'sprint:none'

export function jiraIssuesSprintGroupKey(sprintId: number): string {
  return `sprint:${sprintId}`
}

const SPRINT_STATE_ORDER: Record<JiraSprintState, number> = { active: 0, future: 1, closed: 2 }

/** Active sprints first, then future sprints by start (unplanned ones last), then any closed one; ties by id. */
export function jiraIssuesCompareSprints(a: JiraSprint, b: JiraSprint): number {
  const byState = SPRINT_STATE_ORDER[a.state] - SPRINT_STATE_ORDER[b.state]
  if (byState !== 0) return byState
  if (a.startDate !== b.startDate) {
    if (a.startDate === null) return 1
    if (b.startDate === null) return -1
    return a.startDate < b.startDate ? -1 : 1
  }
  return a.id - b.id
}

const STATE_LABELS: Record<JiraSprintState, string> = { active: 'Active', future: 'Future', closed: 'Closed' }

function shortDate(iso: string): string {
  return new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(new Date(iso))
}

/** `Active · 1 Dec – 14 Dec`, or the state alone for a sprint without dates. */
export function jiraIssuesSprintDetail(sprint: JiraSprint): string {
  const state = STATE_LABELS[sprint.state]
  if (sprint.startDate && sprint.endDate) return `${state} · ${shortDate(sprint.startDate)} – ${shortDate(sprint.endDate)}`
  if (sprint.startDate) return `${state} · from ${shortDate(sprint.startDate)}`
  return state
}

function groupOf(key: string, title: string, detail: string | null, issues: JiraIssue[]): JiraIssuesListGroup {
  return {
    key,
    title,
    detail,
    issues,
    openCount: issues.filter(issue => !jiraIssuesIsDone(issue)).length,
    totalCount: issues.length,
  }
}

/**
 * Groups the list by sprint: the active sprint(s), the future sprints in start order, then Backlog for issues in no
 * sprint. Only sprints holding an issue appear; Backlog appears only when an issue is in no sprint. Within a group the
 * issues keep the list's order (most recently updated first). Done issues are kept: hiding them is a filter's job.
 */
export function jiraIssuesGroupBySprint(issues: readonly JiraIssue[]): JiraIssuesListGroup[] {
  const sprints = new Map<number, { sprint: JiraSprint, issues: JiraIssue[] }>()
  const backlog: JiraIssue[] = []
  for (const issue of issues) {
    if (!issue.sprint) {
      backlog.push(issue)
      continue
    }
    const entry = sprints.get(issue.sprint.id)
    if (entry) entry.issues.push(issue)
    else sprints.set(issue.sprint.id, { sprint: issue.sprint, issues: [issue] })
  }
  const groups = [...sprints.values()]
    .sort((a, b) => jiraIssuesCompareSprints(a.sprint, b.sprint))
    .map(({ sprint, issues }) => groupOf(jiraIssuesSprintGroupKey(sprint.id), sprint.name, jiraIssuesSprintDetail(sprint), issues))
  if (backlog.length > 0) groups.push(groupOf(JIRA_ISSUES_BACKLOG_GROUP_KEY, 'Backlog', null, backlog))
  return groups
}

/**
 * Keeps the issues `keep` accepts and drops groups left with none. Counts stay those of the whole group, so a group
 * still says how many issues it holds when a filter hides some.
 */
export function jiraIssuesFilterGroups(groups: readonly JiraIssuesListGroup[], keep: (issue: JiraIssue) => boolean): JiraIssuesListGroup[] {
  return groups
    .map(group => ({ ...group, issues: group.issues.filter(keep) }))
    .filter(group => group.issues.length > 0)
}
