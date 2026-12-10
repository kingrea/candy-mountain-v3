import type { JiraComment, JiraIssue, JiraIssueChangeResponse, JiraIssueListResponse, JiraIssueResponse } from '../../src/wire'

/**
 * One Jira issue in detail: the one read the slide-over and the issue's page share (by its useAsyncData key,
 * jiraIssuesDetailKey), and what a write replaces. `issueKey` is the key as asked for (from the list or the address);
 * the answer carries Jira's own, `issue.key`, which differs when the issue has moved project. A malformed key is answered
 * as not found without asking the daemon.
 */
export function useJiraIssuesDetail(slug: string, issueKey: string) {
  const api = useJiraIssuesApi()
  // The list's response as useJiraIssuesList keeps it (useState `<list key>:response`), patched after a write.
  const list = useState<JiraIssueListResponse | null>(`${jiraIssuesListKey(slug)}:response`, () => null)

  const { data, status, error, refresh } = useAsyncData(jiraIssuesDetailKey(slug, issueKey), () => {
    if (!jiraIssuesIsIssueKey(issueKey)) return Promise.reject(jiraIssuesMalformedKeyError(issueKey))
    return api.issue(slug, issueKey)
  })

  const response = computed<JiraIssueResponse | null>(() => data.value ?? null)
  const loadError = computed(() => (error.value ? jiraIssuesLoadError(error.value) : null))

  /**
   * Takes what moving or assigning answers (the issue as Jira has it after the change and where it can move from there)
   * into the detail, and into the list's entry for the issue when the list is loaded, without another read.
   */
  function applyChange(change: JiraIssueChangeResponse) {
    if (data.value) data.value = { ...data.value, issue: change.issue, reachableStatuses: change.reachableStatuses }
    const current = list.value
    if (!current?.issues.some(issue => issue.key === change.issue.key)) return
    const { description: _description, ...listed } = change.issue
    const entry: JiraIssue = listed
    list.value = { ...current, issues: current.issues.map(issue => (issue.key === entry.key ? entry : issue)) }
  }

  /** Takes a comment the comments route answered into the detail, newest last, as the detail orders them. */
  function addComment(comment: JiraComment) {
    if (data.value) data.value = { ...data.value, comments: [...data.value.comments, comment] }
  }

  return {
    /** The last answer of the detail route, or null before one landed. */
    response,
    issue: computed(() => response.value?.issue ?? null),
    /** Where the issue can move now, in Jira's workflow order; kept for the status control even while it shows a plain value. */
    reachableStatuses: computed(() => response.value?.reachableStatuses ?? []),
    comments: computed(() => response.value?.comments ?? []),
    commentsTruncated: computed(() => response.value?.commentsTruncated ?? false),
    /** The latest read's failure, cleared by the next read that succeeds. */
    error: loadError,
    /** The failure is that no such issue is to be had for this project. */
    notFound: computed(() => jiraIssuesIsNotFound(loadError.value)),
    /** No answer yet and none failed: the first read is in flight. */
    loading: computed(() => response.value === null && !error.value),
    pending: computed(() => status.value === 'pending'),
    refresh: () => refresh(),
    applyChange,
    addComment,
  }
}

export type JiraIssuesDetailHandle = ReturnType<typeof useJiraIssuesDetail>
