/**
 * Standing instructions for the agent sessions that received the hosted `jira` server's tools (src/session-tools.ts): a
 * few sentences saying the project is connected to Jira, which Jira projects it covers, how to look an issue up, to hand
 * people an issue's links, and when a change to Jira may be made. They reach an agent through the session runtime's
 * instruction contributors (`@crab-shack/plugin-acp`, "Instructions from other capabilities"), which ask before every
 * start of a session's process and wait for an answer a few seconds at most (`CRAB_SESSION_INSTRUCTIONS_TIMEOUT`), so
 * the text is made from stored rows alone: Jira is never called here.
 *
 * The session runtime is an optional need: a product without it starts the plugin as before, and nothing here runs.
 */
import type { AgentSession, WorkspaceLabel } from '@crab-shack/platform-sdk'
import { serviceKey } from '@crab-shack/platform-sdk/daemon'
import { JIRA_ACTIONS, JIRA_GET_ISSUE } from './actions'
import type { JiraIssuesService } from './service'
import { JIRA_SESSION_SERVER, type JiraSessionTools } from './session-tools'

/** The session runtime's plugin id, as the manifest's optional need names it. */
export const JIRA_SESSION_RUNTIME_PLUGIN = 'acp'
/** The package that brings the session runtime. */
export const JIRA_SESSION_RUNTIME_PACKAGE = '@crab-shack/plugin-acp'

/**
 * What the session runtime tells a contributor about the session whose process is about to start: the part of
 * plugin-acp's `SessionInstructionsRequest` read here. Its other fields (`workspaceId`, `threadId`, `family`, `cwd`,
 * `resuming`, `signal`, ...) are there too and are not needed: the session row says the rest.
 */
export interface JiraSessionInstructionsRequest {
  /** The session's id. */
  sessionId: string
  /** The qualified names of the hosted tools the process will receive (`mcp__<server>__<tool>`); absent when it receives none. */
  mcpTools?: readonly string[]
}

/** A contributor as the session runtime takes it: plugin-acp's `InstructionContributor`, as far as this package uses it. */
export interface JiraInstructionContributor {
  id: string
  appliesTo(request: JiraSessionInstructionsRequest): boolean
  instructionsFor(request: JiraSessionInstructionsRequest): string | null
}

/** The session runtime's session manager, as far as registering a contributor goes. */
export interface JiraSessionRuntime {
  registerInstructions(contributor: JiraInstructionContributor): void
}

/**
 * plugin-acp's `ACP_SESSIONS`, named here rather than imported: the package is an optional need, so nothing of it is
 * imported at run time (the platform-daemon README, "Using optional needs"). Resolve it with
 * `context.needs.service('plugin', JIRA_SESSION_RUNTIME_PLUGIN, JIRA_SESSION_RUNTIME)`, undefined without the runtime.
 */
export const JIRA_SESSION_RUNTIME = serviceKey<JiraSessionRuntime>('acp.sessions')

/** The contributor's id, in the session log's record of what an agent was given. */
export const JIRA_SESSION_INSTRUCTIONS = 'jira-issues.jira'

/** How a session's agent sees the `jira` server's tools: `mcp__jira__<action name>`. */
export const JIRA_SESSION_TOOL_PREFIX = `mcp__${JIRA_SESSION_SERVER}__`

/** The `jira` server's tools among a launch's hosted tools, as the agent sees them; empty when the session did not receive them. */
export function jiraSessionToolsOf(mcpTools: readonly string[] | undefined): string[] {
  return (mcpTools ?? []).filter(name => name.startsWith(JIRA_SESSION_TOOL_PREFIX))
}

/** What the text is made from. */
export interface JiraSessionInstructionsInput {
  /** The product's word for a workspace (`project`). */
  workspaceLabel: Pick<WorkspaceLabel, 'singular'>
  /** The product's name (Candy Mountain), where an issue's own page is. */
  productName: string
  /** The Jira project keys the session's project covers; empty when they could not be read. */
  projectKeys: readonly string[]
  /** The Jira site's host, as the tools' descriptions name it; absent when it could not be read. */
  site?: string
  /** The `jira` tools the session received, as it sees them (`mcp__jira__jira_get_issue`, ...). */
  tools: readonly string[]
  /** The session is held for people outside the product (a Slack thread): Jira is read-only there. */
  outside: boolean
}

const WRITING_ACTIONS: ReadonlySet<string> = new Set(JIRA_ACTIONS.filter(action => action.writes).map(action => action.name))

/** The instructions, one sentence a line. */
export function jiraSessionInstructionsText({ workspaceLabel, productName, projectKeys, site, tools, outside }: JiraSessionInstructionsInput): string {
  const has = (action: string) => tools.find(tool => tool === `${JIRA_SESSION_TOOL_PREFIX}${action}`)
  const covers = projectKeys.length
    ? `: it covers the Jira ${projectKeys.length === 1 ? 'project' : 'projects'} ${projectKeys.join(', ')}${site ? ` on ${site}` : ''}`
    : ''
  const lines = [`This ${workspaceLabel.singular} is connected to Jira${covers}.`]
  const getIssue = has(JIRA_GET_ISSUE.name)
  if (getIssue) {
    const key = projectKeys.length ? `a Jira issue key such as ${projectKeys[0]}-123` : 'a Jira issue key'
    lines.push(`When a message names ${key} or links to a Jira issue${site ? ` on ${site}` : ''}, look the issue up with ${getIssue}.`)
  }
  lines.push(`When you mention a Jira issue, give its links: in Jira and in ${productName}.`)
  if (outside) {
    lines.push(`Jira is read-only in this conversation, which is held for people outside ${productName}: issues cannot be moved, assigned or commented on here, so when someone asks for a change, say so and give them the issue's Jira link.`)
  }
  else if (tools.some(tool => WRITING_ACTIONS.has(tool.slice(JIRA_SESSION_TOOL_PREFIX.length)))) {
    lines.push('Every change to Jira (moving, assigning, commenting) is made under the name of the owner of the Jira connection\'s API token, so make one only when a person asks for it in the current message.')
  }
  return lines.join('\n')
}

export interface JiraSessionInstructionsDeps {
  /** The session row by id: the platform's session store (`THREAD_SESSIONS`). */
  sessions: { get(id: string): AgentSession | null }
  /** Who a session's calls are for, as the hosted server decides it. */
  tools: Pick<JiraSessionTools, 'callerOf'>
  /** The project's Jira (its keys and site), read without calling Jira. */
  service: Pick<JiraIssuesService, 'jiraFor'>
  workspaceLabel: Pick<WorkspaceLabel, 'singular'>
  productName: string
}

/**
 * The contributor to register with the session runtime. It applies only to a launch whose hosted tools include the
 * `jira` server's (the host gave them because the server applied to the session at that launch); every other session
 * is not asked and gets no text, not even an empty part. It answers from stored rows: the session, who it is for, and
 * the project's Jira connection.
 */
export function createJiraSessionInstructions({ sessions, tools, service, workspaceLabel, productName }: JiraSessionInstructionsDeps): JiraInstructionContributor {
  return {
    id: JIRA_SESSION_INSTRUCTIONS,
    appliesTo: ({ mcpTools }) => jiraSessionToolsOf(mcpTools).length > 0,
    instructionsFor({ sessionId, mcpTools }) {
      const received = jiraSessionToolsOf(mcpTools)
      if (!received.length) return null
      const session = sessions.get(sessionId)
      const caller = session && tools.callerOf(session)
      // The session or the person it is for is gone since the launch asked the server: its tools will refuse, so say nothing.
      if (!caller) return null
      let scope: Pick<JiraSessionInstructionsInput, 'projectKeys' | 'site'> = { projectKeys: [] }
      try {
        const jira = service.jiraFor({ workspaceId: caller.workspace.id, person: caller.actor })
        scope = { projectKeys: jira.projectKeys, site: new URL(jira.client.site).host }
      }
      catch {
        // The connection changed since the launch asked: the text goes without the keys, and the tools say why they refuse.
      }
      return jiraSessionInstructionsText({ workspaceLabel, productName, ...scope, tools: received, outside: caller.outside })
    },
  }
}
