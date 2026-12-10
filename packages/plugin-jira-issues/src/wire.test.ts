import { describe, expect, it } from 'vitest'
import {
  JIRA_ACCOUNT_ID_PATTERN,
  JIRA_ISSUE_KEY_PATTERN,
  JIRA_ISSUES_ERROR_CODES,
  JIRA_ISSUES_ERROR_STATUS,
  JIRA_STATUS_ID_PATTERN,
  isJiraIssuesErrorBody,
  jiraIssueViewRoute,
  jiraProjectKeyOf,
  workspaceJiraIssueAssigneePath,
  workspaceJiraIssueCommentsPath,
  workspaceJiraIssuePath,
  workspaceJiraIssueStatusPath,
  workspaceJiraIssuesPath,
} from './wire'

describe('the Jira issues wire contract', () => {
  it('builds every route under the project', () => {
    expect(workspaceJiraIssuesPath('acme')).toBe('/workspaces/acme/jira-issues')
    expect(workspaceJiraIssuePath('acme', 'ABC-12')).toBe('/workspaces/acme/jira-issues/ABC-12')
    expect(workspaceJiraIssueStatusPath('acme', 'ABC-12')).toBe('/workspaces/acme/jira-issues/ABC-12/status')
    expect(workspaceJiraIssueAssigneePath('acme', 'ABC-12')).toBe('/workspaces/acme/jira-issues/ABC-12/assignee')
    expect(workspaceJiraIssueCommentsPath('acme', 'ABC-12')).toBe('/workspaces/acme/jira-issues/ABC-12/comments')
  })

  it('encodes what it puts in a path', () => {
    expect(workspaceJiraIssuePath('a b', 'X/1')).toBe('/workspaces/a%20b/jira-issues/X%2F1')
  })

  it('names one issue\'s page in the product', () => {
    expect(jiraIssueViewRoute('p', 'acme', 'ABC-12')).toBe('/p/acme/jira-issues/ABC-12')
  })

  it('tells issue keys, status ids and account ids apart from anything else', () => {
    for (const key of ['ABC-12', 'abc-1', 'A_B2-100']) expect(JIRA_ISSUE_KEY_PATTERN.test(key)).toBe(true)
    for (const key of ['ABC', 'ABC-0', '1AB-2', 'ABC-12/comments', '']) expect(JIRA_ISSUE_KEY_PATTERN.test(key)).toBe(false)
    expect(JIRA_STATUS_ID_PATTERN.test('10001')).toBe(true)
    expect(JIRA_STATUS_ID_PATTERN.test('Done')).toBe(false)
    expect(JIRA_ACCOUNT_ID_PATTERN.test('712020:8c5b1e2a-0e1f-4b6a-9d2c-1f2e3d4c5b6a')).toBe(true)
    expect(JIRA_ACCOUNT_ID_PATTERN.test('a b')).toBe(false)
  })

  it('reads the project key of an issue key', () => {
    expect(jiraProjectKeyOf('abc-12')).toBe('ABC')
    expect(jiraProjectKeyOf('A_B2-100')).toBe('A_B2')
  })

  it('gives every error code an HTTP status and recognises the error body', () => {
    expect(Object.keys(JIRA_ISSUES_ERROR_STATUS).sort()).toEqual([...JIRA_ISSUES_ERROR_CODES].sort())
    expect(isJiraIssuesErrorBody({ error: { code: 'jira_refused', message: 'No.', jiraMessage: 'Field required' } })).toBe(true)
    expect(isJiraIssuesErrorBody({ error: { code: 'not_ready', message: 'Jira is not connected.' } })).toBe(false)
    expect(isJiraIssuesErrorBody(null)).toBe(false)
  })
})
