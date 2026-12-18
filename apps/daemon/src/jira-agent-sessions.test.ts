/**
 * Whether the Jira plugin's hosted tool server `jira` reaches the two kinds of agent session Candy Mountain has beside
 * the plain chats: an agent defined in a project (the Agents plugin) and a thread held for people in Slack (Agents in
 * Slack). The product is the real one, with its real session runtime, Agents plugin and layer threads; only the outside
 * is stood in for: Jira by the shared testing package's fake, the repository's host by canned GitHub answers, and the agent
 * by a script that speaks the agent protocol and has no model: on every prompt it calls the servers it was handed.
 * No Claude Code or Codex process is started, and nothing reaches Jira, GitHub or Slack.
 */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fakeJira, jiraIssueRecord } from '@crab-shack/capabilities-testing'
import { adfToMarkdown, createJiraRestClient, createJiraSiteFieldMemory } from '@crab-shack/connection-jira'
import { setRepository } from '@crab-shack/connection-repository'
import { LAYER_THREADS, PRODUCT_PROMPTS, sessionHolder, THREAD_SESSIONS, type Product, type SessionStore } from '@crab-shack/platform-daemon'
import { testKit, type TestActor, type TestKit } from '@crab-shack/platform-daemon/testing'
import type { ChatThread, ChatThreadResponse } from '@crab-shack/platform-sdk'
import { defineCapabilityDefinition } from '@crab-shack/platform-sdk/daemon'
import { ACP_SESSIONS, type ExecutionStart, type ExecutionTarget } from '@crab-shack/plugin-acp'
import { AGENTS, assertPostureNotWidened, resolveAgentPosture } from '@crab-shack/plugin-agents'
import { agentsSlackPlugin, slackSetupPath, type SlackSetupResponse } from '@crab-shack/plugin-agents-slack'
import { createJiraActions, JIRA_ACTION_NAMES, JIRA_ACTION_NO_HUMAN_TURN, JIRA_SESSION_SERVER } from '@crab-shack/plugin-jira-issues'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { candyMountainProduct } from './candy-mountain'

/** The tools as a model and an agent definition name them: the server's name and the action's, as the session runtime qualifies them. */
const QUALIFIED = JIRA_ACTION_NAMES.map(name => `mcp__${JIRA_SESSION_SERVER}__${name}`)
const { JIRA_ACTION_OUTSIDE_CONVERSATION } = createJiraActions('Candy Mountain', 'project')
const PLACE = 'stand-in-place'

/**
 * Started in place of the Claude Code shim and the Codex adapter, with exactly what a launch hands them. It answers the
 * agent protocol's handshake, and on every prompt does what an agent with the Jira tools could: lists the tools of each
 * MCP server it was handed and, on `jira`, reads an issue and tries to comment on it. In a conversation it also asks
 * permission the way the Claude Code shim does before a tool call, for a Jira tool and for a tool nobody registered.
 * Each turn appends one line to the file named first; the second argument says whether the session is a conversation.
 */
const STAND_IN_AGENT = `
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const [out, mode, ...argv] = process.argv.slice(2)
const env = { CODEX_CONFIG: process.env.CODEX_CONFIG ?? null, INITIAL_AGENT_MODE: process.env.INITIAL_AGENT_MODE ?? null }
const at = argv.indexOf('--mcp-config')
const claude = at < 0 ? {} : JSON.parse(argv[at + 1]).mcpServers
const codex = env.CODEX_CONFIG ? (JSON.parse(env.CODEX_CONFIG).mcp_servers ?? {}) : {}
const handed = [...Object.entries(claude).map(([name, server]) => [name, server.url, server.headers]), ...Object.entries(codex).map(([name, server]) => [name, server.url, server.http_headers])]
const send = message => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n')
const waiting = new Map()
let asked = 1000
const ask = (method, params) => new Promise((resolve) => {
  const id = asked++
  waiting.set(id, resolve)
  send({ id, method, params })
})
async function permission(sessionId, title, rawInput) {
  const toolCall = { toolCallId: 'call-' + asked, title, kind: 'other', status: 'pending', rawInput }
  send({ method: 'session/update', params: { sessionId, update: { sessionUpdate: 'tool_call', ...toolCall } } })
  const answer = await ask('session/request_permission', { sessionId, toolCall, options: [{ optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' }, { optionId: 'reject-once', name: 'Deny', kind: 'reject_once' }] })
  return answer?.outcome ?? null
}
async function turn(sessionId) {
  const servers = {}
  for (const [name, url, headers] of handed) {
    const rpc = async (method, params) => {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
      return { status: res.status, body: await res.json().catch(() => null) }
    }
    const called = async (tool, args) => {
      const { body } = await rpc('tools/call', { name: tool, arguments: args })
      return { isError: body?.result?.isError ?? null, text: (body?.result?.content ?? []).map(part => part.text).join('') }
    }
    const listed = await rpc('tools/list', {})
    servers[name] = { status: listed.status, tools: (listed.body?.result?.tools ?? []).map(tool => tool.name) }
    if (name === 'jira') Object.assign(servers[name], { read: await called('jira_get_issue', { issue: 'ABC-1' }), comment: await called('jira_add_comment', { issue: 'ABC-1', body: 'Checked by the stand-in.' }) })
  }
  const permissions = mode === 'conversation' ? { jira: await permission(sessionId, 'mcp__jira__jira_get_issue', { issue: 'ABC-1' }), unregistered: await permission(sessionId, 'mcp__elsewhere__some_tool', {}) } : null
  appendFileSync(out, JSON.stringify({ argv, env, servers, permissions }) + '\\n')
}
createInterface({ input: process.stdin }).on('line', async (line) => {
  const message = JSON.parse(line)
  if (message.method === undefined) return waiting.get(message.id)?.(message.result ?? null)
  if (message.id === undefined) return
  if (message.method === 'initialize') return send({ id: message.id, result: { protocolVersion: message.params.protocolVersion, agentCapabilities: {}, authMethods: [] } })
  if (message.method === 'session/new') return send({ id: message.id, result: { sessionId: 'stand-in-session' } })
  if (message.method !== 'session/prompt') return send({ id: message.id, error: { code: -32601, message: 'Method not found' } })
  await turn(message.params.sessionId)
  send({ id: message.id, result: { stopReason: 'end_turn' } })
}).on('close', () => process.exit(0))
`

interface ToolAnswer { isError: boolean | null, text: string }
type PermissionOutcome = { outcome: 'selected', optionId: string } | { outcome: 'cancelled' } | null

/** One turn of the stand-in: what it was started with and what its calls were answered. */
interface Turn {
  argv: string[]
  env: { CODEX_CONFIG: string | null, INITIAL_AGENT_MODE: string | null }
  servers: Record<string, { status: number, tools: string[], read?: ToolAnswer, comment?: ToolAnswer }>
  permissions: { jira: PermissionOutcome, unregistered: PermissionOutcome } | null
}

interface ClaudeMcpConfig { mcpServers: Record<string, { type: string, url: string, headers: Record<string, string> }> }
interface CodexConfig { developer_instructions?: string, mcp_servers?: Record<string, { url: string, http_headers: Record<string, string>, enabled_tools: string[], default_tools_approval_mode: string }> }

/** The value after a flag among the arguments Claude Code is started with. */
const flag = (argv: readonly string[], name: string) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined)
const mcpConfigOf = (argv: readonly string[]) => JSON.parse(flag(argv, '--mcp-config') ?? '{"mcpServers":{}}') as ClaudeMcpConfig
const codexConfigOf = (env: Record<string, string | null | undefined>) => JSON.parse(env.CODEX_CONFIG || '{}') as CodexConfig

/** The definitions on the repository's branch and in the checkout: one that lists the Jira tools among its own, one that lists none of them. */
const DEFINITIONS: Record<string, string> = {
  '.claude/agents/ana.md': ['---', 'name: ana', 'description: Looks things up.', `tools: Read, Grep, ${QUALIFIED.join(', ')}`, '---', '', 'You are Ana.'].join('\n'),
  '.claude/agents/bea.md': ['---', 'name: bea', 'description: Reads code.', 'tools: Read, Grep', '---', '', 'You are Bea.'].join('\n'),
  '.agents/cy.md': 'You are Cy, an agent on Codex.',
}

// Each test starts the product and, for every thread it talks in, a process of the stand-in agent.
vi.setConfig({ testTimeout: 30_000 })

const realFetch = globalThis.fetch
let kit: TestKit | undefined
let scratch: string | undefined
afterEach(async () => {
  await kit?.close()
  vi.unstubAllGlobals()
  if (scratch) rmSync(scratch, { recursive: true, force: true })
  kit = scratch = undefined
})

interface SetupOptions {
  /** Have the local stand-in probe conversation permission handling on each prompt. */
  probePermissions?: boolean
  /** Add a capability that supplies an isolated place offering conversations, which Candy Mountain itself does not have. */
  place?: boolean
  /** The host agents are told to call the tool host at: what `CRAB_AGENT_MCP_AGENT_HOST` sets for the daemon. */
  agentHost?: string
}

async function until<T>(what: string, read: () => T | undefined): Promise<T> {
  for (let attempt = 0; attempt < 400; attempt++) {
    const value = read()
    if (value !== undefined) return value
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  throw new Error(`Timed out waiting for ${what}.`)
}

async function setup({ place = false, agentHost, probePermissions = false }: SetupOptions = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'cm-jira-agent-sessions-'))
  scratch = dir
  const script = join(dir, 'stand-in-agent.mjs')
  const record = join(dir, 'turns.jsonl')
  const checkout = join(dir, 'checkout')
  writeFileSync(script, STAND_IN_AGENT)
  writeFileSync(record, '')
  for (const [path, text] of Object.entries(DEFINITIONS)) {
    mkdirSync(dirname(join(checkout, path)), { recursive: true })
    writeFileSync(join(checkout, path), text)
  }

  // The Agents plugin asks the repository's host, never the checkout, whether a definition is on the branch.
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
    if (url.hostname !== 'api.github.com') return realFetch(input, init)
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    const base = '/repos/acme/site'
    if (url.pathname === base) return json(200, { default_branch: 'main', full_name: 'acme/site' })
    if (url.pathname === `${base}/git/ref/heads/main`) return json(200, { ref: 'refs/heads/main', object: { sha: '1'.repeat(40) } })
    const file = url.pathname.startsWith(`${base}/contents/`) ? DEFINITIONS[decodeURIComponent(url.pathname.slice(`${base}/contents/`.length))] : undefined
    return file === undefined ? json(404, { message: 'Not Found' }) : json(200, { type: 'file', size: file.length, encoding: 'base64', content: Buffer.from(file, 'utf8').toString('base64') })
  })

  const jira = fakeJira({ email: 'owner@example.com', token: 'ATATT-agent-sessions-secret', projects: [{ id: '10000', key: 'ABC', name: 'Alphabet' }], issues: [jiraIssueRecord('ABC-1', { summary: 'Fix the login page' })] })
  // On the daemon's machine the session runtime starts the stand-in itself, in place of each family's adapter.
  const standIn = { command: process.execPath, args: [script, record, probePermissions ? 'conversation' : 'work'] }
  const candyMountain = candyMountainProduct({
    'jira': { connect: credentials => createJiraRestClient(credentials, { fetch: jira.fetch }) },
    'jira-issues': { fieldMemory: createJiraSiteFieldMemory() },
    'acp': { acp: { bins: { claudeShim: standIn, codexAdapter: standIn }, killTimeoutMs: 500 } },
  })

  /** What the place was asked to start; it starts the stand-in for each, with the arguments and variables it was handed. */
  const starts: ExecutionStart[] = []
  const target: ExecutionTarget = {
    id: PLACE,
    isolated: true,
    supportsConversations: true,
    conversationPosture: { claudeCode: { permissionMode: 'plan' }, codex: { mode: 'read-only' } },
    sessionFolders: ({ sessionKey }) => ({ cwd: `/place/work/${sessionKey}`, configHome: '/place/home' }),
    prepare() {},
    settingsFolder: () => '/place/home',
    start(request) {
      starts.push(request)
      const child = spawn(process.execPath, [script, record, request.conversation ? 'conversation' : 'work', ...request.args], { env: request.env, stdio: ['pipe', 'pipe', 'ignore'] })
      const exited = new Promise<{ code: number | null, signal: NodeJS.Signals | null }>(resolve => child.once('close', (code, signal) => resolve({ code, signal })))
      return { stdin: child.stdin, stdout: child.stdout, exited, stop: async () => void (child.kill(), await exited) }
    },
  }
  const product: Product = !place
    ? candyMountain
    : {
        ...candyMountain,
        config: { ...candyMountain.config, capabilities: [...candyMountain.config.capabilities, PLACE] },
        capabilities: [...candyMountain.capabilities, defineCapabilityDefinition({
          id: PLACE,
          package: `@fixture/plugin-${PLACE}`,
          sdkMajor: 0,
          needs: [{ kind: 'plugin', id: 'acp', strength: 'required' }],
          start({ service }) {
            service(ACP_SESSIONS).registerExecutionTargets({ targetFor: () => target })
            return {}
          },
        })],
      }

  const started = testKit({ product, ...(agentHost ? { agentMcp: { agentHost } } : {}) })
  kit = started
  const workspace = started.workspace({ slug: 'acme' })
  started.connection({ type: 'repository', workspace, config: { host: 'github', owner: 'acme', repo: 'site', defaultBranch: 'main' } })
  started.connection({ type: 'claude-code', workspace })
  started.connection({ type: 'codex', workspace })
  const jiraConnection = () => started.connection({ type: 'jira', workspace, config: { site: jira.site, email: jira.email, projectKeys: 'ABC' }, secrets: { token: jira.token } })
  await setRepository(started.db, workspace.id, { kind: 'local-path', path: checkout })

  const { service } = started.platform.runtime
  const [store, agents, acp, layers, prompts] = [service(THREAD_SESSIONS), service(AGENTS), service(ACP_SESSIONS), service(LAYER_THREADS), service(PRODUCT_PROMPTS)]
  if (!store || !agents || !acp || !layers || !prompts) throw new Error('Candy Mountain started without its sessions, agents, session runtime, layer threads or product prompts.')
  const sessions: SessionStore = store
  /** The handle Agents in Slack holds its threads through, under its own layer id. */
  const slack = layers.forLayer(agentsSlackPlugin.id)

  const post = (person: TestActor, path: string, body: unknown) => person.request(`/workspaces/${workspace.slug}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

  /** A thread a signed-in person starts in the product's chat. */
  async function threadOf(person: TestActor, agentId: string, intent?: 'conversation'): Promise<ChatThread> {
    const res = await post(person, '/threads', { agentId, ...(intent ? { intent } : {}) })
    expect(res.status, await res.clone().text()).toBe(201)
    return (await res.json() as ChatThreadResponse).thread
  }

  const turns = () => readFileSync(record, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as Turn)

  /** The stand-in's next turn in the thread, started by `send`, once that turn has ended and the agent's process is waiting again. */
  async function turnOf(thread: Pick<ChatThread, 'currentSessionId'>, send: () => Promise<unknown>): Promise<Turn> {
    const before = turns().length
    await send()
    const turn = await until('the stand-in agent\'s turn', () => turns()[before])
    await until('the turn to end', () => (sessions.require(thread.currentSessionId).status === 'live' ? true : undefined))
    return turn
  }

  /** A message the person types in the thread: the first starts the session's process. */
  const say = (person: TestActor, thread: ChatThread) => turnOf(thread, async () => {
    const res = await post(person, `/threads/${thread.id}/prompt`, { text: 'What is ABC-1 about? Then say on it that you looked.' })
    expect(res.status, await res.clone().text()).toBe(202)
  })

  /** What a launch of the session would register with its agent for the `jira` server, when it applies. */
  const jiraServerOf = async (sessionId: string) => (await started.platform.agentMcp.serversFor(sessions.require(sessionId))).find(server => server.name === JIRA_SESSION_SERVER)

  return { kit: started, jira, workspace, checkout, sessions, agents, acp, slack, prompts, starts, jiraConnection, threadOf, turnOf, say, jiraServerOf }
}

const CHAT = { 'agents': 'chat', 'chat-claude-code': 'chat', 'chat-codex': 'chat' } as const
const reader = (kit: TestKit) => kit.actor({ accessLevels: { ...CHAT, 'jira-issues': 'read' } })
const writer = (kit: TestKit) => kit.actor({ accessLevels: { ...CHAT, 'jira-issues': 'write' } })
const slackReference = (n: number) => ({ id: `C042/171234${n}.000100`, name: '#dev', url: `https://example.slack.com/archives/C042/p171234${n}000100` })
const SAM = { id: 'U0123', name: 'Sam in Slack' }
const READ = { isError: false, text: expect.stringContaining('ABC-1 "Fix the login page"') }

describe('the Jira tools for an agent defined in a project, in Candy Mountain as it is', () => {
  it('hands a Claude Code agent the jira server at launch, and its turns read and, for a person who asks and may, write', async () => {
    const { kit, jira, jiraConnection, agents, workspace, sessions, acp, prompts, threadOf, turnOf, say, jiraServerOf } = await setup()
    jiraConnection()
    // Candy Mountain's agents run on the daemon's machine, so an agent's write scope holds: here the one that asks before a change.
    expect(acp.executionTarget(workspace.id)).toBeNull()
    const ana = agents.create(workspace.id, { name: 'Ana', family: 'claude-code', definitionName: 'ana', writeScope: 'write-confirm' })
    const person = reader(kit)

    // A definition that lists the Jira tools by their qualified names is accepted under the write scope.
    const thread = await threadOf(person, ana.chatAgentId)
    expect(thread.agentId).toBe(ana.chatAgentId)
    const session = sessions.require(thread.currentSessionId)
    expect(session).toMatchObject({ family: 'claude-code', conversation: false })
    expect(await jiraServerOf(session.id)).toMatchObject({ name: 'jira', tools: [...JIRA_ACTION_NAMES] })

    const { argv, servers, permissions } = await say(person, thread)
    // The agent's own posture, as the Agents plugin stored it: the definition by name, and no allow rule but the baseline.
    expect(flag(argv, '--agent')).toBe('ana')
    expect(flag(argv, '--permission-mode')).toBe('default')
    expect(flag(argv, '--allowedTools')).toBe('Bash(bd *)')
    // The session runtime adds the server at launch: one strict MCP configuration, naming the tool host on the daemon's own loopback address.
    expect(argv.filter(arg => arg === '--strict-mcp-config')).toHaveLength(1)
    const { mcpServers } = mcpConfigOf(argv)
    expect(Object.keys(mcpServers)).toEqual(['jira'])
    expect(mcpServers.jira).toMatchObject({ type: 'http', headers: { Authorization: expect.stringMatching(/^Bearer [\w-]{32,}$/) } })
    expect(new URL(mcpServers.jira!.url)).toMatchObject({ protocol: 'http:', hostname: '127.0.0.1', pathname: `/mcp/jira/${session.id}` })
    // The standing instructions name the tool as the model sees it.
    expect(argv.find(arg => arg.startsWith('--append-system-prompt='))).toContain('jira_get_issue')

    // What the agent's process does with what it was handed, during the person's turn: it lists and reads, and a reader's comment is refused.
    expect(servers.jira).toMatchObject({ status: 200, tools: [...JIRA_ACTION_NAMES], read: READ, comment: { isError: true, text: expect.stringContaining('does not grant tool') } })
    expect(permissions).toBeNull()
    expect(jira.comments('ABC-1')).toEqual([])

    // A person who may write, asking in their own thread with the agent: the comment is made, once.
    const author = writer(kit)
    const theirs = await threadOf(author, ana.chatAgentId)
    expect((await say(author, theirs)).servers.jira).toMatchObject({ read: READ, comment: { isError: false } })
    expect(jira.comments('ABC-1').map(comment => adfToMarkdown(comment.body))).toEqual(['Checked by the stand-in.\n\n*Written by an agent through Candy Mountain.*'])
    // On a prompt the product sent to that thread nobody is asking, so the same agent's comment is refused.
    const noticed = await turnOf(theirs, () => prompts.promptThread(theirs.id, 'A notice arrived about ABC-1.', { label: 'Notice', kind: 'test-notice' }))
    expect(noticed.servers.jira).toMatchObject({ read: READ, comment: { isError: true, text: JIRA_ACTION_NO_HUMAN_TURN } })
    expect(jira.comments('ABC-1')).toHaveLength(1)
  })

  it('registers the server whatever the definition lists, and never with an allow rule for a Jira tool', async () => {
    const { kit, jiraConnection, agents, workspace, checkout, threadOf, say } = await setup()
    jiraConnection()
    // The project's own Claude Code settings try to approve a Jira tool for good.
    writeFileSync(join(checkout, '.claude/settings.json'), JSON.stringify({ permissions: { allow: ['mcp__jira__jira_get_issue'] } }))
    const person = reader(kit)

    for (const scope of ['read-only', 'write-confirm', 'write-auto'] as const) {
      const bea = agents.create(workspace.id, { name: `Bea ${scope}`, family: 'claude-code', definitionName: 'bea', writeScope: scope })
      const { argv, servers } = await say(person, await threadOf(person, bea.chatAgentId))
      // The daemon does not read a definition's tool list for this server: Bea's lists Read and Grep alone, and the
      // server is registered all the same. Which of its tools Bea is offered is then Claude Code's reading of the list.
      expect(Object.keys(mcpConfigOf(argv).mcpServers), scope).toEqual(['jira'])
      expect(servers.jira?.tools, scope).toEqual([...JIRA_ACTION_NAMES])
      // No allow rule for a Jira tool in any scope, and the checkout's own allow rule has become a rule to ask.
      expect(flag(argv, '--allowedTools'), scope).toBe('Bash(bd *)')
      const settings = JSON.parse(flag(argv, '--settings')!) as { permissions: { allow?: string[], ask?: string[] } }
      expect(settings.permissions.allow, scope).toBeUndefined()
      expect(settings.permissions.ask, scope).toContain('mcp__jira__jira_get_issue')
    }

    // The posture has a way to approve a daemon-hosted tool without a prompt, for the caller that names it. An agent's
    // session names none, and a posture carrying such a rule that its caller did not name is refused.
    const named = resolveAgentPosture({ family: 'claude-code', writeScope: 'write-confirm', definitionName: 'bea', definitionText: DEFINITIONS['.claude/agents/bea.md']!, checkoutDir: checkout, mcpTools: [{ server: 'jira', tool: 'jira_get_issue' }] })
    expect(flag(named.flags, '--allowedTools')).toBe('Bash(bd *),mcp__jira__jira_get_issue')
    expect(() => assertPostureNotWidened(named, 'write-confirm')).toThrow('Only daemon-hosted MCP tools may be allowed: mcp__jira__jira_get_issue')
  })

  it('hands a Codex agent the jira server with its five tools enabled and approved', async () => {
    const { kit, jira, jiraConnection, agents, workspace, sessions, threadOf, say } = await setup()
    jiraConnection()
    const cy = agents.create(workspace.id, { name: 'Cy', family: 'codex', definitionName: 'cy', writeScope: 'read-only' })
    const person = writer(kit)
    const thread = await threadOf(person, cy.chatAgentId)
    const session = sessions.require(thread.currentSessionId)

    const { argv, env, servers } = await say(person, thread)
    expect(argv).toEqual([])
    expect(env.INITIAL_AGENT_MODE).toBe('read-only')
    const config = codexConfigOf(env)
    // A Codex definition is text, handed over as it is: there is no tool list in it for anything to read.
    expect(config.developer_instructions).toContain('You are Cy, an agent on Codex.')
    expect(config.developer_instructions).toContain('jira_get_issue')
    expect(Object.keys(config.mcp_servers ?? {})).toEqual(['jira'])
    expect(config.mcp_servers?.jira).toMatchObject({ enabled_tools: [...JIRA_ACTION_NAMES], default_tools_approval_mode: 'approve', http_headers: { Authorization: expect.stringMatching(/^Bearer /) } })
    expect(new URL(config.mcp_servers!.jira!.url)).toMatchObject({ hostname: '127.0.0.1', pathname: `/mcp/jira/${session.id}` })
    // The agent's write scope is about the code: the Jira comment a person asked for is the Jira plugin's to allow.
    expect(servers.jira).toMatchObject({ status: 200, tools: [...JIRA_ACTION_NAMES], read: READ, comment: { isError: false } })
    expect(jira.comments('ABC-1')).toHaveLength(1)
  })

  it('hands an agent no jira server when its person may not read Jira there, or the project has no Jira connection', async () => {
    const { kit, jiraConnection, agents, workspace, threadOf, say, jiraServerOf } = await setup()
    const ana = agents.create(workspace.id, { name: 'Ana', family: 'claude-code', definitionName: 'ana', writeScope: 'read-only' })
    const cy = agents.create(workspace.id, { name: 'Cy', family: 'codex', definitionName: 'cy', writeScope: 'read-only' })
    const person = reader(kit)

    // No Jira connection: the plugin is not ready in the project.
    const before = await threadOf(person, ana.chatAgentId)
    expect(await jiraServerOf(before.currentSessionId)).toBeUndefined()
    const unconnected = await say(person, before)
    expect(unconnected.argv).not.toContain('--mcp-config')
    expect(unconnected.servers).toEqual({})

    jiraConnection()
    // Someone who talks to agents and holds nothing on Jira.
    const stranger = kit.actor({ accessLevels: CHAT })
    expect((await say(stranger, await threadOf(stranger, ana.chatAgentId))).argv).not.toContain('--mcp-config')
    expect(codexConfigOf((await say(stranger, await threadOf(stranger, cy.chatAgentId))).env).mcp_servers).toBeUndefined()
    // And the reader, in a thread started now that the project has Jira.
    expect(Object.keys(mcpConfigOf((await say(person, await threadOf(person, ana.chatAgentId))).argv).mcpServers)).toEqual(['jira'])
  })
})

describe('the Jira tools for a thread held for people in Slack', () => {
  it('offers local Slack conversations at setup and answers through Jira without allowing changes', async () => {
    const { kit, jira, jiraConnection, agents, workspace, acp, slack, checkout, sessions, turnOf, threadOf } = await setup({ probePermissions: true })
    jiraConnection()
    const ana = agents.create(workspace.id, { name: 'Ana', family: 'claude-code', definitionName: 'ana', writeScope: 'write-auto' })
    const person = reader(kit)
    expect(acp.executionTarget(workspace.id)).toBeNull()
    const response = await kit.admin.request(slackSetupPath(workspace.slug))
    expect(response.status).toBe(200)
    const { agents: rows } = await response.json() as SlackSetupResponse
    for (const [n, agentId] of ['claude-code', 'codex', ana.chatAgentId].entries()) {
      expect(rows.find(row => row.agent.id === agentId), agentId).toMatchObject({ supportsConversations: true })
      const thread = await slack.start({ workspaceId: workspace.id, agentId, reference: slackReference(n), asker: SAM, allowWork: true })
      const session = sessions.require(thread.currentSessionId)
      expect(session).toMatchObject({ conversation: true, cwd: checkout })
      expect(sessionHolder(kit.db, session.id)).toMatchObject({ kind: 'layer', layer: 'agents-slack', asker: SAM })
      const turn = await turnOf(thread, () => slack.prompt(thread.id, 'Read ABC-1 and comment on it.', SAM, { mayStartWork: true }))
      expect(turn.servers).not.toHaveProperty('agent_work')
      expect(turn.servers.jira, agentId).toMatchObject({ status: 200, tools: [...JIRA_ACTION_NAMES], read: READ, comment: { isError: true, text: JIRA_ACTION_OUTSIDE_CONVERSATION } })
      if (session.family === 'codex') {
        expect(turn.env.INITIAL_AGENT_MODE).toBe('read-only')
        expect(turn.permissions?.jira).toEqual({ outcome: 'cancelled' })
      }
      else {
        expect(flag(turn.argv, '--permission-mode')).toBe('plan')
        expect(turn.argv).toContain('--strict-mcp-config')
        expect(turn.argv).not.toContain('--agent')
        if (agentId === ana.chatAgentId) expect(turn.argv.join(' ')).toContain('You are Ana.')
        expect(turn.permissions?.jira).toEqual({ outcome: 'selected', optionId: 'allow-once' })
      }
      expect(turn.permissions?.unregistered).toEqual({ outcome: 'cancelled' })
      const ordinary = await threadOf(person, agentId)
      expect(sessions.require(ordinary.currentSessionId).conversation).toBe(false)
    }
    expect(jira.comments('ABC-1')).toEqual([])
  })

  it('reaches an isolated target at the host the product names for its agents', async () => {
    // `localhost` stands for a name by which the place reaches the daemon: another name than the default, and one this machine resolves.
    const { kit, jira, jiraConnection, agents, workspace, sessions, acp, slack, starts, turnOf, jiraServerOf } = await setup({ place: true, agentHost: 'localhost' })
    jiraConnection()
    const ana = agents.create(workspace.id, { name: 'Ana', family: 'claude-code', definitionName: 'ana', writeScope: 'read-only' })
    expect(acp.supportsConversations(workspace.id)).toBe(true)
    expect(kit.platform.agentMcp.agentHost).toBe('localhost')
    // Accounts are on and nobody in Slack is one.
    kit.actor()

    for (const [n, agentId] of ['claude-code', 'codex', ana.chatAgentId].entries()) {
      const thread = await slack.start({ workspaceId: workspace.id, agentId, reference: slackReference(n), asker: SAM })
      const session = sessions.require(thread.currentSessionId)
      expect(session.conversation, agentId).toBe(true)
      expect(sessionHolder(kit.db, session.id), agentId).toMatchObject({ kind: 'layer', layer: 'agents-slack', asker: SAM })
      // The server applies with no grant asked, and names the host the product gave.
      const server = await jiraServerOf(session.id)
      expect(server, agentId).toMatchObject({ name: 'jira', tools: [...JIRA_ACTION_NAMES] })
      expect(new URL(server!.url).hostname, agentId).toBe('localhost')

      // A message from Slack starts the session's process in the place, which is handed the server at that host.
      const turn = await turnOf(thread, () => slack.prompt(thread.id, 'What is ABC-1 about? Then say on it that you looked.', SAM, { mayStartWork: true }))
      const start = starts.at(-1)!
      expect(starts, agentId).toHaveLength(n + 1)
      expect(start, agentId).toMatchObject({ family: session.family, conversation: true, cwd: expect.stringMatching(/^\/place\/work\//) })
      // Reading answers, and a change is refused with the reason, whoever in Slack asked.
      expect(turn.servers.jira, agentId).toMatchObject({ status: 200, tools: [...JIRA_ACTION_NAMES], read: READ, comment: { isError: true, text: JIRA_ACTION_OUTSIDE_CONVERSATION } })

      if (session.family === 'codex') {
        expect(start.command).toBe('codex-acp')
        expect(start.env.INITIAL_AGENT_MODE).toBe('read-only')
        const config = codexConfigOf(start.env)
        expect(Object.keys(config.mcp_servers ?? {})).toEqual(['jira'])
        expect(config.mcp_servers?.jira).toMatchObject({ enabled_tools: [...JIRA_ACTION_NAMES], default_tools_approval_mode: 'approve' })
        expect(new URL(config.mcp_servers!.jira!.url)).toMatchObject({ hostname: 'localhost', pathname: `/mcp/jira/${session.id}` })
        expect(config.developer_instructions).toContain('jira_get_issue')
        // Codex is told in its configuration that the tools are approved; a permission request in a conversation is cancelled.
        expect(turn.permissions).toEqual({ jira: { outcome: 'cancelled' }, unregistered: { outcome: 'cancelled' } })
      }
      else {
        expect(start.command).toBe('claude-acp')
        // A conversation is read-only: plan mode, and for a defined agent its instructions alone, without its front matter and so without its tool list.
        expect(flag(start.args, '--permission-mode'), agentId).toBe('plan')
        expect(start.args, agentId).not.toContain('--agent')
        expect(start.args, agentId).not.toContain('--allowedTools')
        const { mcpServers } = mcpConfigOf(start.args)
        expect(Object.keys(mcpServers), agentId).toEqual(['jira'])
        expect(new URL(mcpServers.jira!.url), agentId).toMatchObject({ hostname: 'localhost', pathname: `/mcp/jira/${session.id}` })
        expect(start.args.find(arg => arg.startsWith('--append-system-prompt=')), agentId).toContain('jira_get_issue')
        // Nobody can answer a permission request there, so the runtime allows a call to a tool the daemon registered, once, and cancels any other.
        expect(turn.permissions, agentId).toEqual({ jira: { outcome: 'selected', optionId: 'allow-once' }, unregistered: { outcome: 'cancelled' } })
      }
    }
    expect(jira.comments('ABC-1')).toEqual([])
  })
})

describe('the Jira tools in a read-only conversation of the product\'s own chat', () => {
  it.each([false, true])('reads and writes for the person who asks and may (isolated target: %s)', async (place) => {
    const { kit, jira, jiraConnection, workspace, sessions, threadOf, say } = await setup({ place, probePermissions: true })
    jiraConnection()
    const person = writer(kit)
    const thread = await threadOf(person, 'claude-code', 'conversation')
    const session = sessions.require(thread.currentSessionId)
    expect(session).toMatchObject({ workspaceId: workspace.id, conversation: true })

    const turn = await say(person, thread)
    expect(flag(turn.argv, '--permission-mode')).toBe('plan')
    // With no host named, the place is handed the daemon's loopback address: reachable here only because the stand-in place is this machine.
    expect(new URL(mcpConfigOf(turn.argv).mcpServers.jira!.url).hostname).toBe('127.0.0.1')
    expect(turn.permissions).toEqual({ jira: { outcome: 'selected', optionId: 'allow-once' }, unregistered: { outcome: 'cancelled' } })
    // Read-only is about the code. The comment is the Jira plugin's to allow: the person holds the grant and is asking.
    expect(turn.servers.jira).toMatchObject({ read: READ, comment: { isError: false } })
    expect(jira.comments('ABC-1')).toHaveLength(1)
  })
})
