import {
  createJiraRestClient,
  createJiraSiteFieldMemory,
  fakeJira,
  JIRA_ERROR_CODES,
  JiraApiError,
  jiraIssueRecord,
  type FakeJiraOptions,
  type JiraAccess,
  type JiraProjectAccess,
} from '@candy-mountain/connection-jira'
import { describe, expect, it } from 'vitest'
import { jiraIssuesFailureOf, JiraIssuesFailure } from './errors'
import { createJiraIssueListCache } from './list-cache'
import { createJiraIssuesService, jiraIssueKeyOf, jiraIssueListJql, jiraIssueListPeople } from './service'
import { JIRA_ISSUES_ERROR_CODES, JIRA_ISSUES_ERROR_STATUS } from './wire'

const SEARCH = '/rest/api/3/search/jql'
const project = { workspaceId: 'ws-1', person: { id: 'someone' } }

function setup(options: FakeJiraOptions = {}, answer?: () => JiraProjectAccess) {
  const jira = fakeJira(options)
  const client = createJiraRestClient({ site: jira.site, email: jira.email, token: jira.token }, { fetch: jira.fetch })
  let clock = 0
  const access: JiraAccess = {
    forProject: () => answer?.() ?? { ok: true, client, projectKeys: ['ABC'], connection: { id: 'conn-1', owner: { kind: 'workspace', workspaceId: 'ws-1' }, state: 'own' } as never },
  }
  const service = createJiraIssuesService({ access, listCache: { now: () => clock }, fieldMemory: createJiraSiteFieldMemory() })
  return {
    service,
    jira,
    searches: () => jira.requests.filter(request => request.url.pathname === SEARCH).length,
    tick: (ms: number) => {
      clock += ms
    },
  }
}

describe('the Jira issues service', () => {
  it('forgets a project\'s cached list when asked, so a write is seen at once', async () => {
    const { service, searches } = setup({ issues: [jiraIssueRecord('ABC-1')] })
    await service.list(project)
    await service.list(project)
    expect(searches()).toBe(1)
    service.invalidateList(project.workspaceId)
    await service.list(project)
    expect(searches()).toBe(2)
    // Another project's list is its own.
    await service.list({ ...project, workspaceId: 'ws-2' })
    expect(searches()).toBe(3)
  })

  it('answers not_ready, without calling Jira, when the connection package has no client for the project', async () => {
    const { service, jira } = setup({}, () => ({ ok: false, reason: 'no_project_keys', message: 'The Jira connection names no Jira project keys for this project.' }))
    for (const read of [() => service.list(project), () => service.issue(project, 'ABC-1')]) {
      const failure = await read().catch((error: unknown) => error)
      expect(failure).toBeInstanceOf(JiraIssuesFailure)
      expect((failure as JiraIssuesFailure).body).toEqual({ error: { code: 'not_ready', message: 'The Jira connection names no Jira project keys for this project.' } })
      expect((failure as JiraIssuesFailure).status).toBe(409)
    }
    expect(jira.requests).toHaveLength(0)
  })

  it('stops waiting on an aborted signal while the shared read carries on for the others', async () => {
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const { service, searches } = setup({ issues: [jiraIssueRecord('ABC-1')], handle: async (request) => {
      if (request.url.pathname === SEARCH) await held
      return undefined
    } })
    const controller = new AbortController()
    const aborted = service.list(project, { signal: controller.signal })
    const other = service.list(project)
    controller.abort(new Error('gone'))
    await expect(aborted).rejects.toThrow('gone')
    release()
    expect((await other).issues.map(issue => issue.key)).toEqual(['ABC-1'])
    expect(searches()).toBe(1)
  })

  it('offers the building blocks for writes: the project\'s Jira, the scoped issue and where it can move', async () => {
    const { service } = setup({
      issues: [jiraIssueRecord('ABC-1'), jiraIssueRecord('XYZ-1')],
      transitions: { 'ABC-1': [{ id: '11', name: 'Start', to: { id: '3', name: 'In Progress', statusCategory: { key: 'indeterminate' } } }] },
    })
    const jira = service.jiraFor(project)
    const issue = await service.scopedIssue(jira, 'abc-1')
    expect(issue.key).toBe('ABC-1')
    expect(await service.reachableStatuses(jira, issue)).toEqual([{ id: '3', name: 'In Progress', category: 'in_progress' }])
    await expect(service.scopedIssue(jira, 'XYZ-1')).rejects.toMatchObject({ code: 'not_found' })
  })
})

describe('the list cache', () => {
  it('shares a read in flight, caches it for its lifetime from readAt and drops a failed one', async () => {
    let clock = 1000
    const cache = createJiraIssueListCache<string>({ ttlMs: 100, now: () => clock })
    const key = { workspaceId: 'ws', variant: 'a' }
    let loads = 0
    const load = async (readAt: number) => `read ${++loads} at ${readAt}`

    const [one, two] = await Promise.all([cache.read(key, load), cache.read(key, load)])
    expect([one, two]).toEqual(['read 1 at 1000', 'read 1 at 1000'])
    clock += 99
    expect(await cache.read(key, load)).toBe('read 1 at 1000')
    expect(await cache.read({ ...key, variant: 'b' }, load)).toBe('read 2 at 1099')
    clock += 100
    expect(await cache.read({ ...key, variant: 'b' }, load)).toBe('read 3 at 1199')

    await expect(cache.read(key, () => Promise.reject(new Error('down')), { fresh: true })).rejects.toThrow('down')
    expect(await cache.read(key, load)).toBe('read 4 at 1199')
  })

  it('does not keep a read that was in flight when the project was invalidated', async () => {
    const cache = createJiraIssueListCache<string>({ now: () => 0 })
    const key = { workspaceId: 'ws', variant: 'a' }
    let finish: (value: string) => void = () => {}
    const inFlight = cache.read(key, () => new Promise<string>((resolve) => {
      finish = resolve
    }))
    cache.invalidate('ws')
    const after = cache.read(key, async () => 'after the write')
    finish('before the write')
    expect(await inFlight).toBe('before the write')
    expect(await after).toBe('after the write')
    expect(await cache.read(key, async () => 'unused')).toBe('after the write')
  })
})

describe('the list query and people', () => {
  it('reads not-done issues and the recently done, newest first, with the keys quoted', () => {
    expect(jiraIssueListJql(['ABC', 'AND'])).toBe('project in ("ABC", "AND") AND (statusCategory != Done OR updated >= -30d) ORDER BY updated DESC')
  })

  it('takes issue keys in any case and refuses what is not one', () => {
    expect(jiraIssueKeyOf(' abc-12 ')).toBe('ABC-12')
    for (const bad of ['ABC', 'ABC-0', '12-ABC', 'ABC-1/comments', '']) expect(() => jiraIssueKeyOf(bad)).toThrow(JiraIssuesFailure)
  })

  it('lists each person once by display name, preferring Jira\'s assignable record', () => {
    const person = (accountId: string, displayName: string, avatarUrl: string | null = null) => ({ accountId, displayName, emailAddress: null, avatarUrl })
    const me = person('me', 'Ada Lovelace', 'mine')
    const issue = (assignee: ReturnType<typeof person> | null) => ({ assignee }) as never
    expect(jiraIssueListPeople([person('b', 'Bob'), person('me', 'Ada Lovelace', 'assignable')], me, [issue(person('g', 'Grace')), issue(null), issue(person('b', 'Bob'))]))
      .toEqual([person('me', 'Ada Lovelace', 'assignable'), person('b', 'Bob'), person('g', 'Grace')])
  })
})

describe('jiraIssuesFailureOf', () => {
  it('maps every JiraApiError code to the contract\'s code, with Jira\'s reason where it applies', () => {
    const mapped = Object.fromEntries(JIRA_ERROR_CODES.map(code => [code, jiraIssuesFailureOf(new JiraApiError(code, `Jira said ${code}.`, { jiraMessage: 'Words.', retryAfterSeconds: 5 }))?.body.error]))
    expect(mapped).toEqual({
      invalid_site: { code: 'jira_unauthorized', message: 'Jira said invalid_site.', jiraMessage: 'Words.' },
      missing_credentials: { code: 'jira_unauthorized', message: 'Jira said missing_credentials.', jiraMessage: 'Words.' },
      bad_request: { code: 'jira_refused', message: 'Jira said bad_request.', jiraMessage: 'Words.' },
      unauthorized: { code: 'jira_unauthorized', message: 'Jira said unauthorized.', jiraMessage: 'Words.' },
      forbidden: { code: 'jira_refused', message: 'Jira said forbidden.', jiraMessage: 'Words.' },
      not_found: { code: 'not_found', message: 'Jira said not_found.' },
      rate_limited: { code: 'jira_rate_limited', message: 'Jira said rate_limited.', jiraMessage: 'Words.', retryAfterSeconds: 5 },
      jira_error: { code: 'jira_refused', message: 'Jira said jira_error.', jiraMessage: 'Words.' },
      unavailable: { code: 'jira_unavailable', message: 'Jira said unavailable.', jiraMessage: 'Words.', retryAfterSeconds: 5 },
      unreachable: { code: 'jira_unreachable', message: 'Jira said unreachable.', jiraMessage: 'Words.' },
      invalid_response: { code: 'jira_unavailable', message: 'Jira said invalid_response.', jiraMessage: 'Words.', retryAfterSeconds: 5 },
    })
  })

  it('gives jira_refused Jira\'s words even when the client refused before sending, and passes other errors by', () => {
    expect(jiraIssuesFailureOf(new JiraApiError('bad_request', 'No Jira issue key was given.'))?.body.error).toEqual({ code: 'jira_refused', message: 'No Jira issue key was given.', jiraMessage: 'No Jira issue key was given.' })
    expect(jiraIssuesFailureOf(new Error('bug'))).toBeUndefined()
  })

  it('answers each wire code with its status', () => {
    for (const code of JIRA_ISSUES_ERROR_CODES) expect(new JiraIssuesFailure(code, 'x').status).toBe(JIRA_ISSUES_ERROR_STATUS[code])
  })
})
