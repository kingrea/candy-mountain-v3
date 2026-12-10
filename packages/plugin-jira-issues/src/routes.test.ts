import {
  createJiraRestClient,
  createJiraSiteFieldMemory,
  fakeJira,
  jiraDefinition,
  jiraError,
  jiraIssueRecord,
  jiraJson,
  type FakeJira,
  type FakeJiraOptions,
} from '@candy-mountain/connection-jira'
import { testKit, type TestKit } from '@crab-shack/platform-daemon/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { jiraIssuesDefinition } from './definition'
import { JIRA_ISSUE_LIST_CACHE_MS } from './list-cache'
import {
  JIRA_CONNECTION,
  workspaceJiraIssuePath,
  workspaceJiraIssuesPath,
  type JiraIssueListResponse,
  type JiraIssueResponse,
  type JiraIssuesErrorBody,
} from './wire'

const SEARCH = '/rest/api/3/search/jql'
const NOW = Date.parse('2026-12-10T12:00:00.000Z')

const person = (accountId: string, displayName: string) => ({
  accountId,
  displayName,
  emailAddress: `${displayName.split(' ')[0]?.toLowerCase()}@example.com`,
  active: true,
  avatarUrls: { '48x48': `https://acme.atlassian.net/avatar/${accountId}-48.png` },
})
const ADA = '5b10a2844c20165700ede21g'
const doc = (...content: unknown[]) => ({ type: 'doc', version: 1, content })
const paragraph = (...content: unknown[]) => ({ type: 'paragraph', content })
const text = (value: string, marks?: unknown[]) => ({ type: 'text', text: value, ...(marks ? { marks } : {}) })
const status = (id: string, name: string, key: string) => ({ id, name, statusCategory: { key, name } })
const transition = (id: string, name: string, to: Record<string, unknown>) => ({ id, name, to, isAvailable: true })

let kit: TestKit | undefined
afterEach(async () => {
  await kit?.close()
  kit = undefined
})

interface Setup {
  kit: TestKit
  jira: FakeJira
  slug: string
  /** Moves the list cache's clock on. */
  tick: (ms: number) => void
  /** How many requests reached the fake Jira at this path. */
  calls: (path: string) => number
}

function setup(options: FakeJiraOptions = {}, projectKeys = 'ABC'): Setup {
  const jira = fakeJira({
    projects: [{ id: '10000', key: 'ABC', name: 'Alphabet' }, { id: '10001', key: 'XYZ', name: 'Other' }],
    ...options,
  })
  let clock = NOW
  kit = testKit({
    capabilities: [
      jiraDefinition({ connect: credentials => createJiraRestClient(credentials, { fetch: jira.fetch }) }),
      jiraIssuesDefinition({ listCache: { now: () => clock }, fieldMemory: createJiraSiteFieldMemory() }),
    ],
  })
  const workspace = kit.workspace({ slug: 'acme' })
  kit.connection({ type: JIRA_CONNECTION, workspace, config: { site: jira.site, email: jira.email, projectKeys }, secrets: { token: jira.token } })
  return {
    kit,
    jira,
    slug: workspace.slug,
    tick: (ms) => {
      clock += ms
    },
    calls: path => jira.requests.filter(request => request.url.pathname === path).length,
  }
}

const listIssues = [
  jiraIssueRecord('ABC-2', { updated: '2026-12-09T10:00:00.000+0000', assignee: person('acc-grace', 'Grace Hopper') }),
  jiraIssueRecord('XYZ-9', { updated: '2026-12-08T10:00:00.000+0000', assignee: person('acc-xavier', 'Xavier Other') }),
  jiraIssueRecord('ABC-1', { updated: '2026-12-07T10:00:00.000+0000', status: status('10001', 'Done', 'done') }),
]

describe('GET /workspaces/:slug/jira-issues', () => {
  it('answers the issues of the project\'s Jira projects with the people and me', async () => {
    const { kit, jira, slug } = setup({ issues: listIssues, assignable: [person('acc-bob', 'Bob Builder'), person(ADA, 'Ada Lovelace')] })
    const res = await kit.admin.request(workspaceJiraIssuesPath(slug))
    expect(res.status).toBe(200)
    const list = await res.json() as JiraIssueListResponse

    expect(list.site).toBe(jira.site)
    expect(list.projectKeys).toEqual(['ABC'])
    expect(list.issues.map(issue => issue.key)).toEqual(['ABC-2', 'ABC-1'])
    expect(list.issues[1]?.status).toEqual({ id: '10001', name: 'Done', category: 'done' })
    expect(list.me).toEqual({ accountId: ADA, displayName: 'Ada Lovelace', emailAddress: jira.email, avatarUrl: `${jira.site}/avatar/ada-48.png` })
    // Assignable, plus a listed assignee Jira did not list; Ada once; by display name. Xavier's issue is not listed.
    expect(list.people.map(one => one.displayName)).toEqual(['Ada Lovelace', 'Bob Builder', 'Grace Hopper'])
    expect(list.readAt).toBe(new Date(NOW).toISOString())
    expect(list.truncated).toBe(false)

    const search = jira.requests.find(request => request.url.pathname === SEARCH)
    expect(search?.body).toMatchObject({ jql: 'project in ("ABC") AND (statusCategory != Done OR updated >= -30d) ORDER BY updated DESC' })
  })

  it('reads every Jira project the connection names in one search', async () => {
    const { kit, jira, slug } = setup({ issues: listIssues }, 'ABC XYZ')
    const list = await (await kit.admin.request(workspaceJiraIssuesPath(slug))).json() as JiraIssueListResponse
    expect(list.projectKeys).toEqual(['ABC', 'XYZ'])
    expect(list.issues.map(issue => issue.key)).toEqual(['ABC-2', 'XYZ-9', 'ABC-1'])
    expect(jira.requests.find(request => request.url.pathname === SEARCH)?.body).toMatchObject({ jql: expect.stringMatching(/^project in \("ABC", "XYZ"\) AND/) })
  })

  it('says when the list was cut short at the limit', async () => {
    const issues = Array.from({ length: 1001 }, (_, index) => jiraIssueRecord(`ABC-${index + 1}`))
    const { kit, slug } = setup({ issues, searchPageSize: 100 })
    const list = await (await kit.admin.request(workspaceJiraIssuesPath(slug))).json() as JiraIssueListResponse
    expect(list.issues).toHaveLength(1000)
    expect(list.truncated).toBe(true)
  })

  it('answers a second read inside the cache window without Jira, and reads again after it or when asked fresh', async () => {
    const { kit, slug, tick, calls } = setup({ issues: listIssues })
    const path = workspaceJiraIssuesPath(slug)
    const first = await (await kit.admin.request(path)).json() as JiraIssueListResponse
    expect(calls(SEARCH)).toBe(1)

    tick(JIRA_ISSUE_LIST_CACHE_MS - 1)
    const cached = await (await kit.admin.request(`${path}?fresh=false`)).json() as JiraIssueListResponse
    expect(calls(SEARCH)).toBe(1)
    expect(cached.readAt).toBe(first.readAt)

    const fresh = await (await kit.admin.request(`${path}?fresh=true`)).json() as JiraIssueListResponse
    expect(calls(SEARCH)).toBe(2)
    expect(fresh.readAt).toBe(new Date(NOW + JIRA_ISSUE_LIST_CACHE_MS - 1).toISOString())

    // The fresh read is now the cached one.
    await kit.admin.request(path)
    expect(calls(SEARCH)).toBe(2)
    tick(JIRA_ISSUE_LIST_CACHE_MS)
    await kit.admin.request(path)
    expect(calls(SEARCH)).toBe(3)
  })

  it('lets readers that arrive during a read share it', async () => {
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    const { kit, slug, calls } = setup({
      issues: listIssues,
      handle: async (request) => {
        if (request.url.pathname === SEARCH) await held
        return undefined
      },
    })
    const reads = [kit.admin.request(workspaceJiraIssuesPath(slug)), kit.admin.request(workspaceJiraIssuesPath(slug))]
    await new Promise(resolve => setTimeout(resolve, 20))
    release()
    const answers = await Promise.all(reads)
    expect(answers.map(res => res.status)).toEqual([200, 200])
    expect(calls(SEARCH)).toBe(1)
  })

  it('does not cache a failed read', async () => {
    let fail = true
    const { kit, slug, calls } = setup({ issues: listIssues, handle: request => request.url.pathname === SEARCH && fail ? jiraError(503, ['Down for maintenance.']) : undefined })
    expect((await kit.admin.request(workspaceJiraIssuesPath(slug))).status).toBe(503)
    fail = false
    expect((await kit.admin.request(workspaceJiraIssuesPath(slug))).status).toBe(200)
    expect(calls(SEARCH)).toBe(2)
  })

  it('refuses a fresh that is not true or false', async () => {
    const { kit, slug, jira } = setup()
    for (const query of ['fresh=yes', 'fresh=', 'fresh=true&fresh=false']) {
      const res = await kit.admin.request(`${workspaceJiraIssuesPath(slug)}?${query}`)
      expect(res.status).toBe(400)
      expect((await res.json() as JiraIssuesErrorBody).error.code).toBe('invalid_request')
    }
    expect(jira.requests).toHaveLength(0)
  })

  it('maps a Jira rate limit to jira_rate_limited with how long to wait, and holds no credential', async () => {
    const { kit, slug, jira } = setup({ handle: request => request.url.pathname === SEARCH ? jiraError(429, ['Rate limit exceeded.'], { 'Retry-After': '30' }) : undefined })
    const res = await kit.admin.request(workspaceJiraIssuesPath(slug))
    expect(res.status).toBe(429)
    const body = await res.text()
    expect(JSON.parse(body)).toEqual({ error: { code: 'jira_rate_limited', message: expect.stringContaining('429'), jiraMessage: 'Rate limit exceeded.', retryAfterSeconds: 30 } })
    expect(body).not.toContain(jira.token)
    expect(body).not.toContain(Buffer.from(`${jira.email}:${jira.token}`).toString('base64'))
  })

  it('maps Jira refusing the token, refusing the request and not answering', async () => {
    const cases: [FakeJiraOptions['handle'], number, Record<string, unknown>][] = [
      [() => jiraError(401, ['Client must be authenticated to access this resource.']), 502, { code: 'jira_unauthorized', jiraMessage: 'Client must be authenticated to access this resource.' }],
      [() => jiraError(400, ['Error in the JQL Query.']), 422, { code: 'jira_refused', jiraMessage: 'Error in the JQL Query.' }],
      [() => jiraError(403, ['You do not have permission.']), 422, { code: 'jira_refused', jiraMessage: 'You do not have permission.' }],
      [() => new Response('<html>oops</html>', { status: 200, headers: { 'content-type': 'text/html' } }), 503, { code: 'jira_unavailable' }],
      [() => {
        throw new TypeError('fetch failed')
      }, 504, { code: 'jira_unreachable' }],
    ]
    for (const [handle, status, error] of cases) {
      await kit?.close()
      const { kit: next, slug } = setup({ handle: request => request.url.pathname === SEARCH ? handle?.(request) : undefined })
      const res = await next.admin.request(workspaceJiraIssuesPath(slug))
      expect(res.status).toBe(status)
      expect((await res.json() as JiraIssuesErrorBody).error).toMatchObject(error)
    }
  })
})

describe('GET /workspaces/:slug/jira-issues/:key', () => {
  const detailJira = (): FakeJiraOptions => ({
    issues: [
      jiraIssueRecord('ABC-1', { description: doc(paragraph(text('Fix '), text('this', [{ type: 'strong' }]))), status: status('3', 'In Progress', 'indeterminate') }),
      jiraIssueRecord('XYZ-9'),
    ],
    comments: {
      'ABC-1': [
        { id: '100', author: person('acc-grace', 'Grace Hopper'), body: doc(paragraph(text('First'))), created: '2026-12-01T10:00:00.000+0000', updated: '2026-12-01T10:00:00.000+0000' },
        { id: '101', author: null, body: doc(paragraph(text('Second'))), created: '2026-12-02T10:00:00.000+0000', updated: '2026-12-02T11:00:00.000+0000' },
      ],
    },
    transitions: {
      'ABC-1': [
        transition('11', 'Back to do', status('10000', 'To Do', 'new')),
        transition('21', 'Keep going', status('3', 'In Progress', 'indeterminate')),
        transition('31', 'Finish', status('10001', 'Done', 'done')),
      ],
    },
  })

  it('answers the issue with its description as markdown, its comments and where it can move', async () => {
    const { kit, slug } = setup(detailJira())
    const res = await kit.admin.request(workspaceJiraIssuePath(slug, 'ABC-1'))
    expect(res.status).toBe(200)
    const detail = await res.json() as JiraIssueResponse

    expect(detail.issue).toMatchObject({ key: 'ABC-1', summary: 'Summary of ABC-1', status: { id: '3', category: 'in_progress' }, url: 'https://acme.atlassian.net/browse/ABC-1' })
    expect(detail.issue.description).toBe('Fix **this**')
    expect(detail.comments.map(comment => [comment.id, comment.body, comment.author?.displayName ?? null])).toEqual([['100', 'First', 'Grace Hopper'], ['101', 'Second', null]])
    expect(detail.commentsTruncated).toBe(false)
    // Without the transition into the status it is already in, and without the transitions' own ids and names.
    expect(detail.reachableStatuses).toEqual([
      { id: '10000', name: 'To Do', category: 'to_do' },
      { id: '10001', name: 'Done', category: 'done' },
    ])
  })

  it('takes the key in any case and answers Jira\'s own', async () => {
    const { kit, slug } = setup(detailJira())
    const res = await kit.admin.request(workspaceJiraIssuePath(slug, 'abc-1'))
    expect(res.status).toBe(200)
    expect((await res.json() as JiraIssueResponse).issue.key).toBe('ABC-1')
  })

  it('answers not found for an unknown key and for a key of another Jira project, asking nothing more of Jira', async () => {
    const { kit, slug, jira } = setup(detailJira())
    for (const key of ['ABC-404', 'XYZ-9']) {
      const res = await kit.admin.request(workspaceJiraIssuePath(slug, key))
      expect(res.status).toBe(404)
      const { error } = await res.json() as JiraIssuesErrorBody
      expect(error).toEqual({ code: 'not_found', message: `There is no Jira issue ${key} in the Jira project ABC, or the connection's account cannot see it.` })
    }
    expect(jira.requests.some(request => /\/(comment|transitions)$/.test(request.url.pathname))).toBe(false)
  })

  it('answers not found for an issue that has moved out of the project\'s Jira projects', async () => {
    // Jira answers an issue asked for by its old key under the key it has now.
    const { kit, slug, jira } = setup({ handle: request => request.url.pathname === '/rest/api/3/issue/ABC-7' ? jiraJson(jiraIssueRecord('XYZ-3')) : undefined })
    const res = await kit.admin.request(workspaceJiraIssuePath(slug, 'ABC-7'))
    expect(res.status).toBe(404)
    expect((await res.json() as JiraIssuesErrorBody).error.code).toBe('not_found')
    expect(jira.requests.some(request => /\/(comment|transitions)$/.test(request.url.pathname))).toBe(false)
  })

  it('refuses a malformed key before calling Jira', async () => {
    const { kit, slug, jira } = setup(detailJira())
    const res = await kit.admin.request(workspaceJiraIssuePath(slug, 'not a key'))
    expect(res.status).toBe(400)
    expect((await res.json() as JiraIssuesErrorBody).error.code).toBe('invalid_request')
    expect(jira.requests).toHaveLength(0)
  })

  it('maps a Jira rate limit on the issue to jira_rate_limited', async () => {
    const { kit, slug } = setup({ ...detailJira(), handle: request => request.url.pathname.endsWith('/transitions') ? jiraError(429, [], { 'Retry-After': '7' }) : undefined })
    const res = await kit.admin.request(workspaceJiraIssuePath(slug, 'ABC-1'))
    expect(res.status).toBe(429)
    expect((await res.json() as JiraIssuesErrorBody).error).toMatchObject({ code: 'jira_rate_limited', retryAfterSeconds: 7 })
  })
})

describe('the gate in front of the reads', () => {
  it('refuses a person without the view and serves one with it, calling Jira only for the latter', async () => {
    const { kit, slug, jira } = setup({ issues: listIssues })
    const outsider = kit.actor({ accessLevels: { 'jira-issues': 'none' } })
    for (const path of [workspaceJiraIssuesPath(slug), workspaceJiraIssuePath(slug, 'ABC-1')]) {
      const res = await outsider.request(path)
      expect(res.status).toBe(403)
      expect((await res.json() as { error: { code: string } }).error.code).toBe('not_granted')
    }
    expect(jira.requests).toHaveLength(0)

    const reader = kit.actor({ accessLevels: { 'jira-issues': 'read' } })
    expect((await reader.request(workspaceJiraIssuesPath(slug))).status).toBe(200)
  })

  it('answers not ready in a project without a healthy Jira connection, before calling Jira', async () => {
    const { kit, jira } = setup({ issues: listIssues })
    const bare = kit.workspace({ slug: 'bare' })
    const untested = kit.workspace({ slug: 'untested' })
    kit.connection({ type: JIRA_CONNECTION, workspace: untested, config: { site: jira.site, email: jira.email, projectKeys: 'ABC' }, secrets: { token: jira.token }, health: null })
    for (const slug of [bare.slug, untested.slug]) {
      const res = await kit.admin.request(workspaceJiraIssuesPath(slug))
      expect(res.status).toBe(409)
      expect((await res.json() as { error: { code: string } }).error.code).toBe('not_ready')
    }
    expect(jira.requests).toHaveLength(0)
  })
})
