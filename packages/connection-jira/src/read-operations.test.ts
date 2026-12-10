import { describe, expect, it } from 'vitest'
import { fakeJira, jiraError, jiraIssueRecord, jiraJson, type FakeJiraOptions } from './fake-jira'
import { currentJiraSprint, type JiraSprint } from './issue-shapes'
import { getJiraIssue, listJiraAssignablePeople, listJiraComments, listJiraReachableStatuses, searchJiraIssues } from './read-operations'
import { createJiraRestClient, JiraApiError } from './rest-client'
import { createJiraSiteFieldMemory, discoverJiraSiteFields } from './site-fields'

const SITE = 'https://acme.atlassian.net'

function setup(options: FakeJiraOptions = {}) {
  const jira = fakeJira(options)
  const client = createJiraRestClient({ site: jira.site, email: jira.email, token: jira.token }, { fetch: jira.fetch })
  const fieldMemory = createJiraSiteFieldMemory()
  return { jira, client, fieldMemory }
}

const person = (accountId: string, displayName: string, extra: Record<string, unknown> = {}) => ({
  accountId,
  accountType: 'atlassian',
  displayName,
  active: true,
  avatarUrls: { '48x48': `${SITE}/avatar/${accountId}.png` },
  ...extra,
})

const doc = (...content: unknown[]) => ({ type: 'doc', version: 1, content })
const paragraph = (...content: unknown[]) => ({ type: 'paragraph', content })
const text = (value: string, marks?: unknown[]) => ({ type: 'text', text: value, ...(marks ? { marks } : {}) })

const sprint = (id: number, state: string, extra: Record<string, unknown> = {}) => ({ id, name: `Sprint ${id}`, state, boardId: 1, goal: '', ...extra })

async function failure(call: Promise<unknown>): Promise<JiraApiError> {
  const error = await call.then(() => undefined, (thrown: unknown) => thrown)
  expect(error).toBeInstanceOf(JiraApiError)
  return error as JiraApiError
}

const issueKeys = (count: number) => Array.from({ length: count }, (_, index) => jiraIssueRecord(`ABC-${index + 1}`))

describe('searchJiraIssues', () => {
  it('follows the page tokens across several pages and answers every issue', async () => {
    const { jira, client, fieldMemory } = setup({ issues: issueKeys(7), searchPageSize: 3 })
    const result = await searchJiraIssues(client, 'project = ABC ORDER BY rank', { limit: 50, fieldMemory })
    expect(result.truncated).toBe(false)
    expect(result.issues.map(issue => issue.key)).toEqual(['ABC-1', 'ABC-2', 'ABC-3', 'ABC-4', 'ABC-5', 'ABC-6', 'ABC-7'])

    const searches = jira.requests.filter(request => request.url.pathname === '/rest/api/3/search/jql')
    expect(searches).toHaveLength(3)
    expect(searches.map(request => (request.body as { nextPageToken?: string }).nextPageToken)).toEqual([undefined, 'page-3', 'page-6'])
    for (const request of searches) {
      expect(request.method).toBe('POST')
      const body = request.body as { jql: string; fields: string[] }
      expect(body.jql).toBe('project = ABC ORDER BY rank')
      expect(body.fields).toEqual(expect.arrayContaining(['summary', 'status', 'issuetype', 'priority', 'assignee', 'reporter', 'labels', 'parent', 'created', 'updated', 'customfield_10020', 'customfield_10016', 'customfield_10028']))
      expect(body.fields).not.toContain('description')
    }
  })

  it('stops at the limit and says the result was cut short', async () => {
    const { jira, client, fieldMemory } = setup({ issues: issueKeys(10), searchPageSize: 3 })
    const result = await searchJiraIssues(client, 'project = ABC', { limit: 5, fieldMemory })
    expect(result.truncated).toBe(true)
    expect(result.issues.map(issue => issue.key)).toEqual(['ABC-1', 'ABC-2', 'ABC-3', 'ABC-4', 'ABC-5'])
    const searches = jira.requests.filter(request => request.url.pathname === '/rest/api/3/search/jql')
    expect(searches.map(request => (request.body as { maxResults: number }).maxResults)).toEqual([5, 2])
  })

  it('is not cut short when the limit is exactly the number of issues', async () => {
    const { client, fieldMemory } = setup({ issues: issueKeys(4), searchPageSize: 2 })
    const result = await searchJiraIssues(client, 'project = ABC', { limit: 4, fieldMemory })
    expect(result).toMatchObject({ truncated: false })
    expect(result.issues).toHaveLength(4)
  })

  it('answers an empty search', async () => {
    const { client, fieldMemory } = setup()
    expect(await searchJiraIssues(client, 'project = ABC', { limit: 10, fieldMemory })).toEqual({ issues: [], truncated: false })
  })

  it('stops when Jira repeats a page token rather than looping', async () => {
    const { jira, client, fieldMemory } = setup({
      handle: ({ url }) => (url.pathname === '/rest/api/3/search/jql' ? jiraJson({ issues: [jiraIssueRecord('ABC-1')], nextPageToken: 'same', isLast: false }) : undefined),
    })
    const result = await searchJiraIssues(client, 'project = ABC', { limit: 100, fieldMemory })
    expect(result.truncated).toBe(false)
    expect(jira.requests.filter(request => request.url.pathname === '/rest/api/3/search/jql')).toHaveLength(2)
  })

  it('passes on Jira\'s refusal of a bad query, and refuses an empty query or a bad limit itself', async () => {
    const { client, fieldMemory } = setup({
      handle: ({ url }) => (url.pathname === '/rest/api/3/search/jql' ? jiraError(400, ['Error in the JQL Query: Expecting a field name but got \'=\'.']) : undefined),
    })
    expect(await failure(searchJiraIssues(client, '= nonsense', { limit: 10, fieldMemory }))).toMatchObject({ code: 'bad_request', status: 400, jiraMessage: 'Error in the JQL Query: Expecting a field name but got \'=\'.' })
    expect(await failure(searchJiraIssues(client, '  ', { limit: 10, fieldMemory }))).toMatchObject({ code: 'bad_request', status: undefined })
    expect(await failure(searchJiraIssues(client, 'project = ABC', { limit: 0, fieldMemory }))).toMatchObject({ code: 'bad_request' })
    expect(await failure(searchJiraIssues(client, 'project = ABC', { limit: 1.5, fieldMemory }))).toMatchObject({ code: 'bad_request' })
  })
})

describe('the issue shape', () => {
  const full = jiraIssueRecord('ABC-7', {
    summary: 'Make the login page load faster',
    status: { id: '3', name: 'In Review', statusCategory: { id: 4, key: 'indeterminate', name: 'In Progress' } },
    issuetype: { id: '10002', name: 'Bug', subtask: false, iconUrl: `${SITE}/bug.svg` },
    priority: { id: '2', name: 'High', iconUrl: `${SITE}/high.svg` },
    assignee: person('acc-grace', 'Grace Hopper', { emailAddress: 'grace@example.com' }),
    reporter: person('acc-ada', 'Ada Lovelace'),
    labels: ['frontend', 'perf'],
    parent: { id: '10100', key: 'ABC-1', fields: { summary: 'Login revamp', status: { id: '1', name: 'To Do' }, issuetype: { id: '10000', name: 'Epic', subtask: false, iconUrl: `${SITE}/epic.svg`, hierarchyLevel: 1 } } },
    customfield_10020: [
      sprint(11, 'closed', { startDate: '2026-10-01T08:00:00.000Z', endDate: '2026-10-14T08:00:00.000Z', completeDate: '2026-10-14T09:30:00.000Z' }),
      sprint(12, 'active', { startDate: '2026-10-15T08:00:00.000Z', endDate: '2026-10-29T08:00:00.000Z' }),
    ],
    customfield_10016: null,
    customfield_10028: 5,
    description: doc(paragraph(text('The page takes '), text('eight seconds', [{ type: 'strong' }]), text('.')), { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph(text('measure it'))] }] }),
  })

  it('reads every field of an issue, its active sprint and its description as markdown', async () => {
    const { jira, client, fieldMemory } = setup({ issues: [full] })
    const issue = await getJiraIssue(client, 'ABC-7', { fieldMemory })
    expect(issue).toEqual({
      key: 'ABC-7',
      summary: 'Make the login page load faster',
      status: { id: '3', name: 'In Review', category: 'in_progress' },
      type: { id: '10002', name: 'Bug', iconUrl: `${SITE}/bug.svg`, subtask: false, hierarchyLevel: 0 },
      priority: { id: '2', name: 'High', iconUrl: `${SITE}/high.svg` },
      assignee: { accountId: 'acc-grace', displayName: 'Grace Hopper', emailAddress: 'grace@example.com', avatarUrl: `${SITE}/avatar/acc-grace.png` },
      reporter: { accountId: 'acc-ada', displayName: 'Ada Lovelace', emailAddress: null, avatarUrl: `${SITE}/avatar/acc-ada.png` },
      labels: ['frontend', 'perf'],
      parent: { key: 'ABC-1', summary: 'Login revamp', type: { id: '10000', name: 'Epic', iconUrl: `${SITE}/epic.svg`, subtask: false, hierarchyLevel: 1 } },
      sprint: { id: 12, name: 'Sprint 12', state: 'active', startDate: '2026-10-15T08:00:00.000Z', endDate: '2026-10-29T08:00:00.000Z', completeDate: null },
      storyPoints: 5,
      created: '2026-11-02T08:15:00.000Z',
      updated: '2026-11-03T09:00:00.000Z',
      url: `${SITE}/browse/ABC-7`,
      description: 'The page takes **eight seconds**.\n\n- measure it',
    })
    const read = jira.requests.find(request => request.url.pathname === '/rest/api/3/issue/ABC-7')
    expect(read?.url.searchParams.get('fields')?.split(',')).toEqual(expect.arrayContaining(['description', 'customfield_10020', 'customfield_10028']))
  })

  it('maps the three status categories, and a status with none to to_do', async () => {
    const status = (key: string | undefined) => ({ id: '1', name: 'S', ...(key ? { statusCategory: { key } } : {}) })
    const { client, fieldMemory } = setup({
      issues: [
        jiraIssueRecord('ABC-1', { status: status('new') }),
        jiraIssueRecord('ABC-2', { status: status('indeterminate') }),
        jiraIssueRecord('ABC-3', { status: status('done') }),
        jiraIssueRecord('ABC-4', { status: status(undefined) }),
      ],
    })
    const { issues } = await searchJiraIssues(client, 'project = ABC', { limit: 10, fieldMemory })
    expect(issues.map(issue => issue.status.category)).toEqual(['to_do', 'in_progress', 'done', 'to_do'])
  })

  it('reports the next future sprint when none is active, and no sprint when all are closed', async () => {
    const { client, fieldMemory } = setup({
      issues: [
        jiraIssueRecord('ABC-1', { customfield_10020: [sprint(20, 'closed'), sprint(23, 'future'), sprint(22, 'future', { startDate: '2026-12-01T08:00:00.000Z' })] }),
        jiraIssueRecord('ABC-2', { customfield_10020: [sprint(20, 'closed'), sprint(21, 'closed')] }),
        jiraIssueRecord('ABC-3', { customfield_10020: null }),
      ],
    })
    const { issues } = await searchJiraIssues(client, 'project = ABC', { limit: 10, fieldMemory })
    expect(issues.map(issue => issue.sprint?.id ?? null)).toEqual([22, null, null])
  })

  it('answers no sprint and no story points on a site that has neither field, and does not ask for them', async () => {
    const plainFields = [{ id: 'summary', name: 'Summary', schema: { type: 'string', system: 'summary' } }]
    const { jira, client, fieldMemory } = setup({
      fields: plainFields,
      issues: [jiraIssueRecord('ABC-1', { customfield_10020: [sprint(12, 'active')], customfield_10016: 3 })],
    })
    const { issues } = await searchJiraIssues(client, 'project = ABC', { limit: 10, fieldMemory })
    expect(issues[0]).toMatchObject({ key: 'ABC-1', sprint: null, storyPoints: null })
    const body = jira.requests.find(request => request.url.pathname === '/rest/api/3/search/jql')?.body as { fields: string[] }
    expect(body.fields.some(field => field.startsWith('customfield_'))).toBe(false)
  })

  it('reads the story points from whichever story-point field has a value', async () => {
    const { client, fieldMemory } = setup({
      issues: [
        jiraIssueRecord('ABC-1', { customfield_10016: 8, customfield_10028: null }),
        jiraIssueRecord('ABC-2', { customfield_10016: null, customfield_10028: 0.5 }),
        jiraIssueRecord('ABC-3', {}),
      ],
    })
    const { issues } = await searchJiraIssues(client, 'project = ABC', { limit: 10, fieldMemory })
    expect(issues.map(issue => issue.storyPoints)).toEqual([8, 0.5, null])
  })

  it('answers empty defaults for an issue with no assignee, reporter, priority, parent or description', async () => {
    const { client, fieldMemory } = setup({ issues: [jiraIssueRecord('ABC-1', { priority: null })] })
    expect(await getJiraIssue(client, 'ABC-1', { fieldMemory })).toMatchObject({
      assignee: null,
      reporter: null,
      priority: null,
      parent: null,
      labels: [],
      description: null,
    })
  })

  it('answers a null description for an empty document, and a sub-task\'s level when Jira leaves it out', async () => {
    const { client, fieldMemory } = setup({
      issues: [jiraIssueRecord('ABC-2', { description: doc(), issuetype: { id: '10003', name: 'Sub-task', subtask: true } })],
    })
    expect(await getJiraIssue(client, 'ABC-2', { fieldMemory })).toMatchObject({ description: null, type: { name: 'Sub-task', subtask: true, hierarchyLevel: -1 } })
  })

  it('gives the typed not-found error for an unknown key, and refuses an empty key', async () => {
    const { client, fieldMemory } = setup({ issues: [jiraIssueRecord('ABC-1')] })
    const error = await failure(getJiraIssue(client, 'ABC-404', { fieldMemory }))
    expect(error).toMatchObject({ code: 'not_found', status: 404, jiraMessage: 'Issue does not exist or you do not have permission to see it.' })
    expect(error.message).toContain('issue ABC-404')
    expect(await failure(getJiraIssue(client, ' ', { fieldMemory }))).toMatchObject({ code: 'bad_request' })
  })
})

describe('the site\'s sprint and story-point fields', () => {
  it('finds them by their type and name', async () => {
    const { client } = setup()
    expect(await discoverJiraSiteFields(client)).toEqual({ sprint: ['customfield_10020'], storyPoints: ['customfield_10016', 'customfield_10028'] })
  })

  it('reads the field list once per site and remembers it', async () => {
    const { jira, client, fieldMemory } = setup({ issues: issueKeys(2) })
    await searchJiraIssues(client, 'project = ABC', { limit: 10, fieldMemory })
    await getJiraIssue(client, 'ABC-1', { fieldMemory })
    const again = createJiraRestClient({ site: 'acme.atlassian.net/jira', email: jira.email, token: jira.token }, { fetch: jira.fetch })
    await getJiraIssue(again, 'ABC-2', { fieldMemory })
    expect(jira.requests.filter(request => request.url.pathname === '/rest/api/3/field')).toHaveLength(1)

    fieldMemory.forget(SITE)
    await getJiraIssue(client, 'ABC-1', { fieldMemory })
    expect(jira.requests.filter(request => request.url.pathname === '/rest/api/3/field')).toHaveLength(2)
  })

  it('keeps sites apart', async () => {
    const fieldMemory = createJiraSiteFieldMemory()
    const plain = fakeJira({ site: 'https://plain.atlassian.net', fields: [], issues: [jiraIssueRecord('ABC-1', { customfield_10028: 3 }, 'https://plain.atlassian.net')] })
    const scrum = fakeJira({ issues: [jiraIssueRecord('ABC-1', { customfield_10028: 3 })] })
    const clientOf = (jira: typeof plain) => createJiraRestClient({ site: jira.site, email: jira.email, token: jira.token }, { fetch: jira.fetch })
    expect(await getJiraIssue(clientOf(plain), 'ABC-1', { fieldMemory })).toMatchObject({ storyPoints: null })
    expect(await getJiraIssue(clientOf(scrum), 'ABC-1', { fieldMemory })).toMatchObject({ storyPoints: 3 })
  })

  it('does not remember a failed discovery', async () => {
    let fail = true
    const { jira, client, fieldMemory } = setup({
      issues: issueKeys(1),
      handle: ({ url }) => (url.pathname === '/rest/api/3/field' && fail ? jiraError(503, ['Service unavailable']) : undefined),
    })
    expect(await failure(getJiraIssue(client, 'ABC-1', { fieldMemory }))).toMatchObject({ code: 'unavailable' })
    fail = false
    expect(await getJiraIssue(client, 'ABC-1', { fieldMemory })).toMatchObject({ key: 'ABC-1' })
    expect(jira.requests.filter(request => request.url.pathname === '/rest/api/3/field')).toHaveLength(2)
  })

  it('lets a caller stop waiting without spoiling the discovery for others', async () => {
    const { client, fieldMemory } = setup({ issues: issueKeys(1) })
    const controller = new AbortController()
    const reason = new Error('stopped')
    const waiting = fieldMemory.fieldsOf(client, { signal: controller.signal })
    controller.abort(reason)
    await expect(waiting).rejects.toBe(reason)
    expect(await fieldMemory.fieldsOf(client)).toMatchObject({ sprint: ['customfield_10020'] })
  })
})

describe('currentJiraSprint', () => {
  const of = (id: number, state: JiraSprint['state'], startDate: string | null = null): JiraSprint => ({ id, name: `Sprint ${id}`, state, startDate, endDate: null, completeDate: null })
  it('prefers the active sprint, then the earliest future one', () => {
    expect(currentJiraSprint([of(1, 'closed'), of(2, 'future'), of(3, 'active')])?.id).toBe(3)
    expect(currentJiraSprint([of(5, 'future'), of(4, 'future')])?.id).toBe(4)
    expect(currentJiraSprint([of(5, 'future', '2026-12-01T00:00:00.000Z'), of(4, 'future')])?.id).toBe(5)
    expect(currentJiraSprint([of(1, 'closed')])).toBeNull()
    expect(currentJiraSprint([])).toBeNull()
  })
})

describe('listJiraComments', () => {
  const comment = (id: number, body: unknown = doc(paragraph(text(`Comment ${id}`)))) => ({
    id: String(id),
    author: person('acc-ada', 'Ada Lovelace'),
    body,
    created: `2026-11-0${Math.min(id, 9)}T10:00:00.000+0000`,
    updated: `2026-11-0${Math.min(id, 9)}T10:00:00.000+0000`,
  })

  it('answers the comments oldest first with markdown bodies', async () => {
    const { jira, client } = setup({
      issues: [jiraIssueRecord('ABC-1')],
      comments: { 'ABC-1': [comment(1, doc(paragraph(text('Hi '), { type: 'mention', attrs: { id: 'acc-grace', text: '@Grace Hopper' } }), { type: 'codeBlock', attrs: { language: 'ts' }, content: [text('const a = 1')] })), comment(2)] },
    })
    const result = await listJiraComments(client, 'ABC-1')
    expect(result.truncated).toBe(false)
    expect(result.comments).toEqual([
      {
        id: '1',
        author: { accountId: 'acc-ada', displayName: 'Ada Lovelace', emailAddress: null, avatarUrl: `${SITE}/avatar/acc-ada.png` },
        body: 'Hi @Grace Hopper\n\n```ts\nconst a = 1\n```',
        created: '2026-11-01T10:00:00.000Z',
        updated: '2026-11-01T10:00:00.000Z',
        url: `${SITE}/browse/ABC-1?focusedCommentId=1`,
      },
      expect.objectContaining({ id: '2', body: 'Comment 2' }),
    ])
    expect(jira.requests.at(-1)?.url.searchParams.get('orderBy')).toBe('created')
  })

  it('pages through many comments', async () => {
    const all = Array.from({ length: 250 }, (_, index) => comment(index + 1))
    const { jira, client } = setup({ issues: [jiraIssueRecord('ABC-1')], comments: { 'ABC-1': all } })
    const result = await listJiraComments(client, 'ABC-1', { limit: 1000 })
    expect(result.truncated).toBe(false)
    expect(result.comments.map(one => one.id)).toEqual(all.map(one => one.id))
    expect(jira.requests.filter(request => request.url.pathname.endsWith('/comment'))).toHaveLength(3)
  })

  it('keeps the newest comments when there are more than the limit', async () => {
    const all = Array.from({ length: 250 }, (_, index) => comment(index + 1))
    const { client } = setup({ issues: [jiraIssueRecord('ABC-1')], comments: { 'ABC-1': all } })
    const result = await listJiraComments(client, 'ABC-1', { limit: 120 })
    expect(result.truncated).toBe(true)
    expect(result.comments).toHaveLength(120)
    expect(result.comments[0]?.id).toBe('131')
    expect(result.comments.at(-1)?.id).toBe('250')

    const few = await listJiraComments(client, 'ABC-1', { limit: 3 })
    expect(few).toMatchObject({ truncated: true })
    expect(few.comments.map(one => one.id)).toEqual(['248', '249', '250'])
  })

  it('gives the typed not-found error for an unknown issue', async () => {
    const { client } = setup()
    expect(await failure(listJiraComments(client, 'ABC-9'))).toMatchObject({ code: 'not_found' })
  })
})

describe('listJiraAssignablePeople', () => {
  it('answers the people who can be assigned issues in the projects, by name', async () => {
    const { jira, client } = setup({
      projects: [{ id: '10000', key: 'ABC', name: 'Alphabet' }, { id: '10001', key: 'XYZ', name: 'Zed' }],
      assignable: [
        person('acc-grace', 'Grace Hopper', { emailAddress: 'grace@example.com' }),
        person('acc-ada', 'Ada Lovelace'),
        person('acc-gone', 'Gone Person', { active: false }),
        person('acc-ada', 'Ada Lovelace'),
      ],
    })
    expect(await listJiraAssignablePeople(client, ['ABC', 'XYZ', 'ABC'])).toEqual([
      { accountId: 'acc-ada', displayName: 'Ada Lovelace', emailAddress: null, avatarUrl: `${SITE}/avatar/acc-ada.png` },
      { accountId: 'acc-grace', displayName: 'Grace Hopper', emailAddress: 'grace@example.com', avatarUrl: `${SITE}/avatar/acc-grace.png` },
    ])
    const request = jira.requests.at(-1)
    expect(request?.url.pathname).toBe('/rest/api/3/user/assignable/multiProjectSearch')
    expect(request?.url.searchParams.get('projectKeys')).toBe('ABC,XYZ')
    expect(request?.url.searchParams.get('maxResults')).toBe('1000')
  })

  it('narrows by a query and refuses an empty project list', async () => {
    const { jira, client } = setup({ assignable: [person('acc-grace', 'Grace Hopper'), person('acc-ada', 'Ada Lovelace')] })
    expect((await listJiraAssignablePeople(client, ['ABC'], { query: 'gra' })).map(one => one.displayName)).toEqual(['Grace Hopper'])
    expect(jira.requests.at(-1)?.url.searchParams.get('query')).toBe('gra')
    expect(await failure(listJiraAssignablePeople(client, [' ']))).toMatchObject({ code: 'bad_request' })
    expect(await failure(listJiraAssignablePeople(client, ['NOPE']))).toMatchObject({ code: 'not_found' })
  })
})

describe('listJiraReachableStatuses', () => {
  const transition = (id: string, name: string, to: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ id, name, to, hasScreen: false, isGlobal: false, isInitial: false, isAvailable: true, isConditional: false, isLooped: false, ...extra })

  it('answers each status the issue can move to once, with the first transition that leads there', async () => {
    const { jira, client } = setup({
      issues: [jiraIssueRecord('ABC-1')],
      transitions: {
        'ABC-1': [
          transition('11', 'Start progress', { id: '3', name: 'In Progress', statusCategory: { id: 4, key: 'indeterminate', name: 'In Progress' } }),
          transition('31', 'Done', { id: '10001', name: 'Done', statusCategory: { id: 3, key: 'done', name: 'Done' } }),
          transition('41', 'Blocked', { id: '10002', name: 'Blocked', statusCategory: { key: 'new' } }, { isAvailable: false }),
          transition('51', 'Finish', { id: '10001', name: 'Done', statusCategory: { id: 3, key: 'done', name: 'Done' } }),
        ],
      },
    })
    expect(await listJiraReachableStatuses(client, 'ABC-1')).toEqual([
      { id: '3', name: 'In Progress', category: 'in_progress', transitionId: '11', transitionName: 'Start progress' },
      { id: '10001', name: 'Done', category: 'done', transitionId: '31', transitionName: 'Done' },
    ])
    expect(jira.requests.at(-1)?.url.pathname).toBe('/rest/api/3/issue/ABC-1/transitions')
  })

  it('gives the typed not-found error for an unknown issue', async () => {
    const { client } = setup()
    expect(await failure(listJiraReachableStatuses(client, 'ABC-9'))).toMatchObject({ code: 'not_found' })
  })
})
