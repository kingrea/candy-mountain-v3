import { JIRA_ACCOUNT_ID_PATTERN, type JiraIssue, type JiraUser } from '../../src/wire'
import { jiraIssuesIsDone } from './jira-issues-list'

/** Unassigned among the people filter's choices. Never an account id: JIRA_ACCOUNT_ID_PATTERN has no parentheses. */
export const JIRA_ISSUES_UNASSIGNED = '(unassigned)'

/** Which issues the list shows, as the predicate takes it. */
export interface JiraIssuesFilterState {
  /** Words that must each appear in the key or the summary, in any case; blank matches every issue. */
  search: string
  /** Account ids and JIRA_ISSUES_UNASSIGNED, any of which an issue's assignee must be; empty means everyone. */
  people: readonly string[]
  /** Done issues show too; otherwise they are hidden. */
  showDone: boolean
}

/** The choices as a project remembers them. */
export interface JiraIssuesStoredFilters {
  search: string
  /**
   * The people chosen, or null while nobody changed the people filter, which then follows the list's `me`. An empty
   * list is a choice too: everyone.
   */
  people: string[] | null
  showDone: boolean
}

export const JIRA_ISSUES_DEFAULT_FILTERS: Readonly<JiraIssuesStoredFilters> = Object.freeze({ search: '', people: null, showDone: false })

function isPersonChoice(value: unknown): value is string {
  return typeof value === 'string' && (value === JIRA_ISSUES_UNASSIGNED || JIRA_ACCOUNT_ID_PATTERN.test(value))
}

/** What a stored value holds, field by field: anything unreadable falls back to its default. */
export function jiraIssuesReadStoredFilters(stored: unknown): JiraIssuesStoredFilters {
  const record = typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {}
  return {
    search: typeof record.search === 'string' ? record.search : JIRA_ISSUES_DEFAULT_FILTERS.search,
    people: Array.isArray(record.people) ? [...new Set(record.people.filter(isPersonChoice))] : null,
    showDone: record.showDone === true,
  }
}

/** Nothing chosen: no search, the people filter never changed, done hidden. */
export function jiraIssuesIsDefaultFilters(filters: JiraIssuesStoredFilters): boolean {
  return filters.search === '' && filters.people === null && !filters.showDone
}

/** The filters in force: the people filter, until changed, is just `me` (when `me` is not known yet, nobody is left out). */
export function jiraIssuesFilterState(stored: JiraIssuesStoredFilters, me: Pick<JiraUser, 'accountId'> | null): JiraIssuesFilterState {
  return {
    search: stored.search,
    people: stored.people ?? (me ? [me.accountId] : []),
    showDone: stored.showDone,
  }
}

function searchTerms(search: string): string[] {
  return search.trim().toLowerCase().split(/\s+/).filter(term => term !== '')
}

/** Every word of the search appears in the issue's key or its summary, ignoring case. */
export function jiraIssuesMatchesSearch(issue: Pick<JiraIssue, 'key' | 'summary'>, search: string): boolean {
  const terms = searchTerms(search)
  if (terms.length === 0) return true
  const key = issue.key.toLowerCase()
  const summary = issue.summary.toLowerCase()
  return terms.every(term => key.includes(term) || summary.includes(term))
}

/** The issue's assignee is one of `people` (JIRA_ISSUES_UNASSIGNED for none), or `people` is empty. */
export function jiraIssuesMatchesPeople(issue: Pick<JiraIssue, 'assignee'>, people: readonly string[]): boolean {
  if (people.length === 0) return true
  return people.includes(issue.assignee?.accountId ?? JIRA_ISSUES_UNASSIGNED)
}

/** Whether the list shows the issue: the one predicate the list filters its groups with. */
export function jiraIssuesMatchesFilters(issue: JiraIssue, filters: JiraIssuesFilterState): boolean {
  return (filters.showDone || !jiraIssuesIsDone(issue))
    && jiraIssuesMatchesPeople(issue, filters.people)
    && jiraIssuesMatchesSearch(issue, filters.search)
}

/** One choice of the people filter. */
export interface JiraIssuesPersonOption {
  /** An account id, or JIRA_ISSUES_UNASSIGNED. */
  value: string
  label: string
  avatarUrl: string | null
}

/** The people filter's choices: me first, then Unassigned, then everyone else in the list's order (by display name). */
export function jiraIssuesPersonOptions(people: readonly JiraUser[], me: JiraUser): JiraIssuesPersonOption[] {
  return [
    { value: me.accountId, label: `${me.displayName} (me)`, avatarUrl: me.avatarUrl },
    { value: JIRA_ISSUES_UNASSIGNED, label: 'Unassigned', avatarUrl: null },
    ...people
      .filter(person => person.accountId !== me.accountId)
      .map(person => ({ value: person.accountId, label: person.displayName, avatarUrl: person.avatarUrl })),
  ]
}

/**
 * What the people filter's button says: Everyone, Me, a name, two of them (`Me, Unassigned`), or the first and how many
 * more (`Me +2`). An account id no longer among the people counts without a name.
 */
export function jiraIssuesPeopleLabel(people: readonly string[], me: Pick<JiraUser, 'accountId'> | null, options: readonly JiraIssuesPersonOption[]): string {
  if (people.length === 0) return 'Everyone'
  const names = people.map((value) => {
    if (me && value === me.accountId) return 'Me'
    if (value === JIRA_ISSUES_UNASSIGNED) return 'Unassigned'
    return options.find(option => option.value === value)?.label ?? '1 person'
  })
  if (names.length <= 2) return names.join(', ')
  return `${names[0]} +${names.length - 1}`
}
