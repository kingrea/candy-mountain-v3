import {
  createJiraRestClient,
  createJiraSiteFieldMemory,
  fakeJira,
  jiraDefinition,
  jiraError,
  jiraIssueRecord,
  jiraStatusRecord,
  jiraTransitionRecord,
  type FakeJira,
  type FakeJiraOptions,
} from '@candy-mountain/connection-jira'
import { testKit, type TestActor, type TestKit } from '@crab-shack/platform-daemon/testing'
import { afterEach, describe, expect, it } from 'vitest'
import { jiraIssuesDefinition } from './definition'
import {
  JIRA_COMMENT_MAX_LENGTH,
  JIRA_CONNECTION,
  workspaceJiraIssueAssigneePath,
  workspaceJiraIssueCommentsPath,
  workspaceJiraIssuesPath,
  workspaceJiraIssueStatusPath,
  type JiraCommentResponse,
  type JiraIssueChangeResponse,
  type JiraIssueListResponse,
  type JiraIssuesErrorBody,
} from './wire'

const SEARCH = '/rest/api/3/search/jql'
const ADA = '5b10a2844c20165700ede21g'

const TO_DO = jiraStatusRecord('10000', 'To Do', 'to_do')
const IN_PROGRESS = jiraStatusRecord('3', 'In Progress', 'in_progress')
const DONE = jiraStatusRecord('10001', 'Done', 'done')
const plain = {
  toDo: { id: '10000', name: 'To Do', category: 'to_do' },
  inProgress: { id: '3', name: 'In Progress', category: 'in_progress' },
  done: { id: '10001', name: 'Done', category: 'done' },
}

const person = (accountId: string, displayName: string) => ({ accountId, displayName, emailAddress: null, active: true, avatarUrls: {} })

/** To Do -> In Progress or Done; In Progress -> To Do, itself (a looped transition) or Done; Done -> To Do. */
const workflow = {
  '10000': [jiraTransitionRecord('21', 'Start', IN_PROGRESS), jiraTransitionRecord('31', 'Finish', DONE)],
  '3': [jiraTransitionRecord('11', 'Stop', TO_DO), jiraTransitionRecord('22', 'Keep going', IN_PROGRESS), jiraTransitionRecord('31', 'Finish', DONE)],
  '10001': [jiraTransitionRecord('41', 'Reopen', TO_DO)],
}

let kit: TestKit | undefined
afterEach(async () => {
  await kit?.close()
  kit = undefined
})

interface Setup {
  kit: TestKit
  jira: FakeJira
  slug: string
  /** How many requests reached the fake Jira at this path. */
  calls: (path: string) => number
  /** The requests that asked Jira to change something. */
  writes: () => string[]
}

function setup(options: FakeJiraOptions = {}): Setup {
  const jira = fakeJira({
    projects: [{ id: '10000', key: 'ABC', name: 'Alphabet' }, { id: '10001', key: 'XYZ', name: 'Other' }],
    issues: [jiraIssueRecord('ABC-1'), jiraIssueRecord('ABC-2', { status: IN_PROGRESS }), jiraIssueRecord('XYZ-9')],
    assignable: [person('acc-bob', 'Bob Builder')],
    workflow,
    ...options,
  })
  kit = testKit({
    capabilities: [
      jiraDefinition({ connect: credentials => createJiraRestClient(credentials, { fetch: jira.fetch }) }),
      jiraIssuesDefinition({ fieldMemory: createJiraSiteFieldMemory() }),
    ],
  })
  const workspace = kit.workspace({ slug: 'acme' })
  kit.connection({ type: JIRA_CONNECTION, workspace, config: { site: jira.site, email: jira.email, projectKeys: 'ABC' }, secrets: { token: jira.token } })
  return {
    kit,
    jira,
    slug: workspace.slug,
    calls: path => jira.requests.filter(request => request.url.pathname === path).length,
    writes: () => jira.requests.filter(request => request.method !== 'GET' && request.url.pathname !== SEARCH).map(request => `${request.method} ${request.url.pathname}`),
  }
}

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) })
const move = (as: TestActor, slug: string, key: string, statusId: unknown) => as.request(workspaceJiraIssueStatusPath(slug, key), json('POST', { statusId }))
const assign = (as: TestActor, slug: string, key: string, accountId: unknown) => as.request(workspaceJiraIssueAssigneePath(slug, key), json('PUT', { accountId }))
const comment = (as: TestActor, slug: string, key: string, body: unknown) => as.request(workspaceJiraIssueCommentsPath(slug, key), json('POST', { body }))
const fieldsOf = (record: Record<string, unknown> | undefined) => (record?.fields ?? {}) as { status?: { id?: string }, assignee?: { accountId?: string } | null }

describe('POST /workspaces/:slug/jira-issues/:key/status', () => {
  it('moves the issue through its workflow and answers it as Jira then has it, with where it can move from there', async () => {
    const { kit, jira, slug, writes } = setup()
    const res = await move(kit.admin, slug, 'abc-1', '3')
    expect(res.status).toBe(200)
    const change = await res.json() as JiraIssueChangeResponse
    expect(change.issue).toMatchObject({ key: 'ABC-1', status: plain.inProgress })
    // Without the looped transition into In Progress itself.
    expect(change.reachableStatuses).toEqual([plain.toDo, plain.done])
    expect(fieldsOf(jira.issue('ABC-1')).status?.id).toBe('3')
    expect(writes()).toEqual(['POST /rest/api/3/issue/ABC-1/transitions'])
    expect(jira.requests.find(request => request.method === 'POST' && request.url.pathname.endsWith('/transitions'))?.body).toEqual({ transition: { id: '21' } })
  })

  it('answers the issue as it is, without a write, when it is already in that status', async () => {
    const { kit, slug, writes } = setup()
    // ABC-2 is In Progress, and its workflow offers a looped transition into In Progress: it is not taken.
    const res = await move(kit.admin, slug, 'ABC-2', '3')
    expect(res.status).toBe(200)
    const change = await res.json() as JiraIssueChangeResponse
    expect(change.issue.status).toEqual(plain.inProgress)
    expect(change.reachableStatuses).toEqual([plain.toDo, plain.done])
    expect(writes()).toEqual([])
  })

  it('answers status_unreachable naming the statuses the issue can reach, and asks Jira to change nothing', async () => {
    const { kit, slug, writes } = setup({ issues: [jiraIssueRecord('ABC-1', { status: DONE })] })
    const res = await move(kit.admin, slug, 'ABC-1', '3')
    expect(res.status).toBe(409)
    const { error } = await res.json() as JiraIssuesErrorBody
    expect(error).toEqual({
      code: 'status_unreachable',
      message: 'Jira issue ABC-1 cannot move to the status with id 3 from Done. It can move to To Do (10000).',
      reachableStatuses: [plain.toDo],
    })
    expect(writes()).toEqual([])
  })

  it('answers Jira\'s refusal of a transition that wants fields as jira_refused with Jira\'s words', async () => {
    const { kit, slug } = setup({
      workflow: { '10000': [jiraTransitionRecord('31', 'Finish', DONE, { hasScreen: true, fields: { resolution: { required: true, name: 'Resolution' } } })] },
    })
    const res = await move(kit.admin, slug, 'ABC-1', '10001')
    expect(res.status).toBe(422)
    expect((await res.json() as JiraIssuesErrorBody).error).toMatchObject({ code: 'jira_refused', jiraMessage: 'resolution: Resolution is required.' })
  })
})

describe('PUT /workspaces/:slug/jira-issues/:key/assignee', () => {
  it('assigns the issue and unassigns it with null, answering it as Jira then has it', async () => {
    const { kit, jira, slug } = setup()
    const assigned = await assign(kit.admin, slug, 'ABC-1', 'acc-bob')
    expect(assigned.status).toBe(200)
    const change = await assigned.json() as JiraIssueChangeResponse
    expect(change.issue.assignee).toMatchObject({ accountId: 'acc-bob', displayName: 'Bob Builder' })
    expect(change.reachableStatuses).toEqual([plain.inProgress, plain.done])
    expect(fieldsOf(jira.issue('ABC-1')).assignee?.accountId).toBe('acc-bob')

    const unassigned = await assign(kit.admin, slug, 'ABC-1', null)
    expect(unassigned.status).toBe(200)
    expect((await unassigned.json() as JiraIssueChangeResponse).issue.assignee).toBeNull()
    expect(fieldsOf(jira.issue('ABC-1')).assignee).toBeNull()
  })

  it('answers Jira\'s refusal of an account that cannot be assigned as jira_refused with Jira\'s words', async () => {
    const { kit, slug } = setup()
    const res = await assign(kit.admin, slug, 'ABC-1', 'acc-nobody')
    expect(res.status).toBe(422)
    expect((await res.json() as JiraIssuesErrorBody).error).toMatchObject({ code: 'jira_refused', jiraMessage: 'assignee: User \'acc-nobody\' cannot be assigned issues.' })
  })
})

describe('POST /workspaces/:slug/jira-issues/:key/comments', () => {
  it('adds the markdown comment and answers 201 with it as Jira then has it', async () => {
    const { kit, jira, slug } = setup()
    const res = await comment(kit.admin, slug, 'ABC-1', 'Looks **good**')
    expect(res.status).toBe(201)
    const { comment: added } = await res.json() as JiraCommentResponse
    expect(added).toMatchObject({ body: 'Looks **good**', author: { accountId: ADA, displayName: 'Ada Lovelace' } })
    expect(added.url).toBe(`${jira.site}/browse/ABC-1?focusedCommentId=${added.id}`)
    expect(jira.comments('ABC-1')).toHaveLength(1)
  })
})

describe('the writes', () => {
  it('refuse a malformed key or body before calling Jira', async () => {
    const { kit, slug, jira } = setup()
    const status = (key: string) => workspaceJiraIssueStatusPath(slug, key)
    const cases: [string, RequestInit][] = [
      [status('not a key'), json('POST', { statusId: '3' })],
      [status('ABC-1'), json('POST', '{not json')],
      [status('ABC-1'), json('POST', '')],
      [status('ABC-1'), json('POST', [])],
      [status('ABC-1'), json('POST', {})],
      [status('ABC-1'), json('POST', { statusId: 3 })],
      [status('ABC-1'), json('POST', { statusId: 'In Progress' })],
      [workspaceJiraIssueAssigneePath(slug, 'ABC-1'), json('PUT', {})],
      [workspaceJiraIssueAssigneePath(slug, 'ABC-1'), json('PUT', { accountId: '-1' })],
      [workspaceJiraIssueAssigneePath(slug, 'ABC-1'), json('PUT', { accountId: '' })],
      [workspaceJiraIssueAssigneePath(slug, 'ABC-1'), json('PUT', { accountId: 'not an id' })],
      [workspaceJiraIssueCommentsPath(slug, 'ABC-1'), json('POST', { body: ' \n ' })],
      [workspaceJiraIssueCommentsPath(slug, 'ABC-1'), json('POST', { body: 'x'.repeat(JIRA_COMMENT_MAX_LENGTH + 1) })],
      [workspaceJiraIssueCommentsPath(slug, 'ABC-1'), json('POST', { text: 'hello' })],
    ]
    for (const [path, init] of cases) {
      const res = await kit.admin.request(path, init)
      expect(res.status, `${init.method} ${path} ${String(init.body).slice(0, 40)}`).toBe(400)
      expect((await res.json() as JiraIssuesErrorBody).error.code).toBe('invalid_request')
    }
    expect(jira.requests).toHaveLength(0)
  })

  it('answer not found for an issue of another Jira project or an unknown one, and never ask Jira to change it', async () => {
    const { kit, slug, writes } = setup()
    for (const key of ['XYZ-9', 'ABC-404']) {
      for (const res of [await move(kit.admin, slug, key, '3'), await assign(kit.admin, slug, key, 'acc-bob'), await comment(kit.admin, slug, key, 'Hello')]) {
        expect(res.status).toBe(404)
        expect((await res.json() as JiraIssuesErrorBody).error).toEqual({ code: 'not_found', message: `There is no Jira issue ${key} in the Jira project ABC, or the connection's account cannot see it.` })
      }
    }
    expect(writes()).toEqual([])
  })

  it('make the next list read call Jira again, whether the write succeeded or Jira refused it', async () => {
    let refuse = false
    const { kit, slug, calls } = setup({ handle: request => refuse && request.method !== 'GET' ? jiraError(503, ['Down for maintenance.']) : undefined })
    const list = async () => (await kit.admin.request(workspaceJiraIssuesPath(slug))).json() as Promise<JiraIssueListResponse>
    await list()
    expect(calls(SEARCH)).toBe(1)

    expect((await move(kit.admin, slug, 'ABC-1', '3')).status).toBe(200)
    expect((await list()).issues.find(issue => issue.key === 'ABC-1')?.status).toEqual(plain.inProgress)
    expect(calls(SEARCH)).toBe(2)

    expect((await assign(kit.admin, slug, 'ABC-1', 'acc-bob')).status).toBe(200)
    expect((await list()).issues.find(issue => issue.key === 'ABC-1')?.assignee?.accountId).toBe('acc-bob')
    expect(calls(SEARCH)).toBe(3)

    expect((await comment(kit.admin, slug, 'ABC-1', 'Hello')).status).toBe(201)
    await list()
    expect(calls(SEARCH)).toBe(4)

    refuse = true
    expect((await move(kit.admin, slug, 'ABC-1', '10001')).status).toBe(503)
    refuse = false
    await list()
    expect(calls(SEARCH)).toBe(5)

    // A write refused before it reached Jira leaves the cached list alone.
    expect((await move(kit.admin, slug, 'XYZ-9', '3')).status).toBe(404)
    expect((await move(kit.admin, slug, 'ABC-1', 'Done')).status).toBe(400)
    await list()
    expect(calls(SEARCH)).toBe(5)
  })
})

describe('the gate in front of the writes', () => {
  it('refuses a person without the tools, before calling Jira, and serves one with them', async () => {
    const { kit, slug, jira } = setup()
    for (const level of ['none', 'read']) {
      const someone = kit.actor({ accessLevels: { 'jira-issues': level } })
      for (const res of [await move(someone, slug, 'ABC-1', '3'), await assign(someone, slug, 'ABC-1', 'acc-bob'), await comment(someone, slug, 'ABC-1', 'Hello')]) {
        expect(res.status).toBe(403)
        expect((await res.json() as { error: { code: string } }).error.code).toBe('not_granted')
      }
    }
    expect(jira.requests).toHaveLength(0)

    const writer = kit.actor({ accessLevels: { 'jira-issues': 'write' } })
    expect((await move(writer, slug, 'ABC-1', '3')).status).toBe(200)
    expect((await assign(writer, slug, 'ABC-1', 'acc-bob')).status).toBe(200)
    expect((await comment(writer, slug, 'ABC-1', 'Hello')).status).toBe(201)
  })

  it('answers not ready in a project without a healthy Jira connection, before calling Jira', async () => {
    const { kit, jira } = setup()
    const bare = kit.workspace({ slug: 'bare' })
    for (const res of [await move(kit.admin, bare.slug, 'ABC-1', '3'), await assign(kit.admin, bare.slug, 'ABC-1', null), await comment(kit.admin, bare.slug, 'ABC-1', 'Hello')]) {
      expect(res.status).toBe(409)
      expect((await res.json() as { error: { code: string } }).error.code).toBe('not_ready')
    }
    expect(jira.requests).toHaveLength(0)
  })
})
