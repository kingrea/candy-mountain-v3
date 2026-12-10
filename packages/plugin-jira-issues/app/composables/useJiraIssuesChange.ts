import type { JiraIssueChangeResponse } from '../../src/wire'
import type { JiraIssuesChangeFailure } from '../utils/jira-issues-change'

/**
 * One in-place change of the detail (moving or assigning): runs the write, hands the route's answer to `onChanged` (the
 * detail's `applyChange`, through the control's `changed`), and keeps the failure for the alert under the control. The
 * control never shows the value asked for: it shows the issue as the detail has it, so after a refusal it still shows
 * the value it had. One write at a time; a second while one is in flight is ignored.
 */
export function useJiraIssuesChange(onChanged: (change: JiraIssueChangeResponse) => void) {
  const saving = ref(false)
  const failure = ref<JiraIssuesChangeFailure | null>(null)

  /** Resolves true when the write landed; on false, `failure` says why. */
  async function run(title: string, write: () => Promise<JiraIssueChangeResponse>): Promise<boolean> {
    if (saving.value) return false
    saving.value = true
    failure.value = null
    try {
      onChanged(await write())
      return true
    }
    catch (error) {
      failure.value = jiraIssuesChangeFailure(title, error)
      return false
    }
    finally {
      saving.value = false
    }
  }

  return {
    saving,
    failure,
    run,
    clearFailure: () => {
      failure.value = null
    },
  }
}
