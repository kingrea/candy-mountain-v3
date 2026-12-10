import type { MaybeRefOrGetter } from 'vue'
import type { JiraUser } from '../../src/wire'
import type { JiraIssuesStoredFilters } from '../utils/jira-issues-filters'

/** The useState key of a project's search, people filter and Show done (its cookie is `jira-issues.filters.<project>`). */
export function jiraIssuesFiltersStateKey(slug: string): string {
  return `jira-issues:filters:${slug}`
}

/**
 * The project's search, people filter and Show done, remembered per project across navigation and reloads
 * (useJiraIssuesRemembered). The people filter follows `me` (the list's token owner) until someone changes it; choosing
 * nobody is choosing everyone, and is remembered as such. The control and the list both read the filters through this.
 */
export function useJiraIssuesFilters(slug: string, me: MaybeRefOrGetter<Pick<JiraUser, 'accountId'> | null>) {
  const stored = useJiraIssuesRemembered<JiraIssuesStoredFilters>(jiraIssuesFiltersStateKey(slug), {
    read: jiraIssuesReadStoredFilters,
    isDefault: jiraIssuesIsDefaultFilters,
  })

  function update(change: Partial<JiraIssuesStoredFilters>) {
    stored.value = { ...stored.value, ...change }
  }

  /** The filters in force, for jiraIssuesMatchesFilters. */
  const filters = computed(() => jiraIssuesFilterState(stored.value, toValue(me)))

  const search = computed({
    get: () => stored.value.search,
    set: (value: string) => update({ search: value }),
  })
  const showDone = computed({
    get: () => stored.value.showDone,
    set: (value: boolean) => update({ showDone: value }),
  })
  /** The people shown (account ids and JIRA_ISSUES_UNASSIGNED), just `me` until changed; empty is everyone. */
  const people = computed({
    get: () => filters.value.people,
    set: (value: readonly string[]) => update({ people: [...new Set(value)] }),
  })
  /** Someone changed the people filter, rather than it following `me`. */
  const peopleChosen = computed(() => stored.value.people !== null)
  /** The search or the people filter leave issues out (Show done only ever adds). */
  const narrowed = computed(() => filters.value.search.trim() !== '' || filters.value.people.length > 0)

  /** Adds a person (or Unassigned) to the people shown, or takes them out. */
  function setPerson(value: string, shown: boolean) {
    const current = people.value
    if (current.includes(value) === shown) return
    people.value = shown ? [...current, value] : current.filter(person => person !== value)
  }

  /** Back to the start: the people filter follows `me` again. */
  function justMe() {
    update({ people: null })
  }

  function everyone() {
    update({ people: [] })
  }

  /** Clears the search and shows everyone; Show done stays as it is, since it only ever shows more. */
  function clear() {
    update({ search: '', people: [] })
  }

  return { filters, search, showDone, people, peopleChosen, narrowed, setPerson, justMe, everyone, clear }
}
