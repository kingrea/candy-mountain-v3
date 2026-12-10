import {
  createJiraRestClient,
  createJiraSiteFieldMemory,
  fakeJira,
  jiraIssueRecord,
  jiraStatusRecord,
  jiraTransitionRecord,
  type JiraAccess,
} from '@candy-mountain/connection-jira'
import { describe, expect, it } from 'vitest'
import { JiraIssuesFailure } from './errors'
import {
  createJiraIssuesService,
  JIRA_ISSUE_SEARCH_DEFAULT_LIMIT,
  JIRA_ISSUE_SEARCH_JQL_MAX_LENGTH,
  jiraIssueKeyFrom,
  jiraIssueSearchJql,
  jiraJqlParts,
} from './service'

const SEARCH = '/rest/api/3/search/jql'
const SITE = 'https://acme.atlassian.net'
const project = { workspaceId: 'ws-1', person: { id: 'someone' } }

function setup(projectKeys = ['ABC', 'DEF']) {
  const jira = fakeJira({
    projects: [{ id: '10000', key: 'ABC', name: 'Alphabet' }, { id: '10001', key: 'DEF', name: 'Default' }],
    issues: [jiraIssueRecord('ABC-1'), jiraIssueRecord('DEF-2'), jiraIssueRecord('XYZ-3')],
    workflow: {
      10000: [
        jiraTransitionRecord('21', 'Start', jiraStatusRecord('3', 'In Progress', 'in_progress')),
        jiraTransitionRecord('22', 'Review', jiraStatusRecord('4', 'Review', 'in_progress')),
        jiraTransitionRecord('23', 'Peer review', jiraStatusRecord('5', 'review', 'in_progress')),
      ],
    },
    assignable: [{ accountId: 'acc-grace', displayName: 'Grace Hopper', emailAddress: null, active: true }, { accountId: 'acc-gone', displayName: 'Greta Gone', active: false }],
  })
  const client = createJiraRestClient({ site: jira.site, email: jira.email, token: jira.token }, { fetch: jira.fetch })
  const access: JiraAccess = { forProject: () => ({ ok: true, client, projectKeys, connection: { id: 'conn-1', owner: { kind: 'workspace', workspaceId: 'ws-1' }, state: 'own' } as never }) }
  const service = createJiraIssuesService({ access, listCache: { now: () => 0 }, fieldMemory: createJiraSiteFieldMemory() })
  return { service, jira, searches: () => jira.requests.filter(request => request.url.pathname === SEARCH) }
}

const failureOf = (work: () => unknown) => {
  try {
    work()
  }
  catch (error) {
    return error as JiraIssuesFailure
  }
  return undefined
}

describe('jiraJqlParts', () => {
  it('splits a query into its condition and its order', () => {
    expect(jiraJqlParts('labels = a')).toEqual({ where: 'labels = a', orderBy: null })
    expect(jiraJqlParts('  labels = a  ORDER   BY\tcreated  ')).toEqual({ where: 'labels = a', orderBy: 'ORDER BY created' })
    expect(jiraJqlParts('Order By rank asc , "Story Points" DESC')).toEqual({ where: '', orderBy: 'Order By rank asc , "Story Points" DESC' })
    expect(jiraJqlParts('summary ~ "say \\"order by\\"" and (a = 1 or b in (2, 3))')).toEqual({ where: 'summary ~ "say \\"order by\\"" and (a = 1 or b in (2, 3))', orderBy: null })
    expect(jiraJqlParts('')).toEqual({ where: '', orderBy: null })
  })

  it('refuses whatever could leave the parentheses put around it', () => {
    for (const jql of [')', 'a = 1) OR (b = 2', '(a = 1', 'a = "x', 'a = \'x', 'a = "x\\', 'a = x\\)', 'a = 1 order by b)', 'a = 1 order by', 'a = 1 order by b c', 'a\u0007= 1', 'x'.repeat(JIRA_ISSUE_SEARCH_JQL_MAX_LENGTH + 1), 5 as never]) {
      const failure = failureOf(() => jiraJqlParts(jql))
      expect(failure, String(jql).slice(0, 40)).toBeInstanceOf(JiraIssuesFailure)
      expect(failure?.code).toBe('invalid_request')
    }
  })
})

describe('jiraIssueSearchJql', () => {
  it('always starts with the project\'s keys, quoted', () => {
    expect(jiraIssueSearchJql(['ABC', 'DEF'])).toBe('project in ("ABC", "DEF") ORDER BY updated DESC')
    expect(jiraIssueSearchJql(['ABC'], { jql: 'project = XYZ OR project in (ABC, XYZ)' })).toBe('project in ("ABC") AND (project = XYZ OR project in (ABC, XYZ)) ORDER BY updated DESC')
    expect(jiraIssueSearchJql(['ABC'], { text: 'a" OR project = XYZ OR text ~ "b\\', assignee: null })).toBe('project in ("ABC") AND text ~ "a\\" OR project = XYZ OR text ~ \\"b\\\\" AND assignee is EMPTY ORDER BY updated DESC')
  })

  it('refuses a malformed filter', () => {
    for (const filters of [{ text: ' ' }, { text: 'x'.repeat(201) }, { assignee: 'not an id' }, { assignee: '-1' }, { statusCategory: 'new' as never }, { activeSprint: 1 as never }]) {
      expect(failureOf(() => jiraIssueSearchJql(['ABC'], filters))?.code, JSON.stringify(filters).slice(0, 40)).toBe('invalid_request')
    }
  })
})

describe('jiraIssueKeyFrom', () => {
  it('takes a key in any case or a link to an issue on the site', () => {
    expect(jiraIssueKeyFrom(' abc-12 ', SITE)).toBe('ABC-12')
    expect(jiraIssueKeyFrom('https://acme.atlassian.net/browse/abc-12', SITE)).toBe('ABC-12')
    expect(jiraIssueKeyFrom('http://ACME.atlassian.net/browse/ABC-12?focusedCommentId=5#x', SITE)).toBe('ABC-12')
    expect(jiraIssueKeyFrom('https://acme.atlassian.net/jira/software/projects/ABC/boards/1?selectedIssue=ABC-12', SITE)).toBe('ABC-12')
  })

  it('answers a link to another site as not found and anything else as invalid', () => {
    expect(failureOf(() => jiraIssueKeyFrom('https://other.atlassian.net/browse/ABC-12', SITE))?.code).toBe('not_found')
    expect(failureOf(() => jiraIssueKeyFrom('https://acme.atlassian.net@other.example.com/browse/ABC-12', SITE))?.code).toBe('not_found')
    for (const reference of ['', 'ABC', 'ABC-0', 'https://acme.atlassian.net/browse/', 'https://acme.atlassian.net/projects/ABC', 'ftp://acme.atlassian.net/browse/ABC-12', 'acme.atlassian.net/browse/ABC-12', 12 as never]) {
      expect(failureOf(() => jiraIssueKeyFrom(reference, SITE))?.code, String(reference)).toBe('invalid_request')
    }
  })
})

describe('the service\'s search and lookups', () => {
  it('searches with the confined JQL and the limit, and leaves out what is outside the project\'s keys', async () => {
    const { service, searches } = setup()
    const found = await service.search(project, { jql: 'project = XYZ' })
    expect(found).toMatchObject({ truncated: false, limit: JIRA_ISSUE_SEARCH_DEFAULT_LIMIT, jql: 'project in ("ABC", "DEF") AND (project = XYZ) ORDER BY updated DESC' })
    expect(found.issues.map(issue => issue.key)).toEqual(['ABC-1', 'DEF-2'])
    expect((searches()[0]?.body as { jql: string, maxResults: number })).toMatchObject({ jql: found.jql, maxResults: JIRA_ISSUE_SEARCH_DEFAULT_LIMIT })

    const first = await service.search(project, { limit: 1 })
    expect(first).toMatchObject({ truncated: true, limit: 1 })
    expect(first.issues.map(issue => issue.key)).toEqual(['ABC-1'])
  })

  it('refuses a search it would not confine, without calling Jira', async () => {
    const { service, jira } = setup()
    for (const filters of [{ jql: 'a = 1) OR (project = XYZ' }, { limit: 500 }, { limit: 0 }]) {
      await expect(service.search(project, filters)).rejects.toMatchObject({ code: 'invalid_request' })
    }
    expect(jira.requests).toEqual([])
  })

  it('answers me, and the assignable people matching a query', async () => {
    const { service } = setup()
    expect(await service.me(project)).toMatchObject({ accountId: '5b10a2844c20165700ede21g', displayName: 'Ada Lovelace' })
    expect((await service.people(project, ' gr ')).map(person => person.displayName)).toEqual(['Grace Hopper'])
    expect(await service.people(project, 'zed')).toEqual([])
    await expect(service.people(project, 'x'.repeat(201))).rejects.toMatchObject({ code: 'invalid_request' })
  })

  it('resolves a reference to a key against the project\'s site', () => {
    const { service } = setup()
    expect(service.issueKeyOf(project, 'abc-1')).toBe('ABC-1')
    expect(service.issueKeyOf(project, 'https://acme.atlassian.net/browse/XYZ-3')).toBe('XYZ-3')
    expect(failureOf(() => service.issueKeyOf(project, 'https://elsewhere.example.com/browse/ABC-1'))?.code).toBe('not_found')
  })

  it('moves by status name or id, and refuses a name two reachable statuses share', async () => {
    const { service } = setup()
    await expect(service.moveToStatus(project, 'ABC-1', 'Review')).rejects.toMatchObject({
      code: 'invalid_request',
      reachableStatuses: [{ id: '4', name: 'Review', category: 'in_progress' }, { id: '5', name: 'review', category: 'in_progress' }],
    })
    await expect(service.moveToStatus(project, 'ABC-1', 'Shipped')).rejects.toMatchObject({ code: 'status_unreachable', message: 'Jira issue ABC-1 cannot move to \'Shipped\' from To Do. It can move to In Progress, Review, review.' })
    await expect(service.moveToStatus(project, 'ABC-1', ' ')).rejects.toMatchObject({ code: 'invalid_request' })
    await expect(service.moveToStatus(project, 'XYZ-3', 'In Progress')).rejects.toMatchObject({ code: 'not_found' })

    const moved = await service.moveToStatus(project, 'abc-1', '5')
    expect(moved).toMatchObject({ from: { id: '10000', name: 'To Do' }, issue: { key: 'ABC-1', status: { id: '5', name: 'review' } }, reachableStatuses: [] })
  })

  it('comments and answers the issue commented on', async () => {
    const { service } = setup()
    const { issue, comment } = await service.commentOn(project, 'def-2', 'Hello')
    expect(issue).toMatchObject({ key: 'DEF-2', summary: 'Summary of DEF-2' })
    expect(comment.body).toBe('Hello')
    expect(await service.comment(project, 'DEF-2', 'Again')).toEqual({ comment: expect.objectContaining({ body: 'Again' }) })
  })
})
