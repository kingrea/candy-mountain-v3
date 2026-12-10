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
} from '@candy-mountain/connection-jira'
import {
  createAccount,
  deleteConnection,
  LAYER_THREADS,
  PRODUCT_PROMPTS,
  removeGrant,
  sessionHolder,
  setAccountsEnabled,
  setGrant,
  THREAD_SESSIONS,
  type CapabilityDefinition,
  type LaunchMcpServer,
  type SessionStore,
} from '@crab-shack/platform-daemon'
import { fixtureDefinition, testKit, type TestActor, type TestKit } from '@crab-shack/platform-daemon/testing'
import type { ChatThread, ChatThreadResponse, ModuleDefinition, Workspace } from '@crab-shack/platform-sdk'
import { definePlugin, type AgentMcpHumanTurn } from '@crab-shack/platform-sdk/daemon'
import { afterEach, describe, expect, it } from 'vitest'
import { JIRA_ACTION_NAMES, JIRA_ACTION_NO_HUMAN_TURN, JIRA_ACTION_OUTSIDE_CONVERSATION, JIRA_AGENT_COMMENT_ATTRIBUTION } from './actions'
import { jiraIssuesDefinition } from './definition'
import { JIRA_SESSION_SERVER } from './session-tools'
import { JIRA_CONNECTION } from './wire'

const CHAT_PLUGIN = 'chat-claude-code'
const CHAT_AGENT = 'claude-code'
/** The layer id Agents in Slack holds its threads under. */
const SLACK_LAYER = 'agents-slack'
const WEB_URL = 'https://candy.example.com'
const JIRA_EMAIL = 'token-owner@secret.example'
const JIRA_TOKEN = 'ATATT-session-tools-secret'

/** Jira in one module and the chat agent in another, so a project can have the agent without Jira. */
const MODULES: ModuleDefinition[] = [
  { id: 'issues', label: 'Issues', description: 'Issues.', icon: 'i-lucide-list-todo', plugins: [{ pluginId: 'jira-issues', defaultAccessLevel: 'write' }] },
  { id: 'chat', label: 'Chat', description: 'Chat.', icon: 'i-lucide-message-square', plugins: [{ pluginId: CHAT_PLUGIN, defaultAccessLevel: 'chat' }] },
]

/**
 * Stands in for the packages that bring Claude Code to a product: the chat plugin's manifest (the agent `claude-code` of
 * the family `claude-code`) and, in place of the ACP harness, a session driver that accepts a prompt the way the harness
 * does (the session is prompting and the accepted prompt is in its log) and leaves the turn running until the test
 * ends it. No agent process exists: the test plays the agent by calling the hosted server as a launch would be told to.
 */
function standInClaudeCode(): CapabilityDefinition {
  return fixtureDefinition(CHAT_PLUGIN, {
    manifest: definePlugin({
      id: CHAT_PLUGIN,
      label: 'Chat with Claude Code',
      description: 'A stand-in for the Claude Code chat agent.',
      views: [],
      agents: [{ id: CHAT_AGENT, label: 'Claude Code', description: 'A stand-in agent.', family: 'claude-code' }],
      jobs: [],
      needs: [{ kind: 'plugin', id: 'threads', strength: 'required' }],
      tools: [],
      accessLevels: [
        { name: 'none', label: 'None', description: 'No chat.', views: [], chat: false, tools: {} },
        { name: 'chat', label: 'Chat', description: 'Chat with the agent.', views: [], chat: true, tools: {} },
      ],
    }),
    sessionFamilies: [{ id: 'claude-code', name: 'Claude Code' }],
    start({ service }) {
      const sessions = service(THREAD_SESSIONS)
      sessions.attach({
        assertPosture() {},
        async prompt(id, text) {
          sessions.setStatus(id, 'prompting')
          sessions.record(id, { kind: 'prompt', text })
          return sessions.require(id)
        },
        async cancel(id) {
          endTurn(sessions, id, 'cancelled')
          return sessions.require(id)
        },
        configOptions: () => [],
        workingDirectory: () => null,
      })
      return {}
    },
  })
}

/** The agent finishes its turn and its process stays up, as the harness leaves it. */
function endTurn(sessions: SessionStore, sessionId: string, stopReason = 'end_turn') {
  sessions.record(sessionId, { kind: 'turn_end', stopReason, usage: null })
  sessions.setStatus(sessionId, 'live')
}

interface ToolAnswer {
  isError: boolean
  text: string
  /** The data of a result: `jiraActionText` puts it after the summary as JSON. */
  data?: Record<string, unknown>
}

let kit: TestKit | undefined
afterEach(async () => {
  await kit?.close()
  kit = undefined
})

async function setup() {
  /** Set to make Jira answer every signed-in request this way. */
  const fault: { respond?: () => Response } = {}
  const jira = fakeJira({
    email: JIRA_EMAIL,
    token: JIRA_TOKEN,
    handle: () => fault.respond?.(),
    projects: [{ id: '10000', key: 'ABC', name: 'Alphabet' }],
    issues: [
      jiraIssueRecord('ABC-1', { summary: 'Fix the login page' }),
      jiraIssueRecord('OTHER-9', { summary: 'Somebody else\'s secret' }),
    ],
    workflow: { 10000: [jiraTransitionRecord('21', 'Start', jiraStatusRecord('3', 'In Progress', 'in_progress'))] },
    assignable: [{ accountId: '5b10a2844c20165700ede22h', displayName: 'Grace Hopper', emailAddress: 'grace@example.com', active: true }],
  })
  const started = testKit({
    capabilities: [
      jiraDefinition({ connect: credentials => createJiraRestClient(credentials, { fetch: jira.fetch }) }),
      jiraIssuesDefinition({ fieldMemory: createJiraSiteFieldMemory(), webUrl: WEB_URL }),
      standInClaudeCode(),
    ],
    modules: MODULES,
  })
  kit = started
  const workspace = started.workspace({ slug: 'acme' })
  const connection = started.connection({ type: JIRA_CONNECTION, workspace, config: { site: jira.site, email: jira.email, projectKeys: 'ABC' }, secrets: { token: jira.token } })
  const { service } = started.platform.runtime
  const [store, prompts, layers] = [service(THREAD_SESSIONS), service(PRODUCT_PROMPTS), service(LAYER_THREADS)]
  if (!store || !prompts || !layers) throw new Error('The platform started without its session store.')
  const sessions: SessionStore = store
  const slack = layers.forLayer(SLACK_LAYER)

  /** Everything the hosted server answered, for the check that no credential is in any of it. */
  const answered: string[] = []

  async function threadOf(person: TestActor, where: Workspace = workspace): Promise<ChatThread> {
    const res = await person.request(`/workspaces/${where.slug}/threads`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agentId: CHAT_AGENT }) })
    expect(res.status).toBe(201)
    return (await res.json() as ChatThreadResponse).thread
  }

  /** A message the person types in the thread; its turn runs until `finish`. */
  async function say(person: TestActor, thread: ChatThread, where: Workspace = workspace) {
    const res = await person.request(`/workspaces/${where.slug}/threads/${thread.id}/prompt`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Please look at Jira.' }) })
    expect(res.status).toBe(202)
  }

  const finish = (thread: ChatThread) => endTurn(sessions, thread.currentSessionId)

  /** What a launch of the thread's session registers with its agent: the jira server's address, token and tool names, when it applies. */
  async function launch(thread: Pick<ChatThread, 'currentSessionId'>): Promise<LaunchMcpServer | undefined> {
    const servers = await started.platform.agentMcp.serversFor(sessions.require(thread.currentSessionId))
    return servers.find(server => server.name === JIRA_SESSION_SERVER)
  }

  /** One request to the hosted server, as the agent's MCP client sends it. */
  async function rpc(server: LaunchMcpServer, method: string, params: Record<string, unknown> = {}) {
    const res = await fetch(server.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'authorization': `Bearer ${server.bearerToken}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })
    const text = await res.text()
    answered.push(text)
    return { status: res.status, body: JSON.parse(text) as { result?: Record<string, unknown>, error?: { message: string } } }
  }

  async function call(server: LaunchMcpServer, name: string, args: Record<string, unknown> = {}): Promise<ToolAnswer> {
    const { status, body } = await rpc(server, 'tools/call', { name, arguments: args })
    expect(status, JSON.stringify(body)).toBe(200)
    const result = body.result as { content: { type: string, text: string }[], isError: boolean }
    const text = result.content.map(part => part.text).join('')
    const json = result.isError ? -1 : text.indexOf('\n\n{')
    return { isError: result.isError, text, ...(json < 0 ? {} : { data: JSON.parse(text.slice(json + 2)) as Record<string, unknown> }) }
  }

  /** The server as the definition hands it to the platform, for calling a tool as the host does. */
  const hosted = started.platform.runtime.started.find(one => one.definition.id === 'jira-issues')?.runtime.mcpServers?.find(server => server.name === JIRA_SESSION_SERVER)
  if (!hosted) throw new Error('The plugin started without its jira server.')

  return { kit: started, jira, workspace, connection, sessions, prompts, slack, answered, fault, hosted, threadOf, say, finish, launch, rpc, call }
}

const WRITES = [
  ['jira_transition_issue', { issue: 'ABC-1', status: 'In Progress' }],
  ['jira_assign_issue', { issue: 'ABC-1', assignee: 'Grace Hopper' }],
  ['jira_add_comment', { issue: 'ABC-1', body: 'Deployed to **staging**.' }],
] as const

const jiraWrites = (jira: FakeJira) => jira.requests.filter(request => request.method !== 'GET' && !request.url.pathname.endsWith('/search/jql')).map(request => `${request.method} ${request.url.pathname}`)
const links = (key: string) => ({ jiraUrl: `https://acme.atlassian.net/browse/${key}`, candyMountainUrl: `${WEB_URL}/w/acme/jira-issues/${key}` })
const reader = (kit: TestKit) => kit.actor({ accessLevels: { 'jira-issues': 'read', [CHAT_PLUGIN]: 'chat' } })
const writer = (kit: TestKit) => kit.actor({ accessLevels: { 'jira-issues': 'write', [CHAT_PLUGIN]: 'chat' } })

describe('the Jira actions as the hosted server jira for agent sessions', () => {
  it('gives the session of a person with read access the server, its five tools and the read actions\' results', async () => {
    const { kit, jira, threadOf, launch, rpc, call } = await setup()
    const thread = await threadOf(reader(kit))

    const server = await launch(thread)
    expect(server).toMatchObject({ name: 'jira', tools: [...JIRA_ACTION_NAMES] })

    const listed = (await rpc(server!, 'tools/list')).body.result as { tools: { name: string, title: string, description: string, inputSchema: { type: string }, annotations: { readOnlyHint: boolean } }[] }
    expect(listed.tools.map(tool => tool.name)).toEqual([...JIRA_ACTION_NAMES])
    expect(listed.tools.filter(tool => tool.annotations.readOnlyHint).map(tool => tool.name)).toEqual(['jira_search_issues', 'jira_get_issue'])
    for (const tool of listed.tools) {
      expect(tool.description, tool.name).toContain('This project looks at the Jira project ABC on acme.atlassian.net.')
      expect(tool.inputSchema.type).toBe('object')
      expect(tool.title).toBeTruthy()
    }

    // The agent reads without anyone asking: the session is idle.
    const found = await call(server!, 'jira_search_issues', { text: 'login' })
    expect(found.isError).toBe(false)
    expect(found.text).toMatch(/^Found 1 Jira issue in the Jira project ABC\./)
    expect(found.data?.issues).toEqual([expect.objectContaining({ key: 'ABC-1', summary: 'Fix the login page', ...links('ABC-1') })])

    const read = await call(server!, 'jira_get_issue', { issue: 'https://acme.atlassian.net/browse/ABC-1?focusedCommentId=10001' })
    expect(read.isError).toBe(false)
    expect(read.data?.issue).toMatchObject({ key: 'ABC-1', summary: 'Fix the login page', ...links('ABC-1') })
    expect(read.text).toContain(`${WEB_URL}/w/acme/jira-issues/ABC-1`)

    // The project's own Jira projects only, as on the page.
    expect(await call(server!, 'jira_get_issue', { issue: 'OTHER-9' })).toMatchObject({ isError: true })

    // The host lists every tool of a server to every session it applies to; the grant decides when one is called.
    for (const [name, args] of WRITES) {
      const refused = await call(server!, name, args)
      expect(refused, name).toMatchObject({ isError: true })
      expect(refused.text, name).toContain('does not grant tool')
    }
    expect(jiraWrites(jira)).toEqual([])
  })

  it('refuses the writing actions without a current turn from the person, and accepts them with one', async () => {
    const { kit, jira, prompts, threadOf, say, finish, launch, call } = await setup()
    const person = writer(kit)
    const thread = await threadOf(person)
    const server = (await launch(thread))!
    const refusedAll = async (why: string) => {
      for (const [name, args] of WRITES) expect(await call(server, name, args), `${name} ${why}`).toEqual({ isError: true, text: JIRA_ACTION_NO_HUMAN_TURN })
    }

    // Nobody is being answered: the session is idle.
    await refusedAll('on an idle session')

    // A prompt the product sent is running.
    await prompts.promptThread(thread.id, 'A notice arrived about ABC-1.', { label: 'Notice', kind: 'test-notice' })
    await refusedAll('on a prompt the product sent')
    expect((await call(server, 'jira_get_issue', { issue: 'ABC-1' })).isError).toBe(false)
    finish(thread)

    expect(jiraWrites(jira)).toEqual([])

    // The person's own message is running.
    await say(person, thread)
    const moved = await call(server, 'jira_transition_issue', { issue: 'ABC-1', status: 'in progress' })
    expect(moved).toMatchObject({ isError: false, data: { moved: true, from: 'To Do', issue: { key: 'ABC-1', status: 'In Progress', ...links('ABC-1') } } })
    const assigned = await call(server, 'jira_assign_issue', { issue: 'ABC-1', assignee: 'Grace Hopper' })
    expect(assigned).toMatchObject({ isError: false, data: { assignee: { name: 'Grace Hopper' }, issue: { key: 'ABC-1', assignee: 'Grace Hopper', ...links('ABC-1') } } })
    const commented = await call(server, 'jira_add_comment', { issue: 'ABC-1', body: 'Deployed to **staging**.' })
    expect(commented).toMatchObject({ isError: false, data: { issue: { key: 'ABC-1', summary: 'Fix the login page', ...links('ABC-1') } } })
    expect(JSON.stringify(jira.comments('ABC-1').at(-1))).toContain(JIRA_AGENT_COMMENT_ATTRIBUTION.replaceAll('_', ''))
    expect(jiraWrites(jira)).toEqual(['POST /rest/api/3/issue/ABC-1/transitions', 'PUT /rest/api/3/issue/ABC-1/assignee', 'POST /rest/api/3/issue/ABC-1/comment'])

    // Once the turn has ended the agent may go on reading and no longer writes.
    finish(thread)
    await refusedAll('after the turn ended')
    expect(jiraWrites(jira)).toHaveLength(3)
  })

  it('takes a turn as the person\'s only when the session\'s person sent it in the session\'s thread and it still runs', async () => {
    const { kit, jira, sessions, hosted, threadOf } = await setup()
    const person = writer(kit)
    const thread = await threadOf(person)
    const other = await threadOf(person)
    const session = sessions.require(thread.currentSessionId)
    const comment = hosted.tools.find(tool => tool.name === 'jira_add_comment')!
    // The tool as the host calls it, with the turn the host would hand over.
    const turn = (overrides: Partial<AgentMcpHumanTurn> = {}): AgentMcpHumanTurn => ({ actorId: person.actor.id, threadId: thread.id, sequence: 1, signal: new AbortController().signal, ...overrides })
    const ask = (given?: AgentMcpHumanTurn) => comment.call({ issue: 'ABC-1', body: 'Hello' }, { session, signal: new AbortController().signal, ...(given ? { turn: given } : {}) })
    const refused = { text: JIRA_ACTION_NO_HUMAN_TURN, isError: true }

    expect(await ask()).toEqual(refused)
    // Someone else's message, were one ever accepted in this person's thread.
    expect(await ask(turn({ actorId: kit.admin.actor.id }))).toEqual(refused)
    // A turn of another thread, even the same person's.
    expect(await ask(turn({ threadId: other.id }))).toEqual(refused)
    expect(await ask(turn({ threadId: 'no-such-thread' }))).toEqual(refused)
    // A turn that has ended or been cancelled.
    const ended = new AbortController()
    ended.abort()
    expect(await ask(turn({ signal: ended.signal }))).toEqual(refused)
    // A message a layer passed on from outside the product.
    expect(await ask(turn({ layerMessage: { asker: { id: 'U0123', name: 'Sam in Slack' }, mayStartWork: true } }))).toEqual({ text: JIRA_ACTION_OUTSIDE_CONVERSATION, isError: true })
    expect(jira.requests).toEqual([])

    expect(await ask(turn())).toMatchObject({ isError: false })
    expect(jiraWrites(jira)).toEqual(['POST /rest/api/3/issue/ABC-1/comment'])

    // A session of the thread that the thread has since left: its turn is no longer the thread's.
    const left = sessions.create({ workspaceId: session.workspaceId, family: session.family, actorId: session.actorId })
    expect(await comment.call({ issue: 'ABC-1', body: 'Hello' }, { session: left, signal: new AbortController().signal, turn: turn() })).toEqual(refused)
    expect(jiraWrites(jira)).toHaveLength(1)
  })

  it('refuses a call once the grant it needs is removed, and takes the server away with the read grant', async () => {
    const { kit, jira, workspace, sessions, threadOf, say, launch, rpc, call } = await setup()
    // A stored grant, as an admin makes and changes one: Jira at the module's default (write), and the chat agent.
    setAccountsEnabled(kit.db, true)
    const account = await createAccount(kit.db, { username: 'sam', displayName: 'Sam' })
    const grantee = { kind: 'user', id: account.id } as const
    setGrant(kit.platform, workspace, { grantee, moduleId: 'chat' })
    const jiraGrant = setGrant(kit.platform, workspace, { grantee, moduleId: 'issues' })
    const sam = kit.as('sam')
    const thread = await threadOf(sam)
    const server = (await launch(thread))!
    await say(sam, thread)
    expect(await call(server, 'jira_add_comment', { issue: 'ABC-1', body: 'First.' })).toMatchObject({ isError: false })

    // Lowered to read while the turn runs: the next writing call is refused, reading goes on.
    setGrant(kit.platform, workspace, { grantee, moduleId: 'issues', accessLevels: { 'jira-issues': 'read' } })
    for (const [name, args] of WRITES) {
      const refused = await call(server, name, args)
      expect(refused, name).toMatchObject({ isError: true })
      expect(refused.text, name).toContain('does not grant tool')
    }
    expect((await call(server, 'jira_search_issues')).isError).toBe(false)
    expect(jiraWrites(jira)).toEqual(['POST /rest/api/3/issue/ABC-1/comment'])

    // No access to Jira at all: the session loses the server at once, for the launch's own token too.
    setGrant(kit.platform, workspace, { grantee, moduleId: 'issues', accessLevels: { 'jira-issues': 'none' } })
    const requests = jira.requests.length
    for (const name of JIRA_ACTION_NAMES) expect((await rpc(server, 'tools/call', { name, arguments: { issue: 'ABC-1' } })).status, name).toBe(404)
    expect((await rpc(server, 'tools/list')).status).toBe(404)
    expect(await launch(thread)).toBeUndefined()
    expect(jira.requests).toHaveLength(requests)

    // Given back, the same launch reads again; with the grant removed outright it is gone again.
    setGrant(kit.platform, workspace, { grantee, moduleId: 'issues', accessLevels: { 'jira-issues': 'read' } })
    expect((await call(server, 'jira_get_issue', { issue: 'ABC-1' })).isError).toBe(false)
    expect(removeGrant(kit.db, workspace, jiraGrant.id)).toBe(true)
    expect((await rpc(server, 'tools/call', { name: 'jira_get_issue', arguments: { issue: 'ABC-1' } })).status).toBe(404)
    expect(sessions.require(thread.currentSessionId).status).toBe('prompting')
  })

  it('gives a session held for people outside the product the read results and refuses its writes with the reason', async () => {
    const { kit, jira, workspace, slack, sessions, launch, call } = await setup()
    // Accounts are on and nobody in Slack is one: no grant reaches whoever is asking.
    kit.actor()
    const asker = { id: 'U0123', name: 'Sam in Slack' }
    const thread = await slack.start({ workspaceId: workspace.id, agentId: CHAT_AGENT, reference: { id: 'C042/1712345.000100', name: '#dev', url: 'https://example.slack.com/archives/C042/p1712345000100' }, asker })
    expect(sessionHolder(kit.db, thread.currentSessionId)).toMatchObject({ kind: 'layer', layer: SLACK_LAYER })

    const server = await launch(thread)
    expect(server).toMatchObject({ name: 'jira', tools: [...JIRA_ACTION_NAMES] })

    // A message from Slack is being answered: the most a person there can ask for.
    await slack.prompt(thread.id, 'What is ABC-1 about? Then move it to In Progress.', asker, { mayStartWork: true })
    expect(sessions.humanTurn?.(thread.currentSessionId)).toMatchObject({ layerMessage: { asker } })

    const found = await call(server!, 'jira_search_issues', { text: 'login' })
    expect(found.isError).toBe(false)
    expect(found.data?.issues).toEqual([expect.objectContaining({ key: 'ABC-1', ...links('ABC-1') })])
    const read = await call(server!, 'jira_get_issue', { issue: 'ABC-1' })
    expect(read).toMatchObject({ isError: false, data: { issue: { key: 'ABC-1', summary: 'Fix the login page', ...links('ABC-1') } } })
    expect(await call(server!, 'jira_get_issue', { issue: 'OTHER-9' })).toMatchObject({ isError: true })

    for (const [name, args] of WRITES) expect(await call(server!, name, args), name).toEqual({ isError: true, text: JIRA_ACTION_OUTSIDE_CONVERSATION })
    endTurn(sessions, thread.currentSessionId)
    for (const [name, args] of WRITES) expect(await call(server!, name, args), `${name} when idle`).toEqual({ isError: true, text: JIRA_ACTION_OUTSIDE_CONVERSATION })
    expect(jiraWrites(jira)).toEqual([])
  })

  it('gives no jira server to a session in a project where the plugin is not ready or not enabled, or of a person who may not read', async () => {
    const { kit, jira, connection, slack, threadOf, launch, rpc } = await setup()
    const person = reader(kit)

    // No Jira connection; an untested one; an unhealthy one.
    const unconnected = kit.workspace({ slug: 'unconnected' })
    const untested = kit.workspace({ slug: 'untested' })
    const unhealthy = kit.workspace({ slug: 'unhealthy' })
    const config = { site: jira.site, email: jira.email, projectKeys: 'ABC' }
    kit.connection({ type: JIRA_CONNECTION, workspace: untested, config, secrets: { token: jira.token }, health: null })
    kit.connection({ type: JIRA_CONNECTION, workspace: unhealthy, config, secrets: { token: jira.token }, health: { healthy: false, reason: 'The token was refused.' } })
    for (const where of [unconnected, untested, unhealthy]) {
      expect(await launch(await threadOf(person, where)), where.slug).toBeUndefined()
      // Nor for the admin, or for a thread held for people in Slack.
      expect(await launch(await threadOf(kit.admin, where)), where.slug).toBeUndefined()
      const held = await slack.start({ workspaceId: where.id, agentId: CHAT_AGENT, reference: { id: `C1/${where.slug}`, name: '#dev', url: 'https://example.slack.com/archives/C1' }, asker: { id: 'U0123', name: 'Sam in Slack' } })
      expect(await launch(held), where.slug).toBeUndefined()
    }

    // The agent's module without the Jira one.
    const without = kit.workspace({ slug: 'without-jira', modules: ['chat'] })
    kit.connection({ type: JIRA_CONNECTION, workspace: without, config, secrets: { token: jira.token } })
    expect(await launch(await threadOf(kit.admin, without))).toBeUndefined()
    expect(await launch(await slack.start({ workspaceId: without.id, agentId: CHAT_AGENT, reference: { id: 'C1/without', name: '#dev', url: 'https://example.slack.com/archives/C1' }, asker: { id: 'U0123', name: 'Sam in Slack' } }))).toBeUndefined()

    // A person who chats with the agent and holds nothing on Jira.
    expect(await launch(await threadOf(kit.actor({ accessLevels: { [CHAT_PLUGIN]: 'chat' } })))).toBeUndefined()

    // A session that had the server loses it when the project's Jira connection goes.
    const thread = await threadOf(person)
    const server = (await launch(thread))!
    expect((await rpc(server, 'tools/list')).status).toBe(200)
    await deleteConnection(kit.deps, connection.id)
    expect((await rpc(server, 'tools/list')).status).toBe(404)
    expect((await rpc(server, 'tools/call', { name: 'jira_search_issues', arguments: {} })).status).toBe(404)
    expect(await launch(thread)).toBeUndefined()
    expect(jira.requests).toEqual([])
  })

  it('answers an agent nothing of the connection\'s credentials', async () => {
    const { kit, jira, slack, workspace, answered, fault, threadOf, say, launch, rpc, call } = await setup()
    const person = writer(kit)
    const thread = await threadOf(person)
    const server = (await launch(thread))!
    await rpc(server, 'initialize', { protocolVersion: '2025-06-18' })
    await rpc(server, 'tools/list')
    await say(person, thread)
    // Results, refusals of every kind, and a failure of Jira itself.
    const outcomes = [
      await call(server, 'jira_search_issues', { assignee: 'me' }),
      await call(server, 'jira_get_issue', { issue: 'ABC-1' }),
      await call(server, 'jira_add_comment', { issue: 'ABC-1', body: 'Hello' }),
      await call(server, 'jira_search_issues', { jql: 'project = OTHER OR (' }),
      await call(server, 'jira_get_issue', { issue: 'https://elsewhere.atlassian.net/browse/ABC-1' }),
      await call(server, 'jira_transition_issue', { issue: 'ABC-1', status: 'Done' }),
      await call(server, 'jira_assign_issue', { issue: 'ABC-1', assignee: 'Nobody Known' }),
      await call(server, 'jira_add_comment', { issue: 'ABC-1', body: '' }),
      await call(server, 'jira_add_comment', { issue: 'ABC-1', body: 'Hello', token: 'x' }),
    ]
    expect(outcomes.map(outcome => outcome.isError)).toEqual([false, false, false, true, true, true, true, true, true])
    await rpc(server, 'tools/call', { name: 'jira_no_such_tool', arguments: {} })
    // Jira failing, with a message that repeats what it was sent: the failure is told without the credentials.
    const basic = Buffer.from(`${jira.email}:${jira.token}`, 'utf8').toString('base64')
    fault.respond = () => jiraError(500, [`Could not process the credentials ${basic} of ${jira.token}.`])
    const failed = [await call(server, 'jira_search_issues', { text: 'login' }), await call(server, 'jira_get_issue', { issue: 'ABC-1' }), await call(server, 'jira_add_comment', { issue: 'ABC-1', body: 'Again' })]
    expect(failed.map(outcome => outcome.isError)).toEqual([true, true, true])
    expect(failed[0]?.text).toContain('Could not process the credentials')
    fault.respond = () => { throw new Error(`connect ECONNREFUSED while sending ${jira.token}`) }
    expect(await call(server, 'jira_get_issue', { issue: 'ABC-1' })).toMatchObject({ isError: true })
    fault.respond = undefined
    const held = await slack.start({ workspaceId: workspace.id, agentId: CHAT_AGENT, reference: { id: 'C9/1', name: '#dev', url: 'https://example.slack.com/archives/C9' }, asker: { id: 'U9', name: 'Sam in Slack' } })
    const heldServer = (await launch(held))!
    await rpc(heldServer, 'tools/list')
    await call(heldServer, 'jira_get_issue', { issue: 'ABC-1' })
    await call(heldServer, 'jira_add_comment', { issue: 'ABC-1', body: 'Hello' })

    expect(answered.length).toBeGreaterThan(16)
    const everything = answered.join('\n')
    expect(everything).not.toContain(jira.token)
    expect(everything).not.toContain(basic)
    expect(everything).not.toContain(Buffer.from(jira.token, 'utf8').toString('base64'))
    expect(everything.toLowerCase()).not.toContain('authorization')
    expect(everything).not.toContain('Basic ')
    // The connection's email is never read by an action. Jira may show the same address on the token owner's own
    // profile, and answers it where it names that person, as on the page; none of these calls names them.
    expect(everything).not.toContain(jira.email)
    // What a launch is handed is the daemon's own address and a token for this session's server, nothing of Jira.
    expect(JSON.stringify([server, heldServer])).not.toContain(jira.token)
    expect(new URL(server.url).hostname).toBe('127.0.0.1')
  })
})
