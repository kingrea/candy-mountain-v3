import {
  createJiraRestClient,
  createJiraSiteFieldMemory,
  fakeJira,
  jiraIssueRecord,
  jiraStatusRecord,
  jiraTransitionRecord,
  type FakeJiraOptions,
  type JiraAccess,
  type JiraProjectAccess,
} from '@candy-mountain/connection-jira'
import { describe, expect, it } from 'vitest'
import { JiraIssuesFailure } from './errors'
import { createJiraIssuesService, jiraAccountIdOf, jiraCommentBodyOf, jiraStatusIdOf } from './service'
import { JIRA_COMMENT_MAX_LENGTH } from './wire'

const SEARCH = '/rest/api/3/search/jql'
const project = { workspaceId: 'ws-1', person: { id: 'someone' } }

function setup(options: FakeJiraOptions = {}, answer?: () => JiraProjectAccess) {
  const jira = fakeJira({
    issues: [jiraIssueRecord('ABC-1'), jiraIssueRecord('XYZ-1')],
    workflow: { '10000': [jiraTransitionRecord('21', 'Start', jiraStatusRecord('3', 'In Progress', 'in_progress'))] },
    ...options,
  })
  const client = createJiraRestClient({ site: jira.site, email: jira.email, token: jira.token }, { fetch: jira.fetch })
  const access: JiraAccess = {
    forProject: () => answer?.() ?? { ok: true, client, projectKeys: ['ABC'], connection: { id: 'conn-1', owner: { kind: 'workspace', workspaceId: 'ws-1' }, state: 'own' } as never },
  }
  const service = createJiraIssuesService({ access, listCache: { now: () => 0 }, fieldMemory: createJiraSiteFieldMemory() })
  return {
    service,
    jira,
    searches: () => jira.requests.filter(request => request.url.pathname === SEARCH).length,
    writes: () => jira.requests.filter(request => request.method !== 'GET' && request.url.pathname !== SEARCH).length,
  }
}

const failureOf = (promise: Promise<unknown>) => promise.then(() => undefined, (error: unknown) => error as JiraIssuesFailure)

describe('the service\'s writes, without HTTP', () => {
  it('move, assign and comment for a project, answering the wire contract\'s shapes', async () => {
    const { service } = setup()
    const moved = await service.move(project, 'abc-1', '3')
    expect(moved).toEqual({ issue: expect.objectContaining({ key: 'ABC-1', status: { id: '3', name: 'In Progress', category: 'in_progress' } }), reachableStatuses: [] })
    const assigned = await service.assign(project, 'ABC-1', '5b10a2844c20165700ede21g')
    expect(assigned.issue.assignee?.displayName).toBe('Ada Lovelace')
    const { comment } = await service.comment(project, 'ABC-1', '- one\n- two')
    expect(comment.body).toBe('- one\n- two')
  })

  it('refuse with status_unreachable as a JiraIssuesFailure carrying the reachable statuses', async () => {
    const { service } = setup()
    const failure = await failureOf(service.move(project, 'ABC-1', '10001'))
    expect(failure).toBeInstanceOf(JiraIssuesFailure)
    expect(failure?.status).toBe(409)
    expect(failure?.reachableStatuses).toEqual([{ id: '3', name: 'In Progress', category: 'in_progress' }])
  })

  it('validate the key, status, account and comment themselves, before calling Jira', async () => {
    const { service, jira } = setup()
    const refusals = [
      service.move(project, 'nope', '3'),
      service.move(project, 'ABC-1', ''),
      service.move(project, 'ABC-1', 3 as never),
      service.assign(project, 'ABC-1', '-1'),
      service.assign(project, 'ABC-1', ' '),
      service.assign(project, 'ABC-1', undefined as never),
      service.comment(project, 'ABC-1', ''),
      service.comment(project, 'ABC-1', 'x'.repeat(JIRA_COMMENT_MAX_LENGTH + 1)),
      // A link reference definition alone: markdown that shows nothing.
      service.comment(project, 'ABC-1', '[docs]: https://example.com/docs'),
    ]
    for (const refusal of refusals) expect((await failureOf(refusal))?.code).toBe('invalid_request')
    expect(jira.requests).toHaveLength(0)
  })

  it('answer not_ready without calling Jira when the connection package has no client for the project', async () => {
    const { service, jira } = setup({}, () => ({ ok: false, reason: 'no_project_keys', message: 'No keys.' }))
    for (const write of [service.move(project, 'ABC-1', '3'), service.assign(project, 'ABC-1', null), service.comment(project, 'ABC-1', 'Hi')]) {
      expect((await failureOf(write))?.code).toBe('not_ready')
    }
    expect(jira.requests).toHaveLength(0)
  })

  it('never ask Jira to change an issue of another Jira project', async () => {
    const { service, writes } = setup()
    for (const write of [service.move(project, 'XYZ-1', '3'), service.assign(project, 'XYZ-1', null), service.comment(project, 'XYZ-1', 'Hi')]) {
      expect((await failureOf(write))?.code).toBe('not_found')
    }
    expect(writes()).toBe(0)
  })

  it('forget the project\'s list once a write was attempted, and keep it when the write was refused before', async () => {
    const { service, searches } = setup()
    await service.list(project)
    await failureOf(service.move(project, 'ABC-1', '10001')) // unreachable: Jira was asked where the issue can go
    await service.list(project)
    expect(searches()).toBe(2)
    await failureOf(service.comment(project, 'XYZ-1', 'Hi'))
    await failureOf(service.assign(project, 'ABC-1', '-1'))
    await service.list(project)
    expect(searches()).toBe(2)
  })
})

describe('the write validators', () => {
  it('trim and keep good values', () => {
    expect(jiraStatusIdOf(' 10001 ')).toBe('10001')
    expect(jiraAccountIdOf(' 712020:8c5b1e2a-1f ')).toBe('712020:8c5b1e2a-1f')
    expect(jiraAccountIdOf(null)).toBeNull()
    expect(jiraCommentBodyOf('  Hello  ')).toBe('  Hello  ')
    expect(jiraCommentBodyOf('x'.repeat(JIRA_COMMENT_MAX_LENGTH))).toHaveLength(JIRA_COMMENT_MAX_LENGTH)
  })
})
