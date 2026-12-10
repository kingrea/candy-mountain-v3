import {
  workspaceJiraIssueAssigneePath,
  workspaceJiraIssueCommentsPath,
  workspaceJiraIssuePath,
  workspaceJiraIssueStatusPath,
  workspaceJiraIssuesPath,
  type AddJiraCommentRequest,
  type AssignJiraIssueRequest,
  type JiraCommentResponse,
  type JiraIssueChangeResponse,
  type JiraIssueListQuery,
  type JiraIssueListResponse,
  type JiraIssueResponse,
  type MoveJiraIssueRequest,
} from '../../src/wire'

export type JiraIssuesApi = ReturnType<typeof useJiraIssuesApi>

/** The plugin's daemon routes, as the wire contract describes them. */
export function useJiraIssuesApi() {
  const { $api } = useNuxtApp()

  return {
    /** `fresh` skips the daemon's cache and reads Jira again. */
    list: (slug: string, query: JiraIssueListQuery = {}) =>
      $api<JiraIssueListResponse>(workspaceJiraIssuesPath(slug), query.fresh ? { query: { fresh: true } } : {}),
    /** One issue in detail: its description, the statuses it can move to now and its latest comments. */
    issue: (slug: string, issueKey: string) =>
      $api<JiraIssueResponse>(workspaceJiraIssuePath(slug, issueKey)),
    /** Moves the issue to one of its `reachableStatuses`; answers it as Jira then has it (useJiraIssuesDetail's `applyChange`). */
    move: (slug: string, issueKey: string, body: MoveJiraIssueRequest) =>
      $api<JiraIssueChangeResponse>(workspaceJiraIssueStatusPath(slug, issueKey), { method: 'POST', body }),
    /** Assigns the issue, or unassigns it with a null `accountId`; answers it as Jira then has it (`applyChange`). */
    assign: (slug: string, issueKey: string, body: AssignJiraIssueRequest) =>
      $api<JiraIssueChangeResponse>(workspaceJiraIssueAssigneePath(slug, issueKey), { method: 'PUT', body }),
    /** Adds a markdown comment; answers the comment as Jira then has it (useJiraIssuesDetail's `addComment`). */
    addComment: (slug: string, issueKey: string, body: AddJiraCommentRequest) =>
      $api<JiraCommentResponse>(workspaceJiraIssueCommentsPath(slug, issueKey), { method: 'POST', body }),
  }
}
