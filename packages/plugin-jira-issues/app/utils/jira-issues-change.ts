import type { RegistryResponse } from '@crab-shack/platform-sdk'
import { isJiraIssuesErrorBody, JIRA_ISSUES_WRITE_TOOL, type JiraStatus, type JiraUser } from '../../src/wire'
import { jiraIssuesLoadError, jiraIssuesLoadErrorText } from './jira-issues-list'

/**
 * The person holds `jira-issues.write` in the project on screen, as the registry the page's gate reads says (the
 * plugin's tools for this person there): the detail then offers its status and assignee controls. The daemon's own gate
 * on the write routes stays the real check.
 */
export function jiraIssuesCanWrite(registry: RegistryResponse | null): boolean {
  return registry?.plugins.some(plugin => plugin.id === 'jira-issues' && plugin.tools.includes(JIRA_ISSUES_WRITE_TOOL)) ?? false
}

/** The assignee picker's Unassign entry: never an Atlassian account id (JIRA_ACCOUNT_ID_PATTERN). */
export const JIRA_ISSUES_UNASSIGN_VALUE = '\u0000unassign'

export interface JiraIssuesAssigneeItem {
  label: string
  /** The person's account id, or JIRA_ISSUES_UNASSIGN_VALUE. */
  value: string
  /** The person's email address, when their Jira profile shows it: tells apart two people of one name. */
  description?: string
  avatar?: { src?: string, alt: string }
  icon?: string
}

/** A person's name in the picker, with "(me)" for the connection's token owner. */
export function jiraIssuesPersonLabel(person: JiraUser, me: JiraUser | null): string {
  return me && person.accountId === me.accountId ? `${person.displayName} (me)` : person.displayName
}

/**
 * Who the assignee picker offers: the list's `people` (already ordered by name), the current assignee kept when the
 * list does not name them so the picker never shows blank, and Unassign while someone is assigned.
 */
export function jiraIssuesAssigneeItems(people: readonly JiraUser[], current: JiraUser | null, me: JiraUser | null): JiraIssuesAssigneeItem[] {
  const all = current && !people.some(person => person.accountId === current.accountId) ? [...people, current] : people
  const items: JiraIssuesAssigneeItem[] = all.map(person => ({
    label: jiraIssuesPersonLabel(person, me),
    value: person.accountId,
    ...(person.emailAddress ? { description: person.emailAddress } : {}),
    avatar: { ...(person.avatarUrl ? { src: person.avatarUrl } : {}), alt: person.displayName },
  }))
  if (current) items.push({ label: 'Unassign', value: JIRA_ISSUES_UNASSIGN_VALUE, icon: 'i-lucide-user-x' })
  return items
}

/** The account id to assign from what the picker chose; null unassigns. */
export function jiraIssuesAssigneeFromSelection(value: string | null | undefined): string | null {
  return value == null || value === JIRA_ISSUES_UNASSIGN_VALUE ? null : value
}

/** True when `person` is the connection's token owner, compared by account id. */
export function jiraIssuesIsMe(person: JiraUser | null, me: JiraUser | null): boolean {
  return person !== null && me !== null && person.accountId === me.accountId
}

/** Why moving or assigning failed, for the alert under the control. The control keeps showing the value it had. */
export interface JiraIssuesChangeFailure {
  /** What was tried, such as "Couldn't move ABC-1 to Done". */
  title: string
  /** The route's (or the gate's) message, then Jira's own words and how long Jira asked to wait, when given. */
  description: string
  /** One of the routes' codes, a gate code such as `not_granted` or `not_ready`, or `unknown`. */
  code: string
  /** On `status_unreachable`: where the issue can move now, which the status control offers from then on. */
  reachableStatuses: JiraStatus[] | null
}

/** Reads a failed write: the routes' error body, the gate's (told apart by `error.code`), or the request's own failure. */
export function jiraIssuesChangeFailure(title: string, error: unknown): JiraIssuesChangeFailure {
  const read = jiraIssuesLoadError(error)
  const data = (error as { data?: unknown } | null)?.data
  const reachableStatuses = isJiraIssuesErrorBody(data) && data.error.code === 'status_unreachable' ? (data.error.reachableStatuses ?? []) : null
  return { title, description: jiraIssuesLoadErrorText(read), code: read.code, reachableStatuses }
}
