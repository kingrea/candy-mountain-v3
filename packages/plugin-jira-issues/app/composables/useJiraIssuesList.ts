import type { JiraIssueListResponse } from '../../src/wire'

export interface JiraIssuesRefreshOptions {
  /** Skip the daemon's cache and read Jira again. */
  fresh?: boolean
}

/**
 * The project's Jira issue list: the one read every part of the page shares (by its useAsyncData key, so the toolbar
 * and the list make a single request). The last list read stays in `list` through a failed or pending re-read, so
 * the page keeps showing it with the error or the progress beside it.
 */
export function useJiraIssuesList(slug: string) {
  const api = useJiraIssuesApi()
  const key = jiraIssuesListKey(slug)
  const list = useState<JiraIssueListResponse | null>(`${key}:response`, () => null)
  // The next read's `fresh`, read by whichever caller's handler runs it, since callers share the one fetch.
  const freshNext = useState(`${key}:fresh`, () => false)

  const { status, error, refresh: reread } = useAsyncData(key, async () => {
    const fresh = freshNext.value
    freshNext.value = false
    list.value = await api.list(slug, { fresh })
    return list.value
  })

  function refresh(options: JiraIssuesRefreshOptions = {}) {
    freshNext.value = options.fresh === true
    return reread()
  }

  return {
    /** The last list read, or null before the first one landed. */
    list,
    issues: computed(() => list.value?.issues ?? []),
    projectKeys: computed(() => list.value?.projectKeys ?? []),
    readAt: computed(() => list.value?.readAt ?? null),
    truncated: computed(() => list.value?.truncated ?? false),
    /** The latest read's failure, cleared by the next read that succeeds. */
    error: computed(() => (error.value ? jiraIssuesLoadError(error.value) : null)),
    /** No list yet and none failed: the first read is in flight. */
    loading: computed(() => list.value === null && !error.value),
    /** A re-read is in flight while a list is shown. */
    refreshing: computed(() => status.value === 'pending' && list.value !== null),
    pending: computed(() => status.value === 'pending'),
    refresh,
  }
}
