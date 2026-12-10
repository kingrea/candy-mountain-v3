import {
  createJiraRestClient,
  createJiraSiteFieldMemory,
  fakeJira,
  jiraDefinition,
  jiraIssueRecord,
  jiraStatusRecord,
  jiraTransitionRecord,
  type FakeJira,
} from '@candy-mountain/connection-jira'
import { platformAgentDefinition, PRODUCT_PROMPTS, THREAD_SESSIONS } from '@crab-shack/platform-daemon'
import { startStubGateway, testKit, type StubGateway, type StubGatewayReply, type TestActor, type TestKit } from '@crab-shack/platform-daemon/testing'
import type { ChatThreadResponse, Workspace } from '@crab-shack/platform-sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { JIRA_ACTION_NAMES, JIRA_ACTION_NO_HUMAN_TURN, JIRA_ACTION_OUTSIDE_CONVERSATION, JIRA_AGENT_COMMENT_ATTRIBUTION } from './actions'
import { jiraAssistantTurn } from './assistant-tools'
import { jiraIssuesDefinition } from './definition'
import { JIRA_CONNECTION } from './wire'

/** What one tool call of the assistant answered, as its transcript records it. */
interface ToolOutcome {
  refused?: boolean
  failed?: boolean
  code?: string
  refusal?: string
  reason?: string
  summary?: string
  data?: Record<string, unknown>
  candidates?: unknown[]
  reachableStatuses?: unknown[]
}

let kit: TestKit | undefined
let gateway: StubGateway | undefined
afterEach(async () => {
  await kit?.close()
  await gateway?.close()
  kit = undefined
  gateway = undefined
})

/**
 * The whole path a person's message takes: the platform's assistant over a stub model that calls the tool the test
 * scripts, the real plugin and connection package, and a fake Jira.
 */
async function setup(options: { webUrl?: string } = {}) {
  const jira = fakeJira({
    projects: [{ id: '10000', key: 'ABC', name: 'Alphabet' }],
    issues: [
      jiraIssueRecord('ABC-1', { summary: 'Fix the login page' }),
      jiraIssueRecord('OTHER-9', { summary: 'Somebody else\'s secret' }),
    ],
    workflow: { 10000: [jiraTransitionRecord('21', 'Start', jiraStatusRecord('3', 'In Progress', 'in_progress'))] },
    assignable: [
      { accountId: '5b10a2844c20165700ede21g', displayName: 'Ada Lovelace', emailAddress: 'ada@example.com', active: true },
      { accountId: '5b10a2844c20165700ede22h', displayName: 'Grace Hopper', emailAddress: 'grace@example.com', active: true },
      { accountId: '5b10a2844c20165700ede23i', displayName: 'Grace Kelly', emailAddress: null, active: true },
    ],
  })
  // The script: the tool call the stub model makes for the next prompt, then it says what the tool answered.
  const script: { toolCall?: { name: string, args: Record<string, unknown> } } = {}
  const stub = await startStubGateway((request): StubGatewayReply => {
    const last = request.messages.at(-1)
    if (last?.role !== 'tool' && script.toolCall && request.tools.includes(script.toolCall.name)) return { toolCall: script.toolCall }
    return { text: last?.role === 'tool' ? 'Done.' : 'I have no such tool.' }
  })
  gateway = stub

  const started = testKit({
    capabilities: [
      jiraDefinition({ connect: credentials => createJiraRestClient(credentials, { fetch: jira.fetch }) }),
      jiraIssuesDefinition({ fieldMemory: createJiraSiteFieldMemory(), ...options }),
      platformAgentDefinition(),
    ],
  })
  kit = started
  const workspace = started.workspace({ slug: 'acme' })
  started.connection({ type: JIRA_CONNECTION, workspace, config: { site: jira.site, email: jira.email, projectKeys: 'ABC' }, secrets: { token: jira.token } })
  started.connection({ type: 'llm-gateway', config: { baseUrl: stub.url, modelId: 'stub-model' } })
  const sessions = started.platform.runtime.service(THREAD_SESSIONS)
  const prompts = started.platform.runtime.service(PRODUCT_PROMPTS)
  if (!sessions || !prompts) throw new Error('The platform started without its session store.')

  /** The tool results of the thread's session so far. */
  const outcomesOf = (thread: ChatThreadResponse) => sessions.events(thread.thread.currentSessionId)
    .flatMap(event => event.kind === 'tool_result' ? [event.update.rawOutput as ToolOutcome] : [])
  const turnsOf = (thread: ChatThreadResponse) => sessions.events(thread.thread.currentSessionId).filter(event => event.kind === 'turn_end').length

  async function threadOf(person: TestActor): Promise<ChatThreadResponse> {
    const res = await person.request(`/workspaces/${workspace.slug}/threads`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agentId: 'platform' }) })
    expect(res.status).toBe(201)
    return await res.json() as ChatThreadResponse
  }

  /** Runs one turn to its end and answers what the tool call in it answered (undefined when the model was shown no such tool). */
  async function turn(thread: ChatThreadResponse, toolCall: { name: string, args: Record<string, unknown> }, send: () => Promise<unknown>): Promise<ToolOutcome | undefined> {
    script.toolCall = toolCall
    const turns = turnsOf(thread)
    const before = outcomesOf(thread).length
    await send()
    await vi.waitFor(() => expect(turnsOf(thread)).toBe(turns + 1), { timeout: 15_000, interval: 20 })
    return outcomesOf(thread)[before]
  }

  /** A message the person types in the thread. */
  const ask = (person: TestActor, thread: ChatThreadResponse, name: string, args: Record<string, unknown>) =>
    turn(thread, { name, args }, async () => {
      const res = await person.request(`/workspaces/${workspace.slug}/threads/${thread.thread.id}/prompt`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: `Please use ${name}.` }) })
      expect(res.status).toBe(202)
    })

  /** A prompt the product sends into the thread: no person is asking. */
  const productPrompt = (thread: ChatThreadResponse, name: string, args: Record<string, unknown>) =>
    turn(thread, { name, args }, () => prompts.promptThread(thread.thread.id, `A notice arrived; use ${name}.`, { label: 'Notice', kind: 'test-notice' }))

  /** The tools the model was shown in the latest request. */
  const offered = () => stub.requests.at(-1)?.tools.filter(name => name.startsWith('jira_')) ?? []

  /** The assistant's Jira tools as the definition offers them, called as the platform would call one for `person` in `thread`. */
  const tools = started.platform.runtime.started.find(one => one.definition.id === 'jira-issues')?.runtime.platformAgentTools ?? []
  function direct(person: TestActor, thread: ChatThreadResponse, name: string, input: Record<string, unknown>, where: Workspace = workspace) {
    const tool = tools.find(one => one.name === name)
    if (!tool) throw new Error(`No tool ${name}.`)
    const context = { actor: person.actor, workspace: where, thread: thread.thread, signal: new AbortController().signal }
    return { description: tool.describe?.(context) ?? tool.description, answer: tool.call(input, context) as Promise<ToolOutcome> }
  }

  return { kit: started, jira, workspace, tools, threadOf, ask, productPrompt, offered, direct }
}

const jiraWrites = (jira: FakeJira) => jira.requests.filter(request => request.method !== 'GET' && !request.url.pathname.endsWith('/search/jql'))
const links = (workspace: Pick<Workspace, 'slug'>, key: string) => ({ jiraUrl: `https://acme.atlassian.net/browse/${key}`, candyMountainUrl: `/w/${workspace.slug}/jira-issues/${key}` })

// Each turn goes through the platform's assistant and a local stub model, so allow more than the default few seconds.
describe('the Jira actions as tools of the built-in assistant', { timeout: 30_000 }, () => {
  it('shows a person with write access all five and runs each for a message they sent, with both links', async () => {
    const { kit, jira, workspace, threadOf, ask, offered } = await setup()
    const writer = kit.actor({ accessLevels: { 'jira-issues': 'write' } })
    const thread = await threadOf(writer)

    const found = await ask(writer, thread, 'jira_search_issues', { text: 'login' })
    expect(offered()).toEqual([...JIRA_ACTION_NAMES])
    expect(found).toMatchObject({ refused: false, summary: 'Found 1 Jira issue in the Jira project ABC.' })
    expect(found?.data?.issues).toEqual([expect.objectContaining({ key: 'ABC-1', summary: 'Fix the login page', ...links(workspace, 'ABC-1') })])

    const read = await ask(writer, thread, 'jira_get_issue', { issue: 'https://acme.atlassian.net/browse/ABC-1?focusedCommentId=10001' })
    expect(read?.data?.issue).toMatchObject({ key: 'ABC-1', summary: 'Fix the login page', ...links(workspace, 'ABC-1') })

    const moved = await ask(writer, thread, 'jira_transition_issue', { issue: 'ABC-1', status: 'in progress' })
    expect(moved).toMatchObject({ refused: false, data: { moved: true, from: 'To Do', issue: { key: 'ABC-1', status: 'In Progress', ...links(workspace, 'ABC-1') } } })

    const assigned = await ask(writer, thread, 'jira_assign_issue', { issue: 'ABC-1', assignee: 'me' })
    expect(assigned).toMatchObject({ refused: false, data: { assignee: { name: 'Ada Lovelace' }, issue: { key: 'ABC-1', assignee: 'Ada Lovelace', ...links(workspace, 'ABC-1') } } })

    const commented = await ask(writer, thread, 'jira_add_comment', { issue: 'ABC-1', body: 'Deployed to **staging**.' })
    expect(commented).toMatchObject({ refused: false, data: { issue: { key: 'ABC-1', summary: 'Fix the login page', ...links(workspace, 'ABC-1') } } })
    expect(JSON.stringify(jira.comments('ABC-1').at(-1))).toContain(JIRA_AGENT_COMMENT_ATTRIBUTION.replaceAll('_', ''))
    expect(jiraWrites(jira).map(request => `${request.method} ${request.url.pathname}`)).toEqual([
      'POST /rest/api/3/issue/ABC-1/transitions',
      'PUT /rest/api/3/issue/ABC-1/assignee',
      'POST /rest/api/3/issue/ABC-1/comment',
    ])
  })

  it('relays an action\'s refusal with its reason, candidates and reachable statuses', async () => {
    const { kit, jira, threadOf, ask } = await setup()
    const writer = kit.actor({ accessLevels: { 'jira-issues': 'write' } })
    const thread = await threadOf(writer)

    const unreachable = await ask(writer, thread, 'jira_transition_issue', { issue: 'ABC-1', status: 'Done' })
    expect(unreachable).toMatchObject({ refused: true, code: 'invalid_request', refusal: 'status_unreachable', reachableStatuses: [{ name: 'In Progress', category: 'in_progress' }] })
    expect(unreachable?.reason).toContain('It can move to In Progress.')

    const ambiguous = await ask(writer, thread, 'jira_assign_issue', { issue: 'ABC-1', assignee: 'Grace' })
    expect(ambiguous).toMatchObject({ refused: true, refusal: 'ambiguous_person' })
    expect(ambiguous?.candidates).toEqual([expect.objectContaining({ name: 'Grace Hopper' }), expect.objectContaining({ name: 'Grace Kelly' })])

    const elsewhere = await ask(writer, thread, 'jira_get_issue', { issue: 'OTHER-9' })
    expect(elsewhere).toMatchObject({ refused: true, code: 'not_found' })
    expect(jiraWrites(jira)).toEqual([])
  })

  it('hides the writing tools from a person with read access and every tool from a person with none', async () => {
    const { kit, jira, threadOf, ask, offered } = await setup()
    const reader = kit.actor({ accessLevels: { 'jira-issues': 'read' } })
    const readerThread = await threadOf(reader)
    expect(await ask(reader, readerThread, 'jira_add_comment', { issue: 'ABC-1', body: 'Hello' })).toBeUndefined()
    expect(offered()).toEqual(['jira_search_issues', 'jira_get_issue'])
    expect(await ask(reader, readerThread, 'jira_get_issue', { issue: 'ABC-1' })).toMatchObject({ refused: false })

    const outsider = kit.actor()
    const outsiderThread = await threadOf(outsider)
    expect(await ask(outsider, outsiderThread, 'jira_search_issues', {})).toBeUndefined()
    expect(offered()).toEqual([])
    expect(jiraWrites(jira)).toEqual([])
  })

  it('refuses every writing tool on a prompt the product sent, and still reads', async () => {
    const { kit, jira, threadOf, ask, productPrompt } = await setup()
    const writer = kit.actor({ accessLevels: { 'jira-issues': 'write' } })
    const thread = await threadOf(writer)

    for (const [name, args] of [
      ['jira_transition_issue', { issue: 'ABC-1', status: 'In Progress' }],
      ['jira_assign_issue', { issue: 'ABC-1', assignee: 'me' }],
      ['jira_add_comment', { issue: 'ABC-1', body: 'Hello' }],
    ] as const) {
      expect(await productPrompt(thread, name, args)).toEqual({ refused: true, code: 'invalid_request', refusal: 'no_human_turn', reason: JIRA_ACTION_NO_HUMAN_TURN })
    }
    expect(jira.requests).toEqual([])

    expect(await productPrompt(thread, 'jira_get_issue', { issue: 'ABC-1' })).toMatchObject({ refused: false, data: { issue: { key: 'ABC-1' } } })
    // The same person asking for themselves is answered.
    expect(await ask(writer, thread, 'jira_add_comment', { issue: 'ABC-1', body: 'Hello' })).toMatchObject({ refused: false })
    expect(jiraWrites(jira)).toHaveLength(1)
  })

  it('checks the grant again when a tool is called, whatever the model was shown', async () => {
    const { kit, jira, tools, threadOf, direct } = await setup()
    expect(tools.map(tool => [tool.name, tool.permission])).toEqual([
      ['jira_search_issues', 'jira-issues.read'],
      ['jira_get_issue', 'jira-issues.read'],
      ['jira_transition_issue', 'jira-issues.write'],
      ['jira_assign_issue', 'jira-issues.write'],
      ['jira_add_comment', 'jira-issues.comment'],
    ])

    const reader = kit.actor({ accessLevels: { 'jira-issues': 'read' } })
    const readerThread = await threadOf(reader)
    for (const [name, input] of [
      ['jira_transition_issue', { issue: 'ABC-1', status: 'In Progress' }],
      ['jira_assign_issue', { issue: 'ABC-1', assignee: 'me' }],
      ['jira_add_comment', { issue: 'ABC-1', body: 'Hello' }],
    ] as const) {
      expect(await direct(reader, readerThread, name, input).answer, name).toMatchObject({ refused: true, code: 'not_granted' })
    }
    expect(await direct(reader, readerThread, 'jira_search_issues', {}).answer).toMatchObject({ refused: false })

    const outsider = kit.actor()
    const outsiderThread = await threadOf(outsider)
    for (const tool of tools) expect(await direct(outsider, outsiderThread, tool.name, { issue: 'ABC-1' }).answer, tool.name).toMatchObject({ refused: true, code: 'not_granted' })

    // A project whose Jira is not connected: the plugin is not ready there, for anyone.
    const unconnected = kit.workspace({ slug: 'unconnected' })
    expect(await direct(kit.admin, await threadOf(kit.admin), 'jira_search_issues', {}, unconnected).answer).toMatchObject({ refused: true, code: 'not_ready' })
    expect(jiraWrites(jira)).toEqual([])
  })

  it('refuses a writing tool called while nobody is being answered in the thread', async () => {
    const { kit, jira, threadOf, direct } = await setup()
    const writer = kit.actor({ accessLevels: { 'jira-issues': 'write' } })
    const thread = await threadOf(writer)
    expect(await direct(writer, thread, 'jira_add_comment', { issue: 'ABC-1', body: 'Hello' }).answer).toEqual({ refused: true, code: 'invalid_request', refusal: 'no_human_turn', reason: JIRA_ACTION_NO_HUMAN_TURN })
    expect(jira.requests).toEqual([])
  })

  it('tells the model which Jira projects the project looks at, and links to the web app\'s own address when given one', async () => {
    const { kit, threadOf, direct } = await setup({ webUrl: 'https://candy.example.com/' })
    const thread = await threadOf(kit.admin)
    const search = direct(kit.admin, thread, 'jira_search_issues', {})
    expect(search.description).toContain('This project looks at the Jira project ABC on acme.atlassian.net.')
    expect((await search.answer).data?.issues).toEqual([expect.objectContaining({ key: 'ABC-1', jiraUrl: 'https://acme.atlassian.net/browse/ABC-1', candyMountainUrl: 'https://candy.example.com/w/acme/jira-issues/ABC-1' })])
  })
})

describe('jiraAssistantTurn', () => {
  const actor = { id: 'user-1' }
  const thread = { id: 'thread-1', currentSessionId: 'session-1' }
  const context = { actor, thread } as never
  const turn = (overrides: Record<string, unknown> = {}) => ({ actorId: 'user-1', threadId: 'thread-1', sequence: 4, signal: new AbortController().signal, ...overrides })
  const sessions = (human: ReturnType<typeof turn> | undefined) => ({ humanTurn: (sessionId: string) => sessionId === 'session-1' ? human : undefined })

  it('is a person\'s turn only for a prompt this person sent in this thread, still running', () => {
    const running = turn()
    expect(jiraAssistantTurn(sessions(running), context)).toEqual({ person: true, signal: running.signal })
    expect(jiraAssistantTurn(sessions(undefined), context)).toEqual({ person: false })
    expect(jiraAssistantTurn({}, context)).toEqual({ person: false })
    expect(jiraAssistantTurn(sessions(turn({ actorId: 'user-2' })), context)).toEqual({ person: false })
    expect(jiraAssistantTurn(sessions(turn({ threadId: 'thread-2' })), context)).toEqual({ person: false })
    const ended = new AbortController()
    ended.abort()
    expect(jiraAssistantTurn(sessions(turn({ signal: ended.signal })), context)).toEqual({ person: false })
  })

  it('is not a person\'s turn for a message a layer passed on from outside the product', () => {
    const outside = turn({ layerMessage: { asker: { id: 'U123', name: 'Someone in Slack' }, mayStartWork: true } })
    expect(jiraAssistantTurn(sessions(outside), context)).toEqual({ person: false, reason: JIRA_ACTION_OUTSIDE_CONVERSATION })
  })
})
