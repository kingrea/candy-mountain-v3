import type { MaybeRefOrGetter } from 'vue'
import type { JiraIssue } from '../../src/wire'
import type { JiraIssuesGroupBy } from '../utils/jira-issues-grouping'

/** The useState key of a project's grouping choice. */
export function jiraIssuesGroupByStateKey(slug: string): string {
  return `jira-issues:group-by:${slug}`
}

/**
 * How the project's list is grouped: the person's choice, remembered per project, or until they choose one the
 * default for the issues listed (Sprint, or Status when no listed issue is in a sprint). The choice is the only state
 * here and lives in useState under jiraIssuesGroupByStateKey(slug), kept in a cookie by useJiraIssuesRemembered, so it
 * outlives a re-read, a trip to another page of the project and back, and a reload of the browser tab. Both the control
 * and the list read it through this.
 */
export function useJiraIssuesGrouping(slug: string, issues: MaybeRefOrGetter<readonly JiraIssue[]>) {
  /** What the person chose, or null while they have not. */
  const chosen = useJiraIssuesRemembered<JiraIssuesGroupBy | null>(jiraIssuesGroupByStateKey(slug), { read: stored => (jiraIssuesIsGroupBy(stored) ? stored : null) })

  const groupBy = computed<JiraIssuesGroupBy>({
    get: () => chosen.value ?? jiraIssuesDefaultGroupBy(toValue(issues)),
    set: (value) => {
      chosen.value = value
    },
  })

  return { groupBy, chosen }
}
