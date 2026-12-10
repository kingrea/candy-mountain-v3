/** The query parameter naming the issue open in the Jira page's slide-over: `/p/<project>/jira-issues?issue=ABC-12`. */
export const JIRA_ISSUES_SLIDEOVER_QUERY = 'issue'

/**
 * The Jira page's slide-over: the open issue lives in the address's `?issue=` query, so a reload or a shared link
 * reopens it and the browser's address always says what is shown. Opening and closing replace the address rather than
 * adding history, as the Issues plugin's slide-over does.
 */
export function useJiraIssuesSlideover() {
  const route = useRoute()
  const router = useRouter()

  const issueKey = computed(() => {
    const value = route.query[JIRA_ISSUES_SLIDEOVER_QUERY]
    return typeof value === 'string' && value ? value : null
  })

  function show(key: string | null) {
    const { [JIRA_ISSUES_SLIDEOVER_QUERY]: _previous, ...rest } = route.query
    return router.replace({ query: key ? { ...rest, [JIRA_ISSUES_SLIDEOVER_QUERY]: key } : rest })
  }

  return {
    /** The key of the issue shown, as the address names it; null while the slide-over is closed. */
    issueKey,
    open: (key: string) => show(key),
    close: () => show(null),
  }
}
