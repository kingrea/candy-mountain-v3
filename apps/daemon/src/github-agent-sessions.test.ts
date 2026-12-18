// Only the external services and agent processes are stood in for. The product, Agents plugin, session runtime and
// hosted MCP servers are the same ones the daemon runs.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createJiraRestClient, createJiraSiteFieldMemory, fakeJira, jiraIssueRecord } from '@candy-mountain/connection-jira'
import { JIRA_ACTION_NAMES, JIRA_SESSION_SERVER } from '@candy-mountain/plugin-jira-issues'
import { fakeGithub, githubIssueRecord } from '@crab-shack/capabilities-testing'
import { createGithubRestClient } from '@crab-shack/connection-github'
import { setRepository } from '@crab-shack/connection-repository'
import { PRODUCT_PROMPTS, THREAD_SESSIONS } from '@crab-shack/platform-daemon'
import { testKit, type TestActor, type TestKit } from '@crab-shack/platform-daemon/testing'
import type { ChatThread, ChatThreadResponse } from '@crab-shack/platform-sdk'
import { AGENTS } from '@crab-shack/plugin-agents'
import { GITHUB_ACTION_NAMES, GITHUB_ACTION_NO_HUMAN_TURN, GITHUB_SESSION_SERVER } from '@crab-shack/plugin-github-issues'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { candyMountainProduct } from './candy-mountain'

const REPOSITORY = 'Acme/Handbook'
const GITHUB_ISSUE = `${REPOSITORY}#1`
const JIRA_ISSUE = 'ABC-1'
const COMMENT = 'Checked by the stand-in.'
const GITHUB_READ = { isError: false, text: expect.stringContaining(`${GITHUB_ISSUE} “Fix the login page”`) }
const QUALIFIED = GITHUB_ACTION_NAMES.map(name => `mcp__${GITHUB_SESSION_SERVER}__${name}`)
const DEFINITIONS: Record<string, string> = {
  '.claude/agents/ana.md': ['---', 'name: ana', 'description: Looks things up.', `tools: Read, Grep, ${QUALIFIED.join(', ')}`, '---', '', 'You are Ana.'].join('\n'),
  '.agents/cy.md': 'You are Cy, an agent on Codex.',
}

// The same ACP script stands in for both adapters. It reads only their launch arguments and environment to find
// the servers. On each prompt it lists their tools and tries the same calls, so the daemon must decide what is allowed.
const STAND_IN_AGENT = `
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
const [record, ...argv] = process.argv.slice(2)
const configAt = argv.indexOf('--mcp-config')
const claude = configAt === -1 ? {} : JSON.parse(argv[configAt + 1]).mcpServers
const codex = JSON.parse(process.env.CODEX_CONFIG || '{}')
const servers = [
  ...Object.entries(claude).map(([name, config]) => [name, config.url, config.headers]),
  ...Object.entries(codex.mcp_servers ?? {}).map(([name, config]) => [name, config.url, config.http_headers]),
]
const requests = ${JSON.stringify({
  [GITHUB_SESSION_SERVER]: { read: 'github_get_issue', comment: 'github_add_comment', issue: GITHUB_ISSUE },
  [JIRA_SESSION_SERVER]: { read: 'jira_get_issue', issue: JIRA_ISSUE },
})}
const send = message => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n')

async function turn() {
  const replies = {}
  for (const [name, url, headers] of servers) {
    const address = new URL(url)
    if (address.protocol !== 'http:' || address.hostname !== '127.0.0.1') throw new Error('The stand-in only calls loopback.')
    const rpc = async (method, params) => {
      const res = await fetch(address, {
        method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      })
      return { status: res.status, result: (await res.json()).result }
    }
    const call = async (tool, args) => {
      const { status, result } = await rpc('tools/call', { name: tool, arguments: args })
      return { status, isError: result?.isError, text: result?.content.map(part => part.text).join('') }
    }
    const { status, result } = await rpc('tools/list', {})
    const actions = requests[name]
    const reply = replies[name] = { status, tools: result?.tools.map(tool => tool.name) }
    if (actions) {
      reply.read = await call(actions.read, { issue: actions.issue })
      if (actions.comment) reply.comment = await call(actions.comment, { issue: actions.issue, body: ${JSON.stringify(COMMENT)} })
    }
  }
  appendFileSync(record, JSON.stringify({ argv, codex, servers: replies }) + '\\n')
}

createInterface({ input: process.stdin }).on('line', async (line) => {
  const message = JSON.parse(line)
  if (message.id === undefined) return
  if (message.method === 'initialize') return send({ id: message.id, result: { protocolVersion: message.params.protocolVersion, agentCapabilities: {}, authMethods: [] } })
  if (message.method === 'session/new') return send({ id: message.id, result: { sessionId: 'stand-in-session' } })
  if (message.method !== 'session/prompt') return send({ id: message.id, error: { code: -32601, message: 'Method not found' } })
  await turn()
  send({ id: message.id, result: { stopReason: 'end_turn' } })
}).on('close', () => process.exit(0))
`

interface ToolAnswer { status: number, isError: boolean, text: string }
interface Turn {
  argv: string[]
  codex: { mcp_servers?: Record<string, { enabled_tools: string[], default_tools_approval_mode: string }>, developer_instructions?: string }
  servers: Record<string, { status: number, tools: string[], read?: ToolAnswer, comment?: ToolAnswer }>
}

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

async function until<T>(what: string, read: () => T | undefined): Promise<T> {
  for (let attempt = 0; attempt < 400; attempt++) {
    const value = read()
    if (value !== undefined) return value
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  throw new Error(`Timed out waiting for ${what}.`)
}

async function setup(family: 'claude-code' | 'codex') {
  const dir = mkdtempSync(join(tmpdir(), 'cm-github-agent-sessions-'))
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

  // Agents verifies the definition on the code repository's branch. That connection has its own fake host answers.
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
    if (url.protocol === 'http:' && url.hostname === '127.0.0.1') return realFetch(input, init)
    if (url.origin !== 'https://api.github.com') throw new Error('Unexpected external request in the launch test.')
    const base = '/repos/acme/site'
    if (url.pathname === base) return Response.json({ default_branch: 'main', full_name: 'acme/site' })
    if (url.pathname === `${base}/git/ref/heads/main`) return Response.json({ ref: 'refs/heads/main', object: { sha: '1'.repeat(40) } })
    const file = url.pathname.startsWith(`${base}/contents/`) ? DEFINITIONS[decodeURIComponent(url.pathname.slice(`${base}/contents/`.length))] : undefined
    if (file === undefined) return Response.json({ message: 'Not Found' }, { status: 404 })
    return Response.json({ type: 'file', size: file.length, encoding: 'base64', content: Buffer.from(file, 'utf8').toString('base64') })
  })

  const github = fakeGithub({ items: [githubIssueRecord(REPOSITORY, 1, { title: 'Fix the login page' })] })
  const jira = fakeJira({ email: 'owner@example.com', token: 'ATATT-agent-sessions-fake', projects: [{ id: '10000', key: 'ABC', name: 'Alphabet' }], issues: [jiraIssueRecord(JIRA_ISSUE, { summary: 'Fix the navigation' })] })
  const standIn = { command: process.execPath, args: [script, record] }
  const product = candyMountainProduct({
    'github': { connect: (credentials, options) => createGithubRestClient(credentials, { ...options, fetch: github.fetch }) },
    'jira': { connect: credentials => createJiraRestClient(credentials, { fetch: jira.fetch }) },
    'jira-issues': { fieldMemory: createJiraSiteFieldMemory() },
    'acp': { acp: { bins: { claudeShim: standIn, codexAdapter: standIn }, killTimeoutMs: 500 } },
  })
  const started = testKit({ product })
  kit = started
  const workspace = started.workspace({ slug: 'acme' })
  started.connection({ type: 'repository', workspace, config: { host: 'github', owner: 'acme', repo: 'site', defaultBranch: 'main' } })
  started.connection({ type: family, workspace })
  const connectGithub = () => started.connection({ type: 'github', workspace, config: { repositories: REPOSITORY }, secrets: { token: github.token } })
  const connectJira = () => started.connection({ type: 'jira', workspace, config: { site: jira.site, email: jira.email, projectKeys: 'ABC' }, secrets: { token: jira.token } })
  await setRepository(started.db, workspace.id, { kind: 'local-path', path: checkout })

  const { service } = started.platform.runtime
  const agents = service(AGENTS)
  const prompts = service(PRODUCT_PROMPTS)
  const store = service(THREAD_SESSIONS)
  if (!agents || !prompts || !store) throw new Error('The product is missing agents, product prompts or sessions.')
  const sessions = store
  const definition = family === 'claude-code' ? { name: 'Ana', definitionName: 'ana' } : { name: 'Cy', definitionName: 'cy' }
  const agent = agents.create(workspace.id, { ...definition, family, writeScope: 'write-confirm' })

  const post = (person: TestActor, path: string, body: unknown) => person.request(`/workspaces/${workspace.slug}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

  async function threadOf(person: TestActor): Promise<ChatThread> {
    const res = await post(person, '/threads', { agentId: agent.chatAgentId })
    expect(res.status, await res.clone().text()).toBe(201)
    const { thread } = await res.json() as ChatThreadResponse
    expect(thread.agentId).toBe(agent.chatAgentId)
    expect(sessions.require(thread.currentSessionId).family).toBe(family)
    return thread
  }

  const turns = () => readFileSync(record, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as Turn)

  async function turnOf(thread: ChatThread, send: () => Promise<unknown>): Promise<Turn> {
    const before = turns().length
    await send()
    const turn = await until('the stand-in agent to record its calls', () => turns()[before])
    await until('the turn to end', () => sessions.require(thread.currentSessionId).status === 'live' ? true : undefined)
    return turn
  }

  const say = (person: TestActor, thread: ChatThread) => turnOf(thread, async () => {
    const res = await post(person, `/threads/${thread.id}/prompt`, { text: `Read ${GITHUB_ISSUE} and leave a comment that you checked it.` })
    expect(res.status, await res.clone().text()).toBe(202)
  })
  const notify = (thread: ChatThread) => turnOf(thread, () => prompts.promptThread(thread.id, `A notice arrived about ${GITHUB_ISSUE}.`, { label: 'Notice', kind: 'test-notice' }))

  const person = (levels: { 'github-issues'?: 'read' | 'write', 'jira-issues'?: 'read' } = {}) => started.actor({
    accessLevels: { 'agents': 'chat', 'chat-claude-code': 'chat', 'chat-codex': 'chat', ...levels },
  })
  const comments = () => github.requests
    .filter(({ method, url }) => method === 'POST' && url.pathname === `/repos/${REPOSITORY}/issues/1/comments`)
    .map(({ body }) => body)

  return { connectGithub, connectJira, person, threadOf, say, notify, comments }
}

describe.each(['claude-code', 'codex'] as const)('GitHub tools for a project-defined %s agent', (family) => {
  it('lists and reads with the read grant, and refuses the reader’s comment', async () => {
    const { connectGithub, person, threadOf, say, comments } = await setup(family)
    connectGithub()
    const reader = person({ 'github-issues': 'read' })
    const { argv, codex, servers } = await say(reader, await threadOf(reader))

    expect(Object.keys(servers)).toEqual([GITHUB_SESSION_SERVER])
    expect(servers[GITHUB_SESSION_SERVER]).toEqual({
      status: 200,
      tools: [...GITHUB_ACTION_NAMES],
      read: expect.objectContaining({ status: 200, ...GITHUB_READ }),
      comment: { status: 200, isError: true, text: expect.stringContaining('does not grant tool') },
    })
    expect(comments()).toEqual([])
    if (family === 'claude-code') {
      expect(argv).toContain('--strict-mcp-config')
      expect(argv[argv.indexOf('--agent') + 1]).toBe('ana')
      expect(argv.find(arg => arg.startsWith('--append-system-prompt='))).toContain('mcp__github__github_get_issue')
    } else {
      expect(codex.developer_instructions).toContain(DEFINITIONS['.agents/cy.md'])
      expect(codex.developer_instructions).toContain('mcp__github__github_get_issue')
      expect(codex.mcp_servers).toMatchObject({
        [GITHUB_SESSION_SERVER]: { enabled_tools: [...GITHUB_ACTION_NAMES], default_tools_approval_mode: 'approve' },
      })
    }
  })

  it('launches without the server when the connection or the read grant is missing', async () => {
    const { connectGithub, person, threadOf, say } = await setup(family)
    const reader = person({ 'github-issues': 'read' })
    expect((await say(reader, await threadOf(reader))).servers).toEqual({})

    connectGithub()
    const chatOnly = person()
    expect((await say(chatOnly, await threadOf(chatOnly))).servers).toEqual({})
  })

  it('comments for a writer’s request and refuses the same call on a product prompt', async () => {
    const { connectGithub, person, threadOf, say, notify, comments } = await setup(family)
    connectGithub()
    const writer = person({ 'github-issues': 'write' })
    const thread = await threadOf(writer)

    expect((await say(writer, thread)).servers[GITHUB_SESSION_SERVER]?.comment).toMatchObject({
      status: 200, isError: false, text: expect.stringContaining(`Added a comment to ${GITHUB_ISSUE}.`),
    })
    const posted = [{ body: `${COMMENT}\n\n_Written by an agent through Candy Mountain._` }]
    expect(comments()).toEqual(posted)

    expect((await notify(thread)).servers[GITHUB_SESSION_SERVER]).toMatchObject({
      read: GITHUB_READ,
      comment: { status: 200, isError: true, text: GITHUB_ACTION_NO_HUMAN_TURN },
    })
    expect(comments()).toEqual(posted)
  })

  it('lists and reads GitHub and Jira independently in the same launch', async () => {
    const { connectGithub, connectJira, person, threadOf, say } = await setup(family)
    connectGithub()
    connectJira()
    const reader = person({ 'github-issues': 'read', 'jira-issues': 'read' })
    const { servers } = await say(reader, await threadOf(reader))

    expect(Object.keys(servers).sort()).toEqual([GITHUB_SESSION_SERVER, JIRA_SESSION_SERVER])
    expect(servers[GITHUB_SESSION_SERVER]).toMatchObject({ status: 200, tools: [...GITHUB_ACTION_NAMES], read: GITHUB_READ })
    expect(servers[JIRA_SESSION_SERVER]).toMatchObject({
      status: 200, tools: [...JIRA_ACTION_NAMES], read: { status: 200, isError: false, text: expect.stringContaining(`${JIRA_ISSUE} "Fix the navigation"`) },
    })
  })
})
