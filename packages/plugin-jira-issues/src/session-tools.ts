/**
 * The Jira actions as one MCP server, `jira`, that the platform's agent MCP host serves to agent sessions (Claude Code
 * and Codex): a thin layer over the action runner. The host asks `appliesTo` when a session's agent is launched and
 * again on every request, and hands a call the session and, when there is one, the person's turn being answered. This
 * file only says who a session's calls are for and whether a person is asking; the runner checks the grant for each
 * action on every call and the actions do the rest. An agent is answered text alone: no credential is in reach here.
 */
import { findActorById, findThread, findWorkspaceById, gateStoredSession, sessionHolder, type AgentMcpServerDefinition, type RegistryDeps } from '@crab-shack/platform-daemon'
import type { Actor, AgentSession, Workspace } from '@crab-shack/platform-sdk'
import type { AgentMcpToolContext } from '@crab-shack/platform-sdk/daemon'
import { JIRA_ACTION_OUTSIDE_CONVERSATION, JIRA_ACTIONS, JIRA_SEARCH_ISSUES, jiraActionText, type JiraActionTurn } from './actions'
import type { JiraActionRunner, JiraActionRunnerContext } from './action-runner'

/** The server's name: a Claude Code session sees its tools as `mcp__jira__<action name>`. */
export const JIRA_SESSION_SERVER = 'jira'

/** Who a session's Jira calls are for. */
export interface JiraSessionCaller {
  /** The person the session belongs to, as they may act now; for an `outside` session, a stand-in for whoever the holding surface answers. */
  actor: Actor
  /** The project the session works in. */
  workspace: Workspace
  /** True for a session of a thread another surface holds for people outside the product, such as a Slack thread. */
  outside: boolean
}

export interface JiraSessionTools {
  /** The server to return among the definition's `mcpServers`. */
  server: AgentMcpServerDefinition
  /**
   * Who the session's calls are for, or null when they are for no one: its project is gone, the person it belongs to may
   * not act now (removed, disabled) or may no longer use the session. Read from stored rows alone, on every ask.
   */
  callerOf(session: AgentSession): JiraSessionCaller | null
  /** Whether the session is offered the server now: it has a caller who may read Jira in its project. */
  appliesTo(session: AgentSession): boolean
  /** Whether a person is asking in the call's session right now (see JiraActionTurn). */
  turnOf(caller: JiraSessionCaller, context: Pick<AgentMcpToolContext, 'session' | 'turn'>): JiraActionTurn
}

export function createJiraSessionTools(context: JiraActionRunnerContext, runner: JiraActionRunner): JiraSessionTools {
  const { db } = context
  // The session gate reads connections' health, never their secrets.
  const access: RegistryDeps & Pick<JiraActionRunnerContext, 'workspaceAgents'> = { ...context, secrets: context.secrets.writeOnly }

  function callerOf(session: AgentSession): JiraSessionCaller | null {
    const workspace = findWorkspaceById(db, session.workspaceId)
    if (!workspace) return null
    // A thread a layer holds, and every session that thread has had, is for the people that layer answers: none of them
    // is a product account, so the session's own actor id names no one who could hold a grant.
    const holder = sessionHolder(db, session.id)
    if (holder?.kind === 'layer') {
      return { outside: true, workspace, actor: { id: session.actorId, username: holder.asker.id, displayName: holder.asker.name, groups: [], admin: false } }
    }
    const actor = findActorById(db, session.actorId)
    // The platform's own check that this person may use this session: theirs, in a project a grant reaches them in,
    // with chat access to the agent it runs.
    if (!actor || !gateStoredSession(access, actor, workspace, session).allowed) return null
    return { outside: false, actor, workspace }
  }

  function turnOf(caller: JiraSessionCaller, { session, turn }: Pick<AgentMcpToolContext, 'session' | 'turn'>): JiraActionTurn {
    if (caller.outside || turn?.layerMessage) return { person: false, reason: JIRA_ACTION_OUTSIDE_CONVERSATION }
    // The host hands over a turn only for a prompt a signed-in person sent through a chat thread, while it runs: a prompt
    // the product sent, a prompt sent to the session directly and an idle session have none.
    if (!turn || turn.signal.aborted || turn.actorId !== caller.actor.id) return { person: false }
    // Someone else's message (an admin writing in this person's thread) is not this person asking; nor is a turn of
    // another thread, or of a thread that has moved on to another session.
    const thread = findThread(db, turn.threadId)
    if (!thread || thread.currentSessionId !== session.id || thread.actorId !== caller.actor.id || thread.workspaceId !== caller.workspace.id) return { person: false }
    return { person: true, signal: turn.signal }
  }

  const callOf = ({ actor, workspace, outside }: JiraSessionCaller) => ({ actor, workspace, ...(outside ? { outside } : {}) })

  function appliesTo(session: AgentSession): boolean {
    try {
      const caller = callerOf(session)
      return caller !== null && runner.allowed(JIRA_SEARCH_ISSUES, callOf(caller))
    }
    catch {
      return false
    }
  }

  return {
    callerOf,
    appliesTo,
    turnOf,
    server: {
      name: JIRA_SESSION_SERVER,
      appliesTo,
      tools: JIRA_ACTIONS.map(action => ({
        name: action.name,
        title: action.title,
        description: action.description,
        inputSchema: action.inputSchema as unknown as Record<string, unknown>,
        // MCP's own hint: the reading actions change nothing anywhere.
        annotations: { readOnlyHint: !action.writes },
        describe({ session }) {
          try {
            const caller = callerOf(session)
            return caller ? runner.describe(action, callOf(caller)) : action.description
          }
          catch {
            return action.description
          }
        },
        async call(input, toolContext) {
          // The host has asked `appliesTo` for this request; the caller is read again so the call is for who the session belongs to now.
          let caller: JiraSessionCaller | null = null
          try {
            caller = callerOf(toolContext.session)
          }
          catch {
            // Answered below: what went wrong reading the session is the daemon's to know, not the agent's.
          }
          if (!caller) return { text: `${action.name} is not available: this session has no one it may use Jira for.`, isError: true }
          const outcome = await runner.run(action, input, { ...callOf(caller), turn: () => turnOf(caller, toolContext), signal: toolContext.signal })
          return { text: jiraActionText(outcome), isError: outcome.refused }
        },
      })),
    },
  }
}
