import { createJiraRestClient, createJiraSiteFieldMemory, fakeJira, jiraDefinition, jiraIssueRecord } from '@candy-mountain/connection-jira'
import { createAccount, LAYER_THREADS, removeGrant, setAccountsEnabled, setGrant, THREAD_SESSIONS, type CapabilityDefinition } from '@crab-shack/platform-daemon'
import { fixtureDefinition, TEST_PRODUCT_CONFIG, testKit, testProduct, type TestActor, type TestKit } from '@crab-shack/platform-daemon/testing'
import type { AgentSession, ChatThreadResponse, ModuleDefinition, RegistryResponse, Workspace } from '@crab-shack/platform-sdk'
import { bindService, definePlugin } from '@crab-shack/platform-sdk/daemon'
import { afterEach, describe, expect, it } from 'vitest'
import { JIRA_ACTION_NAMES } from './actions'
import { jiraIssuesDefinition } from './definition'
import { jiraIssuesPlugin } from './manifest'
import {
  JIRA_SESSION_INSTRUCTIONS,
  JIRA_SESSION_RUNTIME,
  JIRA_SESSION_RUNTIME_PACKAGE,
  JIRA_SESSION_RUNTIME_PLUGIN,
  jiraSessionInstructionsText,
  type JiraInstructionContributor,
  type JiraSessionInstructionsRequest,
} from './session-instructions'
import { JIRA_CONNECTION, workspaceJiraIssuesPath } from './wire'

const CHAT_PLUGIN = 'chat-claude-code'
const CHAT_AGENT = 'claude-code'
const JIRA_EMAIL = 'token-owner@secret.example'
const JIRA_TOKEN = 'ATATT-session-instructions-secret'
const QUALIFIED = JIRA_ACTION_NAMES.map(name => `mcp__jira__${name}`)
const MODULES: ModuleDefinition[] = [
  { id: 'issues', label: 'Issues', description: 'Issues.', icon: 'i-lucide-list-todo', plugins: [{ pluginId: 'jira-issues', defaultAccessLevel: 'write' }] },
  { id: 'chat', label: 'Chat', description: 'Chat.', icon: 'i-lucide-message-square', plugins: [{ pluginId: CHAT_PLUGIN, defaultAccessLevel: 'chat' }] },
]

/** A product that names itself and its workspaces as Candy Mountain does, since the text uses both words. */
const CANDY_MOUNTAIN_WORDS = {
  name: 'Candy Mountain',
  workspace: { ...TEST_PRODUCT_CONFIG.workspace, label: { singular: 'project', plural: 'projects', singularTitle: 'Project', pluralTitle: 'Projects' } },
}

/** What an agent with all five tools is told in a person's session of a project covering ABC on the fake site. */
const PERSON_TEXT = [
  'This project is connected to Jira: it covers the Jira project ABC on acme.atlassian.net.',
  'When a message names a Jira issue key such as ABC-123 or links to a Jira issue on acme.atlassian.net, look the issue up with mcp__jira__jira_get_issue.',
  'When you mention a Jira issue, give its links: in Jira and in Candy Mountain.',
  'Every change to Jira (moving, assigning, commenting) is made under the name of the owner of the Jira connection\'s API token, so make one only when a person asks for it in the current message.',
].join('\n')

/** And in a session held for people outside the product. */
const OUTSIDE_TEXT = [
  ...PERSON_TEXT.split('\n').slice(0, 3),
  'Jira is read-only in this conversation, which is held for people outside Candy Mountain: issues cannot be moved, assigned or commented on here, so when someone asks for a change, say so and give them the issue\'s Jira link.',
].join('\n')

/** The chat agent of the family claude-code, with a driver that accepts prompts and runs no process. */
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
        async prompt(id) {
          return sessions.require(id)
        },
        async cancel(id) {
          return sessions.require(id)
        },
        configOptions: () => [],
        workingDirectory: () => null,
      })
      return {}
    },
  })
}

/**
 * Stands in for @crab-shack/plugin-acp: a definition `acp` with no manifest that binds the session manager's key and
 * keeps the instruction contributors registered with it, as its `registerInstructions` does.
 */
function standInSessionRuntime(contributors: JiraInstructionContributor[]): CapabilityDefinition {
  return fixtureDefinition(JIRA_SESSION_RUNTIME_PLUGIN, {
    manifest: null,
    needs: [{ kind: 'plugin', id: 'threads', strength: 'required' }],
    provides: [JIRA_SESSION_RUNTIME],
    start: () => ({ services: [bindService(JIRA_SESSION_RUNTIME, { registerInstructions: contributor => void contributors.push(contributor) })] }),
  })
}

let kit: TestKit | undefined
afterEach(async () => {
  await kit?.close()
  kit = undefined
})

function setup() {
  const jira = fakeJira({ email: JIRA_EMAIL, token: JIRA_TOKEN, projects: [{ id: '10000', key: 'ABC', name: 'Alphabet' }], issues: [jiraIssueRecord('ABC-1', { summary: 'Fix the login page' })] })
  const contributors: JiraInstructionContributor[] = []
  const started = testKit({
    product: testProduct({
      capabilities: [
        jiraDefinition({ connect: credentials => createJiraRestClient(credentials, { fetch: jira.fetch }) }),
        jiraIssuesDefinition({ fieldMemory: createJiraSiteFieldMemory() }),
        standInClaudeCode(),
        // Listed after the plugin: the platform starts a provider before the capabilities that need it.
        standInSessionRuntime(contributors),
      ],
      modules: MODULES,
    }, CANDY_MOUNTAIN_WORDS),
  })
  kit = started
  const workspace = started.workspace({ slug: 'acme' })
  started.connection({ type: JIRA_CONNECTION, workspace, config: { site: jira.site, email: jira.email, projectKeys: 'ABC' }, secrets: { token: jira.token } })
  const sessions = started.platform.runtime.service(THREAD_SESSIONS)!
  const slack = started.platform.runtime.service(LAYER_THREADS)!.forLayer('agents-slack')

  async function threadSession(person: TestActor, where: Workspace = workspace): Promise<AgentSession> {
    const res = await person.request(`/workspaces/${where.slug}/threads`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agentId: CHAT_AGENT }) })
    expect(res.status).toBe(201)
    return sessions.require((await res.json() as ChatThreadResponse).thread.currentSessionId)
  }

  /**
   * The request the session runtime makes before starting the session's process: the hosted tools a launch of the
   * session gets, qualified as plugin-acp's session manager qualifies them (`mcp__<server>__<tool>`), and no `mcpTools`
   * when there are none.
   */
  async function requestFor(session: AgentSession): Promise<JiraSessionInstructionsRequest> {
    const servers = await started.platform.agentMcp.serversFor(session)
    const mcpTools = servers.flatMap(server => server.tools.map(tool => `mcp__${server.name}__${tool}`))
    return { sessionId: session.id, ...(mcpTools.length ? { mcpTools } : {}) }
  }

  /** What the contributor adds to the session's standing instructions, as the runtime gathers it: undefined when it does not apply. */
  async function instructionsFor(session: AgentSession) {
    const [contributor] = contributors
    const request = await requestFor(session)
    if (!contributor!.appliesTo(request)) return undefined
    return contributor!.instructionsFor(request)
  }

  return { kit: started, jira, workspace, sessions, slack, contributors, threadSession, requestFor, instructionsFor }
}

describe('standing instructions for agent sessions with the Jira tools', () => {
  it('registers one contributor with the session runtime when the product includes it', () => {
    const { contributors } = setup()
    expect(contributors.map(contributor => contributor.id)).toEqual([JIRA_SESSION_INSTRUCTIONS])
  })

  it('tells a person\'s session that received the Jira tools about the project\'s Jira, its keys and when to change it, without calling Jira', async () => {
    const { kit, jira, threadSession, requestFor, instructionsFor } = setup()
    const writer = kit.actor({ accessLevels: { 'jira-issues': 'write', [CHAT_PLUGIN]: 'chat' } })
    const session = await threadSession(writer)
    expect((await requestFor(session)).mcpTools).toEqual(QUALIFIED)

    const text = await instructionsFor(session)
    expect(text).toBe(PERSON_TEXT)
    // Answered at once from stored rows: no promise to wait for, and nothing sent to Jira.
    expect(typeof text).toBe('string')
    expect(jira.requests).toEqual([])
    expect(text).not.toContain(JIRA_TOKEN)
    expect(text).not.toContain(JIRA_EMAIL)

    // A person who may only read is listed the same five tools (a write is refused by its grant), and told the same.
    const reader = kit.actor({ accessLevels: { 'jira-issues': 'read', [CHAT_PLUGIN]: 'chat' } })
    expect(await instructionsFor(await threadSession(reader))).toBe(PERSON_TEXT)
    expect(jira.requests).toEqual([])
  })

  it('tells a session held for people outside the product that Jira is read-only there', async () => {
    const { kit, jira, workspace, sessions, slack, instructionsFor } = setup()
    kit.actor()
    const thread = await slack.start({ workspaceId: workspace.id, agentId: CHAT_AGENT, reference: { id: 'C042/1', name: '#dev', url: 'https://example.slack.com/archives/C042' }, asker: { id: 'U0123', name: 'Sam in Slack' } })
    const text = await instructionsFor(sessions.require(thread.currentSessionId))
    expect(text).toBe(OUTSIDE_TEXT)
    expect(text).not.toMatch(/asks for it in the current message/)
    expect(jira.requests).toEqual([])
  })

  it('gives no text to a session that did not receive the Jira tools', async () => {
    const { kit, contributors, threadSession, requestFor, instructionsFor } = setup()
    const [contributor] = contributors

    // A person who chats with the agent and holds nothing on Jira.
    const chatOnly = await threadSession(kit.actor({ accessLevels: { [CHAT_PLUGIN]: 'chat' } }))
    expect(await requestFor(chatOnly)).toEqual({ sessionId: chatOnly.id })
    expect(await instructionsFor(chatOnly)).toBeUndefined()

    // A project whose Jira connection is missing: no jira server, so no text, even for the admin.
    const unconnected = kit.workspace({ slug: 'unconnected' })
    expect(await instructionsFor(await threadSession(kit.admin, unconnected))).toBeUndefined()

    // Other servers' tools are not the Jira ones; a prefix alone is not a tool of the jira server.
    for (const mcpTools of [undefined, [], ['mcp__issues__list_issues'], ['mcp__jira-other__jira_get_issue', 'mcp__jirax__jira_get_issue']]) {
      const request = { sessionId: chatOnly.id, ...(mcpTools ? { mcpTools } : {}) }
      expect(contributor!.appliesTo(request), JSON.stringify(mcpTools)).toBe(false)
      expect(contributor!.instructionsFor(request), JSON.stringify(mcpTools)).toBeNull()
    }
  })

  it('says nothing for a session that is gone or no longer its person\'s by the time the runtime asks', async () => {
    const { kit, workspace, contributors, threadSession, requestFor } = setup()
    const [contributor] = contributors
    expect(contributor!.instructionsFor({ sessionId: 'no-such-session', mcpTools: QUALIFIED })).toBeNull()

    // A stored grant, as an admin makes and removes one.
    setAccountsEnabled(kit.db, true)
    const account = await createAccount(kit.db, { username: 'sam', displayName: 'Sam' })
    const grantee = { kind: 'user', id: account.id } as const
    const chat = setGrant(kit.platform, workspace, { grantee, moduleId: 'chat' })
    setGrant(kit.platform, workspace, { grantee, moduleId: 'issues' })
    const session = await threadSession(kit.as('sam'))
    const launched = await requestFor(session)
    expect(contributor!.instructionsFor(launched)).toBe(PERSON_TEXT)
    // The chat grant goes between the launch and the runtime's question: the session is no longer one Sam may use.
    expect(removeGrant(kit.db, workspace, chat.id)).toBe(true)
    expect(contributor!.instructionsFor(launched)).toBeNull()
  })
})

describe('the instruction text', () => {
  const base = { workspaceLabel: { singular: 'project' }, productName: 'Candy Mountain', projectKeys: ['ABC'], site: 'acme.atlassian.net', tools: QUALIFIED, outside: false }

  it('names every Jira project key and takes the tool names the session received', () => {
    expect(jiraSessionInstructionsText({ ...base, projectKeys: ['ABC', 'OPS'] }))
      .toMatch(/^This project is connected to Jira: it covers the Jira projects ABC, OPS on acme\.atlassian\.net\.\nWhen a message names a Jira issue key such as ABC-123 /)
  })

  it('leaves out what the session cannot do: the lookup without jira_get_issue, the changes without a writing tool', () => {
    const readOnly = jiraSessionInstructionsText({ ...base, tools: ['mcp__jira__jira_search_issues', 'mcp__jira__jira_get_issue'] })
    expect(readOnly).toContain('look the issue up with mcp__jira__jira_get_issue.')
    expect(readOnly).not.toContain('change')
    expect(jiraSessionInstructionsText({ ...base, tools: ['mcp__jira__jira_search_issues'] })).not.toContain('look the issue up')
  })

  it('still says the project is connected when its keys and site could not be read', () => {
    expect(jiraSessionInstructionsText({ ...base, projectKeys: [], site: undefined }).split('\n').slice(0, 2)).toEqual([
      'This project is connected to Jira.',
      'When a message names a Jira issue key or links to a Jira issue, look the issue up with mcp__jira__jira_get_issue.',
    ])
  })
})

describe('without the session runtime', () => {
  it('declares the runtime as an optional need of its own package, so readiness never depends on it', () => {
    expect(jiraIssuesPlugin.needs).toContainEqual({ kind: 'plugin', id: JIRA_SESSION_RUNTIME_PLUGIN, strength: 'optional', workspace: false, package: JIRA_SESSION_RUNTIME_PACKAGE })
  })

  it('starts, serves its page and offers its assistant tools and its jira server in a product that does not include it', async () => {
    const jira = fakeJira({ projects: [{ id: '10000', key: 'ABC', name: 'Alphabet' }], issues: [jiraIssueRecord('ABC-1', { summary: 'Fix the login page' })] })
    const started = (kit = testKit({ capabilities: [jiraDefinition({ connect: credentials => createJiraRestClient(credentials, { fetch: jira.fetch }) }), jiraIssuesDefinition({ fieldMemory: createJiraSiteFieldMemory() })] }))
    expect(started.platform.capabilities.list().map(plugin => plugin.id)).toEqual(['jira-issues'])
    expect(started.platform.runtime.started.map(one => one.definition.id)).not.toContain(JIRA_SESSION_RUNTIME_PLUGIN)

    const { slug } = started.workspace()
    started.connection({ type: JIRA_CONNECTION, config: { site: jira.site, email: jira.email, projectKeys: 'ABC' }, secrets: { token: jira.token } })
    const registry = await (await started.admin.request(`/workspaces/${slug}/registry`)).json() as RegistryResponse
    expect(registry.plugins.find(plugin => plugin.id === 'jira-issues')).toMatchObject({ ready: true, reasons: [] })
    const list = await started.admin.request(workspaceJiraIssuesPath(slug))
    expect(list.status).toBe(200)
    expect(JSON.stringify(await list.json())).toContain('ABC-1')

    const runtime = started.platform.runtime.started.find(one => one.definition.id === 'jira-issues')?.runtime
    expect(runtime?.platformAgentTools?.map(tool => tool.name)).toEqual([...JIRA_ACTION_NAMES])
    expect(runtime?.mcpServers?.map(server => server.name)).toEqual(['jira'])
  })
})
