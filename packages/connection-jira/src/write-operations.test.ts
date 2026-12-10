import { describe, expect, it } from 'vitest'
import { fakeJira, jiraError, jiraIssueRecord, jiraStatusRecord, jiraTransitionRecord, type FakeJiraOptions } from './fake-jira'
import { getJiraIssue, listJiraComments, listJiraReachableStatuses } from './read-operations'
import { createJiraRestClient, JiraApiError } from './rest-client'
import { createJiraSiteFieldMemory } from './site-fields'
import { addJiraComment, assignJiraIssue, JIRA_COMMENT_MAX_LENGTH, JiraStatusUnreachableError, moveJiraIssue } from './write-operations'

const SITE = 'https://acme.atlassian.net'

const TO_DO = jiraStatusRecord('10000', 'To Do', 'to_do')
const IN_PROGRESS = jiraStatusRecord('10001', 'In Progress', 'in_progress')
const DONE = jiraStatusRecord('10002', 'Done', 'done')
const REVIEW = jiraStatusRecord('10003', 'In Review', 'in_progress')

/** To Do -> In Progress -> Done, and back from In Progress to To Do. */
const WORKFLOW: FakeJiraOptions['workflow'] = {
  10000: [jiraTransitionRecord('11', 'Start progress', IN_PROGRESS)],
  10001: [jiraTransitionRecord('21', 'Stop progress', TO_DO), jiraTransitionRecord('31', 'Finish', DONE)],
  10002: [jiraTransitionRecord('41', 'Reopen', TO_DO)],
}

const person = (accountId: string, displayName: string) => ({
  accountId,
  accountType: 'atlassian',
  displayName,
  active: true,
  avatarUrls: { '48x48': `${SITE}/avatar/${accountId}.png` },
})
const GRACE = person('grace-1', 'Grace Hopper')

function setup(options: FakeJiraOptions = {}) {
  const jira = fakeJira({ issues: [jiraIssueRecord('ABC-1', { status: TO_DO })], workflow: WORKFLOW, assignable: [GRACE], ...options })
  const client = createJiraRestClient({ site: jira.site, email: jira.email, token: jira.token }, { fetch: jira.fetch })
  const fieldMemory = createJiraSiteFieldMemory()
  return { jira, client, fieldMemory }
}

async function failure<T extends Error = JiraApiError>(call: Promise<unknown>, type: abstract new (...args: never[]) => T = JiraApiError as never): Promise<T> {
  const error = await call.then(() => undefined, (thrown: unknown) => thrown)
  expect(error).toBeInstanceOf(type)
  return error as T
}

const writes = (jira: ReturnType<typeof fakeJira>) => jira.requests.filter(request => request.method !== 'GET')

describe('moveJiraIssue', () => {
  it('performs the transition that leads to the status and answers the issue in its new status', async () => {
    const { jira, client, fieldMemory } = setup()
    const issue = await moveJiraIssue(client, 'ABC-1', '10001', { fieldMemory })
    expect(issue.key).toBe('ABC-1')
    expect(issue.status).toEqual({ id: '10001', name: 'In Progress', category: 'in_progress' })
    expect(issue).toHaveProperty('description', null)

    const [post] = writes(jira)
    expect(post?.method).toBe('POST')
    expect(post?.url.pathname).toBe('/rest/api/3/issue/ABC-1/transitions')
    expect(post?.body).toEqual({ transition: { id: '11' } })

    // The fake keeps the change: a later read sees the new status, and the workflow offers what follows from there.
    expect((await getJiraIssue(client, 'ABC-1', { fieldMemory })).status.id).toBe('10001')
    expect((await listJiraReachableStatuses(client, 'ABC-1')).map(status => status.name)).toEqual(['To Do', 'Done'])
    await moveJiraIssue(client, 'ABC-1', '10002', { fieldMemory })
    expect(jira.issue('ABC-1')).toMatchObject({ fields: { status: { id: '10002' } } })
  })

  it('fails naming the reachable statuses when no transition leads to the status, and sends nothing', async () => {
    const { jira, client, fieldMemory } = setup()
    const error = await failure(moveJiraIssue(client, 'ABC-1', '10002', { fieldMemory }), JiraStatusUnreachableError)
    expect(error).not.toBeInstanceOf(JiraApiError)
    expect(error.code).toBe('status_unreachable')
    expect(error.issueKey).toBe('ABC-1')
    expect(error.statusId).toBe('10002')
    expect(error.currentStatus).toEqual({ id: '10000', name: 'To Do', category: 'to_do' })
    // Plain statuses, without the transition, ready for the plugin's `reachableStatuses`.
    expect(error.reachableStatuses).toEqual([{ id: '10001', name: 'In Progress', category: 'in_progress' }])
    expect(error.message).toBe('Issue ABC-1 cannot move to the status with id 10002 from To Do. It can move to In Progress (10001).')
    expect(writes(jira)).toEqual([])
  })

  it('says so when the workflow offers no status at all', async () => {
    const { client, fieldMemory } = setup({ workflow: {} })
    const error = await failure(moveJiraIssue(client, 'ABC-1', '10001', { fieldMemory }), JiraStatusUnreachableError)
    expect(error.reachableStatuses).toEqual([])
    expect(error.message).toContain('Its workflow offers no status to move it to now.')
  })

  it('leaves out a transition Jira marks unavailable', async () => {
    const { client, fieldMemory } = setup({ workflow: { 10000: [jiraTransitionRecord('11', 'Start progress', IN_PROGRESS, { isAvailable: false })] } })
    const error = await failure(moveJiraIssue(client, 'ABC-1', '10001', { fieldMemory }), JiraStatusUnreachableError)
    expect(error.reachableStatuses).toEqual([])
  })

  it('answers the issue as it is when it is already in the status and no transition leads there', async () => {
    const { jira, client, fieldMemory } = setup()
    const issue = await moveJiraIssue(client, 'ABC-1', '10000', { fieldMemory })
    expect(issue.status.id).toBe('10000')
    expect(writes(jira)).toEqual([])
  })

  it('performs a looped transition to the status the issue is already in', async () => {
    const { jira, client, fieldMemory } = setup({ workflow: { 10000: [jiraTransitionRecord('5', 'Refresh', TO_DO, { isLooped: true })] } })
    expect((await moveJiraIssue(client, 'ABC-1', '10000', { fieldMemory })).status.id).toBe('10000')
    expect(writes(jira).map(request => request.body)).toEqual([{ transition: { id: '5' } }])
  })

  it('refuses a transition whose screen demands fields with Jira\'s reason', async () => {
    const finish = jiraTransitionRecord('31', 'Finish', DONE, {
      hasScreen: true,
      fields: { resolution: { required: true, hasDefaultValue: false, name: 'Resolution', key: 'resolution', operations: ['set'], schema: { type: 'resolution', system: 'resolution' } } },
    })
    const { client, fieldMemory } = setup({ issues: [jiraIssueRecord('ABC-1', { status: IN_PROGRESS })], workflow: { 10001: [finish] } })
    const error = await failure(moveJiraIssue(client, 'ABC-1', '10002', { fieldMemory }))
    expect(error).toMatchObject({ code: 'bad_request', status: 400, jiraMessage: 'resolution: Resolution is required.' })
    expect(error.message).toBe('Jira returned 400 for moving issue ABC-1 to Done: resolution: Resolution is required.')
  })

  it('passes on any other refusal of the transition as the client\'s error', async () => {
    const { client, fieldMemory } = setup({
      handle: request => (request.method === 'POST' && request.url.pathname.endsWith('/transitions') ? jiraError(409, ['The issue was changed by someone else.']) : undefined),
    })
    const error = await failure(moveJiraIssue(client, 'ABC-1', '10001', { fieldMemory }))
    expect(error).toMatchObject({ code: 'jira_error', status: 409, jiraMessage: 'The issue was changed by someone else.' })
  })

  it('answers not_found for an unknown issue and refuses an empty key or status before sending', async () => {
    const { jira, client, fieldMemory } = setup()
    expect(await failure(moveJiraIssue(client, 'ABC-404', '10001', { fieldMemory }))).toMatchObject({ code: 'not_found', status: 404 })
    const before = jira.requests.length
    expect(await failure(moveJiraIssue(client, ' ', '10001', { fieldMemory }))).toMatchObject({ code: 'bad_request', status: undefined })
    expect(await failure(moveJiraIssue(client, 'ABC-1', ' ', { fieldMemory }))).toMatchObject({ code: 'bad_request', status: undefined, message: 'No status was given to move issue ABC-1 to.' })
    expect(jira.requests.length).toBe(before)
  })

  it('never changes the records the test passed to the fake', async () => {
    const record = jiraIssueRecord('ABC-1', { status: TO_DO })
    const { client, fieldMemory } = setup({ issues: [record] })
    await moveJiraIssue(client, 'ABC-1', '10001', { fieldMemory })
    expect(record).toMatchObject({ fields: { status: { id: '10000' } } })
  })
})

describe('assignJiraIssue', () => {
  it('assigns the issue to an account and answers the issue with its new assignee', async () => {
    const { jira, client, fieldMemory } = setup()
    const issue = await assignJiraIssue(client, 'ABC-1', 'grace-1', { fieldMemory })
    expect(issue.assignee).toEqual({ accountId: 'grace-1', displayName: 'Grace Hopper', emailAddress: null, avatarUrl: `${SITE}/avatar/grace-1.png` })
    const [put] = writes(jira)
    expect(put?.method).toBe('PUT')
    expect(put?.url.pathname).toBe('/rest/api/3/issue/ABC-1/assignee')
    expect(put?.body).toEqual({ accountId: 'grace-1' })
  })

  it('unassigns the issue with null', async () => {
    const { jira, client, fieldMemory } = setup({ issues: [jiraIssueRecord('ABC-1', { assignee: GRACE })] })
    expect((await getJiraIssue(client, 'ABC-1', { fieldMemory })).assignee?.accountId).toBe('grace-1')
    const issue = await assignJiraIssue(client, 'ABC-1', null, { fieldMemory })
    expect(issue.assignee).toBeNull()
    expect(writes(jira).map(request => request.body)).toEqual([{ accountId: null }])
  })

  it('refuses an unknown account with Jira\'s reason', async () => {
    const { client, fieldMemory } = setup()
    const error = await failure(assignJiraIssue(client, 'ABC-1', 'nobody-9', { fieldMemory }))
    expect(error).toMatchObject({ code: 'bad_request', status: 400, jiraMessage: 'assignee: User \'nobody-9\' cannot be assigned issues.' })
    expect(error.message).toContain('Jira returned 400 for assigning issue ABC-1 to account nobody-9')
  })

  it('refuses an empty account id and Jira\'s default-assignee marker before sending', async () => {
    const { jira, client, fieldMemory } = setup()
    expect(await failure(assignJiraIssue(client, 'ABC-1', '  ', { fieldMemory }))).toMatchObject({ code: 'bad_request', status: undefined })
    expect(await failure(assignJiraIssue(client, 'ABC-1', '-1', { fieldMemory }))).toMatchObject({ code: 'bad_request', status: undefined })
    expect(jira.requests).toEqual([])
  })

  it('answers not_found for an unknown issue', async () => {
    const { client, fieldMemory } = setup()
    expect(await failure(assignJiraIssue(client, 'ABC-404', 'grace-1', { fieldMemory }))).toMatchObject({ code: 'not_found', status: 404 })
  })
})

describe('addJiraComment', () => {
  it('sends markdown as a Jira document and answers the comment with its body as markdown', async () => {
    const { jira, client } = setup()
    const markdown = 'Looks **good** to me, see [the docs](https://example.com/docs).\n\n- one\n- two'
    const comment = await addJiraComment(client, 'ABC-1', markdown)

    const [post] = writes(jira)
    expect(post?.method).toBe('POST')
    expect(post?.url.pathname).toBe('/rest/api/3/issue/ABC-1/comment')
    expect(post?.body).toEqual({
      body: {
        type: 'doc',
        version: 1,
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'Looks ' },
              { type: 'text', text: 'good', marks: [{ type: 'strong' }] },
              { type: 'text', text: ' to me, see ' },
              { type: 'text', text: 'the docs', marks: [{ type: 'link', attrs: { href: 'https://example.com/docs' } }] },
              { type: 'text', text: '.' },
            ],
          },
          {
            type: 'bulletList',
            content: [
              { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] },
              { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'two' }] }] },
            ],
          },
        ],
      },
    })

    expect(comment.body).toBe(markdown)
    expect(comment.author).toMatchObject({ accountId: '5b10a2844c20165700ede21g', displayName: 'Ada Lovelace' })
    expect(comment.id).toMatch(/^\d+$/)
    expect(comment.url).toBe(`${SITE}/browse/ABC-1?focusedCommentId=${comment.id}`)
    expect(comment.created).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)

    // The fake keeps it: the issue's comments now end with it.
    const { comments } = await listJiraComments(client, 'ABC-1')
    expect(comments.at(-1)).toEqual(comment)
    expect(jira.comments('ABC-1')).toHaveLength(1)
  })

  it('refuses a blank comment, one with nothing Jira would show and an over-long one before sending', async () => {
    const { jira, client } = setup()
    expect(await failure(addJiraComment(client, 'ABC-1', ''))).toMatchObject({ code: 'bad_request', status: undefined, message: 'The comment on issue ABC-1 is empty.' })
    expect(await failure(addJiraComment(client, 'ABC-1', ' \n\t '))).toMatchObject({ code: 'bad_request', status: undefined })
    expect(await failure(addJiraComment(client, 'ABC-1', '[docs]: https://example.com/docs'))).toMatchObject({
      code: 'bad_request',
      message: 'The comment on issue ABC-1 has nothing Jira would show.',
    })
    const long = 'x'.repeat(JIRA_COMMENT_MAX_LENGTH + 1)
    expect(await failure(addJiraComment(client, 'ABC-1', long))).toMatchObject({
      code: 'bad_request',
      message: `The comment on issue ABC-1 is ${JIRA_COMMENT_MAX_LENGTH + 1} characters long; at most 32000 are accepted.`,
    })
    expect(jira.requests).toEqual([])
    // The longest comment accepted is sent.
    await addJiraComment(client, 'ABC-1', 'x'.repeat(JIRA_COMMENT_MAX_LENGTH))
    expect(writes(jira)).toHaveLength(1)
  })

  it('passes Jira\'s refusal reason to the caller in the typed error', async () => {
    const { client } = setup({
      handle: request => (request.method === 'POST' && request.url.pathname.endsWith('/comment') ? jiraError(403, ['You do not have the permission to comment on this issue.']) : undefined),
    })
    const error = await failure(addJiraComment(client, 'ABC-1', 'Hello'))
    expect(error).toMatchObject({ code: 'forbidden', status: 403, jiraMessage: 'You do not have the permission to comment on this issue.' })
    expect(error.message).toBe('Jira returned 403 for a new comment on issue ABC-1: You do not have the permission to comment on this issue (the token\'s owner may not do this).')
  })

  it('answers not_found for an unknown issue, and invalid_response when Jira sends no comment back', async () => {
    const { client } = setup()
    expect(await failure(addJiraComment(client, 'ABC-404', 'Hello'))).toMatchObject({ code: 'not_found', status: 404 })
    const odd = setup({ handle: request => (request.method === 'POST' ? new Response('{}', { status: 201, headers: { 'content-type': 'application/json' } }) : undefined) })
    expect(await failure(addJiraComment(odd.client, 'ABC-1', 'Hello'))).toMatchObject({ code: 'invalid_response' })
  })
})

describe('the fake Jira\'s comment route', () => {
  it('refuses an empty or malformed document as Jira does', async () => {
    const { client } = setup()
    const post = (body: unknown) => failure(client.request('/rest/api/3/issue/ABC-1/comment', { method: 'POST', body: { body } }))
    expect(await post({ type: 'doc', version: 1, content: [] })).toMatchObject({ code: 'bad_request', jiraMessage: 'comment: Comment body can not be empty!' })
    expect(await post('plain text')).toMatchObject({ code: 'bad_request' })
    expect(await post({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: '' }] }] })).toMatchObject({ code: 'bad_request', jiraMessage: 'comment: INVALID_INPUT' })
  })

  it('refuses a transition the issue\'s status does not offer', async () => {
    const { client } = setup({ issues: [jiraIssueRecord('ABC-1', { status: REVIEW })] })
    expect(await failure(client.request('/rest/api/3/issue/ABC-1/transitions', { method: 'POST', body: { transition: { id: '11' } } }))).toMatchObject({
      code: 'bad_request',
      jiraMessage: 'Transition id \'11\' is not valid for this issue.',
    })
  })
})
