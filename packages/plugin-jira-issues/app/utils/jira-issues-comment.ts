import type { RegistryResponse } from '@crab-shack/platform-sdk'
import { JIRA_COMMENT_MAX_LENGTH, JIRA_ISSUES_COMMENT_TOOL, type JiraUser } from '../../src/wire'

/** How close to JIRA_COMMENT_MAX_LENGTH a draft gets before the box shows its length. */
export const JIRA_ISSUES_COMMENT_COUNT_FROM = JIRA_COMMENT_MAX_LENGTH - 2_000

/**
 * The person holds `jira-issues.comment` in the project on screen, as the registry the page's gate reads says (the
 * plugin's tools for this person there). The daemon's own gate on the comments route stays the real check.
 */
export function jiraIssuesCanComment(registry: RegistryResponse | null): boolean {
  return registry?.plugins.some(plugin => plugin.id === 'jira-issues' && plugin.tools.includes(JIRA_ISSUES_COMMENT_TOOL)) ?? false
}

/**
 * The note beside the box: whose name Jira will put on the comment. That is the owner of the API token the project's
 * Jira connection signs in with, `me` of the list when the list has been read; without it the sentence still holds.
 */
export function jiraIssuesCommentAuthorNote(me: JiraUser | null): string {
  return me
    ? `Jira will show this comment as written by ${me.displayName}, whose API token this project's Jira connection uses.`
    : 'Jira will show this comment as written by the person whose API token this project\'s Jira connection uses.'
}

export type JiraIssuesCommentDraftState =
  /** Nothing but whitespace: there is nothing to post. */
  | { postable: false, reason: 'empty' }
  /** Longer than the comments route takes; `over` is by how many characters. */
  | { postable: false, reason: 'too_long', length: number, over: number }
  | { postable: true, length: number }

/** Whether a draft can be posted, by the route's own measures (not blank after trimming, at most the limit as written). */
export function jiraIssuesCommentDraftState(draft: string): JiraIssuesCommentDraftState {
  if (!draft.trim()) return { postable: false, reason: 'empty' }
  if (draft.length > JIRA_COMMENT_MAX_LENGTH) return { postable: false, reason: 'too_long', length: draft.length, over: draft.length - JIRA_COMMENT_MAX_LENGTH }
  return { postable: true, length: draft.length }
}

/** A count of characters for a person, grouped the browser's way ("32,000"). */
export function jiraIssuesCharacterCount(count: number): string {
  return `${new Intl.NumberFormat().format(count)} ${count === 1 ? 'character' : 'characters'}`
}
