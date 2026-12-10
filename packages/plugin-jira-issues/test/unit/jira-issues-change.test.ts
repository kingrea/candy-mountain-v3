import { layerRegistry } from '@crab-shack/platform-web/test'
import { describe, expect, it } from 'vitest'
import {
  JIRA_ISSUES_UNASSIGN_VALUE,
  jiraIssuesAssigneeFromSelection,
  jiraIssuesAssigneeItems,
  jiraIssuesCanWrite,
  jiraIssuesChangeFailure,
  jiraIssuesIsMe,
} from '../../app/utils/jira-issues-change'
import { ALEX, DONE, ME } from './jira-issues-fixtures'
import { writeFailure } from './jira-issues-change-fixtures'

describe('jiraIssuesCanWrite', () => {
  it('is true only when the person holds jira-issues.write in the project', () => {
    expect(jiraIssuesCanWrite(layerRegistry({ tools: ['jira-issues.read', 'jira-issues.write'] }))).toBe(true)
    expect(jiraIssuesCanWrite(layerRegistry({ tools: ['jira-issues.read', 'jira-issues.comment'] }))).toBe(false)
    expect(jiraIssuesCanWrite(null)).toBe(false)
  })
})

describe('the assignee picker’s items', () => {
  it('lists the people, marks me, keeps an unlisted assignee and offers Unassign while assigned', () => {
    const stranger = { accountId: 'acc-gone', displayName: 'Former Colleague', emailAddress: 'f@example.com', avatarUrl: null }
    expect(jiraIssuesAssigneeItems([ALEX, ME], stranger, ME)).toEqual([
      { label: 'Alex Other', value: 'acc-alex', avatar: { src: 'https://avatar.example/alex.png', alt: 'Alex Other' } },
      { label: 'Jack Example (me)', value: 'acc-me', description: 'jack@example.com', avatar: { alt: 'Jack Example' } },
      { label: 'Former Colleague', value: 'acc-gone', description: 'f@example.com', avatar: { alt: 'Former Colleague' } },
      { label: 'Unassign', value: JIRA_ISSUES_UNASSIGN_VALUE, icon: 'i-lucide-user-x' },
    ])
    expect(jiraIssuesAssigneeItems([ALEX, ME], null, null).map(item => item.label)).toEqual(['Alex Other', 'Jack Example'])
  })

  it('reads Unassign as null and compares me by account id', () => {
    expect(jiraIssuesAssigneeFromSelection(JIRA_ISSUES_UNASSIGN_VALUE)).toBeNull()
    expect(jiraIssuesAssigneeFromSelection(undefined)).toBeNull()
    expect(jiraIssuesAssigneeFromSelection('acc-alex')).toBe('acc-alex')
    expect(jiraIssuesIsMe({ ...ALEX, accountId: ME.accountId }, ME)).toBe(true)
    expect(jiraIssuesIsMe({ ...ME, accountId: 'acc-twin' }, ME)).toBe(false)
    expect(jiraIssuesIsMe(ME, null)).toBe(false)
  })
})

describe('jiraIssuesChangeFailure', () => {
  it('reads Jira’s words, the wait, the reachable statuses and a gate refusal', () => {
    expect(jiraIssuesChangeFailure('t', writeFailure(422, { code: 'jira_refused', message: 'Jira refused.', jiraMessage: 'Resolution is required.' })))
      .toEqual({ title: 't', code: 'jira_refused', description: 'Jira refused. Jira said: Resolution is required.', reachableStatuses: null })
    expect(jiraIssuesChangeFailure('t', writeFailure(429, { code: 'jira_rate_limited', message: 'Too many requests.', retryAfterSeconds: 1 })).description)
      .toBe('Too many requests. Jira asked to wait 1 second before trying again.')
    expect(jiraIssuesChangeFailure('t', writeFailure(409, { code: 'status_unreachable', message: 'Cannot.', reachableStatuses: [DONE] })).reachableStatuses)
      .toEqual([DONE])
    // The gate's 409 shares status_unreachable's HTTP status: only the code tells them apart.
    expect(jiraIssuesChangeFailure('t', writeFailure(409, { code: 'not_ready', message: 'Not ready.' })))
      .toEqual({ title: 't', code: 'not_ready', description: 'Not ready.', reachableStatuses: null })
    expect(jiraIssuesChangeFailure('t', new Error('Network down')).description).toBe('Network down')
  })
})
