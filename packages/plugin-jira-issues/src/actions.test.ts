import {
  createJiraRestClient,
  createJiraSiteFieldMemory,
  fakeJira,
  jiraError,
  jiraIssueRecord,
  jiraStatusRecord,
  jiraTransitionRecord,
  type FakeJiraOptions,
  type JiraAccess,
  type JiraProjectAccess,
} from '@candy-mountain/connection-jira'
import { describe, expect, it } from 'vitest'
import {
  JIRA_ACTION_COMMENT_LIMIT,
  JIRA_ACTION_NAMES,
  JIRA_ACTION_NO_HUMAN_TURN,
  JIRA_ACTIONS,
  JIRA_ADD_COMMENT,
  JIRA_AGENT_COMMENT_ATTRIBUTION,
  JIRA_AGENT_COMMENT_MAX_LENGTH,
  JIRA_AGENT_COMMENT_SUFFIX,
  JIRA_ASSIGN_ISSUE,
  JIRA_GET_ISSUE,
  JIRA_SEARCH_ISSUES,
  JIRA_TRANSITION_ISSUE,
  jiraActionDescription,
  jiraActionText,
  type JiraActionContext,
  type JiraActionOutcome,
  type JiraActionRefusal,
  type JiraActionResult,
} from './actions'
import { createJiraIssuesService } from './service'
import { JIRA_COMMENT_MAX_LENGTH, JIRA_ISSUES_COMMENT_TOOL, JIRA_ISSUES_READ_TOOL, JIRA_ISSUES_WRITE_TOOL } from './wire'

const SEARCH = '/rest/api/3/search/jql'
const ADA = '5b10a2844c20165700ede21g'
const project = { workspaceId: 'ws-1', person: { id: 'someone' } }

const person = (accountId: string, displayName: string, emailAddress: string | null = `${displayName.split(' ')[0]?.toLowerCase()}@example.com`) => ({ accountId, displayName, emailAddress, active: true })
const doc = (...content: unknown[]) => ({ type: 'doc', version: 1, content })
const paragraph = (value: string) => ({ type: 'paragraph', content: [{ type: 'text', text: value }] })
const comment = (id: number) => ({ id: String(id), author: person('acc-grace', 'Grace Hopper'), body: doc(paragraph(`Comment ${id}`)), created: '2026-12-01T10:00:00.000+0000', updated: '2026-12-01T10:00:00.000+0000' })

const IN_PROGRESS = jiraStatusRecord('3', 'In Progress', 'in_progress')
const DONE = jiraStatusRecord('10001', 'Done', 'done')

function setup(options: FakeJiraOptions = {}, answer?: () => JiraProjectAccess) {
  const jira = fakeJira({
    issues: [
      jiraIssueRecord('ABC-1', { summary: 'Fix the login page', description: doc(paragraph('Users cannot sign in.')), labels: ['urgent'] }),
      jiraIssueRecord('ABC-2', { summary: 'Write the release notes', assignee: person(ADA, 'Ada Lovelace') }),
      jiraIssueRecord('OTHER-9', { summary: 'Somebody else\'s secret' }),
    ],
    workflow: {
      10000: [jiraTransitionRecord('21', 'Start', IN_PROGRESS)],
      3: [jiraTransitionRecord('31', 'Finish', DONE), jiraTransitionRecord('11', 'Stop', jiraStatusRecord('10000', 'To Do'))],
    },
    assignable: [person(ADA, 'Ada Lovelace', 'ada@example.com'), person('5b10a2844c20165700ede22h', 'Grace Hopper'), person('5b10a2844c20165700ede23i', 'Grace Kelly', null)],
    ...options,
  })
  const client = createJiraRestClient({ site: jira.site, email: jira.email, token: jira.token }, { fetch: jira.fetch })
  const access: JiraAccess = {
    forProject: () => answer?.() ?? { ok: true, client, projectKeys: ['ABC'], connection: { id: 'conn-1', owner: { kind: 'workspace', workspaceId: 'ws-1' }, state: 'own' } as never },
  }
  const service = createJiraIssuesService({ access, listCache: { now: () => 0 }, fieldMemory: createJiraSiteFieldMemory() })
  const context = (overrides: Partial<JiraActionContext> = {}): JiraActionContext => ({
    service,
    project,
    pageUrl: key => `https://candy.example.com/p/acme/jira-issues/${key}`,
    turn: () => ({ person: true }),
    ...overrides,
  })
  return {
    service,
    jira,
    context,
    /** The JQL of every search that reached Jira. */
    jqls: () => jira.requests.filter(request => request.url.pathname === SEARCH).map(request => (request.body as { jql: string }).jql),
    writes: () => jira.requests.filter(request => request.method !== 'GET' && request.url.pathname !== SEARCH).map(request => `${request.method} ${request.url.pathname}`),
  }
}

const links = (key: string) => ({ jiraUrl: `https://acme.atlassian.net/browse/${key}`, candyMountainUrl: `https://candy.example.com/p/acme/jira-issues/${key}` })

function done<Data>(outcome: JiraActionOutcome<Data>): JiraActionResult<Data> {
  if (outcome.refused) throw new Error(`Refused (${outcome.code}): ${outcome.reason}`)
  return outcome
}
function refused(outcome: JiraActionOutcome): JiraActionRefusal {
  if (!outcome.refused) throw new Error(`Not refused: ${outcome.summary}`)
  return outcome
}

describe('the action definitions', () => {
  it('are the five actions, each with the manifest tool it needs and whether it writes', () => {
    expect(JIRA_ACTIONS.map(action => [action.name, action.tool, action.writes])).toEqual([
      ['jira_search_issues', JIRA_ISSUES_READ_TOOL, false],
      ['jira_get_issue', JIRA_ISSUES_READ_TOOL, false],
      ['jira_transition_issue', JIRA_ISSUES_WRITE_TOOL, true],
      ['jira_assign_issue', JIRA_ISSUES_WRITE_TOOL, true],
      ['jira_add_comment', JIRA_ISSUES_COMMENT_TOOL, true],
    ])
    expect(JIRA_ACTIONS.map(action => action.name)).toEqual([...JIRA_ACTION_NAMES])
  })

  it('carry an object schema whose required arguments it lists, a title and a description', () => {
    for (const action of JIRA_ACTIONS) {
      expect(action.inputSchema).toMatchObject({ type: 'object', additionalProperties: false })
      for (const name of action.inputSchema.required) expect(Object.keys(action.inputSchema.properties)).toContain(name)
      for (const property of Object.values(action.inputSchema.properties)) expect(property.description).toEqual(expect.any(String))
      expect(action.title).not.toBe('')
      expect(action.description.length).toBeGreaterThan(80)
    }
  })

  it('describe themselves for a project by naming the Jira projects it looks at', () => {
    const { context } = setup()
    expect(jiraActionDescription(JIRA_SEARCH_ISSUES, context())).toBe(`${JIRA_SEARCH_ISSUES.description} This project looks at the Jira project ABC on acme.atlassian.net.`)
    const unconnected = setup({}, () => ({ ok: false, reason: 'no_connection', message: 'No Jira connection.' }))
    expect(jiraActionDescription(JIRA_SEARCH_ISSUES, unconnected.context())).toBe(JIRA_SEARCH_ISSUES.description)
  })

  it('answer one text for a surface that takes text alone', () => {
    expect(jiraActionText({ refused: true, code: 'not_found', reason: 'There is no such issue.' })).toBe('There is no such issue.')
    expect(jiraActionText({ refused: false, summary: 'Found 1 Jira issue.', data: { issues: [] } })).toBe('Found 1 Jira issue.\n\n{"issues":[]}')
  })
})

describe('jira_search_issues', () => {
  it('lists the matching issues by key and summary with both links, and no descriptions', async () => {
    const { context } = setup()
    const { summary, data } = done(await JIRA_SEARCH_ISSUES.execute({}, context()))
    expect(summary).toBe('Found 2 Jira issues in the Jira project ABC.')
    expect(data).toEqual({
      issues: [
        { key: 'ABC-1', summary: 'Fix the login page', ...links('ABC-1'), status: 'To Do', statusCategory: 'to_do', type: 'Story', priority: 'Medium', assignee: null, sprint: null, updated: '2026-11-03T09:00:00.000Z' },
        { key: 'ABC-2', summary: 'Write the release notes', ...links('ABC-2'), status: 'To Do', statusCategory: 'to_do', type: 'Story', priority: 'Medium', assignee: 'Ada Lovelace', sprint: null, updated: '2026-11-03T09:00:00.000Z' },
      ],
      truncated: false,
      limit: 20,
      jql: 'project in ("ABC") ORDER BY updated DESC',
    })
  })

  it('turns every filter into JQL joined with AND behind the project\'s own keys', async () => {
    const { context, jqls } = setup()
    done(await JIRA_SEARCH_ISSUES.execute({ text: 'log "in"', assignee: 'me', statusCategory: 'in_progress', activeSprint: true, jql: 'labels = urgent order by created asc', limit: 5 }, context()))
    done(await JIRA_SEARCH_ISSUES.execute({ assignee: 'Unassigned', statusCategory: 'done', activeSprint: false }, context()))
    done(await JIRA_SEARCH_ISSUES.execute({ assignee: 'grace hopper', statusCategory: 'to_do' }, context()))
    expect(jqls()).toEqual([
      `project in ("ABC") AND text ~ "log \\"in\\"" AND assignee = "${ADA}" AND statusCategory = "In Progress" AND sprint in openSprints() AND (labels = urgent) order by created asc`,
      'project in ("ABC") AND assignee is EMPTY AND statusCategory = Done ORDER BY updated DESC',
      'project in ("ABC") AND assignee = "5b10a2844c20165700ede22h" AND statusCategory = "To Do" ORDER BY updated DESC',
    ])
  })

  it('returns nothing from another Jira project that a JQL query names', async () => {
    const { context, jqls } = setup()
    // The fake answers every issue it holds whatever the JQL, as a Jira that read the query some other way would.
    const { data, summary } = done(await JIRA_SEARCH_ISSUES.execute({ jql: 'project = OTHER OR project = ABC' }, context()))
    expect(jqls()).toEqual(['project in ("ABC") AND (project = OTHER OR project = ABC) ORDER BY updated DESC'])
    expect(data.issues.map(issue => issue.key)).toEqual(['ABC-1', 'ABC-2'])
    expect(JSON.stringify(data)).not.toContain('OTHER-9')
    expect(summary).not.toContain('OTHER')
  })

  it('refuses a JQL query that could leave its own parentheses, before Jira is called', async () => {
    const { context, jira } = setup()
    const hostile = [
      'x = 1) OR project = OTHER OR (y = 2',
      'summary ~ "a" ) OR ( project = OTHER',
      ') OR project = OTHER --',
      '(labels = a',
      'summary ~ "unclosed) OR project = OTHER',
      'summary ~ \'unclosed) OR project = OTHER',
      // An escaped quote outside a string would not open one in Jira, so the parenthesis after it would close ours.
      'summary ~ \\" ) OR project = OTHER OR ( summary ~ \\"',
      'labels = a ORDER BY key) OR (project = OTHER',
      'labels = a ORDER BY key DESC, (select 1)',
      'ORDER BY key; project = OTHER',
      'labels = a\u0000) OR (project = OTHER',
    ]
    for (const jql of hostile) {
      const refusal = refused(await JIRA_SEARCH_ISSUES.execute({ jql }, context()))
      expect(refusal.code, jql).toBe('invalid_request')
      expect(refusal.reason, jql).toContain('The JQL cannot be used')
    }
    expect(jira.requests).toEqual([])
  })

  it('keeps parentheses, quotes and an ORDER BY that are the query\'s own', async () => {
    const { context, jqls } = setup()
    done(await JIRA_SEARCH_ISSUES.execute({ jql: 'summary ~ "a (b) \\" c)" AND (labels = x OR labels in (y, z))\nORDER BY  "Story Points" desc, cf[10016], created ASC' }, context()))
    done(await JIRA_SEARCH_ISSUES.execute({ jql: 'order by priority' }, context()))
    // `order by` inside a string or a field name is not the query's order.
    done(await JIRA_SEARCH_ISSUES.execute({ jql: 'summary ~ "in order by date" AND reorder by = 1' }, context()))
    expect(jqls()).toEqual([
      'project in ("ABC") AND (summary ~ "a (b) \\" c)" AND (labels = x OR labels in (y, z))) ORDER BY "Story Points" desc, cf[10016], created ASC',
      'project in ("ABC") order by priority',
      'project in ("ABC") AND (summary ~ "in order by date" AND reorder by = 1) ORDER BY updated DESC',
    ])
  })

  it('says when the search was cut short', async () => {
    const { context } = setup()
    const { summary, data } = done(await JIRA_SEARCH_ISSUES.execute({ limit: 1 }, context()))
    expect(data).toMatchObject({ truncated: true, limit: 1, issues: [{ key: 'ABC-1' }] })
    expect(summary).toBe('Showing the first 1 Jira issue in the Jira project ABC; more match and were left out, so say the list is cut short and narrow the search, or ask for up to 50 with limit.')
  })

  it('refuses a malformed filter and an assignee it cannot name, without searching', async () => {
    const { context, jira, jqls } = setup()
    for (const input of [{ limit: 0 }, { limit: 51 }, { limit: 2.5 }, { statusCategory: 'blocked' }, { activeSprint: 'yes' }, { text: 7 }, { project: 'OTHER' }]) {
      expect(refused(await JIRA_SEARCH_ISSUES.execute(input, context())).code, JSON.stringify(input)).toBe('invalid_request')
    }
    expect(refused(await JIRA_SEARCH_ISSUES.execute({ assignee: 'me', limit: 500 }, context())).code).toBe('invalid_request')
    expect(jira.requests).toEqual([])
    expect(refused(await JIRA_SEARCH_ISSUES.execute({ assignee: 'Grace' }, context())).code).toBe('ambiguous_person')
    expect(jqls()).toEqual([])
  })
})

describe('jira_get_issue', () => {
  const detail = (): FakeJiraOptions => ({ comments: { 'ABC-1': Array.from({ length: JIRA_ACTION_COMMENT_LIMIT + 2 }, (_, index) => comment(index + 1)) } })

  it('answers the issue with its description, latest comments, reachable statuses and both links', async () => {
    const { context } = setup(detail())
    const { summary, data } = done(await JIRA_GET_ISSUE.execute({ issue: 'abc-1' }, context()))
    expect(summary).toBe('ABC-1 "Fix the login page" is To Do, unassigned. In Jira: https://acme.atlassian.net/browse/ABC-1 In Candy Mountain: https://candy.example.com/p/acme/jira-issues/ABC-1')
    expect(data.issue).toEqual({
      key: 'ABC-1',
      summary: 'Fix the login page',
      ...links('ABC-1'),
      status: 'To Do',
      statusCategory: 'to_do',
      type: 'Story',
      priority: 'Medium',
      assignee: null,
      sprint: null,
      updated: '2026-11-03T09:00:00.000Z',
      reporter: null,
      labels: ['urgent'],
      parent: null,
      storyPoints: null,
      created: '2026-11-02T08:15:00.000Z',
      description: 'Users cannot sign in.',
      descriptionTruncated: false,
    })
    expect(data.reachableStatuses).toEqual([{ name: 'In Progress', category: 'in_progress' }])
    expect(data.comments).toHaveLength(JIRA_ACTION_COMMENT_LIMIT)
    expect(data.comments.at(0)).toEqual({ author: 'Grace Hopper', created: '2026-12-01T10:00:00.000Z', body: 'Comment 3', bodyTruncated: false })
    expect(data.comments.at(-1)?.body).toBe(`Comment ${JIRA_ACTION_COMMENT_LIMIT + 2}`)
    expect(data.olderCommentsOmitted).toBe(true)
  })

  it('cuts a very long description short and says so', async () => {
    const { context } = setup({ issues: [jiraIssueRecord('ABC-1', { description: doc(paragraph('x'.repeat(7000))) })] })
    const { data } = done(await JIRA_GET_ISSUE.execute({ issue: 'ABC-1' }, context()))
    expect(data.issue.descriptionTruncated).toBe(true)
    expect(data.issue.description).toHaveLength(6001)
  })

  it('reads the key out of a pasted Jira link', async () => {
    const { context } = setup()
    for (const issue of [
      'https://acme.atlassian.net/browse/ABC-1',
      'https://acme.atlassian.net/browse/abc-1?focusedCommentId=10042',
      ' <https://acme.atlassian.net/browse/ABC-1?atlOrigin=eyJpIjoi&focusedCommentId=10042#comment-10042> ',
      'https://acme.atlassian.net/jira/software/projects/ABC/boards/3/backlog?selectedIssue=ABC-1',
      'https://acme.atlassian.net/jira/software/c/projects/ABC/issues/ABC-1',
    ]) {
      expect(done(await JIRA_GET_ISSUE.execute({ issue }, context())).data.issue.key, issue).toBe('ABC-1')
    }
  })

  it('does not follow a link to another site, and answers another Jira project\'s issue as not found', async () => {
    const { context, jira } = setup()
    const elsewhere = refused(await JIRA_GET_ISSUE.execute({ issue: 'https://evil.example.com/browse/ABC-1' }, context()))
    expect(elsewhere).toMatchObject({ code: 'not_found', reason: 'That link is to evil.example.com, which is not this project\'s Jira site (acme.atlassian.net). Links to other sites are not followed.' })
    expect(refused(await JIRA_GET_ISSUE.execute({ issue: 'https://acme.atlassian.net.evil.example.com/browse/ABC-1' }, context())).code).toBe('not_found')
    expect(refused(await JIRA_GET_ISSUE.execute({ issue: 'https://acme.atlassian.net/secure/Dashboard.jspa' }, context())).code).toBe('invalid_request')
    expect(refused(await JIRA_GET_ISSUE.execute({ issue: 'the login one' }, context())).code).toBe('invalid_request')
    expect(refused(await JIRA_GET_ISSUE.execute({}, context())).code).toBe('invalid_request')
    expect(jira.requests).toEqual([])

    for (const issue of ['OTHER-9', 'https://acme.atlassian.net/browse/OTHER-9', 'ABC-404']) {
      const refusal = refused(await JIRA_GET_ISSUE.execute({ issue }, context()))
      expect(refusal.code, issue).toBe('not_found')
      expect(refusal.reason).not.toContain('secret')
    }
  })
})

describe('jira_transition_issue', () => {
  it('moves the issue to the named status and answers it with both links', async () => {
    const { context, writes } = setup()
    const { summary, data } = done(await JIRA_TRANSITION_ISSUE.execute({ issue: 'ABC-1', status: ' in progress ' }, context()))
    expect(summary).toBe('Moved ABC-1 "Fix the login page" from To Do to In Progress. In Jira: https://acme.atlassian.net/browse/ABC-1 In Candy Mountain: https://candy.example.com/p/acme/jira-issues/ABC-1')
    expect(data).toMatchObject({
      moved: true,
      from: 'To Do',
      issue: { key: 'ABC-1', summary: 'Fix the login page', status: 'In Progress', statusCategory: 'in_progress', ...links('ABC-1') },
      reachableStatuses: [{ name: 'Done', category: 'done' }, { name: 'To Do', category: 'to_do' }],
    })
    expect(writes()).toEqual(['POST /rest/api/3/issue/ABC-1/transitions'])
  })

  it('refuses a status the workflow does not allow from here, listing the reachable ones', async () => {
    const { context, writes } = setup()
    const refusal = refused(await JIRA_TRANSITION_ISSUE.execute({ issue: 'ABC-1', status: 'Done' }, context()))
    expect(refusal).toEqual({
      refused: true,
      code: 'status_unreachable',
      reason: 'Jira issue ABC-1 cannot move to \'Done\' from To Do. It can move to In Progress.',
      reachableStatuses: [{ name: 'In Progress', category: 'in_progress' }],
    })
    expect(writes()).toEqual([])
  })

  it('changes nothing when the issue is already there', async () => {
    const { context, writes } = setup()
    const { summary, data } = done(await JIRA_TRANSITION_ISSUE.execute({ issue: 'ABC-1', status: 'to do' }, context()))
    expect(data).toMatchObject({ moved: false, from: 'To Do', issue: { status: 'To Do' } })
    expect(summary).toContain('is already in To Do; nothing was changed.')
    expect(writes()).toEqual([])
  })

  it('refuses an issue of another Jira project without touching it', async () => {
    const { context, writes } = setup()
    expect(refused(await JIRA_TRANSITION_ISSUE.execute({ issue: 'OTHER-9', status: 'In Progress' }, context())).code).toBe('not_found')
    expect(writes()).toEqual([])
  })
})

describe('jira_assign_issue', () => {
  it('assigns by name, by the start of a name, by email and to me, and unassigns', async () => {
    const { context, writes } = setup()
    const assign = async (assignee: string) => done(await JIRA_ASSIGN_ISSUE.execute({ issue: 'ABC-1', assignee }, context()))

    const named = await assign('grace hopper')
    expect(named.summary).toBe('Assigned ABC-1 "Fix the login page" to Grace Hopper. In Jira: https://acme.atlassian.net/browse/ABC-1 In Candy Mountain: https://candy.example.com/p/acme/jira-issues/ABC-1')
    expect(named.data).toMatchObject({ assignee: { name: 'Grace Hopper', email: 'grace@example.com', accountId: '5b10a2844c20165700ede22h' }, issue: { key: 'ABC-1', assignee: 'Grace Hopper', ...links('ABC-1') } })

    expect((await assign('Ada')).data.assignee?.name).toBe('Ada Lovelace')
    expect((await assign('Kelly')).data.assignee?.name).toBe('Grace Kelly')
    expect((await assign('GRACE@example.com')).data.assignee?.name).toBe('Grace Hopper')
    expect((await assign('5b10a2844c20165700ede23i')).data.assignee?.name).toBe('Grace Kelly')
    expect((await assign('me')).data.assignee).toEqual({ name: 'Ada Lovelace', email: 'ada@example.com', accountId: ADA })

    const cleared = await assign('unassigned')
    expect(cleared.summary).toContain('ABC-1 "Fix the login page" is now unassigned.')
    expect(cleared.data).toMatchObject({ assignee: null, issue: { assignee: null } })
    expect(writes()).toHaveLength(7)
  })

  it('refuses an ambiguous name with the candidates', async () => {
    const { context, writes } = setup()
    const refusal = refused(await JIRA_ASSIGN_ISSUE.execute({ issue: 'ABC-1', assignee: 'Grace' }, context()))
    expect(refusal).toEqual({
      refused: true,
      code: 'ambiguous_person',
      reason: 'More than one person who can be assigned issues in the Jira project ABC matches \'Grace\': Grace Hopper, Grace Kelly. Ask the person which one they mean, then give the full name; nothing was changed.',
      candidates: [
        { name: 'Grace Hopper', email: 'grace@example.com', accountId: '5b10a2844c20165700ede22h' },
        { name: 'Grace Kelly', email: null, accountId: '5b10a2844c20165700ede23i' },
      ],
    })
    expect(writes()).toEqual([])
  })

  it('tells two people of the same name apart by email or account id', async () => {
    const { context } = setup({ assignable: [person('5b10a2844c20165700ede22h', 'Sam Smith', 'sam@example.com'), person('5b10a2844c20165700ede23i', 'Sam Smith', null)] })
    const refusal = refused(await JIRA_ASSIGN_ISSUE.execute({ issue: 'ABC-1', assignee: 'Sam Smith' }, context()))
    expect(refusal.code).toBe('ambiguous_person')
    expect(refusal.reason).toContain('Sam Smith (sam@example.com), Sam Smith (account id 5b10a2844c20165700ede23i)')
    expect(refusal.reason).toContain('give their email or account id instead of the name')
    expect(done(await JIRA_ASSIGN_ISSUE.execute({ issue: 'ABC-1', assignee: 'sam@example.com' }, context())).data.assignee?.accountId).toBe('5b10a2844c20165700ede22h')
  })

  it('refuses an unknown name with the people it could have been', async () => {
    const { context, writes } = setup()
    const refusal = refused(await JIRA_ASSIGN_ISSUE.execute({ issue: 'ABC-1', assignee: 'Bob' }, context()))
    expect(refusal.code).toBe('person_not_found')
    expect(refusal.reason).toBe('No one who can be assigned issues in the Jira project ABC is named \'Bob\'. The people who can be are: Ada Lovelace, Grace Hopper, Grace Kelly. Ask the person who they mean; nothing was changed.')
    expect(refusal.candidates?.map(candidate => candidate.name)).toEqual(['Ada Lovelace', 'Grace Hopper', 'Grace Kelly'])
    expect(writes()).toEqual([])
  })
})

describe('jira_add_comment', () => {
  it('adds the comment with the attribution line as its last paragraph, and answers the issue with both links', async () => {
    const { context, jira } = setup()
    const { summary, data } = done(await JIRA_ADD_COMMENT.execute({ issue: 'ABC-1', body: 'Deployed to **staging**.\n\n- checked sign-in\n' }, context()))
    expect(data).toEqual({
      issue: { key: 'ABC-1', summary: 'Fix the login page', ...links('ABC-1') },
      comment: { id: '90001', author: 'Ada Lovelace', created: expect.any(String), jiraUrl: 'https://acme.atlassian.net/browse/ABC-1?focusedCommentId=90001' },
    })
    expect(summary).toBe('Commented on ABC-1 "Fix the login page". Jira shows the comment under Ada Lovelace, and it ends with a line saying an agent wrote it. The comment: https://acme.atlassian.net/browse/ABC-1?focusedCommentId=90001 In Jira: https://acme.atlassian.net/browse/ABC-1 In Candy Mountain: https://candy.example.com/p/acme/jira-issues/ABC-1')

    const sent = jira.comments('ABC-1').at(-1)?.body as { content: unknown[] }
    expect(sent.content.at(-1)).toEqual({ type: 'paragraph', content: [{ type: 'text', text: 'Written by an agent through Candy Mountain.', marks: [{ type: 'em' }] }] })
    expect(sent.content).toHaveLength(3)
    // Jira's own answer, read back as markdown, ends with the line.
    const { comments } = done(await JIRA_GET_ISSUE.execute({ issue: 'ABC-1' }, context())).data
    expect(comments.at(-1)?.body).toBe('Deployed to **staging**.\n\n- checked sign-in\n\n*Written by an agent through Candy Mountain.*')
  })

  it('has one wording for the attribution, which counts toward the comment length limit', async () => {
    expect(JIRA_AGENT_COMMENT_ATTRIBUTION).toBe('_Written by an agent through Candy Mountain._')
    expect(JIRA_AGENT_COMMENT_SUFFIX).toBe('\n\n_Written by an agent through Candy Mountain._')
    expect(JIRA_AGENT_COMMENT_MAX_LENGTH + JIRA_AGENT_COMMENT_SUFFIX.length).toBe(JIRA_COMMENT_MAX_LENGTH)
    expect(JIRA_ADD_COMMENT.inputSchema.properties.body?.maxLength).toBe(JIRA_AGENT_COMMENT_MAX_LENGTH)

    const { context, writes } = setup()
    const longest = 'x'.repeat(JIRA_AGENT_COMMENT_MAX_LENGTH)
    done(await JIRA_ADD_COMMENT.execute({ issue: 'ABC-1', body: longest }, context()))
    const tooLong = refused(await JIRA_ADD_COMMENT.execute({ issue: 'ABC-1', body: `${longest}x` }, context()))
    expect(tooLong).toMatchObject({ code: 'invalid_request', reason: `The comment is ${JIRA_AGENT_COMMENT_MAX_LENGTH + 1} characters long; an agent's comment can be at most ${JIRA_AGENT_COMMENT_MAX_LENGTH}, which is Jira's limit less the line saying an agent wrote it.` })
    expect(writes()).toHaveLength(1)
  })

  it('never lets the attribution stand in for a comment, and does not add it twice', async () => {
    const { context, jira, writes } = setup()
    for (const body of ['', '   \n', undefined, 7, '[docs]: https://example.com/docs']) {
      expect(refused(await JIRA_ADD_COMMENT.execute({ issue: 'ABC-1', body }, context())).code, String(body)).toBe('invalid_request')
    }
    expect(writes()).toEqual([])

    done(await JIRA_ADD_COMMENT.execute({ issue: 'ABC-1', body: `Done.${JIRA_AGENT_COMMENT_SUFFIX}\n` }, context()))
    expect((jira.comments('ABC-1').at(-1)?.body as { content: unknown[] }).content).toHaveLength(2)
  })
})

describe('what every action does', () => {
  const WRITES = [
    [JIRA_TRANSITION_ISSUE, { issue: 'ABC-1', status: 'In Progress' }],
    [JIRA_ASSIGN_ISSUE, { issue: 'ABC-1', assignee: 'me' }],
    [JIRA_ADD_COMMENT, { issue: 'ABC-1', body: 'Hello' }],
  ] as const

  it('refuses a writing action when there is no current turn from a person, before Jira is called', async () => {
    const { context, jira } = setup()
    for (const [action, input] of WRITES) {
      expect(await action.execute(input, context({ turn: () => ({ person: false }) }))).toEqual({ refused: true, code: 'no_human_turn', reason: JIRA_ACTION_NO_HUMAN_TURN })
      // The surface's own reason, when it has one, and whatever the arguments are.
      expect(await action.execute({ nonsense: true }, context({ turn: () => ({ person: false, reason: 'This conversation is held for people outside Candy Mountain, so it can read Jira but not change it.' }) })))
        .toEqual({ refused: true, code: 'no_human_turn', reason: 'This conversation is held for people outside Candy Mountain, so it can read Jira but not change it.' })
    }
    expect(jira.requests).toEqual([])
  })

  it('reads without asking whether a person is there', async () => {
    const { context } = setup()
    const turn = () => {
      throw new Error('A read asked for the turn.')
    }
    expect(done(await JIRA_SEARCH_ISSUES.execute({}, context({ turn }))).data.issues).toHaveLength(2)
    expect(done(await JIRA_GET_ISSUE.execute({ issue: 'ABC-1' }, context({ turn }))).data.issue.key).toBe('ABC-1')
  })

  it('stops a write when the person\'s turn has ended', async () => {
    const { context, writes } = setup()
    const ended = new AbortController()
    ended.abort()
    for (const [action, input] of WRITES) {
      expect(refused(await action.execute(input, context({ turn: () => ({ person: true, signal: ended.signal }) }))).code).toBe('cancelled')
    }
    expect(refused(await JIRA_SEARCH_ISSUES.execute({}, context({ signal: ended.signal }))).code).toBe('cancelled')
    expect(writes()).toEqual([])
  })

  it('refuses arguments it does not list, and input that is no object, rather than throwing', async () => {
    const { context, jira } = setup()
    for (const action of JIRA_ACTIONS) {
      const refusal = refused(await action.execute({ issue: 'ABC-1', status: 'Done', assignee: 'me', body: 'x', extra: 1 }, context()))
      expect(refusal).toMatchObject({ code: 'invalid_request', reason: expect.stringContaining(`${action.name} takes only`) })
    }
    for (const action of JIRA_ACTIONS.filter(action => action.inputSchema.required.length)) {
      expect(refused(await action.execute(null as never, context())).code).toBe('invalid_request')
      expect(refused(await action.execute([] as never, context())).code).toBe('invalid_request')
    }
    expect(jira.requests).toEqual([])
  })

  it('answers the service\'s failures as refusals with their reason', async () => {
    const unconnected = setup({}, () => ({ ok: false, reason: 'unhealthy', message: 'The Jira connection is unhealthy: The token was refused.' }))
    for (const [action, input] of [[JIRA_SEARCH_ISSUES, {}], [JIRA_GET_ISSUE, { issue: 'ABC-1' }], ...WRITES] as const) {
      expect(await action.execute(input, unconnected.context())).toEqual({ refused: true, code: 'not_ready', reason: 'The Jira connection is unhealthy: The token was refused.' })
    }

    const limited = setup({ handle: request => request.url.pathname === SEARCH ? jiraError(429, ['Rate limit exceeded.'], { 'Retry-After': '30' }) : undefined })
    const refusal = refused(await JIRA_SEARCH_ISSUES.execute({}, limited.context()))
    expect(refusal).toMatchObject({ code: 'jira_rate_limited', retryAfterSeconds: 30 })
    expect(refusal.reason.match(/Rate limit exceeded/g)).toHaveLength(1)
    expect(refusal.reason).toContain('Jira asked to wait 30 seconds before trying again.')

    const refusedByJira = setup({ handle: request => request.method === 'PUT' ? jiraError(400, [], {}, { assignee: 'User cannot be assigned issues.' }) : undefined })
    expect(refused(await JIRA_ASSIGN_ISSUE.execute({ issue: 'ABC-1', assignee: 'me' }, refusedByJira.context()))).toMatchObject({ code: 'jira_refused', reason: expect.stringContaining('User cannot be assigned issues') })

    const broken = setup()
    const failure = refused(await JIRA_GET_ISSUE.execute({ issue: 'ABC-1' }, broken.context({ pageUrl: () => {
      throw new Error('No web address.')
    } })))
    expect(failure).toEqual({ refused: true, code: 'failed', reason: 'jira_get_issue failed unexpectedly: No web address.' })
  })

  it('forgets the project\'s cached issue list after a write', async () => {
    const { context, service, jqls } = setup()
    await service.list(project)
    await service.list(project)
    expect(jqls()).toHaveLength(1)
    done(await JIRA_TRANSITION_ISSUE.execute({ issue: 'ABC-1', status: 'In Progress' }, context()))
    const list = await service.list(project)
    expect(jqls()).toHaveLength(2)
    expect(list.issues.find(issue => issue.key === 'ABC-1')?.status.name).toBe('In Progress')
  })
})
