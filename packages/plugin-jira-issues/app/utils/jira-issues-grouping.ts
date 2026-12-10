import { JIRA_EPIC_HIERARCHY_LEVEL, type JiraIssue, type JiraIssueParent, type JiraStatus, type JiraStatusCategory, type JiraUser } from '../../src/wire'
import { jiraIssuesGroupBySprint, type JiraIssuesListGroup } from './jira-issues-groups'
import { jiraIssuesIsDone } from './jira-issues-list'

/** What the list can be grouped by. */
export type JiraIssuesGroupBy = 'sprint' | 'epic' | 'status' | 'assignee'

export interface JiraIssuesGroupByOption {
  value: JiraIssuesGroupBy
  label: string
  icon: string
}

/** The choices in the order the control offers them. */
export const JIRA_ISSUES_GROUP_BY_OPTIONS: readonly JiraIssuesGroupByOption[] = [
  { value: 'sprint', label: 'Sprint', icon: 'i-lucide-calendar-range' },
  { value: 'epic', label: 'Epic', icon: 'i-lucide-zap' },
  { value: 'status', label: 'Status', icon: 'i-lucide-circle-dot' },
  { value: 'assignee', label: 'Assignee', icon: 'i-lucide-user' },
]

export function jiraIssuesIsGroupBy(value: unknown): value is JiraIssuesGroupBy {
  return JIRA_ISSUES_GROUP_BY_OPTIONS.some(option => option.value === value)
}

/**
 * The grouping a project's list starts on before anyone chose one: Sprint, unless the list holds issues and none of
 * them is in a sprint (a Kanban project, say), when one Backlog group would hold everything and Status is used instead.
 */
export function jiraIssuesDefaultGroupBy(issues: readonly JiraIssue[]): JiraIssuesGroupBy {
  if (issues.length === 0 || issues.some(issue => issue.sprint !== null)) return 'sprint'
  return 'status'
}

export const JIRA_ISSUES_NO_EPIC_GROUP_KEY = 'epic:none'
export const JIRA_ISSUES_UNASSIGNED_GROUP_KEY = 'assignee:none'

export function jiraIssuesEpicGroupKey(epicKey: string): string {
  return `epic:${epicKey}`
}

export function jiraIssuesStatusGroupKey(statusId: string): string {
  return `status:${statusId}`
}

export function jiraIssuesAssigneeGroupKey(accountId: string): string {
  return `assignee:${accountId}`
}

function listGroup(key: string, title: string, detail: string | null, issues: JiraIssue[]): JiraIssuesListGroup {
  return {
    key,
    title,
    detail,
    issues,
    openCount: issues.filter(issue => !jiraIssuesIsDone(issue)).length,
    totalCount: issues.length,
  }
}

/** Buckets the issues by `idOf`, keeping the list's order inside each bucket and the first `what` seen for it. */
function bucket<T>(issues: readonly JiraIssue[], idOf: (issue: JiraIssue) => { id: string, what: T } | null) {
  const buckets = new Map<string, { what: T, issues: JiraIssue[] }>()
  const rest: JiraIssue[] = []
  for (const issue of issues) {
    const found = idOf(issue)
    if (!found) {
      rest.push(issue)
      continue
    }
    const entry = buckets.get(found.id)
    if (entry) entry.issues.push(issue)
    else buckets.set(found.id, { what: found.what, issues: [issue] })
  }
  return { buckets: [...buckets.values()], rest }
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

/** The issue's epic: its parent when the parent sits at Jira's epic level, else none (a sub-task's parent is a story). */
export function jiraIssuesEpicOf(issue: Pick<JiraIssue, 'parent'>): JiraIssueParent | null {
  return issue.parent && issue.parent.type.hierarchyLevel === JIRA_EPIC_HIERARCHY_LEVEL ? issue.parent : null
}

/** Issue keys in project order, then by number (`ABC-2` before `ABC-10`). */
export function jiraIssuesCompareKeys(a: string, b: string): number {
  return collator.compare(a, b)
}

/**
 * Groups the list by epic: one group per epic holding a listed issue, titled with the epic's summary and showing its
 * key, in key order (`ABC-2` before `ABC-10`, so the oldest epic first), then No epic for the rest. A sub-task, whose
 * parent is a story, goes under its story's epic when the story is listed too. An epic issue itself is grouped by its
 * own parent, so usually under No epic.
 */
export function jiraIssuesGroupByEpic(issues: readonly JiraIssue[]): JiraIssuesListGroup[] {
  const byKey = new Map(issues.map(issue => [issue.key, issue]))
  const { buckets, rest } = bucket(issues, (issue) => {
    const listedParent = issue.parent ? byKey.get(issue.parent.key) : undefined
    const epic = jiraIssuesEpicOf(issue) ?? (listedParent ? jiraIssuesEpicOf(listedParent) : null)
    return epic ? { id: epic.key, what: epic } : null
  })
  const groups = buckets
    .sort((a, b) => jiraIssuesCompareKeys(a.what.key, b.what.key))
    .map(({ what: epic, issues }) => listGroup(jiraIssuesEpicGroupKey(epic.key), epic.summary || epic.key, epic.key, issues))
  if (rest.length > 0) groups.push(listGroup(JIRA_ISSUES_NO_EPIC_GROUP_KEY, 'No epic', null, rest))
  return groups
}

const CATEGORY_ORDER: Record<JiraStatusCategory, number> = { to_do: 0, in_progress: 1, done: 2 }
const CATEGORY_LABELS: Record<JiraStatusCategory, string> = { to_do: 'To do', in_progress: 'In progress', done: 'Done' }

/** To do, then in progress, then done by category; by name within a category; ties by id. */
export function jiraIssuesCompareStatuses(a: JiraStatus, b: JiraStatus): number {
  return CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category]
    || collator.compare(a.name, b.name)
    || collator.compare(a.id, b.id)
}

/**
 * Groups the list by status: one group per status holding a listed issue, ordered by category (to do, in progress,
 * done) and by name within one, each showing its category. Every issue has a status, so there is no catch-all group.
 */
export function jiraIssuesGroupByStatus(issues: readonly JiraIssue[]): JiraIssuesListGroup[] {
  const { buckets } = bucket(issues, issue => ({ id: issue.status.id, what: issue.status }))
  return buckets
    .sort((a, b) => jiraIssuesCompareStatuses(a.what, b.what))
    .map(({ what: status, issues }) => listGroup(jiraIssuesStatusGroupKey(status.id), status.name, CATEGORY_LABELS[status.category], issues))
}

/**
 * Groups the list by assignee: one group per person assigned a listed issue, by display name (ties by account id),
 * then Unassigned.
 */
export function jiraIssuesGroupByAssignee(issues: readonly JiraIssue[]): JiraIssuesListGroup[] {
  const { buckets, rest } = bucket<JiraUser>(issues, issue => (issue.assignee ? { id: issue.assignee.accountId, what: issue.assignee } : null))
  const groups = buckets
    .sort((a, b) => collator.compare(a.what.displayName, b.what.displayName) || collator.compare(a.what.accountId, b.what.accountId))
    .map(({ what: person, issues }) => listGroup(jiraIssuesAssigneeGroupKey(person.accountId), person.displayName, null, issues))
  if (rest.length > 0) groups.push(listGroup(JIRA_ISSUES_UNASSIGNED_GROUP_KEY, 'Unassigned', null, rest))
  return groups
}

/**
 * The list's groups for a grouping. Each keeps the list's order inside a group (most recently updated first), counts
 * open and total over the whole group, and keeps done issues: hiding them is a filter's job.
 */
export function jiraIssuesGroupIssues(groupBy: JiraIssuesGroupBy, issues: readonly JiraIssue[]): JiraIssuesListGroup[] {
  switch (groupBy) {
    case 'sprint': return jiraIssuesGroupBySprint(issues)
    case 'epic': return jiraIssuesGroupByEpic(issues)
    case 'status': return jiraIssuesGroupByStatus(issues)
    case 'assignee': return jiraIssuesGroupByAssignee(issues)
  }
}
