/**
 * The Jira actions as tools of the platform's built-in assistant (`platformAgentTools`): a thin layer over the action
 * runner. The platform shows the assistant a tool only while the person holds its manifest tool and the plugin is ready
 * in the project; the runner checks the same again when the tool is called.
 */
import type { SessionStore } from '@crab-shack/platform-daemon'
import type { PlatformToolRefusal } from '@crab-shack/platform-sdk'
import type { PlatformAgentTool, PlatformAgentToolContext } from '@crab-shack/platform-sdk/daemon'
import { JIRA_ACTION_OUTSIDE_CONVERSATION, JIRA_ACTIONS, type JiraActionRefusal, type JiraActionTurn } from './actions'
import type { JiraActionRunner } from './action-runner'

/** What the assistant's tools need of the platform's session store: whether a person's prompt is being answered. */
export type JiraAssistantSessions = Pick<SessionStore, 'humanTurn'>

/**
 * Whether the assistant's turn is one a person asked for: the thread's session is answering a prompt that this actor
 * sent through this thread, signed in. A prompt the product sent (a notice, a brief) has no such turn, so nothing is
 * written to Jira on it. The same check the platform's delegation tools make. A message a layer passed on from outside
 * the product (a Slack thread) is a turn, but not one from a signed-in person, and is refused with its own reason.
 */
export function jiraAssistantTurn(sessions: JiraAssistantSessions, { actor, thread }: Pick<PlatformAgentToolContext, 'actor' | 'thread'>): JiraActionTurn {
  const human = sessions.humanTurn?.(thread.currentSessionId)
  if (!human || human.actorId !== actor.id || human.threadId !== thread.id || human.signal.aborted) return { person: false }
  if (human.layerMessage) return { person: false, reason: JIRA_ACTION_OUTSIDE_CONVERSATION }
  return { person: true, signal: human.signal }
}

/**
 * The refusal as the platform's assistant takes one. Its `code` is from the platform's short list, so an action's own
 * code travels beside it as `refusal`, with any candidates or reachable statuses.
 */
function assistantRefusal({ code, ...refusal }: JiraActionRefusal): PlatformToolRefusal {
  const platformCode: PlatformToolRefusal['code'] = code === 'not_found' || code === 'not_ready' || code === 'not_granted' || code === 'not_enabled' || code === 'plugin_unknown' ? code : 'invalid_request'
  return { ...refusal, code: platformCode, ...(platformCode === code ? {} : { refusal: code }) }
}

export function jiraAssistantTools(runner: JiraActionRunner, sessions: JiraAssistantSessions): PlatformAgentTool[] {
  return JIRA_ACTIONS.map(action => ({
    name: action.name,
    permission: action.tool,
    description: action.description,
    describe: context => runner.describe(action, context),
    inputSchema: action.inputSchema as unknown as Record<string, unknown>,
    async call(input, context) {
      const outcome = await runner.run(action, input, {
        actor: context.actor,
        workspace: context.workspace,
        turn: () => jiraAssistantTurn(sessions, context),
        signal: context.signal,
      })
      return outcome.refused ? assistantRefusal(outcome) : { refused: false, summary: outcome.summary, data: outcome.data }
    },
  }))
}
