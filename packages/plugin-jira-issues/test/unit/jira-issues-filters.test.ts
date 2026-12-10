import { describe, expect, it } from 'vitest'
import { jiraIssuesFiltersStateKey } from '../../app/composables/useJiraIssuesFilters'
import { jiraIssuesGroupByStateKey } from '../../app/composables/useJiraIssuesGrouping'
import { jiraIssuesRememberedCookieName } from '../../app/composables/useJiraIssuesRemembered'
import {
  JIRA_ISSUES_DEFAULT_FILTERS,
  JIRA_ISSUES_UNASSIGNED,
  jiraIssuesFilterState,
  jiraIssuesIsDefaultFilters,
  jiraIssuesMatchesFilters,
  jiraIssuesMatchesPeople,
  jiraIssuesMatchesSearch,
  jiraIssuesPeopleLabel,
  jiraIssuesPersonOptions,
  jiraIssuesReadStoredFilters,
} from '../../app/utils/jira-issues-filters'
import { JIRA_ACCOUNT_ID_PATTERN } from '../../src/wire'
import { ALEX, DONE, jiraIssue, ME } from './jira-issues-fixtures'

const SAM = { accountId: 'acc-sam', displayName: 'Sam Third', emailAddress: null, avatarUrl: null }

describe('jiraIssuesMatchesSearch', () => {
  const issue = jiraIssue('ABC-12', { summary: 'Fix the login redirect' })

  it('matches the key and the summary in any case, every word somewhere', () => {
    expect(jiraIssuesMatchesSearch(issue, 'abc-12')).toBe(true)
    expect(jiraIssuesMatchesSearch(issue, 'LOGIN')).toBe(true)
    expect(jiraIssuesMatchesSearch(issue, '  redirect   abc-1 ')).toBe(true)
    expect(jiraIssuesMatchesSearch(issue, 'login export')).toBe(false)
    expect(jiraIssuesMatchesSearch(issue, 'ABC-13')).toBe(false)
  })

  it('matches everything when blank', () => {
    expect(jiraIssuesMatchesSearch(issue, '')).toBe(true)
    expect(jiraIssuesMatchesSearch(issue, '   ')).toBe(true)
  })
})

describe('jiraIssuesMatchesPeople', () => {
  it('keeps the chosen assignees and, as Unassigned, the issues with none', () => {
    expect(jiraIssuesMatchesPeople(jiraIssue('ABC-1', { assignee: ME }), [ME.accountId, JIRA_ISSUES_UNASSIGNED])).toBe(true)
    expect(jiraIssuesMatchesPeople(jiraIssue('ABC-2'), [ME.accountId, JIRA_ISSUES_UNASSIGNED])).toBe(true)
    expect(jiraIssuesMatchesPeople(jiraIssue('ABC-3', { assignee: ALEX }), [ME.accountId, JIRA_ISSUES_UNASSIGNED])).toBe(false)
    expect(jiraIssuesMatchesPeople(jiraIssue('ABC-2'), [ME.accountId])).toBe(false)
  })

  it('keeps everyone when nobody is chosen', () => {
    expect(jiraIssuesMatchesPeople(jiraIssue('ABC-3', { assignee: ALEX }), [])).toBe(true)
    expect(jiraIssuesMatchesPeople(jiraIssue('ABC-2'), [])).toBe(true)
  })

  it('uses an Unassigned value no account id can be', () => {
    expect(JIRA_ACCOUNT_ID_PATTERN.test(JIRA_ISSUES_UNASSIGNED)).toBe(false)
  })
})

describe('jiraIssuesMatchesFilters', () => {
  it('hides done issues unless Show done, and needs the search and the people to match too', () => {
    const done = jiraIssue('ABC-5', { status: DONE, assignee: ME })
    const everyone = { search: '', people: [], showDone: false }
    expect(jiraIssuesMatchesFilters(done, everyone)).toBe(false)
    expect(jiraIssuesMatchesFilters(done, { ...everyone, showDone: true })).toBe(true)
    expect(jiraIssuesMatchesFilters(done, { search: 'abc-5', people: [ALEX.accountId], showDone: true })).toBe(false)
    expect(jiraIssuesMatchesFilters(done, { search: 'abc-6', people: [], showDone: true })).toBe(false)
  })
})

describe('the remembered filters', () => {
  it('start on just me until the people filter is changed, and a change to nobody is everyone', () => {
    expect(jiraIssuesFilterState(JIRA_ISSUES_DEFAULT_FILTERS, ME).people).toEqual([ME.accountId])
    expect(jiraIssuesFilterState({ ...JIRA_ISSUES_DEFAULT_FILTERS, people: [] }, ME).people).toEqual([])
    expect(jiraIssuesFilterState({ ...JIRA_ISSUES_DEFAULT_FILTERS, people: [ALEX.accountId] }, ME).people).toEqual([ALEX.accountId])
    // Before the list says who 'me' is, nobody is left out.
    expect(jiraIssuesFilterState(JIRA_ISSUES_DEFAULT_FILTERS, null).people).toEqual([])
  })

  it('are worth keeping only when something was chosen', () => {
    expect(jiraIssuesIsDefaultFilters(JIRA_ISSUES_DEFAULT_FILTERS)).toBe(true)
    expect(jiraIssuesIsDefaultFilters({ ...JIRA_ISSUES_DEFAULT_FILTERS, people: [] })).toBe(false)
    expect(jiraIssuesIsDefaultFilters({ ...JIRA_ISSUES_DEFAULT_FILTERS, search: 'x' })).toBe(false)
    expect(jiraIssuesIsDefaultFilters({ ...JIRA_ISSUES_DEFAULT_FILTERS, showDone: true })).toBe(false)
  })

  it('read back what was stored, and the defaults from anything unreadable', () => {
    const stored = { search: 'login', people: [ME.accountId, JIRA_ISSUES_UNASSIGNED], showDone: true }
    expect(jiraIssuesReadStoredFilters(JSON.parse(JSON.stringify(stored)))).toEqual(stored)
    expect(jiraIssuesReadStoredFilters({ search: '', people: [], showDone: false }).people).toEqual([])
    expect(jiraIssuesReadStoredFilters(undefined)).toEqual(JIRA_ISSUES_DEFAULT_FILTERS)
    expect(jiraIssuesReadStoredFilters('nonsense')).toEqual(JIRA_ISSUES_DEFAULT_FILTERS)
    expect(jiraIssuesReadStoredFilters({ search: 3, people: 'acc-me', showDone: 'yes' })).toEqual(JIRA_ISSUES_DEFAULT_FILTERS)
    expect(jiraIssuesReadStoredFilters({ people: ['acc-me', 'acc-me', 'not an id', 4] }).people).toEqual(['acc-me'])
  })

  it('live in a cookie per project whose name holds no colon', () => {
    expect(jiraIssuesRememberedCookieName(jiraIssuesFiltersStateKey('acme'))).toBe('jira-issues.filters.acme')
    expect(jiraIssuesRememberedCookieName(jiraIssuesGroupByStateKey('beta-2'))).toBe('jira-issues.group-by.beta-2')
  })
})

describe('the people choices', () => {
  it('offer me first, then Unassigned, then everyone else in the list’s order', () => {
    expect(jiraIssuesPersonOptions([ALEX, ME, SAM], ME).map(option => [option.value, option.label])).toEqual([
      [ME.accountId, 'Jack Example (me)'],
      [JIRA_ISSUES_UNASSIGNED, 'Unassigned'],
      [ALEX.accountId, 'Alex Other'],
      [SAM.accountId, 'Sam Third'],
    ])
    // 'me' is offered even when the people leave them out.
    expect(jiraIssuesPersonOptions([ALEX], ME)[0]!.value).toBe(ME.accountId)
  })

  it('are summed up on the filter’s button', () => {
    const options = jiraIssuesPersonOptions([ALEX, ME, SAM], ME)
    expect(jiraIssuesPeopleLabel([], ME, options)).toBe('Everyone')
    expect(jiraIssuesPeopleLabel([ME.accountId], ME, options)).toBe('Me')
    expect(jiraIssuesPeopleLabel([ME.accountId, JIRA_ISSUES_UNASSIGNED], ME, options)).toBe('Me, Unassigned')
    expect(jiraIssuesPeopleLabel([ALEX.accountId], ME, options)).toBe('Alex Other')
    expect(jiraIssuesPeopleLabel([ME.accountId, ALEX.accountId, SAM.accountId], ME, options)).toBe('Me +2')
  })
})
